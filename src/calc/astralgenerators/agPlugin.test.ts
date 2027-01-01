import { describe, expect, it } from 'vitest'
import { AgBuild, port, standardPorts } from '../../../tests/fixtures/astralgenerators/agBuild'
import { Blueprint } from '../../domain/blueprint'
import { nbt, type NbtTag } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { ProcessingRecipe, RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { boilerRate, turbineRate } from './agMachines'
import { astralGeneratorsPlugin, RESOLITH_MESSAGE, runAstralGenerators } from './agPlugin'
import { structureCells } from './agShapes'
import { AG_CONFIG, loadAgValues } from './agValues'

const recipe = (id: string, inputs: object[], tank: object, results: object[]): ProcessingRecipe =>
  ({ id, type: 'astralgenerators:assembler', items: [], tags: [], duration: 99, results, powered: { power: 30, inputs, tank } }) as unknown as ProcessingRecipe
const WATER = { fluid: 'minecraft:water', amount: 1000 }
const MAKE = recipe('t:make', [{ items: ['minecraft:stone'], tags: [], count: 3 }, { items: [], tags: ['c:dirt'], count: 1 }], WATER, [{ item: 'minecraft:clay', count: 2, chance: 1 }])
const bookOf = (...recipes: ProcessingRecipe[]): RecipeBook =>
  ({ recipes, scriptsChangeRecipes: false, itemTags: { 'c:dirt': ['minecraft:dirt'] }, order: { minecraft: '1.18.2', kubejs: false, files: null } }) as unknown as RecipeBook
const packOf = (config: string | null, book?: RecipeBook): CalcModpack => ({ hasNamespace: () => true, config: async (p) => (p === AG_CONFIG ? config : null), ...(book ? { recipeBook: async () => book } : {}) })

async function run(make: (b: AgBuild) => void, pack: CalcModpack | null = null) {
  const b = new AgBuild()
  make(b)
  const r = await runAstralGenerators(b.fx.toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3) => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), summaryText: r.summary.map((s) => `${s.label} ${s.value.value}`) }
}
const values = (config = '') => loadAgValues(packOf(config))
const AT: Vec3 = [5, 3, 5]
const FACINGS = ['north', 'east', 'south', 'west']

