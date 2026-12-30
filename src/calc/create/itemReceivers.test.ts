import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { recipeTypeId } from './createRecipeTypes'
import { directBeltInput, hasItemStorage, isInventory, picksUpDropped } from './itemReceivers'
import { createVersionOf } from './createVersion'
import { BONE_MEAL } from './composter'

// 受け取るブロック（docs/create-throughput.md「受け取るブロック（#280）」）

let portCount = 0
const port = (pos: Vec3, item = 'minecraft:stone', rate = 1): VirtualPort => ({
  id: `p${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate },
  items: { item },
})

/** ソーで原木を切り、粉砕ホイールで砂利を砕くレシピ */
const BOOK: RecipeBook = {
  recipes: [
    { id: 'test:cut', type: recipeTypeId('cutting'), items: ['minecraft:oak_log'], tags: [], duration: 50, results: [{ item: 'minecraft:stripped_oak_log', count: 1, chance: 1 }] },
    { id: 'test:crush', type: recipeTypeId('crushing'), items: ['minecraft:gravel'], tags: [], duration: 100, results: [{ item: 'minecraft:flint', count: 1, chance: 1 }] },
  ],
  scriptsChangeRecipes: false,
  itemTags: {},
}

function trace(
  fx: BlueprintFixture,
  ports: VirtualPort[],
  speeds: Record<string, number> = {},
  recipes: RecipeBook | null = null,
): { result: ItemPathResult; log: string[] } {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, {
    bp: fx.toBlueprint(),
    recipes,
    log,
    rpmAt: (p) => speeds[p.join(',')] ?? null,
    bulkPressing: false,
  })
  return { result, log: log.list().map((a) => a.message) }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const rateOf = (r: ItemPathResult, pos: string, item = 'minecraft:stone') =>
  at(r, pos)?.arrivals.filter((a) => a.item === item).reduce((s, a) => s + a.rate, 0) ?? 0
const sinkOf = (r: ItemPathResult, pos: string, item = 'minecraft:stone') => at(r, pos)?.sinks.find((s) => s.item === item)?.rate ?? 0

/** 東へ進む水平のベルト（x = 0, 1、y = 1、z = 1）。回転数は −24（軸が X なので東） */
function eastBelt(fx: BlueprintFixture = blueprintFixture()): BlueprintFixture {
  return fx
    .place([0, 1, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start' })
    .place([1, 1, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end' })
}
const BELT_SPEEDS = { '0,1,1': -24, '1,1,1': -24 }

/** ベルトの端の先 (2,1,1) に state を置いてたどる */
function beltInto(id: string, props: Record<string, string> = {}, more: (fx: BlueprintFixture) => BlueprintFixture = (f) => f, speeds = {}) {
  return trace(more(eastBelt().place([2, 1, 1], id, props)), [port([0, 1, 1])], { ...BELT_SPEEDS, ...speeds })
}

describe('ベルトの端から渡す（#280）', () => {
  it('[TP-RECEIVE-BELT] ベルトの端の先が DirectBeltInput を持たない（チェスト・金庫）なら渡さず、端で止めて仮定に載せる', () => {
    for (const id of ['minecraft:chest', 'create:item_vault']) {
      const { result, log } = beltInto(id)
      expect(at(result, '2,1,1'), id).toBeUndefined()
      const message = `${id}（(2, 1, 1)）はベルトから物を受け取らないので、物はここで止まるか前に放り出される（放り出された物の行き先はたどらない）`
      expect(at(result, '1,1,1')?.notes).toContain(message)
      expect(log).toContain(message)
    }
  })

  it('[TP-RECEIVE-BELT] ベルトの端の先のホッパーは、放り出された物を吸い込む', () => {
    const { result, log } = beltInto('minecraft:hopper', { facing: 'down', enabled: 'true' })
    expect(sinkOf(result, '2,1,1')).toBe(1)
    expect(log).toEqual([])
  })

  it('[TP-RECEIVE-BELT] デポ・イジェクター・石臼・ベイスン・ソー・ドレインは、どの向きからでも受け取る', () => {
    for (const id of ['create:depot', 'create:weighted_ejector', 'create:millstone', 'create:basin', 'create:mechanical_saw', 'create:item_drain']) {
      expect(rateOf(beltInto(id, { facing: 'up' }).result, '2,1,1'), id).toBe(1)
    }
  })

  it('[TP-RECEIVE-BELT] ベルトへは、正面からぶつかる向きと止まっているベルトには渡さない。直角に進むベルトには渡す', () => {
    const belt = (facing: string) => ({ facing, slope: 'horizontal', part: 'start' })
    // 西へ進むベルト（軸が X、回転数 > 0）：正面からぶつかる
    const headOn = beltInto('create:belt', belt('east'), (f) => f, { '2,1,1': 24 })
    expect(rateOf(headOn.result, '2,1,1')).toBe(0)
    expect(at(headOn.result, '1,1,1')?.notes).toContain('create:belt（(2, 1, 1)）はこの向きからは受け取らないので、物はここで止まる')
    // 止まっているベルト
    expect(rateOf(beltInto('create:belt', belt('east'), (f) => f, { '2,1,1': 0 }).result, '2,1,1')).toBe(0)
    // 縦のベルト
    expect(rateOf(beltInto('create:belt', { ...belt('east'), slope: 'vertical' }, (f) => f, { '2,1,1': 24 }).result, '2,1,1')).toBe(0)
    // 南へ進むベルト（軸が Z、回転数 > 0）
    expect(rateOf(beltInto('create:belt', belt('south'), (f) => f, { '2,1,1': 24 }).result, '2,1,1')).toBe(1)
  })

  it('[TP-RECEIVE-BELT] ファンネル：上向きの入れるファンネルには入る。水平のファンネル（ベルトの方を向いたものも）・取り出すファンネル・ベルトのファンネルには入らない', () => {
    const behind = (f: BlueprintFixture) => f.place([2, 1, 2], 'create:depot').place([3, 1, 1], 'create:depot').place([2, 0, 1], 'create:depot')
    const funnel = (facing: string, extracting = 'false') => ({ facing, extracting, powered: 'false' })
    // 上向き：後ろ（下）のデポへ
    const up = beltInto('create:andesite_funnel', funnel('up'), behind)
    expect(rateOf(up.result, '2,1,1')).toBe(1)
    expect(up.log).toEqual([])
    for (const [id, props] of [
      ['create:brass_funnel', funnel('west')],
      ['create:brass_funnel', funnel('north')],
      ['create:brass_funnel', funnel('west', 'true')],
      ['create:andesite_belt_funnel', { facing: 'west', shape: 'retracted', powered: 'false' }],
    ] as const) {
      const r = beltInto(id, props, behind)
      expect(rateOf(r.result, '2,1,1'), `${id} ${JSON.stringify(props)}`).toBe(0)
      expect(at(r.result, '1,1,1')?.notes).toContain(`${id}（(2, 1, 1)）はこの向きからは受け取らないので、物はここで止まる`)
    }
  })

  it('[TP-RECEIVE-BELT] シュート：口が開いていれば横からも受け取って下へ。斜めのシュートと、真上に下向きのシュートがあるものは受け取らない', () => {
    const below = (f: BlueprintFixture) => f.place([2, 0, 1], 'create:depot')
    const open = beltInto('create:chute', { facing: 'down', shape: 'normal' }, below)
    expect(rateOf(open.result, '2,1,1')).toBe(1)
    expect(sinkOf(open.result, '2,0,1')).toBe(1)
    expect(rateOf(beltInto('create:smart_chute', {}, below).result, '2,1,1')).toBe(1)
    // 斜めでも、交わる形なら開いている
    expect(rateOf(beltInto('create:chute', { facing: 'north', shape: 'intersection' }, below).result, '2,1,1')).toBe(1)
    // 真上が斜めのシュートなら開いている
    const diagonalAbove = (f: BlueprintFixture) => below(f).place([2, 2, 1], 'create:chute', { facing: 'north', shape: 'normal' })
    expect(rateOf(beltInto('create:chute', { facing: 'down', shape: 'normal' }, diagonalAbove).result, '2,1,1')).toBe(1)
    // 閉じているもの
    for (const above of [
      (f: BlueprintFixture) => below(f).place([2, 2, 1], 'create:chute', { facing: 'down', shape: 'normal' }),
      (f: BlueprintFixture) => below(f).place([2, 2, 1], 'create:smart_chute'),
    ]) {
      expect(rateOf(beltInto('create:chute', { facing: 'down', shape: 'normal' }, above).result, '2,1,1')).toBe(0)
    }
    expect(rateOf(beltInto('create:chute', { facing: 'north', shape: 'normal' }, below).result, '2,1,1')).toBe(0)
  })

  it('[TP-RECEIVE-BELT] 粉砕ホイールの中心は、下向きなら受け取り、水平ならその向きに進んできた物だけを受け取る', () => {
    const wheels = (f: BlueprintFixture) => f.place([2, 1, 0], 'create:crushing_wheel', { axis: 'z' }).place([2, 1, 2], 'create:crushing_wheel', { axis: 'z' })
    expect(rateOf(beltInto('create:crushing_wheel_controller', { facing: 'down' }, wheels).result, '2,1,1')).toBe(1)
    expect(rateOf(beltInto('create:crushing_wheel_controller', {}, wheels).result, '2,1,1')).toBe(1)
    // 東向き：東へ進む物を受け取る（ベルトの上の粉砕は扱わないので、そこで止まる）
    expect(rateOf(beltInto('create:crushing_wheel_controller', { facing: 'east' }, wheels).result, '2,1,1')).toBe(1)
    expect(rateOf(beltInto('create:crushing_wheel_controller', { facing: 'west' }, wheels).result, '2,1,1')).toBe(0)
  })

  it('[TP-RECEIVE-BELT] アイテムドレインの出口も、ベルトの端と同じく、受け取るブロックにだけ渡す', () => {
    const fx = (id: string) => eastBelt().place([2, 1, 1], 'create:item_drain').place([3, 1, 1], id)
    expect(sinkOf(trace(fx('create:depot'), [port([0, 1, 1])], BELT_SPEEDS).result, '3,1,1')).toBe(1)
    const chest = trace(fx('minecraft:chest'), [port([0, 1, 1])], BELT_SPEEDS).result
    expect(at(chest, '3,1,1')).toBeUndefined()
    expect(at(chest, '2,1,1')?.notes.some((n) => n.startsWith('minecraft:chest（(3, 1, 1)）はベルトから物を受け取らない'))).toBe(true)
  })
})

describe('イジェクターが投げる（#280）', () => {
  const ejector = (target: string, props: Record<string, string> = {}) =>
    trace(
      blueprintFixture()
        .place([0, 0, 0], 'create:weighted_ejector', { facing: 'east' }, nbt.compound({ HorizontalDistance: nbt.int(2), VerticalDistance: nbt.int(0) }))
        .place([2, 0, 0], target, props),
      [port([0, 0, 0])],
      { '0,0,0': 32 },
    )

  it('[TP-RECEIVE-LAUNCH] DirectBeltInput を持つブロックと、落ちた物を拾うホッパーには入る。チェストの上には落ちて残る', () => {
    expect(sinkOf(ejector('create:depot').result, '2,0,0')).toBe(1)
    expect(sinkOf(ejector('minecraft:hopper', { facing: 'down', enabled: 'true' }).result, '2,0,0')).toBe(1)
    // ベルトへは、向きを問わずに入れる
    expect(rateOf(ejector('create:belt', { facing: 'north', slope: 'horizontal', part: 'start' }).result, '2,0,0')).toBe(1)
    const chest = ejector('minecraft:chest')
    expect(at(chest.result, '2,0,0')).toBeUndefined()
    expect(at(chest.result, '0,0,0')?.notes).toContain('minecraft:chest（(2, 0, 0)）はイジェクターから受け取らないので、物はその上に落ちて残る')
  })
})

describe('ソー・粉砕ホイールが出す（#280）', () => {
  /** 上向きのソー (0,0,0)（軸が Z、回転数 > 0 で +X へ出す）の東 (1,0,0) に id を置く */
  const saw = (id: string, props: Record<string, string> = {}, speeds: Record<string, number> = {}) =>
    trace(
      blueprintFixture()
        .place([0, 0, 0], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' })
        .place([1, 0, 0], id, props),
      [port([0, 0, 0], 'minecraft:oak_log')],
      { '0,0,0': 256, ...speeds },
      BOOK,
    )
  const CUT = 'minecraft:stripped_oak_log'

  it('[TP-RECEIVE-THROW] ソー：DirectBeltInput（デポ）か、落ちた物を拾うブロック（ホッパー）に入る。チェストには入らず、仮定に載せる', () => {
    expect(sinkOf(saw('create:depot').result, '1,0,0', CUT)).toBe(1)
    expect(sinkOf(saw('minecraft:hopper', { facing: 'down', enabled: 'true' }).result, '1,0,0', CUT)).toBe(1)
    const chest = saw('minecraft:chest')
    expect(at(chest.result, '1,0,0')).toBeUndefined()
    const message = 'minecraft:chest（(1, 0, 0)）は放り出された物を拾わないので、物はその上か手前に落ちる（落ちた物の行き先はたどらない）'
    expect(at(chest.result, '0,0,0')?.notes).toContain(message)
    expect(chest.log).toContain(message)
  })

  it('[TP-RECEIVE-THROW] ソー：受け取らない向きの DirectBeltInput（正面からぶつかるベルト）には出さない', () => {
    // 西へ進むベルト（軸が X、回転数 > 0）は、東へ出された物を受け取らない
    const { result } = saw('create:belt', { facing: 'east', slope: 'horizontal', part: 'start' }, { '1,0,0': 24 })
    expect(rateOf(result, '1,0,0', CUT)).toBe(0)
    expect(at(result, '0,0,0')?.notes).toContain('create:belt（(1, 0, 0)）はこの向きからは受け取らないので、物はここで止まる')
  })

  it('[TP-RECEIVE-THROW] 粉砕ホイール：真下のチェストには入らない。デポには入る', () => {
    const crush = (below: string) =>
      trace(
        blueprintFixture()
          .place([0, 1, 1], 'create:crushing_wheel', { axis: 'z' })
          .place([2, 1, 1], 'create:crushing_wheel', { axis: 'z' })
          .place([1, 1, 1], 'create:crushing_wheel_controller', { facing: 'down' })
          .place([1, 0, 1], below),
        [port([1, 1, 1], 'minecraft:gravel')],
        { '0,1,1': -64, '2,1,1': 64 },
        BOOK,
      )
    expect(sinkOf(crush('create:depot').result, '1,0,1', 'minecraft:flint')).toBe(1)
    expect(at(crush('minecraft:chest').result, '1,0,1')).toBeUndefined()
  })
})

describe('落ちた物を拾う（#280）', () => {
  it('[TP-RECEIVE-DROP] 空気の先に落ちた物は、拾うブロック（ホッパー・デポなど）にだけ入る。チェストの上には残る', () => {
    const fall = (id: string) => trace(eastBelt().place([2, 0, 1], id), [port([0, 1, 1])], BELT_SPEEDS)
    expect(sinkOf(fall('minecraft:hopper').result, '2,0,1')).toBe(1)
    const chest = fall('minecraft:chest')
    expect(at(chest.result, '2,0,1')).toBeUndefined()
    expect(at(chest.result, '1,1,1')?.notes).toContain('minecraft:chest（(2, 0, 1)）は落ちた物を拾わないので、物はその上に残る')
    expect(chest.log).toContain('出す先（(2, 1, 1)）が空気なので、物は下の (2, 0, 1) に落ちるとした')
  })

  it('[TP-RECEIVE-DROP][TP-BLOCK-FUNNEL-EXTRACT] 水平・下向きの取り出すファンネルは、真下が落ちた物を拾わなければ1個出したところで止まり、物は入れ物に溜まる', () => {
    for (const facing of ['east', 'down']) {
      const fx = blueprintFixture()
        .place([0, 2, 0], 'minecraft:barrel')
        .place(facing === 'east' ? [1, 2, 0] : [0, 1, 0], 'create:andesite_funnel', { facing, extracting: 'true', powered: 'false' })
        .place(facing === 'east' ? [1, 1, 0] : [0, 0, 0], 'minecraft:chest')
      const { result } = trace(fx, [port([0, 2, 0])])
      const funnel = facing === 'east' ? '1,2,0' : '0,1,0'
      expect(sinkOf(result, '0,2,0'), facing).toBe(1)
      expect(at(result, funnel)?.notes).toContain('真下の minecraft:chest は落ちた物を拾わないので、取り出すファンネルは1個出したところで止まる')
    }
  })
})

describe('面で受け取るブロック（#280）', () => {
  /** 樽 (0,0,0) の上の、上向きの取り出すファンネル (0,1,0) が、口の前 (0,2,0) に物を置く */
  const upward = (id: string, props: Record<string, string> = {}) =>
    trace(
      blueprintFixture()
        .place([0, 0, 0], 'minecraft:barrel')
        .place([0, 1, 0], 'create:andesite_funnel', { facing: 'up', extracting: 'true', powered: 'false' })
        .place([0, 2, 0], id, props),
      [port([0, 0, 0])],
    )

  it('[TP-BLOCK-CHUTE][TP-BLOCK-CRUSHING] シュートと粉砕ホイールは、下から置かれた物を受け取らない', () => {
    const chute = upward('create:chute', { facing: 'down' })
    expect(rateOf(chute.result, '0,2,0')).toBe(0)
    expect(chute.log).toContain('シュートは上からしか受け取らないので、物はここで止まる')
    const crusher = upward('create:crushing_wheel_controller', { facing: 'down' })
    expect(rateOf(crusher.result, '0,2,0')).toBe(0)
    expect(crusher.log).toContain('粉砕ホイールは上からしか受け取らないので、物はここで止まる')
  })

  it('[TP-BLOCK-FUNNEL-INSERT][TP-RECEIVE-DROP] 上から落ちてきた物は、水平のファンネルの口の前でないので受け取らない', () => {
    const { result, log } = trace(eastBelt().place([2, 0, 1], 'create:brass_funnel', { facing: 'west', extracting: 'false', powered: 'false' }), [port([0, 1, 1])], BELT_SPEEDS)
    expect(rateOf(result, '2,0,1')).toBe(0)
    expect(log).toContain('ファンネルは口の前からしか受け取らないので、物はここで止まる')
  })
})

describe('真鍮のトンネルの出口（#280）', () => {
  /** 東へ進むベルト（x = 0..2、z = 1）の真ん中 (1,1,1) に真鍮のトンネル。端の先 (3,0,1) にデポ */
  const tunnel = (more: (f: BlueprintFixture) => BlueprintFixture, end = 'create:depot') =>
    trace(
      more(
        blueprintFixture()
          .place([0, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start', casing: 'true' })
          .place([1, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'middle', casing: 'true' })
          .place([2, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end', casing: 'true' })
          .place([1, 1, 1], 'create:brass_tunnel')
          .place([3, 0, 1], end),
      ),
      [port([0, 0, 1])],
      { '0,0,1': -24, '1,0,1': -24, '2,0,1': -24 },
    )

  it('[TP-BRASS-TUNNEL-EXIT] 横の出口は、そこのブロックがベルトから受け取るときだけ。チェストには分けない', () => {
    const depot = tunnel((f) => f.place([1, 0, 0], 'create:depot')).result
    expect(sinkOf(depot, '1,0,0')).toBe(0.5)
    expect(sinkOf(depot, '3,0,1')).toBe(0.5)
    const chest = tunnel((f) => f.place([1, 0, 0], 'minecraft:chest')).result
    expect(at(chest, '1,0,0')).toBeUndefined()
    expect(sinkOf(chest, '3,0,1')).toBe(1)
  })

  it('[TP-BRASS-TUNNEL-EXIT] その向きの pulling のベルトのファンネルの下へは分けない', () => {
    const { result } = tunnel((f) =>
      f.place([1, 0, 0], 'create:depot').place([1, 1, 0], 'create:brass_belt_funnel', { facing: 'north', shape: 'pulling', powered: 'false' }),
    )
    expect(at(result, '1,0,0')).toBeUndefined()
    expect(sinkOf(result, '3,0,1')).toBe(1)
  })

  it('[TP-BRASS-TUNNEL-EXIT] 前の先が受け取らないブロックなら、面が固いとして前には分けず、仮定に載せる', () => {
    // トンネルを端の区間 (2,1,1) に置き、端の先 (3,0,1) をチェストにする。横 (2,0,0) にデポ
    const { result, log } = trace(
      blueprintFixture()
        .place([1, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start', casing: 'true' })
        .place([2, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end', casing: 'true' })
        .place([2, 1, 1], 'create:brass_tunnel')
        .place([3, 0, 1], 'minecraft:chest')
        .place([2, 0, 0], 'create:depot'),
      [port([1, 0, 1])],
      { '1,0,1': -24, '2,0,1': -24 },
    )
    expect(sinkOf(result, '2,0,0')).toBe(1)
    expect(at(result, '3,0,1')).toBeUndefined()
    expect(log).toContain('minecraft:chest はベルトから物を受け取らないので、面が固いとして、真鍮のトンネルはこの向きに物を出さないとした')
  })

  it('[TP-BRASS-TUNNEL-EXIT] 前の先が空気なら、放り出すので前にも分ける', () => {
    const { result } = trace(
      blueprintFixture()
        .place([1, 1, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start', casing: 'true' })
        .place([2, 1, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end', casing: 'true' })
        .place([2, 2, 1], 'create:brass_tunnel')
        .place([3, 0, 1], 'create:depot')
        .place([2, 1, 0], 'create:depot'),
      [port([1, 1, 1])],
      { '1,1,1': -24, '2,1,1': -24 },
    )
    expect(sinkOf(result, '2,1,0')).toBe(0.5)
    expect(sinkOf(result, '3,0,1')).toBe(0.5)
  })
})

describe('ブレイズバーナーと入れ物（#280）', () => {
  it('[TP-BLOCK-BLAZE-BURNER] ファンネル・シュート・ベルトからは燃料を受け取らない（入れ物を持たない）', () => {
    const funnel = trace(
      blueprintFixture()
        .place([0, 1, 0], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false' })
        .place([0, 0, 0], 'create:blaze_burner', { blaze: 'smouldering', facing: 'east' }),
      [port([0, 1, 0], 'minecraft:coal')],
    )
    expect(rateOf(funnel.result, '0,0,0', 'minecraft:coal')).toBe(0)
    expect(funnel.log).toContain('ブレイズバーナーは入れ物を持たず、燃料を入れられるのは機械アームとデプロイヤーだけなので、物を受け取らない')
    const chute = trace(
      blueprintFixture()
        .place([0, 1, 0], 'create:chute', { facing: 'down' })
        .place([0, 0, 0], 'create:blaze_burner', { blaze: 'smouldering', facing: 'east' }),
      [port([0, 1, 0], 'minecraft:coal')],
    )
    expect(rateOf(chute.result, '0,0,0', 'minecraft:coal')).toBe(0)
    // 物の入口から直接入れたときは燃やす（燃料になるかは仮定）
    const direct = trace(blueprintFixture().place([0, 0, 0], 'create:blaze_burner', { blaze: 'smouldering', facing: 'east' }), [port([0, 0, 0], 'minecraft:coal')])
    expect(rateOf(direct.result, '0,0,0', 'minecraft:coal')).toBe(1)
    expect(direct.log.some((m) => m.startsWith('minecraft:coal が燃料になるかと燃える時間は調べていないので'))).toBe(true)
  })

  it('[TP-BLOCK-INVENTORY] シュート・ファンネルの先が入れ物でない（石）なら、物を受け取らない', () => {
    const { result, log } = trace(
      blueprintFixture().place([0, 1, 0], 'create:chute', { facing: 'down' }).place([0, 0, 0], 'minecraft:stone'),
      [port([0, 1, 0])],
    )
    expect(at(result, '0,0,0')).toBeUndefined()
    expect(log).toContain('minecraft:stone は入れ物でないので、物を受け取らない')
  })

  it('isInventory：表のブロック・シュルカーボックス・ブロックエンティティのあるブロックは入れ物', () => {
    const s = (id: string) => blueprintFixture().place([0, 0, 0], id).toBlueprint().get([0, 0, 0])!
    expect(isInventory(s('minecraft:shulker_box'), false)).toBe(true)
    expect(isInventory(s('minecraft:blue_shulker_box'), false)).toBe(true)
    expect(isInventory(s('minecraft:stone'), false)).toBe(false)
    expect(isInventory(s('minecraft:stone'), true)).toBe(true)
  })

  it('directBeltInput：空気や表にないブロックは DirectBeltInput がない', () => {
    const bp = blueprintFixture().place([0, 0, 0], 'minecraft:stone').toBlueprint()
    expect(directBeltInput(bp, [0, 0, 0], 'east', () => 0)).toBeNull()
    expect(directBeltInput(bp, [1, 0, 0], 'east', () => 0)).toBeNull()
  })
})

// ---- Fabric 0.5.1-f との照合（#280） ----

/** 機械アームの点（1.18 の形） */
const armPoint = (type: string, rel: Vec3, mode: 'TAKE' | 'DEPOSIT') =>
  nbt.compound({
    Type: nbt.string(type),
    Pos: nbt.compound({ X: nbt.int(rel[0]), Y: nbt.int(rel[1]), Z: nbt.int(rel[2]) }),
    Mode: nbt.string(mode),
  })
/** (1,0,0) の機械アーム。points は [種類, アームからの位置, TAKE/DEPOSIT] */
const withArm = (fx: BlueprintFixture, points: [string, Vec3, 'TAKE' | 'DEPOSIT'][]) =>
  fx.place([1, 0, 0], 'create:mechanical_arm', nbt.compound({ InteractionPoints: nbt.list('compound', points.map((p) => armPoint(...p))) }))
const ARM_SPEED = { '1,0,0': 64 }

describe('Fabric 0.5.1 との違い（#280）', () => {
  it('[TP-VERSION] DataVersion が 1.20.1 より前（DataVersion なしを含む）なら 0.5.1、1.20.1 以降は 6.0', () => {
    const v = (dataVersion: number) => createVersionOf(blueprintFixture({ dataVersion }).place([0, 0, 0], 'minecraft:stone').toBlueprint())
    expect([0, 2975, 3120, 3464].map(v)).toEqual(['0.5.1', '0.5.1', '0.5.1', '0.5.1'])
    expect([3465, 3955].map(v)).toEqual(['6.0', '6.0'])
  })

  it('[TP-ARM-POINT] 0.5.1 は縦向きのベルトに機械アームが置ける。その先は、縦向きのベルトとして止めて仮定に載せる', () => {
    const fx = withArm(blueprintFixture().place([0, 0, 0], 'create:depot')
        .place([2, 0, 0], 'create:belt', { facing: 'south', slope: 'vertical', part: 'start' })
        .place([2, 1, 0], 'create:belt', { facing: 'south', slope: 'vertical', part: 'end' }),
      [
      ['create:depot', [-1, 0, 0], 'TAKE'],
      ['create:belt', [1, 0, 0], 'DEPOSIT'],
    ])
    const { result, log } = trace(fx, [port([0, 0, 0])], ARM_SPEED)
    expect(rateOf(result, '2,0,0')).toBe(1)
    expect(log).toContain('縦・横向きのベルトは扱わないので、物はここで止まるとした')
    // 6.0 は点にしないので、アームは運ばない
    const modern = trace(fx.dataVersion(3955), [port([0, 0, 0])], ARM_SPEED)
    expect(at(modern.result, '2,0,0')).toBeUndefined()
    expect(sinkOf(modern.result, '0,0,0')).toBe(1)
  })

  it('[TP-ARM-FIRST-ITEM] Fabric：石臼のできた物のうち、どの置く点にも入らない物があれば、アームが何も取らなくなることを仮定に載せる', () => {
    const book: RecipeBook = {
      recipes: [
        {
          id: 'test:mill',
          type: recipeTypeId('milling'),
          items: ['minecraft:wheat'],
          tags: [],
          duration: 150,
          results: [
            { item: 'create:wheat_flour', count: 1, chance: 1 },
            { item: 'minecraft:wheat_seeds', count: 1, chance: 1 },
          ],
        },
      ],
      scriptsChangeRecipes: false,
      itemTags: {},
    }
    const flourOnly = nbt.compound({ Filter: nbt.compound({ id: nbt.string('create:wheat_flour'), Count: nbt.byte(1) }) })
    const fx = (type: string, id: string, props: Record<string, string>, data?: ReturnType<typeof nbt.compound>) =>
      withArm(
        blueprintFixture()
          .place([0, 0, 0], 'create:millstone')
          .place([2, 0, 0], id, props, data)
          .place([3, 0, 0], 'minecraft:chest', nbt.compound({ Items: nbt.list('compound') })),
        [
          ['create:millstone', [-1, 0, 0], 'TAKE'],
          [type, [1, 0, 0], 'DEPOSIT'],
        ],
      )
    const message = (item: string) =>
      `Fabric の機械アームは、入れ物の中の最初の種類の物だけを取ろうとする。${item} はどの置く点にも入らないので、入れ物の中で ${item} が最初の種類になると、アームはここから何も取らなくなる（Forge は次の枠の物を取る）`
    const speeds = { ...ARM_SPEED, '0,0,0': 64 }
    const wheat = [port([0, 0, 0], 'minecraft:wheat')]
    const funnel = fx('create:funnel', 'create:brass_funnel', { facing: 'west', extracting: 'false', powered: 'false' }, flourOnly)
    const { log } = trace(funnel, wheat, speeds, book)
    expect(log).toContain(message('minecraft:wheat_seeds'))
    expect(log).not.toContain(message('create:wheat_flour'))
    // 6.0 は枠を順に見るので載せない
    expect(trace(funnel.dataVersion(3955), wheat, speeds, book).log).not.toContain(message('minecraft:wheat_seeds'))
    // デポはどの物も受け取る。リスポーンアンカーはグロウストーンしか受け取らない
    expect(trace(fx('create:depot', 'create:depot', {}), wheat, speeds, book).log.filter((m) => m.startsWith('Fabric の機械アーム'))).toEqual([])
    const anchor = trace(fx('create:respawn_anchor', 'minecraft:respawn_anchor', { charges: '0' }), wheat, speeds, book).log
    expect(anchor).toContain(message('create:wheat_flour'))

    // 最初の枠に残る小麦粉をどこにも置けないと、種も取らない
    const seedsOnly = nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:wheat_seeds'), Count: nbt.byte(1) }) })
    const seeds = () => fx('create:funnel', 'create:brass_funnel', { facing: 'west', extracting: 'false', powered: 'false' }, seedsOnly)
    const got = (f: ReturnType<typeof seeds>, b = book) => at(trace(f, wheat, speeds, b).result, '3,0,0')?.arrivals.map((x) => x.item) ?? []
    const blocked = trace(seeds(), wheat, speeds, book)
    expect(at(blocked.result, '3,0,0')).toBeUndefined()
    expect(sinkOf(blocked.result, '0,0,0', 'minecraft:wheat_seeds')).toBeGreaterThan(0)
    expect(at(blocked.result, '1,0,0')?.notes).toContain('先にできる create:wheat_flour をどこにも置けないので、minecraft:wheat_seeds も取らない')
    expect(got(seeds().dataVersion(3955))).toEqual(['minecraft:wheat_seeds'])
    // 上のファンネルが小麦粉を取り出すなら、最初の枠は空く
    expect(got(seeds().place([0, 1, 0], 'create:andesite_funnel', { facing: 'up', extracting: 'true', powered: 'false' }))).toEqual(['minecraft:wheat_seeds'])
    // 上のファンネルが種だけを取り出すなら、アームは止まったまま、種はファンネルから出る
    const above = seeds().place([0, 1, 0], 'create:brass_funnel', { facing: 'up', extracting: 'true', powered: 'false' }, seedsOnly)
    expect(got(above)).toEqual([])
    expect(at(trace(above, wheat, speeds, book).result, '0,1,0')?.arrivals.map((x) => x.item)).toEqual(['minecraft:wheat_seeds'])
    // 1つ目が確率でできる物なら、並びは決まらない
    const [mill] = book.recipes
    const [flour, seed] = mill!.results
    expect(got(seeds(), { ...book, recipes: [{ ...mill!, results: [{ ...flour!, chance: 0.5 }, seed!] }] })).toEqual(['minecraft:wheat_seeds'])
  })

  it('[TP-BLOCK-COMPOSTER] コンポスターは上の面からだけ受け取り、堆肥にする。機械アームは上から入れる', () => {
    const composted = '堆肥にするので、物はここでなくなり、骨粉ができる'
    const seeds = 'minecraft:wheat_seeds'
    // 上のホッパーから入る
    const hopper = trace(blueprintFixture().place([0, 0, 0], 'minecraft:composter', { level: '0' }).place([0, 1, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' }), [
      port([0, 1, 0], seeds),
    ])
    expect(rateOf(hopper.result, '0,0,0', seeds)).toBe(1)
    expect(at(hopper.result, '0,0,0')?.notes).toEqual([composted])
    expect(hopper.log).toContain(`${seeds} は確率 0.3 で段が上がるので、骨粉 1 個に 23.33 個（期待値）とした。コンポスターに届く物が2種類以上なら、物ごとに別に数えた`)
    // 取り出す先がないので、骨粉は溜まる
    expect(sinkOf(hopper.result, '0,0,0', BONE_MEAL)).toBeCloseTo(1 / (7 / 0.3 + 1))
    // 横のファンネルからは入らない
    const side = trace(
      blueprintFixture().place([0, 0, 0], 'minecraft:composter', { level: '0' }).place([1, 0, 0], 'create:andesite_funnel', { facing: 'east', extracting: 'false', powered: 'false' }),
      [port([1, 0, 0], seeds)],
    )
    expect(at(side.result, '0,0,0')).toBeUndefined()
    expect(side.log).toContain('コンポスターは上の面からしか物を受け取らないので、物を受け取らない')
    // 機械アーム
    const arm = withArm(blueprintFixture().place([0, 0, 0], 'create:depot').place([2, 0, 0], 'minecraft:composter', { level: '0' }), [
      ['create:depot', [-1, 0, 0], 'TAKE'],
      ['create:composter', [1, 0, 0], 'DEPOSIT'],
    ])
    expect(rateOf(trace(arm, [port([0, 0, 0], seeds)], ARM_SPEED).result, '2,0,0', seeds)).toBe(1)
    // 物の入口からは面を問わない
    expect(rateOf(trace(blueprintFixture().place([0, 0, 0], 'minecraft:composter'), [port([0, 0, 0], seeds)]).result, '0,0,0', seeds)).toBe(1)
  })

  it('[TP-COMPOSTER-CHANCE] 堆肥にできない物は受け取らない。minecraft: でない物は仮定に載せる', () => {
    const fx = blueprintFixture().place([0, 1, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' }).place([0, 0, 0], 'minecraft:composter', { level: '0' })
    const stone = trace(fx, [port([0, 1, 0])])
    expect(at(stone.result, '0,0,0')).toBeUndefined()
    expect(stone.log).toContain('minecraft:stone は堆肥にできないので、コンポスターは受け取らない')
    expect(stone.log.some((m) => m.includes('ほかの Mod が足しているかもしれない'))).toBe(false)
    const flour = trace(fx, [port([0, 1, 0], 'create:wheat_flour')])
    expect(at(flour.result, '0,0,0')).toBeUndefined()
    expect(flour.log).toContain('create:wheat_flour を堆肥にできるかは分からない（ほかの Mod が足しているかもしれない）ので、受け取らないとした')
  })

  it('[TP-COMPOSTER-OUTPUT] 骨粉は下の面から、下のホッパー・下向きの取り出すファンネル・下のシュートが取り出す。横の面からは出ない', () => {
    const seeds = 'minecraft:wheat_seeds'
    const rate = 1 / (7 / 0.3 / 3 + 1)
    const base = () => blueprintFixture().place([0, 2, 0], 'minecraft:composter', { level: '0' })
    const run = (fx: BlueprintFixture) => trace(fx, [port([0, 2, 0], seeds, 3)]).result
    // 下のホッパー
    expect(rateOf(run(base().place([0, 1, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' })), '0,1,0', BONE_MEAL)).toBeCloseTo(rate)
    // 下に付いた下向きの取り出すファンネル。物はその下に落ちる
    const funnel = run(base().place([0, 1, 0], 'create:andesite_funnel', { facing: 'down', extracting: 'true', powered: 'false' }).place([0, 0, 0], 'create:depot'))
    expect(sinkOf(funnel, '0,0,0', BONE_MEAL)).toBeCloseTo(rate)
    // 下のシュート
    const chute = run(base().place([0, 1, 0], 'create:chute', { facing: 'down', shape: 'normal' }).place([0, 0, 0], 'create:depot'))
    expect(sinkOf(chute, '0,0,0', BONE_MEAL)).toBeCloseTo(rate)
    // 横に付けた取り出すファンネルからは出ないので、骨粉はコンポスターに溜まる
    const side = run(base().place([1, 2, 0], 'create:andesite_funnel', { facing: 'east', extracting: 'true', powered: 'false' }).place([1, 1, 0], 'create:depot'))
    expect(at(side, '1,1,0')).toBeUndefined()
    expect(sinkOf(side, '0,2,0', BONE_MEAL)).toBeCloseTo(rate)
  })

  it('[TP-COMPOSTER-OUTPUT] 機械アームは、6.0 では骨粉を取り出せ、0.5.1 では取り出せない。6.0 のアームが入れると level 0 は必ず上がる', () => {
    const seeds = 'minecraft:wheat_seeds'
    const take = () =>
      withArm(blueprintFixture().place([0, 0, 0], 'create:depot').place([2, 0, 0], 'minecraft:composter', { level: '0' }), [
        ['create:composter', [1, 0, 0], 'TAKE'],
        ['create:depot', [-1, 0, 0], 'DEPOSIT'],
      ])
    const old = trace(take(), [port([2, 0, 0], seeds)], ARM_SPEED).result
    expect(at(old, '0,0,0')).toBeUndefined()
    expect(at(old, '2,0,0')?.notes).toContain('0.5.1 の機械アームはコンポスターの上の面から取るので、骨粉を取り出せない')
    const modern = trace(take().dataVersion(3955), [port([2, 0, 0], seeds)], ARM_SPEED).result
    expect(sinkOf(modern, '0,0,0', BONE_MEAL)).toBeCloseTo(1 / (7 / 0.3 + 1))
    // 6.0 のアームが入れる
    const put = withArm(blueprintFixture().place([0, 0, 0], 'create:depot').place([2, 0, 0], 'minecraft:composter', { level: '0' }), [
      ['create:depot', [-1, 0, 0], 'TAKE'],
      ['create:composter', [1, 0, 0], 'DEPOSIT'],
    ]).dataVersion(3955)
    const viaArm = trace(put, [port([0, 0, 0], seeds)], ARM_SPEED)
    expect(viaArm.log).toContain(`${seeds} は確率 0.3 で段が上がるので、骨粉 1 個に 21 個（期待値）とした。コンポスターに届く物が2種類以上なら、物ごとに別に数えた`)
  })

  it('[TP-BLOCK-RESPAWN-ANCHOR] リスポーンアンカーは機械アームのグロウストーンだけを受け取り、充填がいっぱいなら受け取らない', () => {
    const glow = 'minecraft:glowstone'
    const arm = (charges: string) =>
      withArm(blueprintFixture().place([0, 0, 0], 'create:depot').place([2, 0, 0], 'minecraft:respawn_anchor', { charges }), [
        ['create:depot', [-1, 0, 0], 'TAKE'],
        ['create:respawn_anchor', [1, 0, 0], 'DEPOSIT'],
      ])
    const ok = trace(arm('1'), [port([0, 0, 0], glow)], ARM_SPEED)
    expect(rateOf(ok.result, '2,0,0', glow)).toBe(1)
    expect(at(ok.result, '2,0,0')?.notes).toEqual(['充填に使うので、物はここでなくなる'])
    expect(ok.log).toContain('リスポーンアンカーは、あと 3 個で充填がいっぱいになり、そのあとは受け取らない。計算では受け取り続けるとした')
    const stone = trace(arm('0'), [port([0, 0, 0])], ARM_SPEED)
    expect(at(stone.result, '2,0,0')).toBeUndefined()
    expect(stone.log).toContain('リスポーンアンカーにはグロウストーンしか入らないので、minecraft:stone を受け取らない')
    const full = trace(arm('4'), [port([0, 0, 0], glow)], ARM_SPEED)
    expect(full.log).toContain('リスポーンアンカーの充填がいっぱい（charges=4）なので、物を受け取らない')
    // 物の入口からは入る。charges がなければ 0
    expect(rateOf(trace(blueprintFixture().place([0, 0, 0], 'minecraft:respawn_anchor'), [port([0, 0, 0], glow)]).result, '0,0,0', glow)).toBe(1)
    // ホッパーからは入らない（入れ物を持たない）
    const hopper = trace(blueprintFixture().place([0, 0, 0], 'minecraft:respawn_anchor', { charges: '0' }).place([0, 1, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' }), [
      port([0, 1, 0], glow),
    ])
    expect(at(hopper.result, '0,0,0')).toBeUndefined()
    expect(hopper.log).toContain('リスポーンアンカーは入れ物を持たず、物を入れられるのは機械アームだけなので、物を受け取らない')
  })

  it('[TP-BLOCK-VAULT] 同じ組の金庫は1つの入れ物。どれに付いた取り出すファンネルからも出す。組の外の金庫からは出ない', () => {
    const fx = (axis: string, length = 2) =>
      blueprintFixture()
        .fill([0, 1, 0], [length - 2, 1, 0], 'create:item_vault', { axis: 'x', large: 'false' })
        .place([length - 1, 1, 0], 'create:item_vault', { axis, large: 'false' })
        .place([length, 1, 0], 'create:andesite_funnel', { facing: 'east', extracting: 'true', powered: 'false' })
        .place([length, 0, 0], 'minecraft:hopper', { facing: 'down', enabled: 'true' })
    const joined = trace(fx('x'), [port([0, 1, 0])])
    expect(rateOf(joined.result, '2,0,0')).toBe(1)
    expect(sinkOf(joined.result, '0,1,0')).toBe(0)
    // 2つ目の物も、同じ組（組むのはつながりごとに1度）から出す
    const two = trace(fx('x'), [port([0, 1, 0]), port([1, 1, 0], 'minecraft:dirt')])
    expect(rateOf(two.result, '2,0,0', 'minecraft:dirt')).toBe(1)
    // 向きの違う金庫はつながらない
    const apart = trace(fx('z'), [port([0, 1, 0])])
    expect(at(apart.result, '2,0,0')).toBeUndefined()
    expect(sinkOf(apart.result, '0,1,0')).toBe(1)
    // 4 個並べると、長さの上限（幅 1 なら 3）で組が分かれ、端のファンネルには届かない
    const long = trace(fx('x', 4), [port([0, 1, 0])])
    expect(at(long.result, '4,0,0')).toBeUndefined()
    expect(sinkOf(long.result, '0,1,0')).toBe(1)
    expect(long.log.some((m) => m.startsWith('つながった金庫 4 個を、ゲームの組み方をなぞって 2 組に分けた'))).toBe(true)
  })

  it('[TP-CHUTE-PULL] シュートは真上の入れ物から取り出して下へ流す。受け取らないスマートシュートは取り出さない', () => {
    const fx = (id: string, props: Record<string, string>) =>
      blueprintFixture().place([0, 2, 0], 'minecraft:barrel', { facing: 'up', open: 'false' }).place([0, 1, 0], id, props).place([0, 0, 0], 'create:depot')
    const chute = trace(fx('create:chute', { facing: 'down', shape: 'normal' }), [port([0, 2, 0])]).result
    expect(sinkOf(chute, '0,0,0')).toBe(1)
    expect(sinkOf(chute, '0,2,0')).toBe(0)
    const smart = trace(fx('create:smart_chute', { powered: 'true' }), [port([0, 2, 0])]).result
    expect(at(smart, '0,0,0')).toBeUndefined()
    expect(sinkOf(smart, '0,2,0')).toBe(1)
  })

  it('[TP-RECEIVE-DROP] 縦・横向きのベルトは、落ちた物を拾わない', () => {
    const s = (slope: string) => blueprintFixture().place([0, 0, 0], 'create:belt', { facing: 'north', slope }).toBlueprint().get([0, 0, 0])!
    expect(['horizontal', 'upward', 'downward', 'vertical', 'sideways'].map((slope) => picksUpDropped(s(slope)))).toEqual([true, true, true, false, false])
  })

  it('[TP-BLOCK-INVENTORY] hasItemStorage：ファンネルの後ろに入れられるのは、入れ物・Create の入れ物の口を持つブロック・ホッパー・コンポスター。ケース・ブレイズバーナー・リスポーンアンカー・石は入れられない', () => {
    const s = (id: string) => blueprintFixture().place([0, 0, 0], id).toBlueprint().get([0, 0, 0])!
    const ids = ['minecraft:chest', 'create:depot', 'minecraft:hopper', 'minecraft:composter', 'create:white_toolbox', 'create:andesite_casing', 'create:blaze_burner', 'minecraft:respawn_anchor', 'minecraft:stone']
    expect(ids.map((id) => hasItemStorage(s(id), id === 'create:blaze_burner'))).toEqual([true, true, true, true, true, false, false, false, false])
  })
})
