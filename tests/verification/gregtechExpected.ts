// GregTech の試験台の期待値（docs/gregtech.md「ゲームと比べる」）。計算と同じ GtWorld を 1 tick ずつ動かして、ゲームの生データと比べる値を作る。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { MACHINES } from '../../src/calc/gregtech/gtBlocks'
import { setUpGt, type GtDevice } from '../../src/calc/gregtech/gtEvaluate'
import { fluidInTag, itemInTag, readFluids, readStacks, stackSize } from '../../src/calc/gregtech/gtItems'
import { limitOutputs, tiedOutput, pickRecipe } from '../../src/calc/gregtech/gtRecipes'
import { SlotStore } from '../../src/calc/gregtech/gtItemPipes'
import { Drum } from '../../src/calc/gregtech/gtPipes'
import { Buffer, Generator, Machine, type GtWorld } from '../../src/calc/gregtech/gtSim'
import { Boiler, SteamMachine } from '../../src/calc/gregtech/gtSteam'
import { nbtBoolean, nbtCompound } from '../../src/calc/nbtValues'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { GtRig } from '../fixtures/gregtech/gtRigs'

/** 生データを読む tick */
export const SNAPSHOTS = [2, 5, 20, 60, 260, 1260, 3260] as const
/** 電線の温度など、早く変わるもの */
export const EARLY_SNAPSHOTS = [2, 5, 12, 16, 24, 40, 80, 300] as const
/** 自動で出し始めるまでの遅れ */
const START_DELAYS = [0, 1, 5, 10] as const
export const RIG_HEIGHT = 100

export interface GtCheck {
  readonly name?: string
  readonly [key: string]: unknown
}

interface Cell {
  readonly name: string
  readonly pos: Vec3
  readonly path: string
  /** いくつかの値の合計 */
  readonly terms?: readonly { readonly pos: Vec3; readonly path: string }[]
  readonly read: () => number
  /** 爆発するか燃えると、ブロックがなくなる */
  readonly gone: () => boolean
}

/** 中の物だけで動ける回数 */
function runsOf(d: GtDevice, rig: ReturnType<GtRig['fixture']['toBlueprint']>, book: RecipeBook): number {
  const { job, block, pos } = d
  const recipe = book.recipes.find((r) => r.id === job?.recipe?.id)
  if (!recipe || (block.kind !== 'machine' && block.kind !== 'steam')) return Infinity
  const mini: RecipeBook = { ...book, recipes: [recipe] }
  const data = rig.blockEntityAt(pos)
  const inputs = recipe.tiered?.inputs ?? [{ items: recipe.items, tags: recipe.tags, count: 1 }]
  const items = readStacks(nbtCompound(data, 'importItems')).map((s) => ({ ...s }))
  const fluids = readFluids(nbtCompound(data, 'importFluids')).map((f) => ({ ...f }))
  const { outbox } = d.device as Machine
  const itemsOut = readStacks(nbtCompound(data, 'exportItems')).map((s) => ({ ...s }))
  const fluidsOut = readFluids(nbtCompound(data, 'exportFluids')).map((f) => ({ ...f }))
  const circuit = inputs.find((i) => i.circuit !== undefined)?.circuit ?? null
  for (let n = 0; n < 9000; n++) {
    // 自動で出す機械の空きは、計算が調べる
    if (outbox) itemsOut.length = fluidsOut.length = 0
    if ('problem' in pickRecipe(mini, block.name, block.spec, block.tier, { items: items.filter((i) => i.count > 0), fluids, circuit, itemsOut, fluidsOut }, null)) return n
    for (const want of inputs) {
      if (want.circuit !== undefined || want.chance === 0) continue
      let need = want.count
      for (const s of items) {
        if (!want.items.includes(s.id) && !want.tags.some((t) => itemInTag(book, t, s.id))) continue
        const used = Math.min(need, s.count)
        s.count -= used
        need -= used
      }
    }
    for (const want of recipe.tiered?.fluidsIn ?? []) {
      const f = fluids.find((x) => want.fluids.includes(x.id) || want.tags.some((t) => fluidInTag(book, t, x.id)))
      if (f && want.chance !== 0) f.amount -= want.amount
    }
    for (const out of limitOutputs(block.name, block.tier, job!.recipe!.outputs)) {
      let left = out.count
      for (const s of itemsOut) {
        if (s.id !== out.item) continue
        const added = Math.min(left, stackSize(s.id) - s.count)
        s.count += added
        left -= added
      }
      if (left > 0) itemsOut.push({ id: out.item, count: left, tag: null })
    }
    for (const out of job!.recipe!.fluidsOut) {
      const same = fluidsOut.find((f) => f.id === out.fluids[0])
      if (same) same.amount += out.amount
      else if (out.fluids[0]) fluidsOut.push({ id: out.fluids[0], amount: out.amount })
    }
  }
  return Infinity
}

