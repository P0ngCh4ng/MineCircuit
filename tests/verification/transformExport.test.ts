// 回転・反転したあとのブロック状態を、ゲームの StructureTemplate と比べるための書き出し（docs/create-verification.md「回転・反転をゲームと比べる」）。
// 環境変数 MINECIRCUIT_TRANSFORMS_OUT を渡したときだけ、版ごとのフォルダに transform.nbt と transform.json を書き出す。状態が多いと、transform-2.nbt … に分ける。
// 比べるのは scripts/gameCheck/transform.mjs。
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
import { transformHolds, type Held } from '../fixtures/create/transformHolds'
import { ADDON_FILES, loadAddonCatalog } from './addonCoverage'
import { CATALOGS, FORGE_1_20_1, stateCombinations, type Catalog } from './createBlockCatalog'

const OUT = process.env.MINECIRCUIT_TRANSFORMS_OUT ?? ''

/** ゲームの名前。反転は、x の向きを逆にするのが FRONT_BACK、z が LEFT_RIGHT */
const ROTATIONS = ['NONE', 'CLOCKWISE_90', 'CLOCKWISE_180', 'COUNTERCLOCKWISE_90'] as const
const MIRRORS: readonly (readonly [MirrorAxis, string])[] = [
  ['none', 'NONE'],
  ['x', 'FRONT_BACK'],
  ['z', 'LEFT_RIGHT'],
]

/** 1つの置き方に割り当てる場所（x・z の幅、高さ、確かめるブロックの下に空ける段の数） */
interface Room {
  readonly wide: number
  readonly high: number
  readonly below: number
}
/** ふつうの置き方。隣どうしが影響しないように空ける（粉砕ホイールは2つ先を見る。大きい水車はまわり1マスを使う）。上下は、2つ上と2つ下まで物を置く（扉の下の石、塀の上の松明） */
const ROOM: Room = { wide: 4, high: 5, below: 2 }
/** 広く使う置き方（ネザーゲート、大きな水車の輪、3×3 のタンク） */
const WIDE_ROOM: Room = { wide: 8, high: 8, below: 3 }
/** 並べる場所の、x・z の幅 */
const SIDE = 192

/** 生データなしで置くと、0.5.1 のサーバーが保存のときに落ちるブロック（LecternControllerBlockEntity.write が中のリモコンを見る） */
const CRASHES: ReadonlySet<string> = new Set(['create:lectern_controller'])

/** Create の一覧と、その版でいっしょに比べるアドオンの一覧（<名前>-addons） */
const SETS: readonly Pick<Catalog, 'name' | 'blocks'>[] = [...CATALOGS, FORGE_1_20_1].flatMap((c) => {
  const files = ADDON_FILES[c.name]!.files.map((f) => loadAddonCatalog(f))
  if (files.length === 0) return [c]
  return [c, { name: `${c.name}-addons`, blocks: Object.assign({}, ...files.map((f) => f.blocks)) as Catalog['blocks'] }]
})

/** アプリが範囲を回す・反転するときと同じ規則（アドオンの規則つき） */
const registry = createBuiltinRegistry()

const statesOf = (c: Pick<Catalog, 'name' | 'blocks'>): BlockState[] =>
  Object.entries(c.blocks).flatMap(([id, b]) => (CRASHES.has(id) || Object.keys(b.properties).length === 0 ? [] : stateCombinations(id, b)))

/**
 * 1つの状態の置き方。1つだけで置くと、まわりを見て別の状態に直るブロックがあるので、
 * 真下に石を置いたもの（レールなど）と、つながる相手を置いたもの（チェーンドライブなど）、上る先に石とレールを置いたもの（坂のレール）、
 * 扉の相手や塀のつながる先など、状態を残すまわりのブロックを置いたもの（held。transformHolds.ts）も作る
 */
interface Entry {
  readonly how: 'alone' | 'floor' | 'partners' | 'slope' | `held${number}`
  readonly state: BlockState
  readonly around: readonly Held[]
}
/** 添えた相手ごと調べる置き方だけを作るブロック。トンネルは、下にベルトがないとゲームで置けない（BeltTunnelBlock.canSurvive） */
const NEEDS_AROUND = /_tunnel$/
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
const entriesOf = (c: Pick<Catalog, 'name' | 'blocks'>, dataVersion: number): Entry[] =>
  statesOf(c).flatMap((state): Entry[] => {
    const mates = [...statePartners(state)].map(([d, s]) => ({ offset: directionVector(d), state: s }))
    const slope = slopeAround(state)
    return [
      ...(NEEDS_AROUND.test(state.id.path)
        ? []
        : [
            { how: 'alone' as const, state, around: [] },
            { how: 'floor' as const, state, around: [{ offset: [0, -1, 0] as Vec3, state: STONE }] },
          ]),
      ...(mates.length > 0 ? [{ how: 'partners' as const, state, around: mates }] : []),
      ...(slope.length > 0 ? [{ how: 'slope' as const, state, around: slope }] : []),
      ...transformHolds(state, dataVersion).map((around, i) => ({ how: `held${i}` as const, state, around })),
    ]
  })

