// Hephaestus の試験台（docs/hephaestus.md「ゲームと比べる」）。期待値は、アプリの計算の関数から作る。
import { nbt } from '../../../src/domain/nbt'
import { DIRECTIONS, directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { HpWorld, type Fluid } from '../../../src/calc/hephaestus/hpBlocks'
import { castInto, flowTargets, pourTicks } from '../../../src/calc/hephaestus/hpCasting'
import { Fuel, liquidFuel, runAlloyer, runFurnace, solidFuel, Tank, type FuelSource, type FurnacePlace, type Slot } from '../../../src/calc/hephaestus/hpMelt'
import type { HpRecipe, HpRecipes } from '../../../src/calc/hephaestus/hpRecipes'
import { needsReload } from '../../../src/calc/hephaestus/hpRecipes'
import { readStructure, type FurnaceKind, type Structure } from '../../../src/calc/hephaestus/hpShapes'
import { furnaceSize, INGOT, type HpValues } from '../../../src/calc/hephaestus/hpValues'
import { fluidsOf, HpBuild, slotsOf, tankOf, type FluidAmount, type FurnaceOptions, type SlotItem } from './hpBuild'

/** 置いてから、生データを写す tick。置いた tick には動かないので、4 tick の周期の終わりに 1 を足す */
export const SNAPSHOTS = [45, 205, 805, 3005] as const

export type HpCheck =
  /** 写した時点の値。value が null なら、その項目がない */
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  /** 値が 0 でないのは、1 か所だけ */
  | { readonly at: number; readonly onlyOne: readonly Vec3[]; readonly path: string }

export interface HpRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: HpBuild
  /** 置いたあとに、信号に合わせて状態が直る試験台 */
  readonly settles?: true
  readonly checks: readonly HpCheck[]
}

/** 同じ種からは、いつも同じ並びになる乱数 */
function random(seed: number): (n: number) => number {
  let s = seed
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff
    return Math.floor((s / 0x80000000) * n)
  }
}

const LAVA: FluidAmount = ['minecraft:lava', 324_000]
const BLOOD: FluidAmount = ['tconstruct:blazing_blood', 324_000]
const at = (snap: number, pos: Vec3, values: Readonly<Record<string, number | string | null>>): HpCheck[] => Object.entries(values).map(([path, value]) => ({ at: snap, pos, path, value }))

interface Case {
  readonly place: FurnacePlace
  readonly items: readonly SlotItem[]
  readonly fluids?: readonly FluidAmount[]
  readonly fuels: readonly (FuelSource | null)[]
  readonly capacity: number
  readonly fuelRate: number
}

/** 決まった周期だけ進めたときの、生データの期待値。混ぜる順で変わるときは null */
function expected(recipes: HpRecipes, values: HpValues, c: Case, cycles: number): Record<string, number | string | null> | null {
  const [a, b] = (['forward', 'backward'] as const).map((order) => {
    const tank = new Tank((c.fluids ?? []).map(([id, amount]) => ({ id, amount })), c.capacity, c.place === 'melter')
    const fuel = new Fuel(c.fuels.map((f) => f && { ...f }), 0, 0)
    const slots = c.items.map((s, slot): Slot => {
      const stack = { slot, id: s.id, count: 1, tagged: false, damaged: false }
      return { stack, picked: recipes.melting(stack), time: 0, required: s.required, temp: s.temp }
    })
    const { left } = runFurnace(recipes, values, { place: c.place, slots, tank, fuel, fuelRate: c.fuelRate }, order, cycles)
    const out: Record<string, number | string | null> = {}
    const key = c.place === 'melter' ? (i: number) => (i === 0 ? 'tank' : null) : (i: number) => `tank.fluids[${i}]`
    for (let i = 0; i <= tank.fluids.length; i++) {
      const k = key(i)
      if (k === null || (c.place === 'melter' && !tank.fluids[i])) continue
      out[`${k}.Variant.fluid`] = tank.fluids[i]?.id ?? null
      out[`${k}.Amount`] = tank.fluids[i]?.amount ?? null
    }
    for (let i = 0; i <= left.length && i < 40; i++) {
      out[`inventory.items[${i}].slot`] = left[i]?.stack.slot ?? null
      out[`inventory.items[${i}].time`] = left[i]?.time ?? null
    }
    out.fuel = fuel.left
    return out
  })
  return JSON.stringify(a) === JSON.stringify(b) ? a! : null
}

