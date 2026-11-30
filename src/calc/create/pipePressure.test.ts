// 液体の管の圧力と、ポンプが送る量の分け方（docs/create-throughput.md の TP-PUMP-PRESSURE・TP-PUMP-FLOW。#315）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import type { Blueprint } from '../../domain/blueprint'
import type { Direction } from '../../domain/direction'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { faceKey, pipeFaces, PipePressure, pumpFront, transferPerTick, type PipeFace } from './pipePressure'

type Piece = readonly [string, Record<string, string>?, RawNbt?]

const W = { waterlogged: 'false' }
const pump = (facing: Direction): Piece => ['create:mechanical_pump', { facing, ...W }]
const WATER: Piece = ['minecraft:water', { level: '0' }]
const GLASS: Piece = ['create:glass_fluid_pipe', { axis: 'x', ...W }]
const TANK: Piece = ['create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window' }]
/** open の面だけつながった管 */
const pipe = (...open: Direction[]): Piece => {
  const props: Record<string, string> = { ...W }
  for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = String(open.includes(d as Direction))
  return ['create:fluid_pipe', props]
}

/** x = 0 から東へ pieces を並べる（null は空き） */
function row(pieces: readonly (Piece | null)[], size: Vec3 = [pieces.length, 1, 1]): Blueprint {
  const fx = blueprintFixture({ size })
  pieces.forEach((p, x) => {
    if (p) fx.place([x, 0, 0], p[0], p[1] ?? {}, p[2])
  })
  return fx.toBlueprint()
}

/** x ごとの回転数 */
const speeds = (map: Record<number, number | null>) => (p: Vec3) => (p[0] in map ? map[p[0]]! : null)
const at = (x: number) => (p: Vec3) => p[0] === x
const supplied = (perTick: number, reduced = false, shared = false, more: { split?: boolean; full?: boolean } = {}) => ({
  perTick,
  reduced,
  split: more.split ?? shared,
  shared,
  full: more.full ?? false,
})
/** 水 (0) → 東へ押すポンプ (1) の、吸う口 */
const PUMP_SOURCE: PipeFace = { pos: [1, 0, 0], dir: 'west' }

describe('ポンプの向きと管の口', () => {
  it('ポンプの押す向きは facing。生データの Reversed なら反対。向きがなければ null', () => {
    expect(pumpFront(state('create:mechanical_pump', { facing: 'east' }), null)).toBe('east')
    expect(pumpFront(state('create:mechanical_pump', { facing: 'east' }), nbt.compound({ Reversed: nbt.byte(1) }))).toBe('west')
    expect(pumpFront(state('create:mechanical_pump', {}), null)).toBeNull()
    expect(pumpFront(state('create:mechanical_pump', { facing: 'sideways' }), null)).toBeNull()
    expect(faceKey({ pos: [1, 2, 3], dir: 'up' })).toBe('1,2,3|up')
  })

  it('管のつながる面。バルブは閉じていてもつながる。管でなければ null', () => {
    expect(pipeFaces(state('create:fluid_pipe', { east: 'true', west: 'false', up: 'true' }))).toEqual(['up', 'east'])
    expect(pipeFaces(state('create:encased_fluid_pipe', { north: 'true' }))).toEqual(['north'])
    expect(pipeFaces(state('create:glass_fluid_pipe', { axis: 'z' }))).toEqual(['north', 'south'])
    expect(pipeFaces(state('create:fluid_valve', { facing: 'up', axis_along_first: 'false', enabled: 'false' }))).toEqual(['west', 'east'])
    expect(pipeFaces(state('create:fluid_valve', { facing: 'up', axis_along_first: 'true' }))).toEqual(['north', 'south'])
    expect(pipeFaces(state('create:fluid_valve', {}))).toEqual([])
    expect(pipeFaces(state('create:mechanical_pump', { facing: 'east' }))).toBeNull()
  })

  it('[TP-PUMP-FLOW] 1 tick に取り出す量：⌊max(1, 圧力 / 2)⌋。圧力 0 なら 0', () => {
    expect([256, 33, 3, 1, 0].map(transferPerTick)).toEqual([128, 16, 1, 1, 0])
  })
})