describe('Astral Generators の組み立てる形', () => {
  it.each(FACINGS)('[AG-SHAPE][AG-PORT] %s を向いた形に、口を 1 つずつ置けば動く', async (facing) => {
    for (const kind of ['boiler', 'turbine'] as const) expect((await run((b) => b.structure(AT, kind, { facing }))).messages).toEqual([])
  })

  it('[AG-SHAPE] 制御器の位置。奥は、向きの反対の側。真ん中が空く段と、調べない列がある', () => {
    const at = (facing: string) => structureCells([0, 0, 0], facing, 'turbine').find((c) => c.block === 'steam_turbine_vent')!.at.map((v) => v + 0)
    expect(FACINGS.map(at)).toEqual([[0, 0, 3], [-3, 0, 0], [0, 0, -3], [3, 0, 0]])
    expect(at('up')).toEqual([0, 0, 3])
    expect([structureCells([0, 0, 0], 'north', 'boiler').length, structureCells([0, 0, 0], 'north', 'turbine').length]).toEqual([9 + 7 + 8 + 9, 9 + 8 + 3 + 9 + 3])
  })

  it('[AG-SHAPE] 足りないブロックの名前と数を知らせる', async () => {
    const last = structureCells(AT, 'north', 'boiler').length - 1
    const r = await run((b) => b.structure(AT, 'boiler', { swap: { ...standardPorts('boiler'), 0: null, [last]: 'pipe_casing', [last - 1]: null } }))
    expect(r.messages).toEqual(['ボイラーの形ができていません。足りないブロック：火室のケーシング 1 個、ボイラーのケーシング 2 個。'])
  })

  it('[AG-PORT] 口が足りないと動かない。2 つあると、どちらを使うか分からない。合わない口は形の誤りになる', async () => {
    const [a, c, d] = Object.keys(standardPorts('turbine')).map(Number) as [number, number, number]
    const spare = d + 1
    expect((await run((b) => b.structure(AT, 'turbine', { swap: { [a]: port('fluidInput') } }))).messages).toEqual(['蒸気タービンに液体の出口・電気の出口がありません。形はできていますが、動きません。'])
    const two = await run((b) => b.structure(AT, 'turbine', { swap: { ...standardPorts('turbine'), [spare]: port('fluidInput') } }))
    expect(two.issues.map((i) => [i.severity, i.positions?.length])).toEqual([['warning', 3]])
    expect((await run((b) => b.structure(AT, 'turbine', { swap: { ...standardPorts('turbine'), [c]: port('itemInput') } }))).messages[0]).toContain('蒸気タービンのケーシング 1 個')
  })

  it('[AG-PORT-SHARED] 1 つの口を 2 つの機械で使うと知らせる', async () => {
    // 2 つのボイラーの間の列を共有する
    const shared = structureCells(AT, 'north', 'boiler').findIndex((c) => c.port && c.at[0] === AT[0] + 1)
    const others = structureCells(AT, 'north', 'boiler').flatMap((c, i) => (c.port && c.at[0] === AT[0] - 1 ? [i] : []))
    const r = await run((b) => {
      b.structure([AT[0] + 2, AT[1], AT[2]], 'boiler', { swap: {} })
      b.structure(AT, 'boiler', { swap: { [shared]: port('fluidInput'), [others[0]!]: port('itemInput'), [others[1]!]: port('fluidOutput') } })
    })
    expect(r.messages.some((m) => m.startsWith('1 つの口を、2 つの機械'))).toBe(true)
  })

  it('[AG-PORT-EXPORT] 自動で送る口の隣に、受けるブロックが 2 つ以上あると知らせる', async () => {
    // 制御器の上の段の、いちばん手前の真ん中を電気の出口にする
    const out: Vec3 = [AT[0], AT[1] + 1, AT[2]]
    const cells = structureCells(AT, 'north', 'turbine')
    const swapAt = (pos: Vec3) => cells.findIndex((c) => c.at.join() === pos.join())
    const sides: Vec3[] = [[AT[0], AT[1] + 2, AT[2]], [AT[0], AT[1] + 1, AT[2] - 1]]
    const ports = (b: AgBuild, auto: Record<string, NbtTag>, count: number) => {
      b.structure(AT, 'turbine', { swap: { [swapAt([AT[0] - 1, AT[1], AT[2] + 1])]: port('fluidInput'), [swapAt([AT[0] + 1, AT[1], AT[2] + 1])]: port('fluidOutput') } })
      b.block(out, port('energyOutput'), {}, auto)
      for (const p of sides.slice(0, count)) b.assembler(p, {}, null)
    }
    const found = async (auto: Record<string, NbtTag>, count: number) => (await run((b) => ports(b, auto, count))).messages.filter((m) => m.startsWith('電気の出口の隣に'))
    expect(await found({ autoExport: nbt.int(0) }, 2)).toHaveLength(1)
    expect(await found({}, 2)).toHaveLength(1)
    expect(await found({ autoExport: nbt.int(1) }, 2)).toEqual([])
    expect(await found({ autoExport: nbt.int(0) }, 1)).toEqual([])
    const wet = await run((b) => {
      ports(b, { autoExport: nbt.int(1) }, 0)
      for (const z of [0, 1, 2]) b.fx.place([AT[0] + 2, AT[1] + z - 1, AT[2] + 1], 'create:fluid_tank')
      for (const p of [[AT[0] + 1, AT[1], AT[2] + 1]] as Vec3[]) b.block(p, port('fluidOutput'), {}, { autoExport: nbt.int(0) }).block([p[0], p[1] + 1, p[2]], port('fluidOutput'))
    })
    expect(wet.messages.some((m) => m.startsWith('液体の出口の隣に'))).toBe(true)
  })

  it('[AG-SWITCH] 止めてあれば、量を出さずに知らせる', async () => {
    const off = { isEnabled: nbt.int(1) }
    const r = await run((b) => b.structure(AT, 'boiler', { data: off }).assembler([0, 0, 0], {}, null, off))
    expect(r.messages).toEqual(expect.arrayContaining(['ボイラーは、画面のボタンで止めてあります。', '組立機は、画面のボタンで止めてあります。']))
    expect([r.summary, r.probes]).toEqual([[], []])
    expect((await run((b) => b.structure(AT, 'boiler', { data: { isEnabled: nbt.int(0) } }))).messages).toEqual([])
  })
})