function furnaceRig(id: string, rules: string[], recipes: HpRecipes, values: HpValues, kind: FurnaceKind, inner: Vec3, items: readonly SlotItem[], fuels: readonly FluidAmount[], fluids: readonly FluidAmount[] = []): HpRig {
  const { capacity, fuelRate } = furnaceSize(kind, inner)
  const build = new HpBuild()
  const stone = kind === 'smeltery' ? 'seared' : 'scorched'
  // 燃料のタンクは、奥の壁の並び（ゲームが調べる順も、この順）
  const swap = Object.fromEntries(fuels.map((f, i) => [[1 + i, 1, inner[2] + 1].join(), [`${stone}_fuel_tank`, tankOf(f, LAVA[1])] as const]))
  const pos = build.furnace([0, 0, 0], kind, { inner, swap, data: { ...fluidsOf(fluids, capacity), ...slotsOf(items, inner[0] * inner[1] * inner[2]) } })
  const c: Case = { place: kind, items, fluids, fuels: fuels.map(([f, amount]) => liquidFuel(recipes, { id: f, amount })), capacity, fuelRate }
  // 1 周期目で組み上がる
  return { id, rules, build, checks: SNAPSHOTS.flatMap((t, k) => at(k, pos, expected(recipes, values, c, (t - 1) / 4 - 1) ?? {})) }
}

function melterRig(id: string, rules: string[], recipes: HpRecipes, values: HpValues, items: readonly SlotItem[], fuel: FluidAmount | readonly [string, number, 'solid'], fluid: FluidAmount | null = null): HpRig {
  const build = new HpBuild()
  const pos: Vec3 = [0, 1, 0]
  const solid = fuel.length === 3
  if (solid) build.heater([0, 0, 0], fuel[0], fuel[1])
  else build.tank([0, 0, 0], fuel)
  build.machine(pos, 'seared_melter', { ...tankOf(fluid, INGOT * 12), ...slotsOf(items, 3) })
  const source = solid ? solidFuel(recipes, { slot: 0, id: fuel[0], count: fuel[1], tagged: false, damaged: false }) : liquidFuel(recipes, { id: fuel[0], amount: fuel[1] })
  const c: Case = { place: 'melter', items, fluids: fluid ? [fluid] : [], fuels: [source], capacity: INGOT * 12, fuelRate: 1 }
  return { id, rules, build, checks: SNAPSHOTS.flatMap((t, k) => at(k, pos, expected(recipes, values, c, (t - 1) / 4)!)) }
}

/** 1 つの物に合うレシピが 2 つ以上ある溶解機（HP-RECIPE-PICK）。レシピは、できる液体だけが違う */
export function pickRigs(recipes: HpRecipes, values: HpValues, items: readonly string[]): HpRig[] {
  return items.map((id, i) => {
    const picked = recipes.melting({ slot: 0, id, count: 1, tagged: false, damaged: false })
    if (!picked || picked.uncertain) throw new Error(`${id} のレシピの順が分からない`)
    return melterRig(`pick-${i}`, ['HP-RECIPE-PICK'], recipes, values, [{ id, required: picked.recipe.duration * 10, temp: picked.recipe.molten.temperature }], LAVA)
  })
}