const isWide = (e: Entry): boolean => e.around.some(({ offset: [x, y, z] }) => Math.max(Math.abs(x), Math.abs(z)) > 1 || y > 2 || y < -2)

/** 置き方ごとの、確かめるブロックの位置。ふつうの置き方を下から並べ、その上に、広く使うものを並べる */
function layOut(entries: readonly Entry[]): { readonly positions: Vec3[]; readonly height: number } {
  const positions: Vec3[] = entries.map(() => [0, 0, 0])
  let floor = 0
  for (const wide of [false, true]) {
    const room = wide ? WIDE_ROOM : ROOM
    const perSide = SIDE / room.wide
    const group = entries.flatMap((e, i) => (isWide(e) === wide ? [i] : []))
    group.forEach((entry, n) => {
      const margin = room.wide / 2 - 1
      positions[entry] = [
        (n % perSide) * room.wide + margin,
        floor + Math.floor(n / (perSide * perSide)) * room.high + room.below,
        (Math.floor(n / perSide) % perSide) * room.wide + margin,
      ]
    })
    floor += Math.ceil(group.length / (perSide * perSide)) * room.high
  }
  return { positions, height: floor }
}

/** 1回のサーバーの起動で比べる置き方の数の目安。これより多いと、サーバーのメモリ（3 GB）が足りなくなる */
const PER_SHEET = 30_000
/** 置き方を、起動ごとの組に分ける。回した先の状態が残るかを同じ組の中で見るので、1つのブロックの状態は分けない */
function sheetsOf(entries: readonly Entry[]): Entry[][] {
  const blocks = new Map<string, Entry[]>()
  for (const e of entries) {
    const id = e.state.id.toString()
    const list = blocks.get(id) ?? []
    list.push(e)
    blocks.set(id, list)
  }
  const sheets: Entry[][] = [[]]
  for (const block of blocks.values()) {
    if (sheets.at(-1)!.length > 0 && sheets.at(-1)!.length + block.length > PER_SHEET) sheets.push([])
    sheets.at(-1)!.push(...block)
  }
  return sheets
}

/** アプリが、置き方の中の確かめるブロックを回す・反転した結果。隣のブロックも一緒に動く */
const transformed = (e: Entry, t: BlockTransform): string =>
  registry.transformState(e.state, t, (d) => e.around.find((a) => a.offset.join() === directionVector(d).join())?.state ?? null).key

/** 置き方を並べたストラクチャー。数が多いので、テスト用の設計図を通さずに書く */
function structure(entries: readonly Entry[], positions: readonly Vec3[], size: Vec3, dataVersion: number) {
  const palette = new Map<string, { readonly index: number; readonly state: BlockState }>()
  const indexOf = (state: BlockState): number => {
    const known = palette.get(state.key) ?? { index: palette.size, state }
    palette.set(state.key, known)
    return known.index
  }
  const ints = (v: Vec3) => nbt.list('int', v.map((n) => nbt.int(n)))
  const blocks = entries.flatMap((e, i) =>
    [{ offset: [0, 0, 0] as Vec3, state: e.state } as Held, ...e.around].map((b) =>
      nbt.compound({ state: nbt.int(indexOf(b.state)), pos: ints(addVec3(positions[i]!, b.offset)), ...(b.nbt ? { nbt: b.nbt } : {}) }),
    ),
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
      const { dataVersion } = ADDON_FILES[c.name.replace('-addons', '')]!
      const dir = join(OUT, c.name)
      mkdirSync(dir, { recursive: true })
      // 前に書き出した組が残らないようにする
      for (const f of readdirSync(dir)) if (/^transform(-\d+)?\.(nbt|json)$/.test(f)) rmSync(join(dir, f))
      for (const [n, entries] of sheetsOf(entriesOf(c, dataVersion)).entries()) {
        const name = join(dir, n === 0 ? 'transform' : `transform-${n + 1}`)
        const { positions, height } = layOut(entries)
        const size: Vec3 = [SIDE, height, SIDE]
        writeFileSync(`${name}.nbt`, await serializeNbtFile({ name: '', root: structure(entries, positions, size, dataVersion) }))
        const cases = TRANSFORMS.map(({ rotation, mirror, transform }) => ({ rotation, mirror, expected: entries.map((e) => transformed(e, transform)) }))
        writeFileSync(`${name}.json`, JSON.stringify({ size, positions, how: entries.map((e) => e.how), states: entries.map((e) => e.state.key), cases }))
        expect(height).toBeLessThan(300)
      }
    }, 120_000)
  }
})