describe('[TP-PUMP-PRESSURE] 道の端（hasReachedValidEndpoint）', () => {
  /** 水 (0) → 東へ押すポンプ (1) → block (2)。行き先は block */
  const into = (block: Piece | null, rpm: number | null = 32) => new PipePressure(row([WATER, pump('east'), block]), speeds({ 1: rpm }), 16).supplyTo(PUMP_SOURCE, at(2))

  it('液体を出し入れするブロック（Create のタンク・ベイスン・ポータブル液体インターフェース・ほかの Mod のブロック）は行き先', () => {
    for (const id of ['create:fluid_tank', 'create:creative_fluid_tank', 'create:basin', 'create:portable_fluid_interface', 'create:spout', 'create:item_drain', 'othermod:tank']) {
      expect(into([id, {}]), id).toEqual(supplied(16))
    }
  })

  it('スパウトは下の面、ドレインは上の面で管を受けない。ホースプーリーは facing の右回りの面で受ける', () => {
    const vertical = (push: 'up' | 'down', id: string) => {
      const fx = blueprintFixture({ size: [1, 3, 1] })
      const [src, mid, dst] = push === 'up' ? [0, 1, 2] : [2, 1, 0]
      fx.place([0, src, 0], WATER[0], WATER[1]).place([0, mid, 0], 'create:mechanical_pump', { facing: push, ...W }).place([0, dst, 0], id)
      const pp = new PipePressure(fx.toBlueprint(), () => 32, 16)
      return pp.supplyTo({ pos: [0, mid, 0], dir: push === 'up' ? 'down' : 'up' }, (p) => p[1] === dst)
    }
    expect(vertical('up', 'create:spout')).toBeNull()
    expect(vertical('down', 'create:spout')).toEqual(supplied(16))
    expect(vertical('down', 'create:item_drain')).toBeNull()
    expect(vertical('up', 'create:item_drain')).toEqual(supplied(16))
    // ポンプの口は西の面。south の右回りは west
    expect(into(['create:hose_pulley', { facing: 'south', ...W }])).toEqual(supplied(16))
    expect(into(['create:hose_pulley', { facing: 'north', ...W }])).toBeNull()
    expect(into(['create:hose_pulley', {}])).toBeNull()
  })

  it('開いた口（空き・設計図の外・空気・液体・水浸しにできるブロック・軸の違うポンプ）は、液体を置くと受け取らなくなるので行き先にしない。ただのブロックは端でない', () => {
    for (const block of [null, ['minecraft:air'], ['minecraft:lava', { level: '0' }], ['minecraft:cauldron'], ['minecraft:oak_stairs', { waterlogged: 'false' }], pump('up'), ['minecraft:stone'], ['create:andesite_casing']] as (Piece | null)[]) {
      expect(into(block), block?.[0] ?? '空き').toBeNull()
    }
    expect(new PipePressure(row([WATER, pump('east')]), () => 32, 16).supplyTo(PUMP_SOURCE, at(2))).toBeNull()
  })

  it('回転数が分からなければ null。止まっていれば 0', () => {
    expect(into(TANK, null)).toBeNull()
    expect(into(TANK, 0)).toEqual(supplied(0))
    expect(new PipePressure(row([WATER, pump('east'), TANK]), speeds({ 1: 32 }), 16).transfer(PUMP_SOURCE)).toBe(16)
    expect(new PipePressure(row([WATER, pump('east'), TANK]), speeds({}), 16).transfer(PUMP_SOURCE)).toBeNull()
  })
})