/** 溶かすレシピごとの、材料になる物 1 つ。順の分からない物は除く */
export function meltItems(recipes: HpRecipes): SlotItem[] {
  const { itemTags } = recipes.book
  return recipes.of('melting').flatMap((r) => {
    const all = r.molten.item.flatMap((m) => m.every.flatMap((c) => [...c.items, ...c.tags.flatMap((t) => itemTags[t] ?? [])]))
    const id = all.find((i) => {
      const p = recipes.melting({ slot: 0, id: i, count: 1, tagged: false, damaged: false })
      return p?.recipe === r && !p.uncertain && !needsReload(r)
    })
    return id ? [{ id, required: r.duration * 10, temp: r.molten.temperature }] : []
  })
}

function meltRigs(recipes: HpRecipes, values: HpValues): HpRig[] {
  const items = meltItems(recipes)
  const rigs = items.flatMap((item, i) => [
    furnaceRig(`melt-s${i}`, ['HP-MELT', 'HP-MELT-OUTPUT', 'HP-ORE-RATE'], recipes, values, 'smeltery', [1, 1, 1], [item], [i % 2 === 0 ? LAVA : BLOOD]),
    furnaceRig(`melt-f${i}`, ['HP-MELT', 'HP-BYPRODUCT', 'HP-ORE-RATE'], recipes, values, 'foundry', [1, 1, 1], [item], [BLOOD]),
    ...(i % 3 === 0 ? [melterRig(`melt-m${i}`, ['HP-MELTER', 'HP-MELT-OUTPUT', 'HP-ORE-RATE'], recipes, values, items.slice(i, i + 3), BLOOD)] : []),
  ])
  // でたらめな大きさ・物・燃料・液体
  for (let n = 0; n < 120; n++) {
    const r = random(n * 7919 + 17)
    const kind = n % 3 === 0 ? 'foundry' : 'smeltery'
    const inner: Vec3 = [1 + r(4), 1 + r(3), 1 + r(4)]
    const pick = Array.from({ length: Math.min(40, 1 + r(inner[0] * inner[1] * inner[2])) }, () => items[r(items.length)]!)
    const fuels = Array.from({ length: 1 + r(inner[0]) }, (): FluidAmount => [r(3) === 0 ? BLOOD[0] : LAVA[0], r(3) === 0 ? LAVA[1] : 50 * (1 + r(200))])
    const full = furnaceSize(kind, inner).capacity
    const fluids: FluidAmount[] = r(3) === 0 ? [['tconstruct:molten_iron', full - r(20_000)]] : r(2) === 0 ? [['tconstruct:molten_gold', 1 + r(40_000)]] : []
    rigs.push(furnaceRig(`mix${n}`, ['HP-MELT', 'HP-FUEL', 'HP-FUEL-RATE', 'HP-FURNACE-SIZE'], recipes, values, kind, inner, pick, fuels, fluids))
  }
  const SOLIDS = ['minecraft:coal', 'minecraft:charcoal', 'minecraft:coal_block', 'minecraft:blaze_rod', 'minecraft:dried_kelp_block', 'minecraft:stick', 'minecraft:oak_planks', 'minecraft:spruce_log', 'minecraft:lava_bucket', 'minecraft:stone']
  SOLIDS.forEach((s, n) => rigs.push(melterRig(`solid${n}`, ['HP-FUEL-SOLID', 'HP-MELTER'], recipes, values, items.filter((i) => i.temp <= 800).slice(n * 3, n * 3 + 3), [s, n % 2 === 0 ? 1 : 2, 'solid'])))
  for (let n = 0; n < 30; n++) {
    const r = random(n * 104_729 + 5)
    rigs.push(melterRig(`melter${n}`, ['HP-MELTER', 'HP-FUEL'], recipes, values, [items[r(items.length)]!, items[r(items.length)]!, items[r(items.length)]!], [r(2) ? BLOOD[0] : LAVA[0], 50 * (1 + r(4))], r(2) ? ['tconstruct:molten_iron', 100_000 + r(8000)] : null))
  }
  return rigs
}

