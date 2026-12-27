// フィルターを照らすどの所でも、物の区別と分かっている NBT を渡すこと（docs/create-throughput.md の TP-FILTER・TP-FILTER-ATTRIBUTE。#328）。
// 物は石臼でレシピから作る。小麦からは名前の付いた紙（NBT が分かる）、サトウキビからは傷のない紙（NBT が分かり、名前はない）ができる。
// 物の入口から入れた紙は NBT が分からない。フィルターは「名前の付いた物を通さない」属性フィルター（0.5.1）。

import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook, RecipeResult } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import { traceItemPaths, type ItemPathResult } from './createItemPath'
import { recipeTypeId, type CreateRecipeKind } from './createRecipeTypes'

const PAPER = 'minecraft:paper'
/** 物の入口の数（個/秒）。石臼が処理しきれる数 */
const RATE = 0.1
const NAMED: RecipeResult = { item: PAPER, count: 1, chance: 1, nbt: { key: 'tag', snbt: `{display:{Name:'"x"'}}` } }
const UNNAMED: RecipeResult = { item: PAPER, count: 1, chance: 1, nbt: { key: 'tag', snbt: '{Damage:0}' } }

const recipe = (id: string, type: CreateRecipeKind, item: string, results: RecipeResult[]): ProcessingRecipe => ({
  id,
  type: recipeTypeId(type),
  items: [item],
  tags: [],
  duration: 100,
  results,
})

const BOOK: RecipeBook = {
  recipes: [
    recipe('x:milling/named', 'milling', 'minecraft:wheat', [NAMED]),
    recipe('x:milling/unnamed', 'milling', 'minecraft:sugar_cane', [UNNAMED]),
    recipe('x:milling/both', 'milling', 'minecraft:beetroot', [NAMED, UNNAMED]),
  ],
  scriptsChangeRecipes: false,
  itemTags: {},
}

/** 名前の付いた物を通さない属性フィルター（0.5.1。WhitelistMode 2 は通さない一覧） */
const NOT_RENAMED = nbt.compound({
  id: nbt.string('create:attribute_filter'),
  Count: nbt.byte(1),
  tag: nbt.compound({
    WhitelistMode: nbt.int(2),
    MatchedAttributes: nbt.list('compound', [nbt.compound({ standard_trait: nbt.compound({ RENAMED: nbt.byte(1) }) })]),
  }),
})
const filtered = (more: Record<string, NbtCompound | ReturnType<typeof nbt.int>> = {}) =>
  nbt.compound({ Filter: NOT_RENAMED, FilterAmount: nbt.int(64), UpTo: nbt.byte(1), ...more })
const chest = nbt.compound({ Items: nbt.list('compound') })

let portCount = 0
const port = (pos: Vec3, item: string): VirtualPort => ({
  id: `f${++portCount}`,
  pos,
  pluginId: 'create-stress',
  kind: 'item-input',
  params: { rate: RATE },
  items: { item },
})

