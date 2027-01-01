// 回転・反転したあとの生データの中の位置（TF-NBT-…）を、ゲームと比べるための書き出し（docs/create-verification.md「回した生データをゲームと比べる」）。
// 同じ設計図を、ゲームに回させて印刷したもの（A）と、アプリで回してから印刷したもの（B）を比べる。
// 環境変数 MINECIRCUIT_CANNON_OUT を渡したときだけ、版ごとのフォルダに .nbt と cases.json を書き出す。比べるのは scripts/gameCheck/cannon.mjs。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { planBeltConnection } from '../../src/calc/create/createBeltConnector'
import { createExportState } from '../../src/calc/create/createStressPlugin'
import { transformCreateBlockEntity, transformCreateState } from '../../src/calc/create/createTransform'
import { BlockState } from '../../src/domain/blockState'
import type { Blueprint } from '../../src/domain/blueprint'
import type { BlockTransform, MirrorAxis, QuarterTurns } from '../../src/domain/blockTransform'
import { transformVector } from '../../src/domain/blockTransform'
import { nbt, type NbtTag } from '../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { replaceCells } from '../../src/edit/editCommand'
import { EditHistory } from '../../src/edit/editHistory'
import { transformRegion } from '../../src/edit/regionTransform'
import { transformVanillaState } from '../../src/edit/stateTransform'
import { replaceForExport } from '../../src/io/writers/replaceForExport'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { motor, W } from '../fixtures/create/rigHelpers'
import { CATALOGS, FORGE_1_20_1 } from './createBlockCatalog'

const OUT = process.env.MINECIRCUIT_CANNON_OUT ?? ''
const VERSIONS = [
  { name: 'create-0.5.1-fabric', dataVersion: 2975, modern: false },
  { name: FORGE_1_20_1.name, dataVersion: 3465, modern: false },
  { name: 'create-6.0.10', dataVersion: 3955, modern: true },
] as const

/** 設計図を保存したときの、ワールドの中の位置。生データのワールド座標は、置いた所と合わない */
const SAVED_AT: Vec3 = [1000, 64, -2000]
const SIZE: Vec3 = [24, 5, 14]

/** 1つのブロックで比べる項目。world はワールド座標の項目 */
interface Watched {
  readonly pos: Vec3
  readonly id: string
  readonly fields: readonly { readonly path: string; readonly world?: true }[]
}