/** 材料がそろった液体。sets 回分と、少しの余り */
function alloyInputs(recipes: HpRecipes, r: HpRecipe, sets: number): FluidAmount[] | null {
  const out = r.molten.fluids.map((options): FluidAmount | null => {
    const id = options.map((o) => o.id ?? recipes.book.fluidTags?.[o.tag!]?.find((f) => !f.includes('flowing'))).find(Boolean)
    return id ? [id, recipes.fluidAmount(options, id)! * sets + 7] : null
  })
  return out.includes(null) ? null : (out as FluidAmount[])
}

function alloyRigs(recipes: HpRecipes, values: HpValues): HpRig[] {
  const SIDES: readonly Vec3[] = [[1, 2, 1], [1, 1, 0], [1, 1, 2], [0, 1, 1], [2, 1, 1]]
  return recipes.of('alloy').flatMap((recipe, i) => {
    const small = alloyInputs(recipes, recipe, 30)
    if (!small) return []
    const rig = furnaceRig(`alloy${i}`, ['HP-ALLOY'], recipes, values, 'smeltery', [4, 3, 4], [], [i % 2 === 0 ? BLOOD : [LAVA[0], 50 * 12]], small)
    const cold = furnaceRig(`alloy-lava${i}`, ['HP-ALLOY'], recipes, values, 'smeltery', [4, 3, 4], [], [LAVA], [...small].reverse())
    // 合金機。材料は、隣のタンクに 1 つずつ
    const inputs = SIDES.map((_, k): FluidAmount | null => (small[k] && small[k][1] <= LAVA[1] ? small[k] : null))
    const build = new HpBuild().tank([1, 0, 1], BLOOD).machine([1, 1, 1], 'scorched_alloyer', tankOf(null, INGOT * 48))
    SIDES.forEach((p, k) => inputs[k] && build.tank(p, inputs[k]))
    const found = runAlloyer(recipes, inputs.map((f): Fluid | null => f && { id: f[0], amount: f[1] }), new Tank([], INGOT * 48, true), new Fuel([liquidFuel(recipes, { id: BLOOD[0], amount: BLOOD[1] })], 0, 0))
    const checks = SNAPSHOTS.flatMap((t, k) => at(k, [1, 1, 1], { 'tank.Amount': found ? found.fluid.amount * Math.min(found.times, (t - 1) / 4) : 0, 'tank.Variant.fluid': found ? found.fluid.id : 'minecraft:empty' }))
    return [rig, cold, { id: `alloyer${i}`, rules: ['HP-ALLOYER'], build, checks }]
  })
}

/** 形の試験台。組み上がるなら大きさとタンクの並び、上がらなければ構造がないことを見る */
function shapeRig(id: string, kind: FurnaceKind, o: FurnaceOptions): HpRig {
  const build = new HpBuild()
  const pos = build.furnace([1, 0, 1], kind, o)
  const s = readStructure(new HpWorld(build.fx.toBlueprint(), null), kind, pos, o.facing ?? 'north')
  const checks: Record<string, number | null> = {}
  const axes = ['x', 'y', 'z'] as const
  axes.forEach((a, i) => {
    checks[`structure.min.${a}`] = 'inner' in s ? s.min[i]! : null
    checks[`structure.max.${a}`] = 'inner' in s ? s.max[i]! : null
    const tanks: readonly Vec3[] = 'inner' in s ? (s as Structure).tanks : []
    for (let k = 0; k <= tanks.length && k < 8; k++) checks[`structure.tanks[${k}].${a}`] = tanks[k]?.[i] ?? null
  })
  if ('inner' in s) checks['tank.capacity'] = furnaceSize(kind, s.inner).capacity
  return { id, rules: ['HP-SHAPE', 'HP-TAGS', ...('inner' in s ? ['HP-FURNACE-SIZE'] : [])], build, checks: at(0, pos, checks) }
}