function trace(fx: BlueprintFixture, pos: Vec3, item: string, speeds: Record<string, number>, book: RecipeBook = BOOK) {
  const log = new AssumptionLog()
  const result = traceItemPaths([port(pos, item)], { bp: fx.toBlueprint(), recipes: book, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false })
  return { result, log: log.list().map((a) => a.message) }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const sinkOf = (r: ItemPathResult, pos: string) => at(r, pos)?.sinks.filter((s) => s.item === PAPER).reduce((s, a) => s + a.rate, 0) ?? 0
const UNKNOWN = '属性フィルターの属性「standard_trait（RENAMED）」は物の ID・NBT・タグ・レシピでは決まらないので、物を通すとした'

/** x = 0..n-1 の東へ進むベルト（y=0, z=1） */
function belt(fx: BlueprintFixture, n: number): Record<string, number> {
  const speeds: Record<string, number> = {}
  for (let x = 0; x < n; x++) {
    fx.place([x, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: x === 0 ? 'start' : x === n - 1 ? 'end' : 'middle', casing: 'true' })
    speeds[`${x},0,1`] = -24
  }
  return speeds
}

/** (0,2,1) の石臼から、真下のシュートでベルトの始め (0,0,1) へ落とす */
function millOntoBelt(fx: BlueprintFixture): BlueprintFixture {
  return fx.place([0, 2, 1], 'create:millstone').place([0, 1, 1], 'create:chute', { facing: 'down' })
}

describe('フィルターに物の区別と NBT を渡す（#328）', () => {
  it('[TP-FILTER-ATTRIBUTE] レシピのできる物は NBT を持って運ばれ、NBT の違う物は別の物として記録する', () => {
    const fx = blueprintFixture().place([0, 1, 0], 'create:millstone')
    const { result } = trace(fx, [0, 1, 0], 'minecraft:beetroot', { '0,1,0': 64 })
    const outs = at(result, '0,1,0')!.recipes[0]!.outputs
    expect(outs.map((o) => [o.item, o.nbt?.key])).toEqual([
      [PAPER, `tag|{display:{Name:'"x"'}}`],
      [PAPER, 'tag|{Damage:0}'],
    ])
    // 行き先がないので石臼に溜まる。NBT の違う2つは別の物
    expect(at(result, '0,1,0')!.sinks.map((s) => s.nbt?.key)).toEqual([`tag|{display:{Name:'"x"'}}`, 'tag|{Damage:0}'])
  })

  it('[TP-FILTER][TP-BLOCK-FUNNEL-EXTRACT] 取り出すファンネル', () => {
    const fx = blueprintFixture()
      .place([0, 1, 0], 'create:millstone')
      .place([1, 1, 0], 'create:brass_funnel', { facing: 'east', extracting: 'true', powered: 'false' }, filtered())
      .place([1, 0, 0], 'create:depot')
    const speeds = { '0,1,0': 64 }
    expect(sinkOf(trace(fx, [0, 1, 0], 'minecraft:sugar_cane', speeds).result, '1,0,0')).toBeCloseTo(RATE)
    const named = trace(fx, [0, 1, 0], 'minecraft:wheat', speeds)
    expect(sinkOf(named.result, '1,0,0')).toBe(0)
    expect(sinkOf(named.result, '0,1,0')).toBeCloseTo(RATE)
    expect(named.log).not.toContain(UNKNOWN)
  })

  it('[TP-FILTER][TP-BLOCK-SMART-CHUTE] スマートシュート', () => {
    const fx = blueprintFixture()
      .place([0, 2, 0], 'create:millstone')
      .place([0, 1, 0], 'create:smart_chute', { facing: 'down', powered: 'false', waterlogged: 'false' }, filtered())
      .place([0, 0, 0], 'minecraft:chest', chest)
    const speeds = { '0,2,0': 64 }
    expect(sinkOf(trace(fx, [0, 2, 0], 'minecraft:sugar_cane', speeds).result, '0,0,0')).toBeCloseTo(RATE)
    expect(sinkOf(trace(fx, [0, 2, 0], 'minecraft:wheat', speeds).result, '0,0,0')).toBe(0)
    // 物の入口の物は NBT が分からないので、通して仮定に載せる
    const unknown = trace(fx, [0, 1, 0], PAPER, speeds)
    expect(sinkOf(unknown.result, '0,0,0')).toBeCloseTo(RATE)
    expect(unknown.log).toEqual([UNKNOWN])
  })

  it('[TP-FILTER][TP-BLOCK-BELT-FUNNEL] ベルトの上を流れる物を取り込むファンネル', () => {
    const fx = millOntoBelt(blueprintFixture({ size: [5, 3, 3] }))
    const speeds = { ...belt(fx, 3), '0,2,1': 64 }
    fx.place([1, 1, 1], 'create:brass_belt_funnel', { facing: 'north', shape: 'pulling', powered: 'false', waterlogged: 'false' }, filtered())
      .place([1, 1, 2], 'minecraft:chest', chest)
      .place([3, 0, 1], 'create:depot')
    const unnamed = trace(fx, [0, 2, 1], 'minecraft:sugar_cane', speeds).result
    expect(sinkOf(unnamed, '1,1,2')).toBeCloseTo(RATE)
    const named = trace(fx, [0, 2, 1], 'minecraft:wheat', speeds).result
    expect(sinkOf(named, '1,1,2')).toBe(0)
    expect(sinkOf(named, '3,0,1')).toBeCloseTo(RATE)
  })

  it('[TP-FILTER][TP-DEPOT-FUNNEL-FIRST] デポの上のベルトのファンネル', () => {
    const fx = millOntoBelt(blueprintFixture({ size: [5, 3, 3] }))
    const speeds = { ...belt(fx, 2), '0,2,1': 64 }
    fx.place([2, 0, 1], 'create:depot')
      .place([2, 1, 1], 'create:brass_belt_funnel', { facing: 'west', shape: 'pulling', powered: 'false', waterlogged: 'false' }, filtered())
      .place([3, 1, 1], 'minecraft:chest', chest)
    expect(sinkOf(trace(fx, [0, 2, 1], 'minecraft:sugar_cane', speeds).result, '3,1,1')).toBeCloseTo(RATE)
    const named = trace(fx, [0, 2, 1], 'minecraft:wheat', speeds).result
    expect(sinkOf(named, '3,1,1')).toBe(0)
    expect(sinkOf(named, '2,0,1')).toBeCloseTo(RATE)
  })

  it('[TP-FILTER][TP-BRASS-TUNNEL-FILTER] 真鍮のトンネルの入る側と出る側の面のフィルター', () => {
    const rig = (side: number) => {
      const fx = millOntoBelt(blueprintFixture({ size: [6, 3, 3] }))
      const speeds = { ...belt(fx, 4), '0,2,1': 64 }
      fx.place(
        [2, 1, 1],
        'create:brass_tunnel',
        { axis: 'x', shape: 'straight' },
        nbt.compound({
          Flaps: nbt.list('int', [2, 4, 5].map((d) => nbt.int(d))),
          Sides: nbt.list('int', [2, 4, 5].map((d) => nbt.int(d))),
          ConnectedLeft: nbt.byte(0),
          ConnectedRight: nbt.byte(0),
          Filters: nbt.list('compound', [nbt.compound({ Side: nbt.int(side), Filter: NOT_RENAMED, FilterAmount: nbt.int(64) })]),
        }),
      )
        .place([4, 0, 1], 'create:depot')
        // 北の出口（分けるトンネル）
        .place([2, 0, 0], 'create:depot')
      return { fx, speeds }
    }
    // 入る側（西）
    const west = rig(4)
    expect(sinkOf(trace(west.fx, [0, 2, 1], 'minecraft:sugar_cane', west.speeds).result, '4,0,1')).toBeCloseTo(RATE / 2)
    const stuck = trace(west.fx, [0, 2, 1], 'minecraft:wheat', west.speeds).result
    expect(sinkOf(stuck, '4,0,1')).toBe(0)
    expect(at(stuck, '1,0,1')?.notes).toContain('次の区間の真鍮のトンネルのフィルターに合わないので、物はここで止まる')
    // 出る側（東）
    const east = rig(5)
    expect(sinkOf(trace(east.fx, [0, 2, 1], 'minecraft:sugar_cane', east.speeds).result, '4,0,1')).toBeCloseTo(RATE / 2)
    // 名前の付いた物は東の出口を使えないので、北へ全部
    const closed = trace(east.fx, [0, 2, 1], 'minecraft:wheat', east.speeds).result
    expect(sinkOf(closed, '4,0,1')).toBe(0)
    expect(sinkOf(closed, '2,0,0')).toBeCloseTo(RATE)
  })

  it('[TP-FILTER][TP-ARM-FIRST-ITEM] 機械アームの置く点のフィルター（Fabric の見積もり）', () => {
    const point = (type: string, rel: Vec3, mode: string) =>
      nbt.compound({ Type: nbt.string(type), Pos: nbt.compound({ X: nbt.int(rel[0]), Y: nbt.int(rel[1]), Z: nbt.int(rel[2]) }), Mode: nbt.string(mode) })
    const fx = blueprintFixture()
      .place([0, 0, 0], 'create:millstone')
      .place([1, 0, 0], 'create:mechanical_arm', nbt.compound({ InteractionPoints: nbt.list('compound', [point('create:millstone', [-1, 0, 0], 'TAKE'), point('create:funnel', [1, 0, 0], 'DEPOSIT')]) }))
      .place([2, 0, 0], 'create:brass_funnel', { facing: 'west', extracting: 'false', powered: 'false' }, filtered())
      .place([3, 0, 0], 'minecraft:chest', chest)
    const speeds = { '0,0,0': 64, '1,0,0': 64 }
    const refused = (log: string[]) => log.some((m) => m.startsWith('Fabric の機械アーム'))
    expect(refused(trace(fx, [0, 0, 0], 'minecraft:sugar_cane', speeds).log)).toBe(false)
    expect(refused(trace(fx, [0, 0, 0], 'minecraft:wheat', speeds).log)).toBe(true)
  })

  it('[TP-FILTER][TP-SAW-FILTER] ソーのフィルターは、レシピのできる物を NBT で照らす', () => {
    const book: RecipeBook = {
      ...BOOK,
      recipes: [recipe('x:cutting/a_named', 'cutting', 'minecraft:oak_log', [NAMED]), recipe('x:cutting/b_unnamed', 'cutting', 'minecraft:oak_log', [UNNAMED])],
    }
    const fx = blueprintFixture()
      .place([1, 0, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' }, filtered())
      .place([2, 0, 1], 'create:depot')
    const { result } = trace(fx, [1, 0, 1], 'minecraft:oak_log', { '1,0,1': 32 }, book)
    expect(at(result, '1,0,1')?.recipes.map((r) => r.choice.recipe?.id)).toEqual(['x:cutting/b_unnamed'])
  })

  it('[TP-FILTER][TP-SEQ-STEP] ソーは、組み立て工程の段に書いたできる物を NBT で照らす。最後の段でできる物は NBT を持つ（#330）', () => {
    const assembly = (written: RecipeResult): RecipeBook => ({
      ...BOOK,
      recipes: [
        {
          ...recipe('x:sequenced_assembly/paper', 'sequenced_assembly', 'minecraft:oak_log', [UNNAMED]),
          ingredients: [{ items: ['minecraft:oak_log'], tags: [] }],
          transitionalItem: 'x:incomplete',
          sequence: [recipe('x:cut', 'cutting', 'x:incomplete', [written])],
          loops: 1,
        },
      ],
    })
    const fx = blueprintFixture()
      .place([1, 0, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' }, filtered())
      .place([2, 0, 1], 'create:depot')
    const run = (written: RecipeResult) => trace(fx, [1, 0, 1], 'minecraft:oak_log', { '1,0,1': 32 }, assembly(written))
    // 書いたできる物に名前がなければ段を使い、組み立て工程のできる物（NBT つき）ができる
    const used = run({ ...UNNAMED, item: 'x:incomplete' })
    expect(at(used.result, '1,0,1')?.recipes.map((r) => r.choice.recipe?.id)).toEqual(['x:sequenced_assembly/paper_step_0'])
    expect(at(used.result, '2,0,1')?.sinks.map((s) => [s.item, s.nbt?.key])).toEqual([[PAPER, 'tag|{Damage:0}']])
    expect(used.log).not.toContain(UNKNOWN)
    // 名前が付いていれば段を使わず、切るレシピもないので、そのまま放り出す
    const skipped = run({ ...NAMED, item: 'x:incomplete' })
    expect(at(skipped.result, '1,0,1')?.recipes).toEqual([])
    expect(at(skipped.result, '2,0,1')?.sinks.map((s) => s.item)).toEqual(['minecraft:oak_log'])
  })

  it('[TP-FILTER][TP-BASIN-FILTER] ベイスンのフィルターは、レシピのできる物を NBT で照らす', () => {
    const book = (r: RecipeResult): RecipeBook => ({ ...BOOK, recipes: [recipe('x:mixing/paper', 'mixing', 'minecraft:sand', [r])] })
    const fx = blueprintFixture({ size: [4, 4, 1] })
      .place([0, 1, 0], 'create:basin', { facing: 'down' }, filtered())
      .place([0, 3, 0], 'create:mechanical_mixer')
    const speeds = { '0,3,0': 64 }
    const named = trace(fx, [0, 1, 0], 'minecraft:sand', speeds, book(NAMED)).result
    expect(at(named, '0,1,0')?.notes).toContain('レシピ x:mixing/paper のできる物 minecraft:paper がベイスンのフィルターに合わないので、処理せず、物はここで止まる')
    const unnamed = trace(fx, [0, 1, 0], 'minecraft:sand', speeds, book(UNNAMED))
    expect(at(unnamed.result, '0,1,0')?.recipes[0]?.choice.recipe?.id).toBe('x:mixing/paper')
    expect(unnamed.log).not.toContain(UNKNOWN)
  })
})
