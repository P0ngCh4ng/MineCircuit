// Hephaestus（Tinkers' Construct）の計算プラグイン（docs/hephaestus.md。#449）。
// 出すのは、溶鉱炉と鋳造炉の形の誤り、溶かし終えるまでの時間と燃料、できる液体、蛇口から流したときにできる物。

import type { Blueprint } from '../../domain/blueprint'
import { directionVector, isDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { nbtCompound, nbtNumber } from '../nbtValues'
import { resolved } from '../provenance'
import { compounds, HpWorld, readFluid, readStack, isTank, type Fluid, type HpNode } from './hpBlocks'
import { castInto, faucetEnds, flowTargets, pourTicks, type CastProblem } from './hpCasting'
import { Fuel, liquidFuel, runAlloyer, runFurnace, solidFuel, Tank, type FuelSource, type FurnacePlace, type MeltResult, type Slot } from './hpMelt'
import { HpRecipes, needsReload, type HpRecipe } from './hpRecipes'
import { isPartOf, readStructure, type FurnaceKind, type Structure } from './hpShapes'
import { BUCKET, furnaceSize, INGOT, loadHpValues, type HpValues } from './hpValues'

export const HP_PLUGIN_ID = 'hephaestus'

const FURNACES: Readonly<Record<string, { readonly kind: FurnaceKind; readonly label: string }>> = {
  smeltery_controller: { kind: 'smeltery', label: '溶鉱炉' },
  foundry_controller: { kind: 'foundry', label: '鋳造炉' },
}
const MELTER = 'seared_melter'
const ALLOYER = 'scorched_alloyer'
const isCasting = (name: string): boolean => /^(seared|scorched)_(table|basin)$/.test(name)
const isFaucet = (name: string): boolean => name.endsWith('_faucet')
const isDrain = (name: string): boolean => name.endsWith('_drain')
const isUsed = (name: string): boolean => name in FURNACES || name === MELTER || name === ALLOYER || isCasting(name) || isFaucet(name) || isDrain(name)

export function hephaestusPlugin(): CalcPlugin {
  return {
    id: HP_PLUGIN_ID,
    label: 'Hephaestus の溶鉱炉と鋳造',
    portKinds: [],
    supports: (bp) => bp.namespaces.has('tconstruct') && nodes(new HpWorld(bp, null)).length > 0,
    run: runHephaestus,
  }
}

function nodes(world: HpWorld): HpNode[] {
  const list: HpNode[] = []
  for (const region of world.bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (state.id.namespace === 'tconstruct' && isUsed(state.id.path) && world.bp.locate(pos)?.region === region) list.push(world.node(pos))
    })
  }
  return list
}

const TICKS_PER_SECOND = 20
const DROPLETS_PER_MB = 81
const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const seconds = (ticks: number): string => `${number(ticks / TICKS_PER_SECOND)} 秒`
const mb = (droplets: number): string => `${number(droplets / DROPLETS_PER_MB)} mB`
const fluidText = (f: Fluid): string => `${f.id} ${mb(f.amount)}`
const listText = (fluids: readonly Fluid[]): string => (fluids.length > 0 ? fluids.map(fluidText).join('、') : 'なし')

export const STRUCTURE_DATA_MESSAGE =
  '溶鉱炉と鋳造炉の生データに、保存した場所の座標が入っています。生データも一緒に別の場所へ置くと、元の場所のタンクを使おうとして動きません。置いたあとに、制御器か壁のブロックを 1 つ壊して置き直してください。'

/** 液体を出す所。溶かし終えたあとの中身を持つ */
interface Source {
  readonly tank: Tank
}

class Report {
  readonly issues: CalcIssue[] = []
  readonly probes: CalcProbe[] = []
  readonly log = new AssumptionLog()
  readonly structures: { readonly kind: FurnaceKind; readonly shape: Structure; readonly source: Source }[] = []
  /** 溶解機と合金機 */
  readonly machines = new Map<string, Source>()
  readonly made = new Map<string, number>()

  constructor(
    readonly world: HpWorld,
    readonly values: HpValues,
    readonly recipes: HpRecipes | null,
  ) {}