function shapeRigs(): HpRig[] {
  const rigs: HpRig[] = []
  for (const kind of ['smeltery', 'foundry'] as const) {
    const [stone, other] = kind === 'smeltery' ? ['seared', 'scorched'] : ['scorched', 'seared']
    const parts = [`${stone}_drain`, `${stone}_duct`, `${stone}_chute`, `${stone}_glass`, `${stone}_ladder`, `${stone}_fuel_tank`, `${stone}_ingot_gauge`, `${stone}_table`, `${other}_bricks`, `${other}_fuel_tank`, null]
    for (const facing of HORIZONTAL_DIRECTIONS) rigs.push(shapeRig(`shape-${kind}-${facing}`, kind, { inner: [3, 2, 2], facing, at: [1, 1], swap: { '2,1,0': [`${stone}_fuel_tank`, {}], '0,2,1': [`${stone}_fuel_tank`, {}], '4,1,2': [`${stone}_fuel_tank`, {}] } }))
    for (const inner of [[14, 1, 1], [15, 1, 1], [1, 9, 1]] as Vec3[]) rigs.push(shapeRig(`shape-${kind}-size${inner.join('-')}`, kind, { inner, swap: { '1,1,2': [`${stone}_fuel_tank`, {}] } }))
    for (let n = 0; n < 160; n++) {
      const r = random(n * 6007 + (kind === 'smeltery' ? 3 : 11))
      const inner: Vec3 = [1 + r(4), 1 + r(4), 1 + r(4)]
      const facing = HORIZONTAL_DIRECTIONS[r(4)]!
      const width = facing === 'north' || facing === 'south' ? inner[0] : inner[2]
      const swap: Record<string, readonly [string] | null> = {}
      for (let k = 0; k <= r(3); k++) {
        const p = [r(inner[0] + 2), r(inner[1] + 1), r(inner[2] + 2)]
        const part = parts[r(parts.length)] ?? null
        swap[p.join()] = part ? [part] : null
      }
      rigs.push(shapeRig(`shape-${kind}-${n}`, kind, { inner, facing, at: [r(inner[1]), r(width)], swap }))
    }
  }
  return rigs
}

/** 蛇口は、置いた tick に赤石の信号を受けて、少しあとに流し始める（tick） */
const FAUCET_START = 1

