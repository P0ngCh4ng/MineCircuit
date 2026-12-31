// Create Big Cannons の回るブロック（docs/create-addons.md「Create Big Cannons」）。Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。
// 応力は、ワールドの設定ファイル createbigcannons-server.toml → 内蔵の初期値の順。

import { BlockState } from '../../domain/blockState'
import type { BlockTransform } from '../../domain/blockTransform'
import type { Blueprint } from '../../domain/blueprint'
import { directionAxis, isDirection, type Direction } from '../../domain/direction'
import type { RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { transformVanillaState } from '../../edit/stateTransform'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber } from '../nbtValues'
import { resolved, type Resolved } from '../provenance'
import { findServerConfig } from '../serverConfig'
import { parseTomlSubset } from '../tomlSubset'

export const CBC_NAMESPACE = 'createbigcannons'
export const CBC_SERVER_CONFIG = 'createbigcannons-server.toml'

type Axis = 'x' | 'y' | 'z'

/** 応力の内蔵の初期値（SU/RPM。AD-BC-STRESS） */
export const CBC_DEFAULT_IMPACTS: Readonly<Record<string, number>> = {
  cannon_loader: 4,
  cannon_drill: 8,
  cannon_builder: 8,
  bronze_sliding_breech: 12,
  cast_iron_sliding_breech: 16,
  steel_sliding_breech: 32,
  steel_screw_breech: 16,
  nethersteel_screw_breech: 40,
}

/** 設定ファイルの応力。表の版（v2 など）は番号の一番大きいものを使う */
export function readCbcImpacts(text: string): ReadonlyMap<string, number> {
  const pattern = /^kinetics\.stressValues\.v(\d+)\.impact\.(.+)$/
  const impacts = new Map<string, number>()
  let version = 0
  for (const [key, value] of parseTomlSubset(text)) {
    const m = pattern.exec(key)
    if (!m || typeof value !== 'number' || Number(m[1]) < version) continue
    if (Number(m[1]) > version) impacts.clear()
    version = Number(m[1])
    impacts.set(m[2]!, value)
  }
  return impacts
}

/** facing と axis_along_first で決まる軸（AD-BC-AXIS。Create の DirectionalAxisKineticBlock と同じ） */
function alongAxis(facing: Direction, alongFirst: boolean): Axis {
  const others = (['x', 'y', 'z'] as const).filter((a) => a !== directionAxis(facing))
  // facing が x なら [y, z]、y なら [x, z]、z なら [x, y] の順
  return others[alongFirst ? 0 : 1]!
}

const FACES: Readonly<Record<Axis, readonly Direction[]>> = { x: ['east', 'west'], y: ['up', 'down'], z: ['south', 'north'] }

const MOUNT_STOPPED: Resolved<number> = resolved(0, 'blueprint')

/**
 * 砲台の応力（AD-BC-MOUNT）。大砲を組み立てていなければ 0。組み立てていれば大砲の重さで、
 * 生データに残っている値（Network の AddedStress）を使う。残っていなければ 0 とみなす
 */
function mountStress(be: RawNbt | null): { impact: Resolved<number>; notes: readonly string[] } {
  if (nbtBoolean(be, 'Running') !== true) return { impact: MOUNT_STOPPED, notes: [] }
  const saved = nbtNumber(nbtCompound(be, 'Network'), 'AddedStress')
  if (saved !== null) return { impact: resolved(saved, 'blueprint'), notes: [] }
  return { impact: resolved(0, 'assumed'), notes: ['砲台に大砲が載っているが、大砲の重さが生データにないので、応力を 0 とみなした'] }
}

/** レシピに処理時間がないときの、ふたの1回の tick（AD-BC-MELTING） */
const DEFAULT_MELTING_TICKS = 20
const NO_NOTES: readonly string[] = []

/** ベイスンの真上の、金属を溶かすふた（AD-BC-MELTING）。回転は要らない */
export function cbcItemMachine(state: BlockState) {
  if (state.id.path !== 'basin_foundry_lid') return null
  return {
    name: '溶かすふた',
    recipeType: `${CBC_NAMESPACE}:melting`,
    place: 'basin',
    kinetic: false,
    cycleTicks: (recipe: ProcessingRecipe): number => recipe.duration || DEFAULT_MELTING_TICKS,
    notes: NO_NOTES,
  } as const
}

const NO_FACES: readonly Direction[] = []
/** 物を1つか2つ持つ砲弾。信管でない物も受け取り、どの面からも出し入れできる（AD-BC-PORTS） */
const SHELLS = /_(?:shell|shot)$|^traffic_cone$/