  value(label: string, text: string): CalcSummaryItem {
    return { label, value: resolved(text, this.values.source) }
  }

  issue(positions: readonly Vec3[], message: string, severity?: CalcIssue['severity']): void {
    this.issues.push({ pos: positions[0]!, message, ...(severity ? { severity } : {}), ...(positions.length > 1 ? { positions } : {}) })
  }

  picked(pos: Vec3, recipe: HpRecipe, uncertain: boolean): void {
    if (uncertain) this.log.add(`合うレシピが2つ以上あり、ゲームがどれを使うか分からない。${recipe.id} とみなした`, pos)
  }
}

export async function runHephaestus(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const r = new Report(new HpWorld(bp, book), await loadHpValues(ctx.pack), book && new HpRecipes(book))
  if (r.values.note) r.log.add(r.values.note)
  if (!r.recipes) r.log.add('Modpack のレシピがないので、溶ける物・燃料・型からできる物は計算していない')
  const list = nodes(r.world)
  const saved: Vec3[] = []
  for (const n of list) {
    if (!(n.name in FURNACES)) continue
    furnace(r, n)
    if (nbtCompound(n.data, 'structure')) saved.push(n.pos)
  }
  if (saved.length > 0) r.issue(saved, STRUCTURE_DATA_MESSAGE, 'warning')
  shared(r)
  for (const n of list) if (n.name === MELTER) melter(r, n)
  for (const n of list) if (n.name === ALLOYER) alloyer(r, n)
  for (const n of list) {
    if (isFaucet(n.name)) faucet(r, n)
    else if (isDrain(n.name) && !r.structures.some((s) => isPartOf(s.shape, s.kind, n.pos))) r.issue([n.pos], '排液口が、組み上がった溶鉱炉や鋳造炉の一部になっていません。', 'warning')
  }
  return {
    summary: [...r.made].map(([id, amount]) => r.value(`溶けてできる ${id}`, `${mb(amount)}（インゴット ${number(amount / INGOT)} 個分）`)),
    issues: r.issues,
    assumptions: r.log.list(),
    probes: r.probes,
  }
}

/** 1 つのブロックを、2 つの炉で使っている（HP-SHARED） */
function shared(r: Report): void {
  const cells = new Map<string, Vec3>()
  for (const [i, a] of r.structures.entries()) {
    for (const b of r.structures.slice(i + 1)) {
      const [min, max] = [a.shape.min.map((v, k) => Math.max(v, b.shape.min[k]!)), a.shape.max.map((v, k) => Math.min(v, b.shape.max[k]!))]
      for (let x = min[0]!; x <= max[0]!; x++) {
        for (let y = min[1]!; y <= max[1]!; y++) {
          for (let z = min[2]!; z <= max[2]!; z++) if (isPartOf(a.shape, a.kind, [x, y, z]) && isPartOf(b.shape, b.kind, [x, y, z])) cells.set([x, y, z].join(), [x, y, z])
        }
      }
    }
  }
  if (cells.size > 0) r.issue([...cells.values()], '1 つのブロックを、2 つの炉の壁か床に使っています。先に組み上がった炉だけが使えて、もう 1 つは組み上がりません。')
}

function facingOf(r: Report, pos: Vec3): Direction {
  const facing = r.world.bp.get(pos)!.properties.facing ?? 'north'
  return isDirection(facing) ? facing : 'north'
}

/** 生データの枠（HP-MELT）。時間は、保存された値を使う */
function readSlots(r: Report, recipes: HpRecipes, node: HpNode): Slot[] {
  return compounds(nbtCompound(node.data, 'inventory')?.value.get('items')).flatMap((t) => {
    const stack = readStack(t)
    if (!stack) return []
    const picked = recipes.melting(stack)
    if (picked) r.picked(node.pos, picked.recipe, picked.uncertain)
    if (picked && needsReload(picked.recipe)) r.log.add(`${stack.id} を溶かすレシピは、ゲームを起動したあとに /reload したときだけ使える（Hephaestus の動き）。使えるとみなした`, node.pos)
    if (stack.damaged && picked?.recipe.molten.outputs.some((o) => o.unit !== undefined)) r.log.add(`${stack.id} は傷んでいる。最大の耐久が分からないので、傷んでいないときの量で計算した`, node.pos)
    return [{ stack, picked, time: nbtNumber(t, 'time') ?? 0, required: nbtNumber(t, 'required') ?? 0, temp: nbtNumber(t, 'temp') ?? 0 }]
  })
}