function source({ name, modern, dataVersion }: (typeof VERSIONS)[number]): { bp: Blueprint; watched: Watched[] } {
  /** クラフターの ConnectedInput は、1.21.1 でも {X, Y, Z} で書く */
  const xyz = (v: Vec3) => nbt.compound({ X: nbt.int(v[0]), Y: nbt.int(v[1]), Z: nbt.int(v[2]) })
  const rel = (v: Vec3): NbtTag => (modern ? nbt.intArray(v) : xyz(v))
  const world = (v: Vec3): NbtTag => rel(addVec3(SAVED_AT, v))
  const watched: Watched[] = []
  const watch = (pos: Vec3, id: string, relative: readonly string[], absolute: readonly string[] = []): void =>
    void watched.push({ pos, id, fields: [...relative.map((path) => ({ path })), ...absolute.map((path) => ({ path, world: true as const }))] })
  const fx = blueprintFixture({ size: SIZE, dataVersion })

  // 機械アーム。3 つのデポを、どの向きにも対称でない所に置く
  const point = (v: Vec3, mode: string) => nbt.compound({ Type: nbt.string('create:depot'), Pos: rel(v), Mode: nbt.string(mode) })
  const arm: Vec3 = [2, 1, 2]
  const depots: readonly (readonly [Vec3, string])[] = [[[2, 0, 0], 'TAKE'], [[-1, 0, 2], 'DEPOSIT'], [[1, 0, -2], 'DEPOSIT']]
  fx.place(arm, 'create:mechanical_arm', { ceiling: 'false', ...W }, nbt.compound({ id: nbt.string('create:mechanical_arm'), InteractionPoints: nbt.list('compound', depots.map(([v, m]) => point(v, m))) }))
  for (const [v] of depots) fx.place(addVec3(arm, v), 'create:depot', W)
  watch(arm, 'create:mechanical_arm', ['InteractionPoints'])

  // 入力をつないだ 2×2 のクラフター
  const crafter = (pos: Vec3, controller: boolean, data: readonly Vec3[]): void => {
    fx.place(pos, 'create:mechanical_crafter', { facing: 'north', pointing: 'down', ...W }, nbt.compound({ id: nbt.string('create:mechanical_crafter'), ConnectedInput: nbt.compound({ Controller: nbt.byte(controller ? 1 : 0), Data: nbt.list('compound', data.map(xyz)) }) }))
    watch(pos, 'create:mechanical_crafter', ['ConnectedInput'])
  }
  crafter([7, 1, 2], true, [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]])
  crafter([8, 1, 2], false, [[-1, 0, 0]])
  crafter([7, 2, 2], false, [[0, -1, 0]])
  crafter([8, 2, 2], false, [[-1, -1, 0]])

  // ディスプレイリンクと、斜めに離れた表示板
  fx.place([11, 0, 2], 'minecraft:stone').place([11, 1, 2], 'create:display_link', { facing: 'up', powered: 'false', ...W }, nbt.compound({ id: nbt.string('create:display_link'), TargetOffset: rel([2, 0, 1]), TargetLine: nbt.int(0) }))
  fx.place([13, 1, 3], 'create:display_board', { facing: 'north', up: 'false', down: 'false', ...W })
  watch([11, 1, 2], 'create:display_link', ['TargetOffset'])

  // 流体タンク 2×2×2 と、長さ 3 の金庫。まとめ役でないブロックは、まとめ役のワールド座標を持つ
  const tank: Vec3 = [18, 1, 8]
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const pos = addVec3(tank, [x, y, z])
    const main = x + y + z === 0
    const shape = `window_${z === 0 ? 'n' : 's'}${x === 0 ? 'w' : 'e'}`
    fx.place(pos, 'create:fluid_tank', { bottom: String(y === 0), top: String(y === 1), shape, light_level: '0' }, nbt.compound({
      id: nbt.string('create:fluid_tank'),
      LastKnownPos: world(pos),
      ...(main ? { Window: nbt.byte(1), Size: nbt.int(2), Height: nbt.int(2) } : { Controller: world(tank) }),
    }))
    watch(pos, 'create:fluid_tank', ['Size', 'Height'], ['Controller'])
  }
  const vault: Vec3 = [1, 1, 9]
  for (const x of [0, 1, 2]) {
    const pos = addVec3(vault, [x, 0, 0])
    fx.place(pos, 'create:item_vault', { axis: 'x', large: 'false' }, nbt.compound({
      id: nbt.string('create:item_vault'),
      LastKnownPos: world(pos),
      ...(x === 0 ? { Size: nbt.int(1), Length: nbt.int(3) } : { Controller: world(vault) }),
    }))
    watch(pos, 'create:item_vault', ['Size', 'Length'], ['Controller'])
  }

  // 蒸気エンジン。キャノンは powered_shaft を置かない（アイテムがない）。ふつうのシャフトなら、エンジンが powered_shaft に変える
  fx.place([15, 1, 9], 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }, nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1) }))
    .place([15, 1, 10], 'create:steam_engine', { face: 'wall', facing: 'south', ...W })
    .place([15, 1, 12], 'create:shaft', { axis: 'x', ...W })
  watch([15, 1, 12], 'create:shaft', ['EnginePos', 'id'])
  // 保存された powered_shaft は、アプリの書き出しがふつうの軸に替える。印刷すると、エンジンが元に戻す
  fx.place([6, 1, 9], 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }, nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1) }))
    .place([6, 1, 10], 'create:steam_engine', { face: 'wall', facing: 'south', ...W })
    .place([6, 1, 12], 'create:powered_shaft', { axis: 'x', ...W }, nbt.compound({ id: nbt.string('create:powered_shaft'), Direction: nbt.int(1), EnginePos: rel([0, 0, 2]), EnginePower: nbt.float(0) }))
  watch([6, 1, 12], 'create:powered_shaft', ['EnginePos', 'id'])

  // 回っている軸。Source は隣の動力のワールド座標
  const turning = (from: Vec3) => nbt.compound({ id: nbt.string('create:simple_kinetic'), Speed: nbt.float(64), Source: world(from) })
  fx.place([10, 1, 9], 'create:creative_motor', { facing: 'east' }, motor(64)).place([11, 1, 9], 'create:shaft', { axis: 'x', ...W }, turning([10, 1, 9])).place([12, 1, 9], 'create:cogwheel', { axis: 'x', ...W }, turning([11, 1, 9]))
  watch([11, 1, 9], 'create:shaft', ['Speed'], ['Source'])
  watch([12, 1, 9], 'create:cogwheel', ['Speed'], ['Source'])

  // ベルト。水平・上り・横倒し。アプリの「ベルトをつなぐ」で敷く
  const belts: readonly (readonly [Vec3, Vec3, string])[] = [[[2, 1, 6], [5, 1, 6], 'z'], [[8, 1, 6], [10, 3, 6], 'z'], [[13, 1, 6], [15, 1, 6], 'y']]
  for (const [a, b, axis] of belts) fx.place(a, 'create:shaft', { axis, ...W }).place(b, 'create:shaft', { axis, ...W })
  // その版のブロックが持たない状態の項目を除く（機械アームの waterlogged は 0.5.1 に、流体タンクの light_level は 6.0 にない）
  const known = [...CATALOGS, FORGE_1_20_1].find((c) => c.name === name)!.blocks
  const exact = blueprintFixture({ size: SIZE, dataVersion })
  const all = fx.toBlueprint()
  for (let y = 0; y < SIZE[1]; y++) {
    all.forEachInLayer(y, (pos, s) => {
      const props = known[s.id.toString()]?.properties
      const kept = Object.fromEntries(Object.entries(s.properties).filter(([k]) => !props || k in props))
      exact.place([...pos], new BlockState(s.id, kept), {}, all.blockEntityAt(pos) ?? undefined)
    })
  }
  const bp = exact.toBlueprint()
  const history = new EditHistory(bp)
  for (const [a, b] of belts) {
    const plan = planBeltConnection(bp, a, b)
    if (plan === null || typeof plan === 'string') throw new Error(`ベルトをつなげない：${plan}`)
    history.apply(replaceCells(bp, plan.segments, 'ベルトをつなぐ')!)
    for (const s of plan.segments) watch(s.pos, 'create:belt', ['Length', 'Index', 'IsController'], ['Controller'])
  }
  return { bp, watched }
}

