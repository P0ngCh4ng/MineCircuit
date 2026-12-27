// 回転・反転したあとのブロック状態を、ゲームの StructureTemplate と比べるための書き出し（docs/create-verification.md「回転・反転をゲームと比べる」）。
// 環境変数 MINECIRCUIT_TRANSFORMS_OUT を渡したときだけ、版ごとのフォルダに transform.nbt と transform.json を書き出す。
// 比べるのは scripts/gameCheck/transform.mjs。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { transformCreateState } from '../../src/calc/create/createTransform'
import { BlockState } from '../../src/domain/blockState'
import type { BlockTransform, MirrorAxis, QuarterTurns } from '../../src/domain/blockTransform'
import { directionVector } from '../../src/domain/direction'
import { nbt } from '../../src/domain/nbt'
import { ResourceLocation } from '../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { serializeNbtFile } from '../../src/io/nbt/index'
import { statePartners } from '../fixtures/create/stateRigs'
import { CATALOGS, stateCombinations, type Catalog } from './createBlockCatalog'

const OUT = process.env.MINECIRCUIT_TRANSFORMS_OUT ?? ''

const DATA_VERSION: Readonly<Record<string, number>> = { 'create-0.5.1-fabric': 2975, 'create-6.0.10': 3955 }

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

const statesOf = (c: Catalog): BlockState[] =>
  Object.entries(c.blocks).flatMap(([id, b]) => (CRASHES.has(id) || Object.keys(b.properties).length === 0 ? [] : stateCombinations(id, b)))

/**
 * 1つの状態の置き方。1つだけで置くと、まわりを見て別の状態に直るブロックがあるので、
 * 真下に石を置いたもの（レールなど）と、つながる相手を置いたもの（チェーンドライブなど）も作る
 */
interface Entry {
  readonly how: 'alone' | 'floor' | 'partners'
  readonly state: BlockState
  readonly around: readonly { readonly offset: Vec3; readonly state: BlockState }[]
}
const STONE = new BlockState(ResourceLocation.parse('minecraft:stone'), {})
const entriesOf = (c: Catalog): Entry[] =>
  statesOf(c).flatMap((state): Entry[] => {
    const mates = [...statePartners(state)].map(([d, s]) => ({ offset: directionVector(d), state: s }))
    return [
      { how: 'alone', state, around: [] },
      { how: 'floor', state, around: [{ offset: [0, -1, 0], state: STONE }] },
      ...(mates.length > 0 ? [{ how: 'partners' as const, state, around: mates }] : []),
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

  for (const c of CATALOGS) {
    it.skipIf(!OUT)(`書き出し：${c.name}`, async () => {
      const entries = entriesOf(c)
      const height = Math.ceil(entries.length / PER_LAYER) * GAP
      const dir = join(OUT, c.name)
      mkdirSync(dir, { recursive: true })
      const size: Vec3 = [PER_SIDE * GAP, height, PER_SIDE * GAP]
      writeFileSync(join(dir, 'transform.nbt'), await serializeNbtFile({ name: '', root: structure(entries, size, DATA_VERSION[c.name]!) }))
      const cases = TRANSFORMS.map(({ rotation, mirror, transform }) => ({ rotation, mirror, expected: entries.map((e) => (transformCreateState(e.state, transform) ?? e.state).key) }))
      writeFileSync(
        join(dir, 'transform.json'),
        JSON.stringify({ size, positions: entries.map((_, i) => posOf(i)), how: entries.map((e) => e.how), states: entries.map((e) => e.state.key), cases }),
      )
      expect(height).toBeLessThan(300)
    }, 120_000)
  }
})
