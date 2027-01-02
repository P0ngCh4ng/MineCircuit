// 液体・気体などの入れ物が、どの面で受けて、どの面から出すか（docs/mekanism.md「管」。MK-PIPE-SIDES）。

import type { Substance } from '../../io/modpack/recipes'
import type { Side } from './mkBlocks'

/** 生データの面の種類の番号 */
const [NONE, INPUT, INPUT_1, INPUT_2, OUTPUT, OUTPUT_1, OUTPUT_2, BOTH] = [0, 1, 2, 3, 4, 5, 6, 7]

/** 面の種類 → 受ける入れ物と、出す入れ物の番号 */
type Roles = Readonly<Record<number, { readonly into?: readonly number[]; readonly out?: readonly number[] }>>

export interface PipeSides {
  readonly kind: Substance
  readonly roles: Roles
  /** 書いていない面の種類 */
  readonly initial: (side: Side) => number
  /** 自分から出す入れ物の番号。出さないものは null */
  readonly ejects: readonly number[] | null
  /** 生データの面の設定を使わない */
  readonly fixed?: true
}

/** 自分から出す面の種類 */
export const EJECTING: ReadonlySet<number> = new Set([OUTPUT, OUTPUT_1, OUTPUT_2, BOTH])

/** 種類 → 生データの `config<番号>`・`eject<番号>` */
export const CONFIG_INDEX: Readonly<Record<Substance, number>> = { fluid: 1, gas: 2, infusion: 3, pigment: 4, slurry: 5 }
const CHEMICALS = ['gas', 'infusion', 'pigment', 'slurry'] as const

const at = (faces: Partial<Record<Side, number>>, rest: number) => (side: Side): number => faces[side] ?? rest
const input = (kind: Substance, tank = 0): PipeSides => ({ kind, roles: { [INPUT]: { into: [tank] } }, initial: () => INPUT, ejects: null })
const output = (kind: Substance, tank: number): PipeSides => ({ kind, roles: { [OUTPUT]: { out: [tank] } }, initial: at({ right: OUTPUT }, NONE), ejects: [tank] })
const io = (kind: Substance, into: number, out: number, side: Side, ejects: readonly number[] | null = [out]): PipeSides => ({
  kind,
  roles: { [INPUT]: { into: [into] }, [OUTPUT]: { out: [out] }, [BOTH]: { into: [into], out: [out] } },
  initial: at({ [side]: OUTPUT }, INPUT),
  ejects,
})
/** 左右から受けて、前から出す */
const mixer = (kind: Substance): PipeSides => ({
  kind,
  roles: { [INPUT_1]: { into: [0] }, [INPUT_2]: { into: [1] }, [OUTPUT]: { out: [2] }, [BOTH]: { into: [0, 1], out: [2] } },
  initial: at({ left: INPUT_1, right: INPUT_2, front: OUTPUT }, NONE),
  ejects: [2],
})
/** 受ける面からも引き出せて、出す面でも受ける */
const anyWay = (s: PipeSides): PipeSides => ({ ...s, roles: { [INPUT]: s.roles[BOTH]!, [OUTPUT]: s.roles[BOTH]!, [BOTH]: s.roles[BOTH]! } })
/** 上の面は使えない */
const noTop = (s: PipeSides): PipeSides => ({ ...s, initial: (side) => (side === 'top' ? NONE : s.initial(side)) })
/** 面の決まった、受けるだけの入れ物 */
const fixed = (kind: Substance, side: (s: Side) => boolean): PipeSides => ({ ...input(kind), initial: (s) => (side(s) ? INPUT : NONE), fixed: true })
const notFront = (s: Side): boolean => s !== 'front'

const MACHINES: Readonly<Record<string, readonly PipeSides[]>> = {
  electrolytic_separator: [
    input('fluid'),
    { kind: 'gas', roles: { [OUTPUT_1]: { out: [0] }, [OUTPUT_2]: { out: [1] } }, initial: at({ left: OUTPUT_1, right: OUTPUT_2 }, NONE), ejects: [0, 1] },
  ],
  chemical_infuser: [mixer('gas')],
  pigment_mixer: [mixer('pigment')],
  chemical_washer: [input('fluid'), io('slurry', 0, 1, 'right')],
  rotary_condensentrator: [anyWay(io('gas', 0, 0, 'left')), anyWay(io('fluid', 0, 0, 'right'))],
  isotopic_centrifuge: [noTop(io('gas', 0, 1, 'front'))],
  solar_neutron_activator: [noTop(io('gas', 0, 1, 'front'))],
  chemical_oxidizer: [output('gas', 0)],
  pigment_extractor: [output('pigment', 0)],
  chemical_dissolution_chamber: [io('gas', 0, 1, 'right'), output('infusion', 0), output('pigment', 0), output('slurry', 0)],
  chemical_crystallizer: CHEMICALS.map((kind) => input(kind)),
  painting_machine: [input('pigment')],
  pressurized_reaction_chamber: [input('fluid'), io('gas', 0, 1, 'right')],
  antiprotonic_nucleosynthesizer: [input('gas')],
  nutritional_liquifier: [output('fluid', 0)],
  osmium_compressor: [io('gas', 0, 0, 'right', null)],
  purification_chamber: [input('gas')],
  chemical_injection_chamber: [input('gas')],
  metallurgic_infuser: [io('infusion', 0, 0, 'right', null)],
  bio_generator: [fixed('fluid', notFront)],
  heat_generator: [fixed('fluid', notFront)],
  gas_burning_generator: [fixed('gas', notFront)],
  fluidic_plenisher: [fixed('fluid', (s) => s === 'top')],
}
const FACTORY: Readonly<Record<string, string>> = { compressing: 'osmium_compressor', purifying: 'purification_chamber', injecting: 'chemical_injection_chamber', infusing: 'metallurgic_infuser' }
/** 液体のタンク。どの面からも出し入れできる。自分から出すのは下だけ */
const FLUID_TANK: PipeSides = { kind: 'fluid', roles: { [BOTH]: { into: [0], out: [0] } }, initial: () => BOTH, ejects: [0], fixed: true }

export function pipeSidesOf(id: string): readonly PipeSides[] {
  if (id.endsWith('_chemical_tank')) return CHEMICALS.map((kind) => io(kind, 0, 0, 'front'))
  if (id.endsWith('_fluid_tank')) return [FLUID_TANK]
  const factory = FACTORY[/_([a-z]+)_factory$/.exec(id)?.[1] ?? '']
  return MACHINES[factory ?? id] ?? []
}