function castRigs(recipes: HpRecipes): HpRig[] {
  const rigs: HpRig[] = []
  for (const kind of ['table', 'basin'] as const) {
    recipes.of(`casting_${kind}`).forEach((recipe, i) => {
      const { item, fluids } = recipe.molten
      const cast = item.flatMap((m) => m.every.flatMap((c) => [...c.items, ...c.tags.flatMap((t) => recipes.book.itemTags[t] ?? [])]))[0]
      const [found] = alloyInputs(recipes, { ...recipe, molten: { ...recipe.molten, fluids: [fluids[0]!] } }, 1) ?? []
      if (!found || (item.length > 0 && !cast)) return
      // ちょうど 1 回分。余ると、できた物を次の型に使って鋳造を始めることがある
      const input: FluidAmount = [found[0], recipes.fluidAmount(fluids[0]!, found[0])!]
      const build = new HpBuild()
      const pos: Vec3 = [1, 0, 0]
      const name = `${i % 3 === 0 && cast ? 'scorched' : 'seared'}_${kind}`
      // 型の代わりに、前にできた物の枠から使う試験台も混ぜる
      const items = cast ? { [i % 5 === 0 ? 1 : 0]: cast } : {}
      build.tank([0, 1, 0], input).faucet([1, 1, 0], 'east').cast(pos, name, items)
      build.fx.place([1, 2, 0], 'minecraft:redstone_block')
      const world = new HpWorld(build.fx.toBlueprint(), null)
      const got = castInto(recipes, world.node(pos), input[0])
      if ('problem' in got || got.uncertain || got.recipe !== recipe || !got.result) return
      const [id, count] = got.result.split(' ×')
      const ready = FAUCET_START + pourTicks(got.amount)
      const slot = got.swapped ? 0 : 1
      const kept = cast && !recipe.molten.consumed
      const checks = SNAPSHOTS.flatMap((t, k): HpCheck[] => {
        const timer = t - ready
        if (timer < 0) return []
        if (timer < recipe.duration) return at(k, pos, { timer, 'tank.capacity': got.amount })
        const n = kept ? 1 : 0
        const [first, second] = got.swapped ? [id!, kept ? cast : null] : kept ? [cast, id!] : [id!, null]
        return at(k, pos, { [`Items[${got.swapped ? 0 : n}].Slot`]: slot, [`Items[${got.swapped ? 0 : n}].Count`]: Number(count ?? 1), 'Items[0].id': first, 'Items[1].id': second, 'tank.capacity': 0 })
      })
      rigs.push({ id: `cast-${kind}${i}`, rules: ['HP-CAST', 'HP-FAUCET', 'HP-FAUCET-FLOW'], build, checks })
    })
  }
  const water: FluidAmount = ['tconstruct:molten_iron', 9000]
  const none = (id: string, name: string, items: Record<number, string>, fluid = water): void => {
    const build = new HpBuild().tank([0, 1, 0], fluid).faucet([1, 1, 0], 'east').cast([1, 0, 0], name, items)
    build.fx.place([1, 2, 0], 'minecraft:redstone_block')
    rigs.push({ id, rules: ['HP-CAST'], build, checks: at(2, [0, 1, 0], { 'tank.Amount': fluid[1] }) })
  }
  none('cast-none-full', 'seared_table', { 0: 'tconstruct:ingot_cast', 1: 'minecraft:iron_ingot' })
  none('cast-none-needs', 'scorched_basin', {}, ['tconstruct:molten_iron', 81_000])
  none('cast-none-recipe', 'seared_table', { 0: 'minecraft:stone' })
  return rigs
}

/** 蛇口の全部の向き。facing の反対のタンクから、真下のタンクへ流す */
function faucetRigs(): HpRig[] {
  return ['seared', 'scorched'].flatMap((stone) =>
    (['down', ...HORIZONTAL_DIRECTIONS] as const).map((d): HpRig => {
      const at1: Vec3 = [1, 1, 1]
      const back = addVec3(at1, directionVector(oppositeDirection(d)))
      const build = new HpBuild().tank(back, ['tconstruct:molten_iron', 9000]).faucet(at1, d, stone).tank([1, 0, 1], null)
      build.fx.place(d === 'down' ? [0, 1, 1] : [1, 2, 1], 'minecraft:redstone_block')
      return { id: `faucet-${stone}-${d}`, rules: ['HP-FAUCET'], build, checks: [...at(1, [1, 0, 1], { 'tank.Amount': 9000 })] }
    }),
  )
}

