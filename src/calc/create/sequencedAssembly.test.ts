import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { CraftingIngredient, ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import type { VirtualPort } from '../virtualPort'
import type { CalcModpack } from '../calcPlugin'
import { itemPathValues, traceItemPaths, type ItemPathResult } from './createItemPath'
import { runCreateStress } from './createStressPlugin'
import { seqVariant } from './itemVariant'
import { sequencedStep } from './sequencedAssembly'

// 組み立て工程（docs/create-throughput.md の TP-SEQ-*。#308）

const V6 = 3953
const ing = (id: string): CraftingIngredient => ({ items: [id], tags: [] })
const PM = 'create:sequenced_assembly/pm'
const INCOMPLETE = 'create:incomplete_precision_mechanism'

/** 段のレシピ（書いてあるまま。1つ目の材料は途中の物） */
const step = (type: string, extra: ProcessingRecipe[] | string | null = null, more: Partial<ProcessingRecipe> = {}): ProcessingRecipe => ({
  id: `x:${type}`,
  type: `create:${type}`,
  items: [INCOMPLETE],
  tags: [],
  duration: 0,
  results: [{ item: INCOMPLETE, count: 1, chance: 1 }],
  ingredients: typeof extra === 'string' ? [ing(INCOMPLETE), ing(extra)] : [ing(INCOMPLETE)],
  ...more,
})

const assembly = (sequence: ProcessingRecipe[], loops?: number, id = PM): ProcessingRecipe => ({
  id,
  type: 'create:sequenced_assembly',
  items: ['create:golden_sheet'],
  tags: [],
  duration: 0,
  results: [
    { item: 'create:precision_mechanism', count: 1, chance: 0.8 },
    { item: 'minecraft:gold_nugget', count: 2, chance: 0.2 },
  ],
  ingredients: [ing('create:golden_sheet')],
  transitionalItem: INCOMPLETE,
  sequence,
  ...(loops !== undefined ? { loops } : {}),
})

const book = (...recipes: ProcessingRecipe[]): RecipeBook => ({ recipes, scriptsChangeRecipes: false, itemTags: {} })

const port = (pos: Vec3, item: string): VirtualPort => ({ id: `p${pos.join(',')}`, pos, pluginId: 'create-stress', kind: 'item-input', params: { rate: 1 }, items: { item } })

function trace(fx: BlueprintFixture, ports: VirtualPort[], speeds: Record<string, number>, b: RecipeBook): { result: ItemPathResult; log: AssumptionLog } {
  const log = new AssumptionLog()
  const result = traceItemPaths(ports, { bp: fx.toBlueprint(), recipes: b, log, rpmAt: (p) => speeds[p.join(',')] ?? null, bulkPressing: false, bulkCutting: false })
  return { result, log }
}

const at = (r: ItemPathResult, pos: string) => r.records.find((x) => x.pos.join(',') === pos)
const sinks = (r: ItemPathResult, pos: string) => at(r, pos)?.sinks.map((s) => ({ ...s, rate: Math.round(s.rate * 1000) / 1000 })) ?? []

/** x = 0..3 の東向きのベルトと、x = 4 のデポ */
function line(): BlueprintFixture {
  const fx = blueprintFixture({ size: [6, 4, 2] })
  ;[0, 1, 2, 3].forEach((x, i) => fx.place([x, 0, 0], 'create:belt', { facing: 'east', slope: 'horizontal', part: i === 0 ? 'start' : i === 3 ? 'end' : 'middle', casing: 'false' }))
  return fx.place([4, 0, 0], 'create:depot')
}
const BELT = { '0,0,0': -24, '1,0,0': -24, '2,0,0': -24, '3,0,0': -24 }
const held = (id: string): NbtCompound => nbt.compound({ Powered: nbt.byte(0), HeldItem: nbt.compound({ id: nbt.string(id), Count: nbt.byte(64) }) })
const water = nbt.compound({
  Tanks: nbt.list('compound', [nbt.compound({ TankContent: nbt.compound({ FluidName: nbt.string('minecraft:water'), Amount: nbt.int(1000) }) })]),
})

describe('組み立て工程', () => {
  const SEQ = [step('deploying', 'create:cogwheel', { keepHeldItem: true }), step('pressing')]
  /** デプロイヤー（x = 1）とプレス（x = 2）のベルト */
  const fx = (dataVersion?: number) => {
    const f = line().place([1, 2, 0], 'create:deployer', { facing: 'down' }, held('create:cogwheel')).place([2, 2, 0], 'create:mechanical_press', { facing: 'south' })
    return dataVersion ? f.dataVersion(dataVersion) : f
  }
  const speeds = { ...BELT, '1,2,0': 256, '2,2,0': 256 }

  it('[TP-SEQ-STEP][TP-SEQ-RESULT][TP-DEPLOYER-RECIPE] デプロイヤー・プレスは、材料と途中の物に段のレシピを使い、最後の段でできる物を重みの割合で出す', () => {
    const { result, log } = trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, book(assembly(SEQ, 1)))
    expect(sinks(result, '4,0,0')).toEqual([
      { item: 'create:precision_mechanism', rate: 0.8, source: 'virtual' },
      { item: 'minecraft:gold_nugget', rate: 0.4, source: 'virtual' },
    ])
    // デプロイヤーの段で、途中の物（1 段まで済み）になる
    const dep = at(result, '1,2,0')!
    expect(dep.recipes[0]).toMatchObject({ type: 'deploying', input: 'create:golden_sheet', assembly: PM, outputs: [{ item: INCOMPLETE, variant: seqVariant(PM, 1), rate: 1 }] })
    expect(dep.recipes[0]?.choice.recipe?.id).toBe(`${PM}_step_0`)
    expect(at(result, '2,2,0')?.recipes[0]).toMatchObject({ type: 'pressing', input: INCOMPLETE, inputVariant: seqVariant(PM, 1), assembly: PM })
    expect(messages(log)).toEqual([])
    // プローブの「レシピ」は、途中の物の進み具合を書く
    expect(itemPathValues(dep).find((v) => v.label === 'レシピ')?.value.value).toBe(
      `${PM}_step_0（create:golden_sheet → ${INCOMPLETE}（${PM} の組み立て 1 段まで済み） 1 個/秒）`,
    )
    // 途中の物は、レシピを決める物に数えない。使った段のレシピは別に返す
    expect(result.itemsAt([2, 2, 0])).toEqual([])
    expect(result.stepRecipesAt([2, 2, 0]).map((c) => c.recipe?.id)).toEqual([`${PM}_step_1`])
    expect(result.stepRecipesAt([0, 2, 0])).toEqual([])
  })

  it('[TP-SEQ-READ][TP-VERSION] 繰り返しを書いていなければ 0.5.1 は 5 回、6.0 は 1 回。途中の物は段の区別を持ったまま溜まる', () => {
    const v5 = trace(fx(), [port([0, 0, 0], 'create:golden_sheet')], speeds, book(assembly(SEQ)))
    expect(sinks(v5.result, '4,0,0')).toEqual([{ item: INCOMPLETE, variant: seqVariant(PM, 2), rate: 1, source: 'virtual' }])
    const v6 = trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, book(assembly(SEQ)))
    expect(sinks(v6.result, '4,0,0').map((s) => s.item)).toEqual(['create:precision_mechanism', 'minecraft:gold_nugget'])
  })

  it('[TP-SEQ-STEP] 次の段が機械の種類と違えば、ふつうのレシピ（ID で探す）を使い、なければ物は変わらずに通る', () => {
    // 押す段から始まる工程に、デプロイヤーは何もしない（手の物に合うレシピもない）
    const b = book(assembly([step('pressing'), step('deploying', 'create:cogwheel')], 1))
    const { result } = trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, b)
    expect(at(result, '1,2,0')?.notes).toEqual(['下の物 create:golden_sheet と手の物 create:cogwheel に合うレシピがないので、物は変わらずに通る'])
    expect(sinks(result, '4,0,0')).toEqual([{ item: INCOMPLETE, variant: seqVariant(PM, 1), rate: 1, source: 'virtual' }])
  })

  it('[TP-SEQ-STEP] デプロイヤーの段は、手の物が2つ目の材料に合うときだけ使う。合う工程が2つ以上なら名前順で最初を使い、仮定に載せる', () => {
    const other = book(assembly([step('deploying', 'create:large_cogwheel', { keepHeldItem: true }), step('pressing')], 1))
    expect(at(trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, other).result, '1,2,0')?.recipes).toEqual([])
    const two = book(assembly(SEQ, 1, 'create:sequenced_assembly/b'), assembly(SEQ, 1, 'create:sequenced_assembly/a'))
    const r = trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, two)
    expect(at(r.result, '1,2,0')?.recipes[0]?.assembly).toBe('create:sequenced_assembly/a')
    expect(messages(r.log)).toContain(
      'create:golden_sheet に合う組み立て工程が 2 つあるので、ID の名前順で最初の create:sequenced_assembly/a を使った（ゲームはレシピの一覧の順に探す）',
    )
    // Modpack に順を決める値があれば、ゲームがレシピを探す順（表の大きさ 16 では b が入れ物 12、a が 13）
    const ordered: RecipeBook = { ...two, order: { minecraft: '1.21.1', kubejs: false, files: 10 } }
    const o = trace(fx(V6), [port([0, 0, 0], 'create:golden_sheet')], speeds, ordered)
    expect(at(o.result, '1,2,0')?.recipes[0]?.assembly).toBe('create:sequenced_assembly/b')
    expect(messages(o.log)).toContain('create:golden_sheet に合う組み立て工程が 2 つあるので、ゲームがレシピを探す順で最初の create:sequenced_assembly/b を使った')
  })

  it('[TP-SEQ-STEP][TP-SPOUT] スパウトの段は、タンクの液体が段のレシピの液体に合うときだけ使う', () => {
    const filling = (fluid: string) =>
      book(assembly([step('filling', null, { fluids: [fluid], fluidTags: [], fluidAmount: 100 })], 1))
    const spoutLine = line().place([1, 2, 0], 'create:spout', {}, water).dataVersion(V6)
    const ok = trace(spoutLine, [port([0, 0, 0], 'create:golden_sheet')], BELT, filling('minecraft:water'))
    expect(sinks(ok.result, '4,0,0').map((s) => s.item)).toEqual(['create:precision_mechanism', 'minecraft:gold_nugget'])
    expect(at(ok.result, '1,2,0')?.recipes[0]).toMatchObject({ type: 'filling', assembly: PM })
    // 液体が違えば、ふつうのレシピもないので通る
    const ng = trace(spoutLine, [port([0, 0, 0], 'create:golden_sheet')], BELT, filling('minecraft:lava'))
    expect(sinks(ng.result, '4,0,0').map((s) => s.item)).toEqual(['create:golden_sheet'])
  })

  it('[TP-SEQ-STEP][TP-SAW-FILTER] ソーの段は、段のレシピの1つ目のできる物がフィルターに合うときだけ使い、処理時間は段のレシピのもの', () => {
    const cut = book(assembly([step('cutting', null, { duration: 200 })], 1))
    const saw = (filter?: string) =>
      blueprintFixture()
        .place([1, 0, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' }, filter ? nbt.compound({ Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }) }) : undefined)
        .place([2, 0, 1], 'create:depot')
        .dataVersion(V6)
    const ok = trace(saw(), [port([1, 0, 1], 'create:golden_sheet')], { '1,0,1': 32 }, cut)
    expect(sinks(ok.result, '2,0,1').map((s) => s.item)).toEqual(['create:precision_mechanism', 'minecraft:gold_nugget'])
    expect(ok.result.stepRecipesAt([1, 0, 1])[0]?.duration.value).toBe(200)
    expect(sinks(trace(saw(INCOMPLETE), [port([1, 0, 1], 'create:golden_sheet')], { '1,0,1': 32 }, cut).result, '2,0,1').map((s) => s.item)).toEqual([
      'create:precision_mechanism',
      'minecraft:gold_nugget',
    ])
    // フィルターに合わなければ、ふつうのレシピ（ない）なので切らずに出す
    expect(sinks(trace(saw('minecraft:stone'), [port([1, 0, 1], 'create:golden_sheet')], { '1,0,1': 32 }, cut).result, '2,0,1').map((s) => s.item)).toEqual([
      'create:golden_sheet',
    ])
  })
})

