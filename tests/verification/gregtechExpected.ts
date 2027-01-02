// GregTech の試験台の期待値（docs/gregtech.md「ゲームと比べる」）。計算と同じ GtWorld を 1 tick ずつ動かして、ゲームの生データと比べる値を作る。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { MACHINES } from '../../src/calc/gregtech/gtBlocks'
import { setUpGt, type GtDevice } from '../../src/calc/gregtech/gtEvaluate'
import { fluidInTag, itemInTag, readFluids, readStacks, stackSize } from '../../src/calc/gregtech/gtItems'
import { limitOutputs, tiedOutput, pickRecipe } from '../../src/calc/gregtech/gtRecipes'
import { Buffer, Generator, Machine } from '../../src/calc/gregtech/gtSim'
import { nbtCompound } from '../../src/calc/nbtValues'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { GtRig } from '../fixtures/gregtech/gtRigs'

/** 生データを読む tick */
export const SNAPSHOTS = [2, 5, 20, 60, 260, 1260, 3260] as const
/** 電線の温度など、早く変わるもの */
export const EARLY_SNAPSHOTS = [2, 5, 12, 16, 24, 40, 80, 300] as const
export const RIG_HEIGHT = 100

export interface GtCheck {
  readonly name?: string
  readonly [key: string]: unknown
}

interface Cell {
  readonly name: string
  readonly pos: Vec3
  readonly path: string
  readonly read: () => number
  /** 爆発するか燃えると、ブロックがなくなる */
  readonly gone: () => boolean
}

/** 中の物だけで動ける回数 */
function runsOf(d: GtDevice, rig: ReturnType<GtRig['fixture']['toBlueprint']>, book: RecipeBook): number {
  const { job, block, pos } = d
  const recipe = book.recipes.find((r) => r.id === job?.recipe?.id)
  if (!recipe || block.kind !== 'machine') return Infinity
  const mini: RecipeBook = { ...book, recipes: [recipe] }
  const data = rig.blockEntityAt(pos)
  const inputs = recipe.tiered?.inputs ?? [{ items: recipe.items, tags: recipe.tags, count: 1 }]
  const items = readStacks(nbtCompound(data, 'importItems')).map((s) => ({ ...s }))
  const fluids = readFluids(nbtCompound(data, 'importFluids')).map((f) => ({ ...f }))
  const itemsOut = readStacks(nbtCompound(data, 'exportItems')).map((s) => ({ ...s }))
  const fluidsOut = readFluids(nbtCompound(data, 'exportFluids')).map((f) => ({ ...f }))
  const circuit = inputs.find((i) => i.circuit !== undefined)?.circuit ?? null
  for (let n = 0; n < 9000; n++) {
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
    if (out && block.kind === 'machine' && MACHINES[block.name]!.slots[3] > 0) cells.push(cell('液体', 'exportFluids.storages[0].p.Amount', () => start + device.finished * out.amount))
  }
  if (device instanceof Generator && d.fuel) {
    const { amount } = d.fuel.use
    const before = readFluids(nbtCompound(rig.blockEntityAt(pos), 'importFluids'))[0]!.amount
    cells.push(cell('燃料', 'importFluids.storages[0].p.Amount', () => before - device.batches * amount))
  }
  return cells
}

/** 試験台を動かし、各 tick の値と期待値を作る。置いた次の tick の始めが、計算の 0 tick 目 */
export function gregtechChecks(r: GtRig, book: RecipeBook, snapshots: readonly number[] = r.early ? EARLY_SNAPSHOTS : SNAPSHOTS): GtCheck[] {
  const bp = r.fixture.toBlueprint()
  const { world, devices, cables } = setUpGt({ bp, book, log: new AssumptionLog(), loads: new Map() })
  // 中の物に合うレシピがいくつもあると、ゲームがどれを使うか決められない
  if (devices.some((d) => (d.job?.others ?? 0) > 0)) return []
  for (const d of devices) if (d.device instanceof Machine) d.device.runsLeft = runsOf(d, bp, book)
  const cells = devices.flatMap((d) => cellsOf(d, bp))
  for (const c of cables.values()) {
    if (r.early) cells.push({ name: `（${c.pos.join(', ')}）の温度`, pos: c.pos, path: 'temperature', read: () => c.temperature, gone: () => c.state === 'burnt' })
  }
  const checks: GtCheck[] = []
  let now = 1
  if (r.average !== undefined) {
    for (; now < r.average; now++) world.tick()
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
    for (; now < tick; now++) world.tick()
    // 被覆が溶ける tick は決まっていない。熱くなったあとは、終わりの形だけを比べる
    const unsure = [...cables.values()].some((c) => c.melting > 0)
    if (!unsure) for (const c of cells) checks.push({ name: `${tick} tick の${c.name}`, terms: [{ k: 1, pos: c.pos, path: c.path }], to: at, change: c.gone() ? 0 : c.read(), within: 0 })
    for (const d of devices) {
      if (!(d.device instanceof Machine) || !d.job?.recipe || d.block.kind !== 'machine') continue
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
  for (const d of devices) if (r.breaks && d.block.kind !== 'creative') checks.push({ block: d.device.exploded === null ? bp.get(d.pos)!.id.toString() : 'minecraft:air', at: end, pos: d.pos })
  for (const c of cables.values()) if (c.state !== 'whole') checks.push({ block: c.state === 'burnt' ? 'minecraft:air' : bp.get(c.pos)!.id.toString().replace('_cable', '_wire'), at: end, pos: c.pos })
  return checks
}

function start(d: GtDevice, rig: ReturnType<GtRig['fixture']['toBlueprint']>, item: string): number {
  return readStacks(nbtCompound(rig.blockEntityAt(d.pos), 'exportItems')).reduce((n, s) => n + (s.id === item ? s.count : 0), 0)
}