/** 燃料の置き場所（HP-FUEL）。ヒーターは固体、ほかは液体 */
function fuelSource(r: Report, recipes: HpRecipes, pos: Vec3): FuelSource | null {
  const { name, data } = r.world.node(pos)
  if (name !== 'seared_heater') return liquidFuel(recipes, readFluid(nbtCompound(data, 'tank')))
  const stack = readStack(nbtCompound(data, 'item'))
  const fuel = stack && solidFuel(recipes, stack)
  if (stack && !fuel) r.log.add(`${stack.id} の燃える時間が分からないので、燃料にならないとみなした`, pos)
  return fuel
}

const makeFuel = (data: RawNbt | null, sources: readonly (FuelSource | null)[]): Fuel => new Fuel(sources, nbtNumber(data, 'fuel') ?? 0, nbtNumber(data, 'temperature') ?? 0)

function furnace(r: Report, n: HpNode): void {
  const { kind, label } = FURNACES[n.name]!
  const shape = readStructure(r.world, kind, n.pos, facingOf(r, n.pos))
  if ('message' in shape) return r.issue([n.pos, ...(shape.pos ? [shape.pos] : [])], `${label}の形ができていません。${shape.message}。`)
  const [dx, dy, dz] = shape.inner
  const volume = dx * dy * dz
  const { capacity, fuelRate } = furnaceSize(kind, shape.inner)
  const tank = new Tank(compounds(nbtCompound(n.data, 'tank')?.value.get('fluids')).flatMap((t) => readFluid(t) ?? []), capacity, false)
  const values = [r.value('内側の大きさ', `${dx}×${dz}、高さ ${dy}`), r.value('ためられる液体', `${number(capacity / BUCKET)} バケツ`), r.value('一度に溶かせる数', `${volume} 個`)]
  if (shape.tanks.length === 0) r.issue([n.pos], `${label}の壁に、燃料のタンクがありません。形はできていますが、動きません。`)
  r.structures.push({ kind, shape, source: { tank } })
  if (r.recipes && shape.tanks.length > 0) {
    const { recipes } = r
    const sources = shape.tanks.map((p) => fuelSource(r, recipes, p))
    const run = (order: 'forward' | 'backward', into: Tank): MeltResult =>
      runFurnace(recipes, r.values, { place: kind, slots: readSlots(r, recipes, n), tank: into, fuel: makeFuel(n.data, sources.map((s) => s && { ...s })), fuelRate }, order)
    const other = new Tank(tank.fluids, capacity, false)
    run('backward', other)
    values.push(...melt(r, n, label, tank, sources, (fuel) => runFurnace(recipes, r.values, { place: kind, slots: readSlots(r, recipes, n), tank, fuel, fuelRate }), kind))
    if (JSON.stringify(sorted(other.fluids)) !== JSON.stringify(sorted(tank.fluids))) r.log.add('混ぜるレシピが2つ以上当てはまる。ゲームでは順がでたらめなので、できる量は変わりうる', n.pos)
  }
  r.probes.push({ pos: n.pos, values })
}

const sorted = (fluids: readonly Fluid[]): Fluid[] => [...fluids].sort((a, b) => (a.id < b.id ? -1 : 1))