/** ファンネル・管から見た形（AD-BC-PORTS）。大砲・鋳型などに口はない。砲弾は、ふつうの入れ物。弾薬箱・液体の砲弾の中身・鋳造・穴開けの水は、口だけを決め、使い道は計算しない */
export function cbcContact(state: BlockState) {
  const { path } = state.id
  const facing = state.properties.facing !== undefined && isDirection(state.properties.facing) ? state.properties.facing : null
  const plain = { items: false, fluids: NO_FACES, solid: NO_FACES } as const
  if (path.startsWith('molten_')) return { ...plain, fluidBlock: state.id.toString() }
  if (path === 'fluid_shell') return { ...plain, items: true, fluids: facing ? [facing] : NO_FACES, unhandled: '中に入れた液体は計算しない', keepsItems: true }
  if (SHELLS.test(path)) return { ...plain, items: true }
  if (path.endsWith('autocannon_ammo_container')) return { ...plain, items: true, unhandled: '弾を入れる動きは計算しない' }
  if (path === 'cannon_cast') return { ...plain, fluids: ['up'] as const, unhandled: '溶けた金属を入れて固める動き（鋳造）は計算しない' }
  if (path === 'cannon_drill' && facing) {
    return { ...plain, fluids: FACES[alongAxis(facing, state.properties.axis_along_first !== 'true')], unhandled: '穴を開ける動きと、そのときに使う水は計算しない' }
  }
  // 組み立て機の頭だけは、水浸しにできて、facing の面が固い
  return path === 'cannon_builder_head' && facing ? { ...plain, solid: [facing] } : plain
}

export function cbcKineticTable(bp: Blueprint, impacts: ReadonlyMap<string, number> | null, configPath: string | null) {
  const impactOf = (path: string): Resolved<number> => {
    const set = impacts?.get(path)
    // 設定ファイルがあってその項目がなければ、ゲームは初期値を書き足す
    return set === undefined ? resolved(CBC_DEFAULT_IMPACTS[path]!, 'builtin') : resolved(set, 'modpack', configPath ?? undefined)
  }
  return {
    notes: (impacts ? [] : [`${CBC_SERVER_CONFIG} がないので、Create Big Cannons の内蔵の初期値を使った`]) as readonly string[],
    itemMachine: cbcItemMachine,
    contact: cbcContact,
    block(state: BlockState, be: RawNbt | null, _mode: CalcMode, pos: Vec3) {
      const { path } = state.id
      if (path === 'yaw_controller') {
        // AD-BC-YAW：応力は真上の砲台と同じ
        const above = addVec3(pos, [0, 1, 0])
        const mount = bp.get(above)?.id.toString() === `${CBC_NAMESPACE}:cannon_mount` ? mountStress(bp.blockEntityAt(above)) : null
        return { axis: 'y' as Axis, shaftFaces: ['down'] as readonly Direction[], impact: mount?.impact ?? MOUNT_STOPPED, source: null, notes: mount?.notes ?? [] }
      }
      const facing = state.properties.facing
      if (facing === undefined || !isDirection(facing)) return null
      if (path === 'cannon_mount') {
        const axis: Axis = directionAxis(facing) === 'x' ? 'z' : 'x'
        return { axis, shaftFaces: FACES[axis], ...mountStress(be), source: null }
      }
      if (!Object.hasOwn(CBC_DEFAULT_IMPACTS, path)) return null
      const impact = impactOf(path)
      const none: readonly string[] = []
      // AD-BC-SCREW：ねじ式の砲尾は、向いた面だけに軸の口がある
      if (path.endsWith('_screw_breech')) return { axis: directionAxis(facing), shaftFaces: [facing], impact, source: null, notes: none }
      const axis = alongAxis(facing, state.properties.axis_along_first === 'true')
      // AD-BC-DRILL：穴を開けているドリルは、材料の分が足される。生データの Network の AddedStress が、足したあとの値
      const saved = path === 'cannon_drill' ? (nbtNumber(nbtCompound(be, 'Network'), 'AddedStress') ?? 0) : 0
      return { axis, shaftFaces: FACES[axis], impact: saved > impact.value ? resolved(saved, 'blueprint') : impact, source: null, notes: none }
    },
  }
}

/** 範囲を回す・反転するとき（AD-BC-TRANSFORM）。90° か 270° 回すと axis_along_first が入れ替わる */
export function transformCbcState(state: BlockState, t: BlockTransform): BlockState {
  const next = transformVanillaState(state, t)
  const along = state.properties.axis_along_first
  if (along === undefined || t.quarterTurns % 2 === 0) return next
  return new BlockState(next.id, { ...next.properties, axis_along_first: along === 'true' ? 'false' : 'true' })
}

export const BIG_CANNONS_KINETICS = {
  namespace: CBC_NAMESPACE,
  async load(pack: CalcModpack | null, bp: Blueprint) {
    const { file } = await findServerConfig(pack, CBC_SERVER_CONFIG)
    return cbcKineticTable(bp, file && readCbcImpacts(file.text), file?.path ?? null)
  },
  transformState: transformCbcState,
}
