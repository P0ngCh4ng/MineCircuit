// 液体の缶の試験台（docs/create-throughput.md の TP-FLUID-CAN。#462）。Create 0.5.1（Fabric）と More Fluid Cans・Hephaestus の入ったサーバーで比べる。
// 期待値は、計算（fillItem・emptyItem・testFluidFilter）で出す。

import { nbt, type NbtCompound, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { FLUID_CANS } from '../../../src/calc/create/fluidCans'
import { testFluidFilter } from '../../../src/calc/create/smartFluidPipe'
import { drainedAmount, emptyItem, fillItem, requiredFluidAmount } from '../../../src/calc/create/spoutDrain'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { pump, tank } from './addonRuleRigs'
import { eastBelt } from './conditionRigs/jamsFluids'
import { W } from './rigHelpers'

type Pos = readonly [number, number, number]
export interface CanCheck {
  readonly at: number
  readonly pos: Pos
  readonly path: string
  readonly value: string | number | null
}
export interface CanRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly CanCheck[]
}

/** 値を読む時刻（tick）。ベルトを端まで進み、処理が終わるまで待つ */
export const CAN_SNAPSHOTS = [600]
const LAVA = 'minecraft:lava'
const WATER = 'minecraft:water'
const DRAIN_TANK = 121500

const canStack = (can: string, fluid: string | null, more: Record<string, NbtTag> = {}): NbtCompound =>
  nbt.compound({ ...more, id: nbt.string(can), Count: nbt.byte(1), ...(fluid ? { tag: nbt.compound({ fluid: nbt.string(fluid) }) } : {}) })
const hopper = (can: string, fluid: string | null): RawNbt =>
  nbt.compound({ id: nbt.string('minecraft:hopper'), Items: nbt.list('compound', [canStack(can, fluid, { Slot: nbt.byte(0) })]) })
const fluidTanks = (id: string, fluid: string | null, amount: number): RawNbt => {
  const content: Record<string, NbtTag> = fluid === null ? {} : { Variant: nbt.compound({ fluid: nbt.string(fluid) }), Amount: nbt.long(BigInt(amount)) }
  const level = nbt.compound({ Speed: nbt.float(0), Target: nbt.float(0), Value: nbt.float(0) })
  return nbt.compound({ id: nbt.string(id), Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound(content), Level: level })]) })
}
/** pos のデポにある物の、缶の ID と液体。止まって届かなければどちらも null */
const depotHas = (pos: Pos, can: string | null, fluid: string | null): CanCheck[] => [
  { at: 0, pos, path: 'HeldItem.Item.id', value: can },
  { at: 0, pos, path: 'HeldItem.Item.tag.fluid', value: fluid },
]

/** 缶を1つベルトに乗せ、スパウトの下を通す */
function spoutRig(id: string, can: string, held: string | null, fluid: string | null, amount: number): CanRig {
  const fx = eastBelt(blueprintFixture(), 0, 0, 0, 4)
    .place([0, 1, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' }, hopper(can, held))
    .place([2, 2, 0], 'create:spout', {}, fluidTanks('create:spout', fluid, amount))
    .place([5, 0, 0], 'create:depot', { ...W }, nbt.compound({ id: nbt.string('create:depot') }))
  const proc = fluid === null ? null : fillItem(can, fluid, null, undefined, held)
  const need = proc ? requiredFluidAmount(proc, 'droplet')! : 0
  // タンクが空なら止まる（TP-JAM-SPOUT）。量が足りなければ、缶は変わらずに通る
  const stops = fluid === null
  const filled = proc !== null && need <= amount
  return {
    id,
    rules: ['TP-FLUID-CAN'],
    build: fx,
    checks: [
      ...depotHas([5, 0, 0], stops ? null : can, stops ? null : filled ? fluid : held),
      ...(fluid === null ? [] : [{ at: 0, pos: [2, 2, 0] as Pos, path: 'Tanks[0].TankContent.Amount', value: filled ? amount - need : amount }]),
    ],
  }
}

/** 缶を1つアイテムドレインに通す。start はタンクに初めから入っている量 */
function drainRig(id: string, can: string, held: string | null, start: number): CanRig {
  const fx = blueprintFixture()
    .place([0, 0, 0], 'minecraft:hopper', { facing: 'east', enabled: 'true' }, hopper(can, held))
    .place([1, 0, 0], 'create:item_drain', {}, fluidTanks('create:item_drain', LAVA, start))
    .place([2, 0, 0], 'create:depot', { ...W }, nbt.compound({ id: nbt.string('create:depot') }))
  const proc = emptyItem(can, null, held)
  const amount = proc ? drainedAmount(proc, 'droplet')! : 0
  const stops = start + amount > DRAIN_TANK
  return {
    id,
    rules: ['TP-FLUID-CAN'],
    build: fx,
    checks: [...depotHas([2, 0, 0], stops ? null : can, null), { at: 0, pos: [1, 0, 0], path: 'Tanks[0].TankContent.Amount', value: stops ? start : start + amount }],
  }
}

/** 缶をフィルターに入れたスマートな液体の管で、溶岩をタンクからタンクへ送る */
function pipeRig(id: string, can: string, held: string | null): CanRig {
  const filter = canStack(can, held)
  const fx = tank(tank(blueprintFixture(), [0, 1, 1], LAVA), [3, 1, 1], null)
  fx.place([1, 1, 1], 'create:smart_fluid_pipe', { face: 'floor', facing: 'east', ...W }, nbt.compound({ id: nbt.string('create:smart_fluid_pipe'), Filter: filter, FilterAmount: nbt.int(64) }))
  pump(fx, [2, 1, 1], 'east', 'north')
  const passes = testFluidFilter(filter, LAVA, undefined, { recipes: [], itemTags: {}, scriptsChangeRecipes: false }).pass
  return { id, rules: ['TP-FLUID-CAN'], build: fx, checks: [{ at: 0, pos: [3, 1, 1], path: 'TankContent.Amount', value: passes ? 648000 : 0 }] }
}

export function fluidCanRigs(): CanRig[] {
  return Object.entries(FLUID_CANS).flatMap(([can, droplets], i) => [
    spoutRig(`can${i}-spout-lava`, can, null, LAVA, 81000),
    spoutRig(`can${i}-spout-exact`, can, null, WATER, droplets),
    spoutRig(`can${i}-spout-short`, can, null, WATER, droplets - 81),
    spoutRig(`can${i}-spout-empty`, can, null, null, 0),
    spoutRig(`can${i}-spout-full-same`, can, LAVA, LAVA, 81000),
    spoutRig(`can${i}-spout-full-other`, can, LAVA, WATER, 81000),
    spoutRig(`can${i}-spout-full-empty`, can, LAVA, null, 0),
    drainRig(`can${i}-drain`, can, LAVA, 81),
    drainRig(`can${i}-drain-exact`, can, LAVA, DRAIN_TANK - droplets),
    drainRig(`can${i}-drain-over`, can, LAVA, DRAIN_TANK - droplets + 81),
    drainRig(`can${i}-drain-empty-can`, can, null, 81),
    pipeRig(`can${i}-pipe-lava`, can, LAVA),
    pipeRig(`can${i}-pipe-water`, can, WATER),
    pipeRig(`can${i}-pipe-empty`, can, null),
  ])
}