function cellsOf(d: GtDevice, rig: ReturnType<GtRig['fixture']['toBlueprint']>): Cell[] {
  const { device, pos, block, job } = d
  if (block.kind === 'creative') return []
  const gone = (): boolean => device.exploded !== null
  const cell = (name: string, path: string, read: () => number): Cell => ({ name: `（${pos.join(', ')}）の${name}`, pos, path, read, gone })
  if (device instanceof Boiler) {
    return [
      cell('温度', 'currentTemperature', () => device.temperature),
      cell('水', 'waterTank.storages[0].p.Amount', () => device.water),
      cell('蒸気', 'steamTank.storages[0].p.Amount', () => device.stored),
    ]
  }
  if (device instanceof Drum) return [cell('中身', 'cache.storages[0].p.Amount', () => device.stored)]
  if (device instanceof SteamMachine) return [cell('蒸気', 'steamTank.storages[0].p.Amount', () => device.stored)]
  const cells = [cell('電気', 'energyContainer.energyStored', () => device.stored)]
  if (device instanceof Buffer) {
    const list = block.kind === 'charger' ? 'chargerInventory' : 'batteryInventory'
    device.batteries.forEach((b, i) => b.infinite || cells.push(cell(`電池 ${i + 1}`, `${list}.Items[${i}].tag.Charge`, () => b.charge)))
  }
  if (device instanceof Machine) {
    const { battery } = device
    if (battery) cells.push(cell('電池', 'chargerInventory.Items[0].tag.Charge', () => battery.charge))
    const start = readFluids(nbtCompound(rig.blockEntityAt(pos), 'exportFluids'))[0]?.amount ?? 0
    const out = job?.recipe?.fluidsOut[0]
    const { outbox } = device
    if (outbox) outbox.tanks.forEach((t, i) => cells.push(cell(`液体 ${i + 1}`, `exportFluids.storages[${i}].p.Amount`, () => t.count)))
    else if (out && block.kind === 'machine' && MACHINES[block.name]!.slots[3] > 0) cells.push(cell('液体', 'exportFluids.storages[0].p.Amount', () => start + device.finished * out.amount))
  }
  if (device instanceof Generator && device.tank) {
    const { tank } = device
    cells.push(cell('燃料', 'importFluids.storages[0].p.Amount', () => tank.amount))
  } else if (device instanceof Generator && d.fuel) {
    const { amount } = d.fuel.use
    const before = readFluids(nbtCompound(rig.blockEntityAt(pos), 'importFluids'))[0]!.amount
    cells.push(cell('燃料', 'importFluids.storages[0].p.Amount', () => before - device.batches * amount))
  }
  return cells
}

/** 比べる値が 1 つでもあるか。始まりを変えずに 1 回だけ動かす */
export const hasChecks = (r: GtRig, book: RecipeBook, snapshots: readonly number[]): boolean => checksFrom(r, book, snapshots, 0).length > 0

/** 試験台を動かし、各 tick の値と期待値を作る。置いた次の tick の始めが、計算の 0 tick 目 */
export function gregtechChecks(r: GtRig, book: RecipeBook, snapshots: readonly number[] = r.early ? EARLY_SNAPSHOTS : SNAPSHOTS): GtCheck[] {
  const checks = checksFrom(r, book, snapshots, 0)
  let boiler = false
  let flows = false
  let exits = false
  const bp = r.fixture.toBlueprint()
  bp.forEachBlock((pos, { id }) => {
    const data = bp.blockEntityAt([...pos])
    exits ||= nbtBoolean(data, 'autoOutputItems') === true || nbtBoolean(data, 'autoOutputFluids') === true
    boiler ||= id.path.endsWith('_boiler')
    flows ||= id.path.endsWith('_fluid_pipe') || id.path.endsWith('_drum')
  })
  if (!boiler && !flows && !exits) return checks
  // ボイラーの数える tick の始まりは、ゲームでは決まっていない。全部の始まりで動かし、いちばん小さい値と大きい値の間を比べる
  const runs = Array.from({ length: boiler || flows ? 239 : 39 }, (_, i) => checksFrom(r, book, snapshots, i + 1))
  return checks.map((c, i) => {
    const same = [c, ...runs.map((x) => x[i]!)]
    if (c.total) return { ...c, min: Math.min(...same.map((x) => x.min as number)), max: Math.max(...same.map((x) => x.max as number)) }
    if (c.block) return c
    const values = same.map((x) => x.change as number)
    const [min, max] = [Math.min(...values), Math.max(...values)]
    // 液体を配る順は乱数。試した範囲の外にも、少しは出る
    return { ...c, change: (min + max) / 2, within: ((max - min) / 2) * (flows ? 1.5 : 1) + (flows && max > min ? 2 : 0) }
  })
}