describe('Astral Generators の量', () => {
  it('[AG-BOILER] 熱が上がりきると、1 tick に水 1 mB から蒸気 160 mB', async () => {
    const r = await run((b) => b.structure(AT, 'boiler'))
    expect(r.probe(AT)).toMatchObject({ 作る蒸気: '3,200 mB/秒', 使う水: '20 mB/秒' })
    expect(r.summaryText).toEqual(['ボイラーが作る蒸気 3,200 mB/秒'])
  })

  it('[AG-BOILER][AG-PORT-SIZE] 口の大きさで頭打ちになる。沸く熱が 600 を超える設定では作れない', async () => {
    expect(boilerRate(await values(), 50, 1_000_000)).toEqual({ water: 50, steam: 8000 })
    expect(boilerRate(await values(), 1000, 5000)).toEqual({ water: 81, steam: 5000 })
    expect(boilerRate(await values('waterBoilingPoint = 601'), 1000, 1000)).toEqual({ water: 0, steam: 0 })
    expect((await run((b) => b.structure(AT, 'boiler'), packOf('idealWaterConsumption = 0'))).messages[0]).toContain('蒸気を作れません')
    expect(boilerRate(await values('steamExpansionRatio = 100000'), 1000, 648_000).steam).toBe(648_000)
  })

  it('[AG-TURBINE] 蒸気が足りれば上限の近くで回り続ける。少なければ、摩擦と釣り合う回転数になる', async () => {
    const v = await values()
    // 回転数は、摩擦の 17 と 18 が入れ替わる所か、上限で落ち着く
    const full = turbineRate(v, 1_000_000, 16_000)
    expect(full.steam).toBe(18_000)
    expect(full.energy).toBeGreaterThan(14_000)
    expect(full.energy).toBeLessThanOrEqual(3600 * 4)
    const one = turbineRate(v, 12_960, 16_000)
    expect(one.energy).toBeGreaterThanOrEqual(2388 * 4)
    expect(one.energy).toBeLessThan(full.energy)
    expect(turbineRate(v, 0, 16_000)).toEqual({ steam: 0, energy: 0 })
    // 1 tick に取り込む量が 1,000 droplet 未満なら、回らない
    expect(turbineRate(v, 999, 16_000)).toEqual({ steam: 999, energy: 0 })
  })

  it('[AG-TURBINE] 上限を超えるか、電気の出口がいっぱいの間は、蒸気を取り込まない', async () => {
    const fast = turbineRate(await values('acceleratorFactor = 0.1'), 18_000, 1_000_000)
    expect(fast.steam).toBeLessThan(18_000)
    const small = turbineRate(await values(), 18_000, 1000)
    expect(small.energy).toBeLessThanOrEqual(1000)
    expect(small.steam).toBeLessThan(18_000)
  })

  it('[AG-TURBINE] 蒸気タービンの合計を出す', async () => {
    const r = await run((b) => b.structure(AT, 'turbine', { swap: standardPorts('turbine', 'industrial') }))
    expect(r.summary.map((s) => s.label)).toEqual(['蒸気タービンが使う蒸気', '蒸気タービンが作る電気'])
    expect(Object.keys(r.probe(AT))).toEqual(['作る電気（平均）', '使う蒸気（平均）', '出る水'])
  })

  it('[AG-CONFIG] 設定ファイルの数を使い、ないか数でなければ初期値を使う', async () => {
    const v = await values('energyMultiplier = 8\nmaxSteamIntake = "x"\n')
    expect([v.get('energyMultiplier'), v.get('maxSteamIntake'), v.source, v.note]).toEqual([8, 18_000, 'modpack', null])
    expect((await loadAgValues(null)).source).toBe('builtin')
    expect((await run((b) => b.structure(AT, 'boiler'))).assumptions.map((a) => a.message).join()).toContain(AG_CONFIG)
  })
})