describe('[TP-PUMP-PRESSURE] 圧力の分かれ方', () => {
  it('管の口の圧力：まっすぐなら |回転数|。分かれ目では、同じ距離の口の数 n で |回転数| / (n − 1)', () => {
    // ポンプ (1) は西へ押し、東 (2..) から吸う。管 (2) の東に水 (3)
    const straight = new PipePressure(row([TANK, pump('west'), GLASS, WATER]), speeds({ 1: -64 }), 16)
    expect(straight.sourcePressure({ pos: [2, 0, 0], dir: 'east' })).toEqual({ pressure: 64, pumps: [{ pos: [1, 0, 0], dir: 'east' }], reduced: false })
    // 上へも開いた管：口は西・東・上の3つなので 64 / 2
    const tee = new PipePressure(row([TANK, pump('west'), pipe('west', 'east', 'up'), WATER]), speeds({ 1: 64 }), 16)
    expect(tee.sourcePressure({ pos: [2, 0, 0], dir: 'east' })).toMatchObject({ pressure: 32, reduced: true })
    expect(tee.supplyTo({ pos: [2, 0, 0], dir: 'east' }, at(0))).toEqual(supplied(16, true))
    expect(new PipePressure(row([TANK, pump('west'), GLASS, WATER]), speeds({}), 16).sourcePressure({ pos: [2, 0, 0], dir: 'east' })).toBeNull()
    // 吸うポンプがない・止まっている・道の上にない口は 0
    expect(new PipePressure(row([TANK, GLASS, WATER]), () => 64, 16).sourcePressure({ pos: [1, 0, 0], dir: 'east' })).toEqual({ pressure: 0, pumps: [], reduced: false })
    expect(new PipePressure(row([TANK, pump('west'), GLASS, WATER]), () => 0, 16).supplyTo({ pos: [2, 0, 0], dir: 'east' }, at(0))).toEqual(supplied(0))
    expect(new PipePressure(row([TANK, pump('west'), pipe('west', 'east', 'up'), WATER]), () => 64, 16).sourcePressure({ pos: [2, 0, 0], dir: 'north' })).toEqual({ pressure: 0, pumps: [], reduced: false })
  })

  it('ポンプの口の圧力は、ポンプ自身の |回転数|（ほかのポンプの圧力は足さない）', () => {
    const pp = new PipePressure(row([WATER, pump('east'), pump('east'), TANK]), speeds({ 1: 16, 2: 64 }), 16)
    expect(pp.sourcePressure({ pos: [2, 0, 0], dir: 'west' })).toEqual({ pressure: 64, pumps: [{ pos: [2, 0, 0], dir: 'west' }], reduced: false })
    expect(pp.sourcePressure({ pos: [2, 0, 0], dir: 'east' })).toEqual({ pressure: 0, pumps: [], reduced: false })
  })

  it('管は range ブロックまでたどる。端の先の管は行き先にしない', () => {
    // ポンプ (1) から東へ管 3 本の先にタンク。range 3 なら届かない
    const bp = row([WATER, pump('east'), GLASS, GLASS, GLASS, TANK])
    expect(new PipePressure(bp, () => 32, 16).supplyTo(PUMP_SOURCE, at(5))).toEqual(supplied(16))
    expect(new PipePressure(bp, () => 32, 3).supplyTo(PUMP_SOURCE, at(5))).toBeNull()
    // 出どころの口から吸うポンプを探すのも range まで
    const far = row([TANK, pump('west'), GLASS, GLASS, GLASS, WATER])
    expect(new PipePressure(far, () => 32, 16).sourcePressure({ pos: [4, 0, 0], dir: 'east' })?.pressure).toBe(32)
    expect(new PipePressure(far, () => 32, 2).sourcePressure({ pos: [4, 0, 0], dir: 'east' })?.pressure).toBe(0)
  })

  it('輪になった管：同じ管に2つの道から来ても、口は1度だけ数える', () => {
    // ポンプ (1,0,0) は東へ押す。管が (2,0,0) で北と東に分かれ、(3,0,0)・(3,0,1) で輪になって (4,0,0) のタンクへ
    const fx = blueprintFixture({ size: [5, 1, 2] })
      .place([0, 0, 0], WATER[0], WATER[1])
      .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', ...W })
      .place([2, 0, 0], ...(pipe('west', 'east', 'south') as [string, Record<string, string>]))
      .place([3, 0, 0], ...(pipe('west', 'east', 'south') as [string, Record<string, string>]))
      .place([2, 0, 1], ...(pipe('north', 'east') as [string, Record<string, string>]))
      .place([3, 0, 1], ...(pipe('north', 'west') as [string, Record<string, string>]))
      .place([4, 0, 0], TANK[0], TANK[1])
    const pp = new PipePressure(fx.toBlueprint(), () => 32, 16)
    expect(pp.supplyTo(PUMP_SOURCE, at(4))).toEqual(supplied(16))
    expect(pp.supplyTo(PUMP_SOURCE, at(4))).toEqual(supplied(16))
    // 分かれて (2,0,1) で合わさり、その先 (3,0,1) へ続く：(3,0,1) へは2つの道から同じ向きで入る
    const place = (f: ReturnType<typeof blueprintFixture>, p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {})
    const diamond = blueprintFixture({ size: [5, 1, 2] })
    place(diamond, [0, 0, 0], pump('east'))
    place(diamond, [1, 0, 0], pipe('west', 'east', 'south'))
    place(diamond, [2, 0, 0], pipe('west', 'south'))
    place(diamond, [1, 0, 1], pipe('north', 'east'))
    place(diamond, [2, 0, 1], pipe('north', 'west', 'east'))
    place(diamond, [3, 0, 1], pipe('west', 'east'))
    place(diamond, [4, 0, 1], TANK)
    expect(new PipePressure(diamond.toBlueprint(), () => 32, 16).supplyTo({ pos: [0, 0, 0], dir: 'west' }, (p) => p[0] === 4)).toEqual(supplied(16))
  })
})