/** 溶かした結果をまとめる。値はプローブに、止まる理由は問題に出す */
function melt(r: Report, n: HpNode, label: string, tank: Tank, sources: readonly (FuelSource | null)[], run: (fuel: Fuel) => MeltResult, place: FurnacePlace): CalcSummaryItem[] {
  const before = new Map(tank.fluids.map((f) => [f.id, f.amount]))
  const hottest = Math.max(0, ...sources.map((s) => (s && s.uses > 0 ? s.temperature : 0)), (nbtNumber(n.data, 'fuel') ?? 0) > 0 ? (nbtNumber(n.data, 'temperature') ?? 0) : 0)
  const fuel = makeFuel(n.data, sources.map((s) => s && { ...s }))
  const result = run(fuel)
  for (const f of tank.fluids) {
    const more = f.amount - (before.get(f.id) ?? 0)
    if (more > 0) r.made.set(f.id, (r.made.get(f.id) ?? 0) + more)
  }
  if (result.cut) r.log.add(`${label}の計算は、途中の時間で打ち切った`, n.pos)
  if (place !== 'melter') r.log.add('溶かしている間に、物と液体の出し入れがないとみなした')
  const reasons = new Map<string, number>()
  for (const s of result.left) {
    const why = leftReason(s, hottest)
    reasons.set(why, (reasons.get(why) ?? 0) + 1)
  }
  for (const [why, count] of reasons) r.issue([n.pos], `${label}の ${count} 個は溶けません。${why}。`, 'warning')
  if (result.melted === 0 && result.alloyed.size === 0) return [r.value('中の液体', listText(tank.fluids))]
  return [
    r.value('溶かし終えるまで', seconds(result.ticks)),
    r.value('使う燃料', `${fuel.used} 回分`),
    r.value('溶かしたあとの液体', listText(tank.fluids)),
    ...[...result.alloyed].map(([recipe, times]) => r.value('混ざる', `${recipe.id} を ${number(times)} 回`)),
  ]
}

function leftReason(s: Slot, hottest: number): string {
  if (!s.picked) return `${s.stack.id} を溶かすレシピがありません`
  if (s.required <= 0) return `${s.stack.id} は、溶かす時間が保存されていません。${needsReload(s.picked.recipe) ? '/reload してから' : ''}入れ直すと溶けます`
  if (s.time < 0) return '溶けた液体の入る空きがありません'
  if (hottest === 0) return '燃料がありません'
  return hottest < s.temp ? `${s.stack.id} には ${s.temp} 度が要りますが、燃料は ${hottest} 度です` : '途中で燃料がなくなります'
}

const below = (pos: Vec3): Vec3 => addVec3(pos, directionVector('down'))

function melter(r: Report, n: HpNode): void {
  const under = below(n.pos)
  const tank = singleTank(n, INGOT * 12)
  r.machines.set(n.pos.join(), { tank })
  if (!r.world.is(under, 'fuel_tanks')) return r.issue([n.pos], '溶解機の下に、燃料のタンクかヒーターがありません。動きません。')
  if (!r.recipes) return
  const { recipes, values } = r
  const slots = readSlots(r, recipes, n)
  r.probes.push({ pos: n.pos, values: melt(r, n, '溶解機', tank, [fuelSource(r, recipes, under)], (fuel) => runFurnace(recipes, values, { place: 'melter', slots, tank, fuel, fuelRate: 1 }), 'melter') })
}

function singleTank(n: HpNode, capacity: number): Tank {
  const fluid = readFluid(nbtCompound(n.data, 'tank'))
  return new Tank(fluid ? [fluid] : [], capacity, true)
}

/** 合金機が材料を取る面の順 */
const ALLOYER_SIDES: readonly Direction[] = ['up', 'north', 'south', 'west', 'east']

/** その位置から取れる、1 つ目の液体 */
function firstFluid(r: Report, pos: Vec3): Fluid | null {
  const done = r.machines.get(pos.join())
  if (done) return done.tank.fluids[0] ?? null
  const n = r.world.node(pos)
  return isTank(n.name) ? readFluid(nbtCompound(n.data, 'tank')) : null
}