describe('Astral Generators の組立機', () => {
  const work = async (items: Record<number, [string, number]>, fluid: [string, number] | null, book: RecipeBook | undefined = bookOf(MAKE)) => {
    const r = await run((b) => b.assembler(AT, items, fluid), packOf('', book))
    return { ...r.probe(AT), assumptions: r.assumptions.map((a) => a.message).join() }
  }
  const OK: Record<number, [string, number]> = { 0: ['minecraft:stone', 2], 4: ['minecraft:stone', 1], 8: ['minecraft:dirt', 1] }
  const FULL: [string, number] = ['minecraft:water', 1000]

  it('[AG-ASSEMBLER-PICK][AG-ASSEMBLER-TIME] 枠を合わせた個数で選び、材料を取る 1 tick を足す', async () => {
    expect(await work(OK, FULL)).toMatchObject({ レシピ: 't:make', '1 回の時間': '5 秒', 使う電気: '30 E/t' })
  })

  it('[AG-ASSEMBLER-PICK] 個数・液体・量・出口が合わなければ動かない', async () => {
    const no = { 動き: '入っている物と液体に合うレシピがない' }
    expect(await work({ ...OK, 4: ['minecraft:dirt', 1] }, FULL)).toMatchObject(no)
    expect(await work(OK, ['minecraft:lava', 1000])).toMatchObject(no)
    expect(await work(OK, ['minecraft:water', 999])).toMatchObject(no)
    expect(await work(OK, null)).toMatchObject(no)
    expect(await work({ ...OK, 9: ['minecraft:stone', 1] }, FULL)).toMatchObject(no)
    const bare = await run((b) => b.block(AT, 'assembler'), packOf('', bookOf(MAKE)))
    expect(bare.probe(AT)).toEqual({ 動き: '材料が入っていない' })
    expect(await work({ ...OK, 9: ['minecraft:clay', 63] }, FULL)).toMatchObject(no)
    expect(await work({ ...OK, 9: ['minecraft:clay', 62] }, FULL)).toMatchObject({ レシピ: 't:make' })
    expect(await work(OK, FULL, bookOf({ ...MAKE, type: 'minecraft:smelting' }))).toMatchObject(no)
    expect(await work(OK, FULL, bookOf({ ...MAKE, powered: { ...MAKE.powered!, inputs: [{ items: [], tags: ['c:none'], count: 1 }] } }))).toMatchObject(no)
  })

  it('材料がないとき、レシピがないとき、合うレシピが 2 つあるとき', async () => {
    expect(await work({ 9: ['minecraft:clay', 1] }, FULL)).toMatchObject({ 動き: '材料が入っていない' })
    expect((await run((b) => b.assembler(AT, OK, FULL))).probe(AT)).toEqual({ 動き: 'Modpack のレシピがないので、分からない' })
    const broken = await run((b) => b.block(AT, 'assembler', {}, { Items: nbt.list('int', [nbt.int(1)]) }).block([0, 0, 0], 'assembler', {}, { Items: nbt.list('compound', [nbt.compound({})]) }), packOf('', bookOf(MAKE)))
    expect([broken.probe(AT).動き, broken.probe([0, 0, 0]).動き]).toEqual(['材料が入っていない', '入っている物と液体に合うレシピがない'])
    const both = { ...bookOf(MAKE, { ...MAKE, id: 't:also' }), scriptsChangeRecipes: true, order: undefined } as unknown as RecipeBook
    expect((await work(OK, FULL, both)).assumptions).toContain('ゲームがどれを使うか分からない')
  })
})

