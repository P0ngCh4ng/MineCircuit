// アドオンの回るブロックの、状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// 軸の口は計算の表から読む。口でない面にも軸を置くので、計算が見落とした口も、ゲームとの違いに出る。
import type { BlockState } from '../../../src/domain/blockState'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { isPositive, type Axis, type CogKind } from '../../../src/calc/create/kineticBlocks'
import { kineticStateRigs, type StateRig } from './stateRigs'

/** 計算の表が答える形のうち、試験台に使う項目 */
export interface AddonKineticBlock {
  readonly axis: Axis
  readonly shaftFaces: readonly Direction[]
  readonly cog?: CogKind
}

/** 回す試験台では比べられない状態なら、理由 */
export function addonLayoutReason(state: BlockState): string | null {
  if (state.id.toString() === 'createaddition:electric_motor') return '自分で回るが、電気が要る。電気の試験台で比べる'
  if (/^create_connected:(large_)?crank_wheel$/.test(state.id.toString())) return '手で回すハンドル。回し始めてから比べる試験台（ccRigs.ts）で、全部の向きを比べる。axis は、まわりが変わると facing の軸に直る'
  if (CONNECTED_BY_RUNNING.test(state.id.toString())) return '回転の結果か、まわりのブロックで、状態か動きが変わる。条件を決めた試験台（ccRigs.ts）で、全部の向きを比べる'
  if (state.id.toString() === 'create_connected:encased_chain_cogwheel' && state.properties.part !== 'none') return 'チェーンのつながりは、隣に同じ歯車がないと消える。つないだ試験台（ccRigs.ts）で、全部の形を比べる'
  if (isScrewBreech(state) && state.properties.open === 'partial') return '開け閉めの途中だけの状態。回っている間に、開くか閉じるかへ変わる'
  return null
}

const RPM = 16
const CONNECTED_BY_RUNNING = /^create_connected:(?:centrifugal_clutch|freewheel_clutch|overstress_clutch|kinetic_battery|kinetic_bridge|kinetic_bridge_destination)$/
const isScrewBreech = (s: BlockState): boolean => s.id.namespace === 'createbigcannons' && s.id.path.endsWith('_screw_breech')

/** 送信機は、ほかの試験台の送信機とつながらないように、試験台ごとに合言葉を変える（AD-ET-CHANNEL） */
function nbtFor(state: BlockState, source: string): RawNbt | undefined {
  if (state.id.toString() !== 'createendertransmission:energy_transmitter') return undefined
  return nbt.compound({ ForgeData: nbt.compound({ channel: nbt.int(3), password: nbt.string(`${state.key}--${source}`) }) })
}

/** 砲台は、facing の側の信号で fire_powered、反対の側の信号で assembly_powered になる（CannonMountBlock.hasNeighborSignal） */
function signalsFor(state: BlockState): readonly Direction[] | undefined {
  const { facing, fire_powered, assembly_powered } = state.properties
  if (state.id.toString() !== 'createbigcannons:cannon_mount' || !facing || !isDirection(facing)) return undefined
  return [...(fire_powered === 'true' ? [facing] : []), ...(assembly_powered === 'true' ? [oppositeDirection(facing)] : [])]
}

/** ねじ式の砲尾は、回る向きで開くか閉じる。確かめる状態になる向きに回す（ゲームで見て決めた） */
function rpmFor(state: BlockState): number | undefined {
  const { facing, open } = state.properties
  if (!isScrewBreech(state) || !facing || !isDirection(facing)) return undefined
  return isPositive(facing) === (open === 'closed') ? RPM : -RPM
}

export function addonStateRigs(state: BlockState, block: AddonKineticBlock, dataVersion: number): StateRig[] {
  if (addonLayoutReason(state)) return []
  const shape = { axis: block.axis, shaftFaces: block.shaftFaces, cog: block.cog ?? ('none' as const), faceFactors: null, chain: null }
  const signals = signalsFor(state)
  const rpm = rpmFor(state)
  return kineticStateRigs(state, dataVersion, (source) => {
    const be = nbtFor(state, source)
    return { shape, ...(be ? { nbt: be } : {}), ...(signals ? { signals } : {}), ...(rpm ? { rpm } : {}) }
  }).map((r) => ({ ...r, id: r.id.replace(/^state-/, 'addon-') }))
}