/** 水路の powered と、届く信号。違っていれば、ゲームは信号に合わせて下への口を開け閉めする */
function signalRigs(): HpRig[] {
  const M: Vec3 = [1, 1, 1]
  const [under, side]: Vec3[] = [[1, 0, 1], [1, 1, 2]]
  const fluid = (pos: Vec3, full: boolean): HpCheck[] => at(2, pos, { 'tank.Variant.fluid': full ? 'tconstruct:molten_iron' : null })
  // 横が全部「出す」で、信号が入っている水路。東の赤石のブロックには流れない
  const open = [true, false].map((down): HpRig => {
    const build = new HpBuild().tank([1, 2, 0], ['tconstruct:molten_iron', 9000]).faucet([1, 2, 1], 'south')
    build.channel(M, ['north', 'east', 'south', 'west', ...(down ? (['down'] as const) : [])], [], 'true').tank(under!, null).tank(side!, null)
    build.fx.place([2, 1, 1], 'minecraft:redstone_block')
    build.fx.place([1, 3, 1], 'minecraft:redstone_block')
    return { id: `channel-powered-open-${down}`, rules: ['HP-CHANNEL', 'HP-CHANNEL-SIGNAL'], build, checks: [...fluid(under!, down), ...fluid(side!, !down)] }
  })
  const signals = [true, false].flatMap((saved) =>
    [true, false].map((signal): HpRig => {
      const build = new HpBuild().tank([1, 2, 0], ['tconstruct:molten_iron', 9000]).faucet([1, 2, 1], 'south')
      build.channel(M, saved ? ['down', 'south'] : ['south'], [], String(saved)).tank(under!, null).tank(side!, null)
      build.fx.place([1, 3, 1], 'minecraft:redstone_block')
      if (signal) build.fx.place([2, 1, 1], 'minecraft:redstone_block')
      return { id: `channel-signal-${saved}-${signal}`, ...(saved === signal ? {} : { settles: true as const }), rules: ['HP-CHANNEL-SIGNAL'], build, checks: [...fluid(under!, signal), ...fluid(side!, !signal)] }
    }),
  )
  return [...open, ...signals]
}

/** 蛇口から水路をたどる試験台。届く先のタンクだけに、液体が入る */
function channelRigs(): HpRig[] {
  return Array.from({ length: 60 }, (_, n): HpRig => {
    const r = random(n * 3571 + 29)
    const build = new HpBuild().tank([3, 5, 1], ['tconstruct:molten_iron', 324_000])
    const down = n % 6 === 0
    // 蛇口は、横か下を向く
    const faucet: Vec3 = down ? [3, 4, 1] : [3, 5, 2]
    build.faucet(faucet, down ? 'down' : 'south')
    build.fx.place(addVec3(faucet, down ? [1, 0, 0] : [0, 1, 0]), 'minecraft:redstone_block')
    const start = addVec3(faucet, [0, -1, 0])
    const cells = new Map<string, { pos: Vec3; outs: Direction[]; ins: Direction[] }>([[start.join(), { pos: start, outs: [], ins: [] }]])
    const tanks: Vec3[] = []
    for (let k = 0; k < 7; k++) {
      const cell = [...cells.values()][r(cells.size)]!
      const dir = DIRECTIONS.filter((d) => d !== 'up')[r(5)]!
      const to = addVec3(cell.pos, directionVector(dir))
      if (to[0] < 0 || to[0] > 6 || to[2] < 0 || to[2] > 6 || to[1] < 1 || cells.has(to.join()) || tanks.some((t) => t.join() === to.join()) || cell.outs.includes(dir) || to.join() === faucet.join()) continue
      if (dir !== 'down' && r(8) > 0) cell.outs.push(dir)
      else if (dir === 'down') cell.outs.push(dir)
      if (r(2) === 0) cells.set(to.join(), { pos: to, outs: [], ins: dir !== 'down' && cell.outs.includes(dir) ? [oppositeDirection(dir)] : [] })
      else tanks.push(to)
    }
    for (const c of cells.values()) build.channel(c.pos, c.outs, c.ins)
    for (const t of tanks) build.tank(t, null)
    const { first } = flowTargets(new HpWorld(build.fx.toBlueprint(), null), start)
    // 流す 324,000 は、下のタンク 1 つに全部入る。下に流せる間は、横へは流れない
    const checks = tanks.flatMap((t) => at(2, t, { 'tank.Variant.fluid': first.some((f) => f.join() === t.join()) ? 'tconstruct:molten_iron' : null }))
    return { id: `channel${n}`, rules: ['HP-CHANNEL'], build, checks }
  }).filter((rig) => rig.checks.length > 0)
}

