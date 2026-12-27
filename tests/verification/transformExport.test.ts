// 回転・反転したあとのブロック状態を、ゲームの StructureTemplate と比べるための書き出し（docs/create-verification.md「回転・反転をゲームと比べる」）。
// 環境変数 MINECIRCUIT_TRANSFORMS_OUT を渡したときだけ、版ごとのフォルダに transform.nbt と transform.json を書き出す。
// 比べるのは scripts/gameCheck/transform.mjs。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import { BlockState } from '../../src/domain/blockState'
import type { BlockTransform, MirrorAxis, QuarterTurns } from '../../src/domain/blockTransform'
import { directionVector, type Direction } from '../../src/domain/direction'
import { nbt } from '../../src/domain/nbt'
import { ResourceLocation } from '../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { serializeNbtFile } from '../../src/io/nbt/index'
import { statePartners } from '../fixtures/create/stateRigs'
import { ADDON_FILES } from './addonCoverage'
import { CATALOGS, stateCombinations, type Catalog } from './createBlockCatalog'

const OUT = process.env.MINECIRCUIT_TRANSFORMS_OUT ?? ''

/** ゲームの名前。反転は、x の向きを逆にするのが FRONT_BACK、z が LEFT_RIGHT */
const ROTATIONS = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'] as const
const MIRRORS: readonly (readonly [MirrorAxis, string])[] = [
  ['none', 'NONE'],
  ['x', 'FRONT_BACK'],
  ['z', 'LEFT_RIGHT'],
]

/** 隣どうしが影響しないように空ける間隔（粉砕ホイールは2つ先を見る。大きい水車はまわり1マスを使う） */
const GAP = 4
const PER_SIDE = 24
const PER_LAYER = PER_SIDE * PER_SIDE

/** 生データなしで置くと、0.5.1 のサーバーが保存のときに落ちるブロック（LecternControllerBlockEntity.write が中のリモコンを見る） */
const CRASHES: ReadonlySet<string> = new Set(['create:lectern_controller'])

/** Create の一覧と、その版でいっしょに比べるアドオンの一覧（<名前>-addons） */
const SETS: readonly Pick<Catalog, 'name' | 'blocks'>[] = CATALOGS.flatMap((c) => {
  const files = ADDON_FILES[c.name]!.files.map((f) => JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'addons', `${f}.json`), 'utf8')) as Pick<Catalog, 'blocks'>)
  return [c, { name: `${c.name}-addons`, blocks: Object.assign({}, ...files.map((f) => f.blocks)) as Catalog['blocks'] }]
})

/** アプリが範囲を回す・反転するときと同じ規則（アドオンの規則つき） */
const registry = createBuiltinRegistry()

/** 1.21.1 の版で、見た目のファイルだけが残っていて、ブロックがないもの */
const UNREGISTERED: Readonly<Record<string, readonly string[]>> = { 'create-6.0.10-addons': ['createaddition:accumulator', 'createaddition:connector_old', 'createaddition:copper_wire_casing'] }

const statesOf = (c: Pick<Catalog, 'name' | 'blocks'>): BlockState[] =>
  Object.entries(c.blocks).flatMap(([id, b]) => (CRASHES.has(id) || UNREGISTERED[c.name]?.includes(id) || Object.keys(b.properties).length === 0 ? [] : stateCombinations(id, b)))

/**
 * 1つの状態の置き方。1つだけで置くと、まわりを見て別の状態に直るブロックがあるので、
 * 真下に石を置いたもの（レールなど）と、つながる相手を置いたもの（チェーンドライブなど）、上る先に石とレールを置いたもの（坂のレール）も作る
 */