function alloyer(r: Report, n: HpNode): void {
  const under = below(n.pos)
  const tank = singleTank(n, INGOT * 48)
  if (!r.world.is(under, 'fuel_tanks')) return r.issue([n.pos], '合金機の下に、燃料のタンクかヒーターがありません。動きません。')
  if (!r.recipes) return
  const inputs = ALLOYER_SIDES.map((d) => addVec3(n.pos, directionVector(d))).map((p) => (r.world.is(p, 'alloyer_tanks') ? firstFluid(r, p) : null))
  const fuel = makeFuel(n.data, [fuelSource(r, r.recipes, under)])
  const found = runAlloyer(r.recipes, inputs, tank, fuel)
  if (!found) return void r.probes.push({ pos: n.pos, values: [r.value('動き', '混ぜられる液体がそろっていない'), r.value('届く液体', listText(inputs.flatMap((f) => f ?? [])))] })
  r.picked(n.pos, found.recipe, found.uncertain)
  if (found.noFuel) r.issue([n.pos], '合金機の燃料がありません。', 'warning')
  else tank.fill(found.fluid.id, found.fluid.amount * found.times)
  r.machines.set(n.pos.join(), { tank })
  r.log.add('合金機の材料は、隣の溶解機では溶かし終えたあとの中身とみなした')
  r.probes.push({ pos: n.pos, values: [r.value('レシピ', found.recipe.id), r.value('1 回（0.2 秒）にできる液体', fluidText(found.fluid)), r.value('できる回数', `${number(found.times)} 回`)] })
}

const CAST_PROBLEMS: Readonly<Record<CastProblem, string>> = {
  full: '型の枠とできた物の枠が両方埋まっているので、流れない',
  needsCast: '型がないので、流れない',
  noRecipe: '型と液体に合うレシピがない。素材の部品や入れ物に入れるレシピは、アプリでは調べていない',
}

function faucet(r: Report, n: HpNode): void {
  const { from, to } = faucetEnds(r.world, n.pos)
  const owner = r.structures.find((s) => isDrain(r.world.node(from).name) && isPartOf(s.shape, s.kind, from))
  const fluid = owner ? (owner.source.tank.fluids[0] ?? null) : firstFluid(r, from)
  const channels: Vec3[] = []
  const { first, later } = flowTargets(r.world, to, channels)
  for (const pos of channels) {
    if (r.world.bp.get(pos)!.properties.powered === 'true') r.log.add('水路に赤石の信号が入っている（保存した状態）。信号の源が設計図の外なら、置いた所で下への口が閉じる（HP-CHANNEL-SIGNAL）', pos)
  }
  const targets = [...first, ...later]
  const places = (list: readonly Vec3[]): string => list.map((p) => `${r.world.id(p)}（${p.join(', ')}）`).join(' / ') || 'なし'
  const values = [r.value('流す液体', fluid ? fluidText(fluid) : 'なし'), r.value('流す先', places(first)), ...(later.length > 0 ? [r.value('いっぱいになったあとの先', places(later))] : [])]
  r.log.add('蛇口は、手か赤石の信号で動かすとみなした。流すのは、溶かし終えたあとの 1 つ目の液体')
  r.probes.push({ pos: n.pos, values })
  if (!r.recipes || !fluid) return
  for (const p of targets) {
    const node = r.world.node(p)
    if (isCasting(node.name)) casting(r, r.recipes, node, fluid, targets.length === 1 && p.join() === to.join())
  }
}

/** direct は、水路を通さず蛇口の真下にあるとき */
function casting(r: Report, recipes: HpRecipes, node: HpNode, fluid: Fluid, direct: boolean): void {
  const cast = castInto(recipes, node, fluid.id)
  if ('problem' in cast) return void r.probes.push({ pos: node.pos, values: [r.value('流す液体', fluid.id), r.value('動き', CAST_PROBLEMS[cast.problem])] })
  r.picked(node.pos, cast.recipe, cast.uncertain)
  if (cast.amount > fluid.amount) r.issue([node.pos], `型に流す液体が足りません。${mb(cast.amount)} 要りますが、${mb(fluid.amount)} しかありません。`, 'warning')
  r.probes.push({
    pos: node.pos,
    values: [
      r.value('できる物', cast.result ?? '分からない（タグに合う物がない）'),
      r.value('要る液体', fluidText({ id: fluid.id, amount: cast.amount })),
      ...(direct ? [r.value('流す時間', seconds(pourTicks(cast.amount)))] : []),
      r.value('冷える時間', seconds(cast.recipe.duration)),
      ...(cast.cast ? [r.value('型', `${cast.cast.id}（${cast.recipe.molten.consumed ? 'なくなる' : '残る'}）`)] : []),
      ...(cast.swapped ? [r.value('できた物の置き場所', '型の枠')] : []),
    ],
  })
}