/** 別の場所の座標が入った生データごと置くと、動かない（HP-MOVED） */
function movedRig(recipes: HpRecipes): HpRig {
  const [item] = meltItems(recipes)
  const xyz = ([x, y, z]: Vec3) => nbt.compound({ x: nbt.int(x), y: nbt.int(y), z: nbt.int(z) })
  const structure = nbt.compound({ insideCheck: xyz([-899, 61, -899]), min: xyz([-900, 60, -900]), max: xyz([-898, 61, -898]), tanks: nbt.list('compound', [xyz([-899, 61, -898])]) })
  const build = new HpBuild()
  const pos = build.furnace([0, 0, 0], 'smeltery', { swap: { '1,1,2': ['seared_fuel_tank', tankOf(LAVA, LAVA[1])] }, data: { ...fluidsOf([], INGOT * 12), ...slotsOf([item!], 1), structure } })
  build.block(pos, 'smeltery_controller', { facing: 'north', active: 'false', in_structure: 'true' }, { ...fluidsOf([], INGOT * 12), ...slotsOf([item!], 1), structure })
  return { id: 'moved', rules: ['HP-MOVED'], build, checks: at(2, pos, { 'inventory.items[0].time': 0 }) }
}

/** 炉から排液口と蛇口を通して、型に流す。外の排液口からは流れない */
function drainRigs(): HpRig[] {
  return (['smeltery', 'foundry'] as const).flatMap((kind) => {
    const stone = kind === 'smeltery' ? 'seared' : 'scorched'
    return [true, false].map((joined): HpRig => {
      const build = new HpBuild()
      const drain: Vec3 = joined ? [3, 1, 3] : [3, 1, 4]
      const swap: FurnaceOptions['swap'] = joined ? { '2,1,2': [`${stone}_drain`] as const } : {}
      build.furnace([1, 0, 1], kind, { inner: [3, 1, 1], swap: { '1,1,2': [`${stone}_fuel_tank`, {}], ...swap }, data: fluidsOf([['tconstruct:molten_iron', 20_000], ['tconstruct:molten_gold', 20_000]], furnaceSize(kind, [3, 1, 1]).capacity) })
      if (!joined) build.block(drain, `${stone}_drain`, { facing: 'south', active: 'false' }, {})
      const out: Vec3 = [3, 1, drain[2] + 1]
      build.faucet(out, 'south').tank(addVec3(out, [0, -1, 0]), null)
      // 組み上がる前に赤石が届くと、蛇口は閉じたままになる。32 tick 遅らせて届ける
      for (let i = 1; i <= 4; i++) build.fx.place(addVec3(out, [i, -1, 0]), 'minecraft:stone').place(addVec3(out, [i, 0, 0]), 'minecraft:repeater', { facing: 'east', delay: '4', locked: 'false', powered: 'false' })
      build.fx.place(addVec3(out, [5, 0, 0]), 'minecraft:redstone_block')
      return { id: `drain-${kind}-${joined}`, rules: ['HP-DRAIN', 'HP-FAUCET'], build, checks: at(2, addVec3(out, [0, -1, 0]), { 'tank.Variant.fluid': joined ? 'tconstruct:molten_iron' : null }) }
    })
  })
}

/** 壁を 1 枚だけ共有した、2 つの溶鉱炉 */
function sharedRig(): HpRig {
  const build = new HpBuild()
  const o: FurnaceOptions = { swap: { '1,1,2': ['seared_fuel_tank', {}] } }
  const pair = [build.furnace([0, 0, 0], 'smeltery', o), build.furnace([2, 0, 0], 'smeltery', o)]
  return { id: 'shared', rules: ['HP-SHARED'], build, checks: [{ at: 1, onlyOne: pair, path: 'tank.capacity' }] }
}

export function hephaestusRigs(recipes: HpRecipes, values: HpValues): HpRig[] {
  return [...shapeRigs(), ...meltRigs(recipes, values), ...alloyRigs(recipes, values), ...castRigs(recipes), ...faucetRigs(), ...signalRigs(), ...channelRigs(), ...drainRigs(), sharedRig(), movedRig(recipes)].filter((r) => r.checks.length > 0)
}