interface Entry {
  readonly how: 'alone' | 'floor' | 'partners' | 'slope'
  readonly state: BlockState
  readonly around: readonly { readonly offset: Vec3; readonly state: BlockState }[]
}
const STONE = new BlockState(ResourceLocation.parse('minecraft:stone'), {})
/** 坂のレール（shape=ascending_<向き>）が残るまわり：真下と上る先の石、その上のまっすぐなレール。坂でなければ空 */
function slopeAround(state: BlockState): Entry['around'] {
  const toward = /^ascending_(north|south|east|west)$/.exec(state.properties.shape ?? '')?.[1] as Direction | undefined
  if (!toward) return []
  const offset = directionVector(toward)
  const upper = new BlockState(state.id, { ...state.properties, shape: offset[0] === 0 ? 'north_south' : 'east_west' })
  return [
    { offset: [0, -1, 0], state: STONE },
    { offset, state: STONE },
    { offset: addVec3(offset, [0, 1, 0]), state: upper },
  ]
}
const entriesOf = (c: Pick<Catalog, 'name' | 'blocks'>): Entry[] =>
  statesOf(c).flatMap((state): Entry[] => {
    const mates = [...statePartners(state)].map(([d, s]) => ({ offset: directionVector(d), state: s }))
    const slope = slopeAround(state)
    return [
      { how: 'alone', state, around: [] },
      { how: 'floor', state, around: [{ offset: [0, -1, 0], state: STONE }] },
      ...(mates.length > 0 ? [{ how: 'partners' as const, state, around: mates }] : []),
      ...(slope.length > 0 ? [{ how: 'slope' as const, state, around: slope }] : []),
    ]
  })

const posOf = (i: number): Vec3 => [(i % PER_SIDE) * GAP + 1, Math.floor(i / PER_LAYER) * GAP + 1, (Math.floor(i / PER_SIDE) % PER_SIDE) * GAP + 1]

/** 置き方を並べたストラクチャー。数が多いので、テスト用の設計図を通さずに書く */
function structure(entries: readonly Entry[], size: Vec3, dataVersion: number) {
  const palette = new Map<string, { readonly index: number; readonly state: BlockState }>()
  const indexOf = (state: BlockState): number => {
    const known = palette.get(state.key) ?? { index: palette.size, state }
    palette.set(state.key, known)
    return known.index
  }
  const ints = (v: Vec3) => nbt.list('int', v.map((n) => nbt.int(n)))
  const blocks = entries.flatMap((e, i) =>
    [{ offset: [0, 0, 0] as Vec3, state: e.state }, ...e.around].map((b) => nbt.compound({ state: nbt.int(indexOf(b.state)), pos: ints(addVec3(posOf(i), b.offset)) })),
  )
  return nbt.compound({
    DataVersion: nbt.int(dataVersion),
    size: ints(size),
    palette: nbt.list(
      'compound',
      [...palette.values()].map(({ state: s }) =>
        nbt.compound({ Name: nbt.string(s.id.toString()), Properties: nbt.compound(Object.entries(s.properties).map(([k, v]) => [k, nbt.string(v)] as const)) }),
      ),
    ),
    blocks: nbt.list('compound', blocks),
    entities: nbt.list('compound'),
  })
}

/** 何もしない（control）と、回転・反転の全部の組み合わせ */
const TRANSFORMS = MIRRORS.flatMap(([mirror, mirrorName]) =>
  ROTATIONS.map((rotation, q) => ({
    rotation,
    mirror: mirrorName,
    transform: { translate: [0, 0, 0], quarterTurns: q as QuarterTurns, mirror, pivot: [0, 0, 0] } satisfies BlockTransform,
  })),
)

describe('回転・反転の書き出し', () => {
  it('回転 4 通りと反転 3 通りの、すべての組み合わせを比べる', () => {
    expect(TRANSFORMS).toHaveLength(12)
    expect(TRANSFORMS[0]).toMatchObject({ rotation: 'NONE', mirror: 'NONE' })
  })

  for (const c of SETS) {
    it.skipIf(!OUT)(`書き出し：${c.name}`, async () => {
      const entries = entriesOf(c)
      const height = Math.ceil(entries.length / PER_LAYER) * GAP
      const dir = join(OUT, c.name)
      mkdirSync(dir, { recursive: true })
      const size: Vec3 = [PER_SIDE * GAP, height, PER_SIDE * GAP]
      writeFileSync(join(dir, 'transform.nbt'), await serializeNbtFile({ name: '', root: structure(entries, size, ADDON_FILES[c.name.replace('-addons', '')]!.dataVersion) }))
      const cases = TRANSFORMS.map(({ rotation, mirror, transform }) => ({ rotation, mirror, expected: entries.map((e) => (registry.transformState(e.state, transform)).key) }))
      writeFileSync(
        join(dir, 'transform.json'),
        JSON.stringify({ size, positions: entries.map((_, i) => posOf(i)), how: entries.map((e) => e.how), states: entries.map((e) => e.state.key), cases }),
      )
      expect(height).toBeLessThan(300)
    }, 120_000)
  }
})