describe('[TP-PUMP-FLOW] 行き先と直列のポンプ', () => {
  it('行き先が2つ以上なら等しく分ける。こちらの口が2つなら2つ分', () => {
    // ポンプ (1) の先の管 (2) が東の行き先 (3) と上の行き先 (2,1,0) に分かれる
    const tee = (other: Piece) =>
      blueprintFixture({ size: [4, 2, 1] })
        .place([0, 0, 0], WATER[0], WATER[1])
        .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', ...W })
        .place([2, 0, 0], ...(pipe('west', 'east', 'up') as [string, Record<string, string>]))
        .place([3, 0, 0], TANK[0], TANK[1])
        .place([2, 1, 0], other[0], other[1] ?? {})
        .toBlueprint()
    // 上がベイスン（受け取り続けるとする）なら等しく分ける
    const pp = new PipePressure(tee(['create:basin']), () => 32, 16)
    expect(pp.supplyTo(PUMP_SOURCE, (p) => p[0] === 3)).toEqual(supplied(8, false, true))
    expect(pp.supplyTo(PUMP_SOURCE, (p) => p[0] >= 2)).toEqual(supplied(16, false, false))
  })

  it('押す側の端が向きの合うポンプなら、その先もたどる。止まったポンプの先はたどらない。逆向きのポンプは端でない', () => {
    const bp = row([WATER, pump('east'), pump('east'), TANK])
    expect(new PipePressure(bp, speeds({ 1: 32, 2: 64 }), 16).supplyTo(PUMP_SOURCE, at(3))).toEqual(supplied(16))
    expect(new PipePressure(bp, speeds({ 1: 32, 2: null }), 16).supplyTo(PUMP_SOURCE, at(3))).toEqual(supplied(16))
    expect(new PipePressure(bp, speeds({ 1: 32, 2: 0 }), 16).supplyTo(PUMP_SOURCE, at(3))).toBeNull()
    expect(new PipePressure(row([WATER, pump('east'), pump('west'), TANK]), () => 32, 16).supplyTo(PUMP_SOURCE, at(3))).toBeNull()
  })

  it('2台のポンプが同じ出どころから吸い、押す先の管が合わさって同じポンプへ続くなら、圧力は足し、その先は1度だけ数える', () => {
    // 水 (2,1,0) の下の管 (2,0,0) から、西のポンプ (1,0,0) と東のポンプ (3,0,0) が吸う。押す先の管は南の (2,0,1) で合わさり、
    // 南へ押すポンプ (2,0,2) を通ってタンク (2,0,3) へ
    const f = blueprintFixture({ size: [5, 2, 4] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {})
    place([2, 1, 0], WATER)
    place([2, 0, 0], pipe('west', 'east', 'up'))
    place([1, 0, 0], pump('west'))
    place([3, 0, 0], pump('east'))
    place([0, 0, 0], pipe('east', 'south'))
    place([4, 0, 0], pipe('west', 'south'))
    place([0, 0, 1], pipe('north', 'east'))
    place([1, 0, 1], pipe('west', 'east'))
    place([2, 0, 1], pipe('west', 'east', 'south'))
    place([3, 0, 1], pipe('west', 'east'))
    place([4, 0, 1], pipe('north', 'west'))
    place([2, 0, 2], pump('south'))
    place([2, 0, 3], TANK)
    const pp = new PipePressure(f.toBlueprint(), () => 32, 16)
    const source: PipeFace = { pos: [2, 0, 0], dir: 'up' }
    expect(pp.sourcePressure(source)).toMatchObject({ pressure: 64, reduced: false })
    expect(pp.supplyTo(source, (p) => p[2] === 3)).toEqual(supplied(32))
  })

  it('出どころの口ごとの量を足す。口がない・どれかが分からなければ null', () => {
    // 水 (0,0,0)・(0,0,2) から、東へ押すポンプ (1,0,0)・(1,0,2) が、管で合わさってタンク (3,0,1) へ
    const f = blueprintFixture({ size: [4, 1, 3] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {})
    place([0, 0, 0], WATER)
    place([0, 0, 2], WATER)
    place([1, 0, 0], pump('east'))
    place([1, 0, 2], pump('east'))
    place([2, 0, 0], pipe('west', 'south'))
    place([2, 0, 2], pipe('west', 'north'))
    place([2, 0, 1], pipe('north', 'south', 'east'))
    place([3, 0, 1], TANK)
    const both: PipeFace[] = [PUMP_SOURCE, { pos: [1, 0, 2], dir: 'west' }]
    expect(new PipePressure(f.toBlueprint(), speeds({ 1: 32 }), 16).supplyFrom(both, (p) => p[0] === 3)).toEqual(supplied(32))
    expect(new PipePressure(f.toBlueprint(), () => 32, 16).supplyFrom([], at(3))).toBeNull()
    expect(new PipePressure(f.toBlueprint(), (p) => (p[2] === 0 ? 32 : null), 16).supplyFrom(both, at(3))).toBeNull()
  })
})

describe('満杯になる行き先の分を回す（TP-PUMP-SHARE。#322）', () => {
  /**
   * 水 (0,0,0) → 東へ押すポンプ (1,0,0) → 分かれる管 (2,0,0) → 東のベイスン (3,0,0)（こちらの行き先）。
   * 管の上 (2,1,0) に other、その上 (2,2,0) に上へ押すポンプ（outlet のとき）、その上 (2,3,0) にクリエイティブの液体タンク
   */
  const rig = (other: Piece, outlet = true) => {
    const f = blueprintFixture({ size: [4, 4, 1] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {}, piece[2])
    place([0, 0, 0], WATER)
    place([1, 0, 0], pump('east'))
    place([2, 0, 0], pipe('west', 'east', 'up'))
    place([3, 0, 0], ['create:basin'])
    place([2, 1, 0], other)
    if (outlet) {
      place([2, 2, 0], pump('up'))
      place([2, 3, 0], ['create:creative_fluid_tank', TANK[1]])
    }
    return f.toBlueprint()
  }
  const ours = (p: Vec3) => p[0] === 3
  /** 東へ押すポンプは 64 RPM（32 mB/tick）、タンクから抜くポンプは top RPM */
  const speedOf = (top: number | null) => (p: Vec3) => (p[1] === 2 ? top : 64)

  it('[TP-PUMP-SHARE] タンクは抜かれる分だけ受け取り、残りはほかの行き先へ回る。抜かれなければ全部が回る', () => {
    // 16 RPM で抜くと 8 mB/tick。32 を 16 ずつ分け、タンクは 8 だけ受け取り、残り 24 がベイスンへ
    expect(new PipePressure(rig(TANK), speedOf(16), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(24, false, false, { split: true, full: true }))
    // 抜くポンプが止まっていれば、32 全部
    expect(new PipePressure(rig(TANK), speedOf(0), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(32, false, false, { split: true, full: true }))
    expect(new PipePressure(rig(TANK, false), speedOf(16), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(32, false, false, { split: true, full: true }))
    // 速く抜けば、等しく分けた 16
    expect(new PipePressure(rig(TANK), speedOf(256), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(16, false, false, { split: true }))
  })

  it('[TP-PUMP-SHARE] クリエイティブの液体タンクは全部受け取る。抜くポンプの回転数が分からなければ、受け取り続けるとする（仮定）', () => {
    expect(new PipePressure(rig(['create:creative_fluid_tank', TANK[1]], false), speedOf(16), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(
      supplied(16, false, false, { split: true }),
    )
    expect(new PipePressure(rig(TANK), speedOf(null), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(16, false, true))
    // アイテムドレインも抜かれる分だけ受け取る
    expect(new PipePressure(rig(['create:item_drain'], false), speedOf(16), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(
      supplied(32, false, false, { split: true, full: true }),
    )
  })

  it('[TP-PUMP-SHARE] 液体タンクの組（Controller が同じ・隣り合う）は1つの行き先。抜く先が設計図の外なら、受け取り続けるとする（仮定）', () => {
    // 管の上 (2,1,0) と東 (3,1,0) の2つのタンクが1つの組。組は東のポンプ (3,2,0) から抜かれる
    const controller = nbt.compound({ Controller: nbt.intArray([2, 1, 0]) })
    const f = blueprintFixture({ size: [4, 3, 1] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {}, piece[2])
    place([0, 0, 0], WATER)
    place([1, 0, 0], pump('east'))
    place([2, 0, 0], pipe('west', 'east', 'up'))
    place([3, 0, 0], ['create:basin'])
    place([2, 1, 0], [TANK[0], TANK[1], controller])
    place([3, 1, 0], [TANK[0], TANK[1], controller])
    place([3, 2, 0], pump('up'))
    // 抜くポンプの先は設計図の外なので、ポンプが抜く 8 mB/tick を受け取り続けるとする。残り 24 がベイスンへ
    expect(new PipePressure(f.toBlueprint(), speedOf(16), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(24, false, true, { full: true }))
    // 抜くポンプが止まっていれば、組は満杯になる
    expect(new PipePressure(f.toBlueprint(), speedOf(0), 16).supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(32, false, false, { split: true, full: true }))
  })

  it('[TP-PUMP-SHARE] 出どころの口が2つあれば、前の口が入れた分を引いて、満杯になる行き先を決める', () => {
    // 水 (0,0,0)・(0,0,2) から東へ押すポンプ (1,0,0)・(1,0,2)。管で合わさって分かれる管 (3,0,1) へ。東 (4,0,1) にベイスン、
    // 上 (3,1,1) にタンク、その上 (3,2,1) に上へ押すポンプ、その上 (3,3,1) にクリエイティブの液体タンク
    const f = blueprintFixture({ size: [5, 4, 3] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {}, piece[2])
    place([0, 0, 0], WATER)
    place([0, 0, 2], WATER)
    place([1, 0, 0], pump('east'))
    place([1, 0, 2], pump('east'))
    place([2, 0, 0], pipe('west', 'south'))
    place([2, 0, 2], pipe('west', 'north'))
    place([2, 0, 1], pipe('north', 'south', 'east'))
    place([3, 0, 1], pipe('west', 'east', 'up'))
    place([4, 0, 1], ['create:basin'])
    place([3, 1, 1], TANK)
    place([3, 2, 1], pump('up'))
    place([3, 3, 1], ['create:creative_fluid_tank', TANK[1]])
    const both: PipeFace[] = [PUMP_SOURCE, { pos: [1, 0, 2], dir: 'west' }]
    // 1つ目の口：タンク 8・ベイスン 24。2つ目の口：タンクは残り 0 なので、ベイスン 32
    const pp = new PipePressure(f.toBlueprint(), (p) => (p[1] === 2 ? 16 : 64), 16)
    expect(pp.supplyFrom(both, (p) => p[0] === 4)).toEqual(supplied(56, false, false, { split: true, full: true }))
  })

  it('[TP-PUMP-SHARE][TP-SMART-FLUID-PIPE] 液体を通さないスマートな液体の管の先の行き先とは分けない', () => {
    // 管の上 (2,1,0) に縦のスマートな液体の管、その上 (2,2,0) にベイスン
    const f = blueprintFixture({ size: [4, 3, 1] })
    const place = (p: Vec3, piece: Piece) => f.place(p, piece[0], piece[1] ?? {}, piece[2])
    place([0, 0, 0], WATER)
    place([1, 0, 0], pump('east'))
    place([2, 0, 0], pipe('west', 'east', 'up'))
    place([3, 0, 0], ['create:basin'])
    place([2, 1, 0], ['create:smart_fluid_pipe', { face: 'wall', facing: 'north', ...W }])
    place([2, 2, 0], ['create:basin'])
    const pp = new PipePressure(f.toBlueprint(), () => 64, 16)
    expect(pp.supplyFrom([PUMP_SOURCE], ours, () => false)).toEqual(supplied(32))
    expect(pp.supplyFrom([PUMP_SOURCE], ours)).toEqual(supplied(16, false, true))
    // 行き先にこちらのブロックがなければ null
    expect(pp.supplyFrom([PUMP_SOURCE], (p) => p[0] === 9)).toBeNull()
  })
})