describe('Astral Generators のレゾリス', () => {
  const O: Vec3 = [100, 64, -20]
  const w = ([x, y, z]: Vec3): Vec3 => [x + O[0], y + O[1], z + O[2]]
  const [S, M, R1, R2]: Vec3[] = [[1, 1, 1], [4, 1, 1], [7, 1, 1], [4, 1, 6]] as Vec3[] as [Vec3, Vec3, Vec3, Vec3]

  it('[AG-RESOLITH-NET][AG-RESOLITH-ORIGIN][AG-RESOLITH-PLACE] 中継機をたどって受け手を出し、つなぎ直しが要ると知らせる', async () => {
    const r = await run((b) =>
      b
        .resolith(S!, 'iron_resolith_transceiver', [w(M!)], true, 'up')
        .resolith(M!, 'electrum_resolith_relay', [w(S!), w(R1!), w(R2!), w([50, 0, 0])])
        .resolith(R1!, 'iron_resolith_transceiver', [w(M!)], false, 'north')
        .resolith(R2!, 'electrum_resolith_transceiver', [w(M!)], false, 'north')
        .block([1, 0, 1], 'assembler', { facing: 'north' }),
    )
    expect(r.messages).toEqual([RESOLITH_MESSAGE])
    expect(r.probe(S!)).toEqual({ 送る量の上限: '1,000 E/t', 電気を取り出すブロック: 'astralgenerators:assembler', 届く受け手: '7, 1, 1 / 4, 1, 6' })
    expect(r.probe(R1!)).toEqual({})
  })

  it('[AG-RESOLITH-ORIGIN] 保存した場所の候補が 2 つあれば、両方がそろうつながりの多いほうを使う', async () => {
    const other = ([x, y, z]: Vec3): Vec3 => [x + 900, y, z]
    const r = await run((b) =>
      b
        .resolith(S!, 'iron_resolith_transceiver', [other(R2!), w(M!)], true, 'up')
        .resolith(M!, 'iron_resolith_relay', [w(S!), w(R1!)])
        .resolith(R1!, 'iron_resolith_transceiver', [w(M!)], false, 'up')
        .resolith(R2!, 'iron_resolith_transceiver', [other(S!)], false, 'up'),
    )
    expect(r.probe(S!).届く受け手).toBe('7, 1, 1')
  })

  it('[AG-RESOLITH-NET] つながりがなければ、どこにも届かない。片方だけのつながりは使わない', async () => {
    const r = await run((b) => b.resolith(S!, 'electrum_resolith_transceiver', []).resolith(R1!, 'iron_resolith_transceiver', [w(S!)], false, 'north'))
    expect(r.probe(S!)).toEqual({ 送る量の上限: '10,000 E/t', 電気を取り出すブロック: 'なし', 届く受け手: 'なし' })
    const odd = await run((b) => b.block(S!, 'iron_resolith_transceiver', { facing: 'odd' }, { connectedNodes: nbt.list('compound', [nbt.compound({ X: nbt.int(1) })]) }))
    expect([odd.messages, odd.probe(S!).電気を取り出すブロック]).toEqual([[], 'astralgenerators:iron_resolith_transceiver'])
    const ints = await run((b) => b.block(S!, 'iron_resolith_relay', {}, { connectedNodes: nbt.list('int', [nbt.int(1)]) }))
    expect([ints.messages, ints.probes]).toEqual([[], []])
  })
})

describe('Astral Generators のプラグイン', () => {
  it('リージョンが重なる所は、先のリージョンのブロックだけを使う', async () => {
    const [first] = new AgBuild().block([0, 0, 0], 'assembler').fx.toBlueprint().regions
    const [second] = new AgBuild().block([0, 0, 0], 'boiler_controller').fx.toBlueprint().regions
    const r = await runAstralGenerators(new Blueprint('x', 'litematic', 2975, [first!, second!]), { pack: packOf('', bookOf(MAKE)), ports: [] })
    expect([r.issues, r.probes!.map((p) => p.values[0]!.value.value)]).toEqual([[], ['材料が入っていない']])
  })

  it('計算するブロックがあるときだけ走る', () => {
    const plugin = astralGeneratorsPlugin()
    const bp = (name: string) => new AgBuild().block([0, 0, 0], name).fx.toBlueprint()
    expect([plugin.supports(bp('assembler'), null), plugin.supports(bp('boiler_casing'), null)]).toEqual([true, false])
  })
})