/** 動かす順。パイプとドラムは、ほかのブロックの前にも後にも入る */
function orderOf(world: GtWorld, pick: (n: number) => number): (GtWorld['devices'][number] | GtWorld['pipes'][number])[] {
  const order: ReturnType<typeof orderOf> = world.devices.filter((d) => !(d instanceof Drum))
  for (const x of [...world.devices.filter((d) => d instanceof Drum), ...world.pipes]) order.splice(pick(order.length + 1), 0, x)
  return order
}

/** 種で決まる乱数（液体のパイプの配る順） */
function pickFrom(start: number): (n: number) => number {
  let seed = Math.imul(start, 0x9e3779b9)
  return (n) => {
    seed = (seed + 0x6d2b79f5) | 0
    const a = Math.imul(seed ^ (seed >>> 15), seed | 1)
    const b = a ^ (a + Math.imul(a ^ (a >>> 7), a | 61))
    return (((b ^ (b >>> 14)) >>> 0) / 4_294_967_296) * n | 0
  }
}

function checksFrom(r: GtRig, book: RecipeBook, snapshots: readonly number[], clock: number): GtCheck[] {
  const bp = r.fixture.toBlueprint()
  const { world, devices, cables, pipes } = setUpGt({ bp, book, log: new AssumptionLog(), loads: new Map(), clock, pick: pickFrom(clock + 1) })
  const order = orderOf(world, pickFrom(-clock - 1))
  // 中の物に合うレシピがいくつもあると、ゲームがどれを使うか決められない
  if (devices.some((d) => (d.job?.others ?? 0) > 0)) return []
  for (const d of devices) if (d.device instanceof Machine) d.device.runsLeft = Math.min(d.device.runsLeft, runsOf(d, bp, book))
  // 蒸気を出す仕事は、最初の tick から動くときと、次の tick から動くときがある
  devices.forEach(({ device }, i) => {
    if (device instanceof Boiler) device.exporting = clock >= 120
    if (!(device instanceof Machine) || !device.outbox) return
    // 自動で出し始めるのは、読み込みのあと 10 tick ほど遅れることがある
    device.outbox.clock = (clock + i * Math.floor(clock / 5)) % 5
    device.outbox.wait = START_DELAYS[Math.floor(clock / 5) % START_DELAYS.length]!
  })
  // 空の明るさは、置いてから遅れて変わる。遅れは機械の速さで違うので、100 tick までを試す。その間は温まり、冷えるまでの待ちは進まない
  for (const { device, stopped } of devices) {
    if (!(device instanceof Boiler) || stopped !== 'noSky') continue
    const lag = (clock * 37) % 101
    const { hottest, heating } = device.spec
    device.wait += lag
    device.temperature = Math.min(hottest, device.temperature + Math.floor(((clock % heating) + lag) / heating))
  }
  // 壊れるパイプでなくなる量は、乱数で変わる
  const cells = devices.flatMap((d) => (r.breaks && d.block.kind === 'drum' ? [] : cellsOf(d, bp)))
  for (const c of cables.values()) {
    if (r.early) cells.push({ name: `（${c.pos.join(', ')}）の温度`, pos: c.pos, path: 'temperature', read: () => c.temperature, gone: () => c.state === 'burnt' })
  }
  for (const p of pipes.values()) {
    const terms = p.channels.map((_, i) => ({ pos: p.pos, path: `Fluids[${i}].Amount` }))
    if (!r.breaks) cells.push({ name: `（${p.pos.join(', ')}）のパイプの中`, pos: p.pos, path: '', terms, read: () => p.channels.reduce((n, c) => n + c.amount, 0), gone: () => false })
  }
  // 液体を使うものも作るものもなければ、合計は変わらない
  const closed = !r.breaks && cells.length > 1 && devices.every((d) => d.device instanceof Drum)
  if (closed) {
    const all = cells.slice()
    const total = all.reduce((n, c) => n + c.read(), 0)
    cells.push({ name: '液体の合計', pos: [0, 0, 0], path: '', terms: all.flatMap((c) => c.terms ?? [{ pos: c.pos, path: c.path }]), read: () => total, gone: () => false })
  }
  /** 自動で出す機械に、始めから入っている物と、できる物 */
  const moving = new Set(devices.flatMap((d) => (d.device instanceof Machine && d.device.outbox ? [...readStacks(nbtCompound(bp.blockEntityAt(d.pos), 'exportItems')).map((s) => s.id), ...(d.job?.recipe?.outputs ?? []).map((o) => o.item)] : [])))
  const checks: GtCheck[] = []
  let now = 1
  if (r.average !== undefined) {
    for (; now < r.average; now++) world.tick(order)
    const sifters = devices.filter((d) => d.device instanceof Machine)
    const recipe = sifters[0]!.job!.recipe!
    const runs = sifters.reduce((n, d) => n + (d.device as Machine).finished, 0)
    return recipe.outputs.map((o): GtCheck => {
      const p = o.chance ?? 1
      // 標準偏差の 5 倍まで
      const [mean, spread] = [runs * p, 5 * Math.sqrt(runs * p * (1 - p))]
      return { total: sifters.map((d) => d.pos), list: 'exportItems.storage.Items', item: o.item, at: snapshots.indexOf(r.average!), min: Math.floor(mean - spread), max: Math.ceil(mean + spread) }
    })
  }
  snapshots.forEach((tick, at) => {
    for (; now < tick; now++) world.tick(order)
    // 被覆が溶ける tick は決まっていない。熱くなったあとは、終わりの形だけを比べる
    const unsure = [...cables.values()].some((c) => c.melting > 0)
    if (!unsure) for (const c of cells) checks.push({ name: `${tick} tick の${c.name}`, terms: (c.terms ?? [{ pos: c.pos, path: c.path }]).map((t) => ({ k: 1, ...t })), to: at, change: c.gone() ? 0 : c.read(), within: 0 })
    for (const [key, store] of world.items.stores) {
      if (!(store instanceof SlotStore)) continue
      const pos = key.split(',').map(Number) as unknown as Vec3
      const list = bp.get(pos)!.id.namespace === 'minecraft' ? 'Items' : 'importItems.storage.Items'
      for (const item of moving) checks.push({ total: [pos], list, item, at, min: store.total(item), max: store.total(item) })
    }
    for (const { device, pos } of devices) {
      const held = device instanceof Machine ? device.outbox?.items : undefined
      const count = (item: string): number => held!.reduce((n, s) => n + (s?.id === item ? s.count : 0), 0)
      if (held) for (const item of moving) checks.push({ total: [pos], list: 'exportItems.storage.Items', item, at, min: count(item), max: count(item) })
    }
    for (const d of devices) {
      if (d.device instanceof Machine && d.device.outbox) continue
      if (!(d.device instanceof Machine) || !d.job?.recipe || (d.block.kind !== 'machine' && d.block.kind !== 'steam')) continue
      // 量の同じ物のどちらが出るかは、ゲームの起動ごとに変わりうる
      if (tiedOutput(d.block.name, d.block.tier, d.job.recipe)) continue
      const made = limitOutputs(d.block.name, d.block.tier, d.job.recipe.outputs)
      for (const item of new Set(made.map((o) => o.item))) {
        const same = made.filter((o) => o.item === item)
        const before = start(d, bp, item)
        const sum = (list: typeof made): number => before + (d.device as Machine).finished * list.reduce((n, o) => n + o.count, 0)
        checks.push({ total: [d.pos], list: 'exportItems.storage.Items', item, at, min: sum(same.filter((o) => o.chance === undefined)), max: sum(same) })
      }
    }
  })
  const end = snapshots.length - 1
  for (const d of devices) if (r.breaks && d.block.kind !== 'creative' && d.block.kind !== 'drum') checks.push({ block: d.device.exploded === null ? bp.get(d.pos)!.id.toString() : 'minecraft:air', at: end, pos: d.pos })
  if (r.breaks) for (const p of pipes.values()) checks.push({ block: p.broken ? 'minecraft:air' : bp.get(p.pos)!.id.toString(), at: end, pos: p.pos })
  for (const c of cables.values()) if (c.state !== 'whole') checks.push({ block: c.state === 'burnt' ? 'minecraft:air' : bp.get(c.pos)!.id.toString().replace('_cable', '_wire'), at: end, pos: c.pos })
  return checks
}

function start(d: GtDevice, rig: ReturnType<GtRig['fixture']['toBlueprint']>, item: string): number {
  return readStacks(nbtCompound(rig.blockEntityAt(d.pos), 'exportItems')).reduce((n, s) => n + (s.id === item ? s.count : 0), 0)
}