describe('sequencedStep', () => {
  const b = book(assembly([step('pressing'), step('pressing')], 2))
  it('[TP-SEQ-STEP] 段は 済んだ段 % 段の数。最後の段は (済んだ段 + 1) ÷ 段の数（切り捨て）が繰り返しに届いたとき', () => {
    expect(sequencedStep('create:golden_sheet', undefined, 'pressing', b, '6.0')).toMatchObject({ step: 0, variant: seqVariant(PM, 1) })
    expect(sequencedStep(INCOMPLETE, seqVariant(PM, 2), 'pressing', b, '6.0')?.recipe.id).toBe(`${PM}_step_0`)
    expect(sequencedStep(INCOMPLETE, seqVariant(PM, 3), 'pressing', b, '6.0')).toMatchObject({ variant: undefined, recipe: { id: `${PM}_step_1` } })
    // 区別のない途中の物・別の工程の途中の物には使わない
    expect(sequencedStep(INCOMPLETE, undefined, 'pressing', b, '6.0')).toBeNull()
    expect(sequencedStep(INCOMPLETE, seqVariant('x:other', 1), 'pressing', b, '6.0')).toBeNull()
    expect(sequencedStep('create:golden_sheet', undefined, 'cutting', b, '6.0')).toBeNull()
    expect(sequencedStep('create:golden_sheet', undefined, 'pressing', null, '6.0')).toBeNull()
  })

  it('[TP-SEQ-STEP] 最初の段の1つ目の材料は途中の物と材料のどちらか、ほかの段は途中の物だけ。途中の物のない工程は使わない', () => {
    const firsts: string[][] = []
    const spy = (_r: ProcessingRecipe, first: CraftingIngredient) => (firsts.push(first.items), true)
    sequencedStep('create:golden_sheet', undefined, 'pressing', b, '6.0', spy)
    sequencedStep(INCOMPLETE, seqVariant(PM, 1), 'pressing', b, '6.0', spy)
    expect(firsts).toEqual([[INCOMPLETE, 'create:golden_sheet'], [INCOMPLETE]])
    const { transitionalItem: _t, ...noTransit } = assembly([step('pressing')])
    expect(sequencedStep('create:golden_sheet', undefined, 'pressing', book(noTransit), '6.0')).toBeNull()
    const { ingredients: _i, ...noIngredients } = assembly([step('pressing')])
    expect(sequencedStep(INCOMPLETE, seqVariant(PM, 0), 'pressing', book(noIngredients), '6.0', spy)).not.toBeNull()
    expect(firsts.at(-1)).toEqual([INCOMPLETE])
  })

  it('[TP-SEQ-READ][TP-SEQ-STEP] 段のない工程は使わない。合う工程が2つ以上なら、並びによらず ID の名前順で最初のもの', () => {
    expect(sequencedStep('create:golden_sheet', undefined, 'pressing', book(assembly([])), '6.0')).toBeNull()
    const { sequence: _s, ...noSequence } = assembly([step('pressing')])
    expect(sequencedStep('create:golden_sheet', undefined, 'pressing', book(noSequence), '6.0')).toBeNull()
    const a = assembly([step('pressing')], 1, 'x:a')
    const z = assembly([step('pressing')], 1, 'x:z')
    for (const order of [book(a, z), book(z, a)]) {
      const s = sequencedStep('create:golden_sheet', undefined, 'pressing', order, '6.0')
      expect(s?.assembly.id).toBe('x:a')
      expect(s?.tie).not.toBeNull()
    }
  })
})

describe('組み立て工程とプローブ（runCreateStress）', () => {
  it('[TP-SEQ-STEP] 物が届かないソーは、物の通り道の段のレシピもないので、生データの物で処理時間を出す', async () => {
    const pack: CalcModpack = { hasNamespace: (ns) => ns === 'create', config: async () => null, recipeBook: async () => book(assembly([step('cutting')])) }
    const bp = blueprintFixture()
      .place([1, 0, 0], 'create:creative_motor', { facing: 'south' }, nbt.compound({ ScrollValue: nbt.int(32) }))
      .place([1, 0, 1], 'create:mechanical_saw', { facing: 'up', axis_along_first: 'false' })
      .dataVersion(V6)
      .toBlueprint()
    const result = await runCreateStress(bp, { pack, ports: [] })
    const probe = result.probes?.find((p) => p.pos.join() === '1,0,1')
    expect(probe?.values.find((v) => v.label === '処理時間')?.value.value).toMatch(/64 個まとめてなら/)
  })
})

function messages(log: AssumptionLog): string[] {
  return log.list().map((a) => a.message)
}