const ROTATIONS = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'] as const
const MIRRORS: readonly (readonly [MirrorAxis, string])[] = [['none', 'NONE'], ['x', 'FRONT_BACK'], ['z', 'LEFT_RIGHT']]

const written = (bp: Blueprint) => new NbtBlueprintWriter().write(replaceForExport(bp, createExportState).blueprint)

const cellsOf = (bp: Blueprint): { pos: Vec3; state: string }[] => {
  const out: { pos: Vec3; state: string }[] = []
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (pos, state) => void out.push({ pos: [...pos], state: state.key }))
  return out
}

describe('回した生データの書き出し', () => {
  for (const v of VERSIONS) {
    it(`${v.name}：アプリで回すと、比べるブロックは回した先にある`, async () => {
      const cases: object[] = []
      const dir = join(OUT, v.name)
      if (OUT) {
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, 'source.nbt'), await written(source(v).bp))
      }
      for (const [mirror, mirrorName] of MIRRORS) {
        for (const [q, rotation] of ROTATIONS.entries()) {
          const { bp, watched } = source(v)
          const t: BlockTransform = { translate: [0, 0, 0], quarterTurns: q as QuarterTurns, mirror, pivot: [0, 0, 0] }
          const r = transformRegion(bp, { min: [0, 0, 0], max: [SIZE[0] - 1, SIZE[1] - 1, SIZE[2] - 1] }, t, {
            overwrite: false,
            states: (s, tr) => transformCreateState(s, tr) ?? transformVanillaState(s, tr),
            blockEntity: transformCreateBlockEntity,
          })
          if (!r.ok) throw new Error(r.reason)
          new EditHistory(bp).apply(r.command)
          const shift = r.command.relocation!.shift
          const moved = watched.map((w) => ({ ...w, from: w.pos, pos: addVec3(transformVector(t, w.pos), shift) }))
          for (const w of moved) expect(bp.get(w.pos)?.id.toString()).toBe(w.id)
          const file = `case-${cases.length}.nbt`
          if (OUT) writeFileSync(join(dir, file), await written(bp))
          cases.push({ file, rotation, mirror: mirrorName, shift, size: bp.size, cells: cellsOf(bp), watched: moved })
        }
      }
      expect(cases).toHaveLength(12)
      if (OUT) writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
    })
  }
})
