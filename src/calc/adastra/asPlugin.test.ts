import { describe, expect, it } from 'vitest'
import { adAstraRigs, AS, machine, pipe, room, TEST_BOOK, type MachineData } from '../../../tests/fixtures/adastra/asRigs'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { AS_CONFIG } from './asValues'
import { adAstraPlugin, runAdAstra } from './asPlugin'

const P: Vec3 = [1, 1, 1]
const E: Vec3 = [2, 1, 1]
const FAR: Vec3 = [3, 1, 1]
const IRON = 'minecraft:iron_ingot'
const WATER = 'minecraft:water'
const packOf = (book: RecipeBook = TEST_BOOK, toml: string | null = null): CalcModpack => ({
  hasNamespace: () => true,
  config: async (path) => (path === AS_CONFIG ? toml : null),
  list: async () => [],
  recipeBook: async () => book,
})
const rig = (id: string): BlueprintFixture => adAstraRigs().find((r) => r.id === id)!.build

async function run(fx: BlueprintFixture, pos: Vec3 = P, pack: CalcModpack | null = packOf()) {
  const r = await runAdAstra(fx.toBlueprint(), { pack, ports: [] })
  const values = r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []
  return {
    values: Object.fromEntries(values.map((v) => [v.label, v.value.value])) as Record<string, string>,
    issues: r.issues.map((i) => i.message),
    notes: r.assumptions.map((a) => a.message),
    summary: r.summary.map((s) => s.value.value),
  }
}
const one = (name: string, d: MachineData = {}, pack: CalcModpack | null = packOf()) => run(machine(blueprintFixture(), P, name, d), P, pack)
const coal = { items: { 0: ['minecraft:coal', 5] } } as const

describe('発電', () => {
  it('[AS-COAL] 燃料と動く時間、止まる理由', async () => {
    expect((await run(rig('coal-run'))).values).toMatchObject({ 発電: '10 E/t', 動く時間: '400 秒' })
    expect((await run(rig('coal-bucket'))).issues[0]).toContain('バケツの燃料')
    expect((await one('coal_generator')).issues[0]).toContain('燃料がありません')
    expect((await one('coal_generator', { cook: [200, 1600] })).values).toMatchObject({ 燃料: '燃えている分だけ', 動く時間: '10 秒' })
    expect((await one('coal_generator', { cook: [200, 1600], items: { 0: ['minecraft:lava_bucket', 1] } })).values['動く時間']).toBe('10 秒')
    expect((await one('coal_generator', { items: { 0: ['minecraft:stick', 1] } })).notes.at(-1)).toContain('minecraft:stick を、燃料とみなした')
  })

  it('[AS-SOLAR][AS-SOLAR-SKY] 空が見えるときだけ発電する', async () => {
    const r = await run(rig('solar-glass'))
    expect([r.values['発電'], r.notes.at(-1)]).toEqual(['15 E/t', expect.stringContaining('地球の昼')])
    expect((await run(rig('solar-stone'))).issues[0]).toContain('minecraft:stone があり、空が見えない')
  })

  it('[AS-CONFIG] 設定を読む。なければ初期値を使い、仮定に載せる', async () => {
    const r = await run(rig('coal-run'), P, packOf(TEST_BOOK, '[coalGenerator]\nenergyPerTick = 20\nmaxEnergy = 100\n'))
    expect([r.values['発電'], r.values['たまっている電気'], r.notes]).toEqual(['20 E/t', '0 / 100 E', []])
    expect((await run(rig('pump-run'), [1, 2, 1], packOf(TEST_BOOK, '[waterPump]\ndeleteWaterBelowWaterPump = false\n'))).values['下の水']).toBeUndefined()
    expect((await run(rig('coal-run'), P, null)).notes[0]).toContain('内蔵の初期値')
  })
})

describe('電気が届くか', () => {
  const press = { items: { 0: [IRON, 5] } } as const
  it('[AS-POWER][AS-POWER-DIRECT] 隣の発電機で動く。足りなければ知らせる', async () => {
    expect((await run(rig('next-run'), E)).values['使う電気']).toBe('10 E/t（足りる）')
    const two = await run(machine(machine(machine(blueprintFixture(), P, 'coal_generator', coal), E, 'compressor', press), [0, 1, 1], 'compressor', press), E)
    expect(two.summary).toEqual(['10 E/t', '20 E/t'])
    expect(two.issues).toContainEqual(expect.stringMatching(/の電気が足りません/))
    expect((await run(rig('press-run'))).issues[0]).toContain('ためた電気がなくなると')
    const none = await run(machine(machine(blueprintFixture(), P, 'compressor', press), [5, 1, 1], 'compressor', press))
    expect(none.issues).toEqual(['機械 2 台に電気が来ません。発電機を隣に置くか、電線でつないでください。'])
    expect((await one('compressor', { ...press, energy: 10 })).values['使う電気']).toContain('来ない')
  })

  it('[AS-REDSTONE] 信号の入った発電機は隣へ送らない。圧縮機は止まらない', async () => {
    const r = await run(machine(machine(blueprintFixture(), P, 'coal_generator', { ...coal, powered: true }), E, 'compressor', press), E)
    expect(r.values['使う電気']).toContain('来ない')
    expect((await run(rig('press-redstone'))).values['速さ']).toContain('1 分に 5.94 回')
    expect((await run(rig('pump-redstone'), [1, 2, 1])).issues[0]).toContain('赤石の信号')
    expect((await run(rig('air-redstone'))).issues[0]).toContain('赤石の信号')
  })

  it('[AS-ENERGIZER] 充電機は、ためた電気を隣へ出す', async () => {
    const near = (energy: number) => run(machine(machine(blueprintFixture(), P, 'energizer', { energy }), E, 'compressor', press), E)
    expect((await near(1000)).values['使う電気']).toContain('ためた電気がなくなるまで')
    expect((await near(0)).values['使う電気']).toContain('来ない')
    const item = { 0: ['ad_astra:space_suit', 1] } as const
    expect((await one('energizer', { items: item })).notes.at(-1)).toContain('充電に使う電気は数えていない')
    expect((await one('energizer', { items: item, powered: true })).issues[0]).toContain('赤石の信号')
  })

  it('[AS-CABLE-RATE][AS-POWER-LIMIT][AS-PIPE-RATE] 電線で運べる量は、口の数で割る', async () => {
    // 酸素供給機 4 台（1 台 80 E/t）に、充電機から鋼の電線 1 本で送る。口は 5 つなので 1 台 51 × 4/5 = 40.8 E/t
    const leak = { output: [`${AS}oxygen`, 81_000] } as const
    const net = (cable: string) => {
      const fx = pipe(machine(blueprintFixture(), P, 'energizer', { energy: 1000 }), E, cable, { west: 'true', east: 'true', north: 'true', south: 'true', down: 'true' })
      for (const p of [FAR, [2, 1, 0], [2, 1, 2], [2, 0, 1]] as const) machine(fx, p, 'oxygen_distributor', leak)
      return run(fx, FAR)
    }
    expect((await net('steel_cable')).values['使う電気']).toBe('80 E/t（足りない）')
    expect((await net('desh_cable')).values['使う電気']).toBe('80 E/t（ためた電気がなくなるまで足りる）')
  })

  it('[AS-CABLE-SIDE][AS-PIPE-SCAN][AS-PIPE-REOPEN] 口が閉じていれば流れず、開くことを知らせる', async () => {
    expect((await run(rig('cable-long'), FAR)).values['電気']).toBe('流れる')
    for (const id of ['cable-closed-far', 'cable-closed-near']) {
      const r = await run(rig(id), E)
      expect([r.values['電気'], r.issues.at(-1)]).toEqual(['流れない（口が閉じている）', expect.stringContaining('閉じている管の口が 1 か所')])
    }
    expect((await run(rig('pipe-none'), E)).issues).toContainEqual(expect.stringContaining('液体のパイプが流れません'))
  })

  it('[AS-POWER] ほかの Mod のブロックからは足りるだけ来るとみなす', async () => {
    const fx = machine(pipe(blueprintFixture(), E, 'steel_cable', { west: 'true', east: 'true', up: 'true', down: 'true' }), FAR, 'compressor', press).place(P, 'techreborn:battery').place([2, 0, 1], 'techreborn:battery').place([2, 2, 1], 'minecraft:air')
    const r = await run(fx, FAR)
    expect([r.values['使う電気'], r.notes.at(-1)]).toEqual(['10 E/t（足りる）', expect.stringContaining('techreborn:battery は、取り出すことも入れることもできる')])
    const shut = await run(machine(pipe(blueprintFixture(), E, 'steel_cable', { east: 'true' }), FAR, 'compressor', press).place(P, 'techreborn:battery').place([2, 2, 1], `${AS}vent`), FAR)
    expect(shut.values['使う電気']).toContain('来ない')
  })
})

describe('液体のパイプ', () => {
  it('[AS-PIPE-STATE][AS-PIPE-RATE] 流れの向きと量', async () => {
    const text = async (id: string) => (await run(rig(id), E)).values['流れ']
    expect(await text('pipe-out')).toBe('ad_astra:oxygen_loader → ad_astra:oxygen_loader（1 秒に 800 mB まで）')
    expect(await text('pipe-in')).toContain('800 mB')
    expect(await text('pipe-back')).toContain('800 mB')
    expect(await text('pipe-ostrum')).toContain('1,600 mB')
    expect(await text('pipe-cable')).toContain('533.33 mB')
    for (const id of ['pipe-normal', 'pipe-same', 'pipe-none']) expect(await text(id)).toBeUndefined()
    expect((await run(rig('pipe-normal'), E)).issues).toContainEqual(expect.stringContaining('レンチで'))
  })

  it('[AS-PIPE-STATE][AS-CABLE-SIDE] 口の開き方の全部で、流れるかどうかが、ゲームと比べた試験台と同じ', async () => {
    const wrong: string[] = []
    for (const r of adAstraRigs().filter((x) => /^((steel|desh)_cable-\d+|(desh|ostrum)_fluid_pipe-(extract|normal)-)/.test(x.id))) {
      const { values } = await run(r.build, E)
      const flows = r.id.includes('cable') ? values['電気'] === '流れる' : values['流れ'] !== undefined
      const moves = r.checks.some((c) => 'change' in c ? c.change !== 0 : 'value' in c && c.value !== 0)
      if (flows !== moves) wrong.push(`${r.id} ${JSON.stringify(values)}`)
    }
    expect(wrong).toEqual([])
  })

  it('[AS-PIPE-STATE] ほかの Mod のタンクへも流れる。両端に管があれば足し合わせる', async () => {
    const two = pipe(pipe(machine(blueprintFixture(), P, 'water_pump'), E, 'desh_fluid_pipe', { west: 'extract', east: 'normal' }), FAR, 'desh_fluid_pipe', { west: 'normal', east: 'insert' })
    const r = await run(two.place([4, 1, 1], 'create:fluid_tank'), E)
    expect(r.values['流れ']).toBe('ad_astra:water_pump → create:fluid_tank（1 秒に 1,600 mB まで）')
  })
})

describe('圧縮機', () => {
  it('[AS-COMPRESS][AS-COMPRESS-TICK][AS-COMPRESS-FULL] 速さと止まる理由', async () => {
    expect((await run(rig('press-run'))).values).toMatchObject({ 材料: `${IRON} 5 個`, 作る物: `ad_astra:iron_plate 1 個（${IRON} 1 個から）`, 速さ: '1 分に 5.94 回（1 回 10.1 秒）' })
    for (const id of ['press-other', 'press-full']) expect((await run(rig(id))).issues[0]).toContain('枠に空きがありません')
    expect((await run(rig('press-last'))).values['速さ']).toBeDefined()
    expect((await run(rig('press-none'))).issues[0]).toContain('合うレシピがありません')
    expect((await run(rig('press-run'), P, null)).notes).toContainEqual(expect.stringContaining('レシピがない'))
  })

  it('[AS-COMPRESS] タグの材料も合う。合うレシピが 2 つなら仮定に載せる', async () => {
    const plate = TEST_BOOK.recipes[0]!
    const r = await run(rig('press-run'), P, packOf({ ...TEST_BOOK, recipes: [plate, { ...plate, id: 'a:b', items: [], tags: ['a:none', 'a:iron'] }], itemTags: { 'a:iron': [IRON] } }))
    expect(r.notes).toContainEqual(expect.stringContaining('合うレシピが 2 つある'))
  })
})

describe('液体を変える機械', () => {
  it('[AS-CONVERT][AS-CONVERT-OUT] 速さと止まる理由', async () => {
    expect((await run(rig('load-water'))).values['速さ']).toBe('1 秒に minecraft:water 197.53 mB から ad_astra:oxygen 9.88 mB')
    expect((await run(rig('refine-run'))).values['使う電気']).toContain('30 E/t')
    for (const id of ['refine-full', 'refine-other']) expect((await run(rig(id))).issues[0]).toContain('空きがないか、別の液体')
    expect((await run(rig('refine-none'))).issues[0]).toContain('合うレシピがありません')
    expect((await run(rig('pipe-output'))).values['取り出し方']).toContain('管で取り出せない')
    expect((await run(rig('refine-run'), P, null)).values['速さ']).toBeUndefined()
    const tiny = { ...TEST_BOOK, recipes: TEST_BOOK.recipes.map((r) => ({ ...r, ratio: 0.0001 })) }
    expect((await run(rig('refine-run'), P, packOf(tiny))).issues[0]).toContain('1 より少ない')
  })
})

describe('水ポンプと冷凍機', () => {
  const PUMP: Vec3 = [1, 2, 1]
  it('[AS-PUMP][AS-PUMP-SOURCE][AS-PUMP-SEND] くみ上げる量と、送る先', async () => {
    expect((await run(rig('pump-run'), PUMP)).values).toMatchObject({ 速さ: '1 秒に 200 mB まで', 下の水: expect.stringContaining('5 秒ごとに') })
    expect((await run(rig('pump-dry'), PUMP)).issues[0]).toContain('水源がありません')
    for (const id of ['pump-up', 'pump-front-east']) expect((await run(rig(id), PUMP)).values['水を送る先']).toBe('oxygen_loader')
    expect((await run(rig('pump-back'), PUMP)).values['水を送る先']).toBeUndefined()
    const put = (level: Record<string, string>, d: MachineData = {}) => run(machine(blueprintFixture().place([1, 0, 1], WATER, level), P, 'water_pump', d))
    expect((await put({ level: '3' })).issues[0]).toContain('水源がありません')
    expect((await put({}, { input: [WATER, 6 * 81_000] })).notes.at(-1)).toContain('送った分だけ')
    const odd = blueprintFixture().place([1, 0, 1], WATER).place(P, `${AS}water_pump`)
    expect((await run(odd)).values['速さ']).toBeDefined()
  })

  it('[AS-CRYO] 速さと止まる理由', async () => {
    expect((await run(rig('freeze-blue_ice'))).values['速さ']).toBe('1 分に 44.44 個（1 個から ad_astra:cryo_fuel 5 mB）')
    expect((await run(rig('freeze-full'))).issues[0]).toContain('いっぱいです')
    expect((await run(rig('freeze-other'))).issues[0]).toContain('材料だけが減って')
    expect((await one('cryo_freezer', { items: { 0: [IRON, 1] } })).issues[0]).toContain('合うレシピがありません')
    expect((await run(rig('freeze-ice'), P, null)).values['速さ']).toBeUndefined()
    const ice = (id: string, name: string) => readRecipe(id, { type: 'ad_astra:cryo_fuel_conversion', input: { item: 'minecraft:ice' }, output: { name }, conversion_ratio: 0.001 })!
    const two: RecipeBook = { recipes: [ice('a:one', 'ad_astra:cryo_fuel'), ice('b:two', 'techreborn:hydrogen')], itemTags: {}, scriptsChangeRecipes: false }
    expect((await run(rig('freeze-ice'), P, packOf(two))).notes.join()).toContain('techreborn:hydrogen ができることもある')
  })
})

describe('酸素供給機', () => {
  it('[AS-OXYGEN][AS-OXYGEN-USE] 広さと使う量', async () => {
    expect((await run(rig('air-wide'))).values).toMatchObject({ 酸素の入る広さ: '399 マス', 酸素を使う量: '1 秒に 1.73 mB', 使う電気: expect.stringContaining('15 E/t') })
    expect((await run(rig('air-small'))).values['使う電気']).toContain('1 E/t')
    expect((await run(rig('air-water'))).values['使う電気']).toContain('9 E/t')
    expect((await run(rig('air-empty'))).issues[0]).toContain('酸素がありません')
  })

  it('[AS-OXYGEN-FILL] 漏れ、広すぎる部屋、ふさがった上を知らせる', async () => {
    expect((await run(rig('air-leak'))).issues[0]).toContain('設計図の外へ漏れます')
    expect((await run(rig('air-covered'))).issues[0]).toContain('上のマスがふさがっていて')
    const small = packOf(TEST_BOOK, '[oxygenDistributor]\nmaxBlockChecks = 50\n')
    const r = await run(rig('air-room'), P, small)
    expect([r.values['酸素の入る広さ'], r.issues[0]]).toEqual(['50 マス（上限）', expect.stringContaining('部屋が広すぎて')])
    const fx = room(blueprintFixture(), [5, 5, 5], { energy: 100 }).place([1, 2, 1], 'create:shaft')
    expect((await run(fx)).notes).toContainEqual(expect.stringContaining('create:shaft を、1 ブロック全部をふさぐ'))
  })
})

describe('プラグイン', () => {
  it('Ad Astra の機械か管があるときだけ動く', () => {
    const p = adAstraPlugin()
    expect(p.supports(rig('coal-run').toBlueprint(), null)).toBe(true)
    expect(p.supports(blueprintFixture().place(P, `${AS}vent`).toBlueprint(), null)).toBe(false)
    expect(p.supports(blueprintFixture().place(P, 'minecraft:stone').toBlueprint(), null)).toBe(false)
  })

  it('生データが欠けていても、あるものだけで計算する', async () => {
    const list = (...rows: Parameters<typeof nbt.compound>[0][]) => nbt.compound({ Items: nbt.list('compound', rows.map((r) => nbt.compound(r))) })
    const put = (data?: ReturnType<typeof nbt.compound>) => run(data ? blueprintFixture().place(P, `${AS}compressor`, {}, data) : blueprintFixture().place(P, `${AS}compressor`))
    expect((await put()).values['材料']).toBe('なし')
    expect((await put(list({ Slot: nbt.byte(0), id: nbt.string(IRON) }, { id: nbt.string(IRON), Count: nbt.byte(2) }))).values['材料']).toBe(`${IRON} 2 個`)
    expect((await put(nbt.compound({ Items: nbt.list('string', [nbt.string('x')]) }))).values['材料']).toBe('なし')
    const bare = blueprintFixture().place(P, 'minecraft:stone').place(E, `${AS}steel_cable`).place(FAR, `${AS}desh_fluid_pipe`)
    expect((await run(bare, E)).issues).toEqual([])
    const between = machine(machine(blueprintFixture().place(E, `${AS}desh_fluid_pipe`), P, 'oxygen_loader'), FAR, 'oxygen_loader')
    expect((await run(between, E)).issues[0]).toContain('レンチで')
    expect((await run(machine(machine(blueprintFixture().place(E, `${AS}steel_cable`), P, 'energizer'), FAR, 'compressor'), E)).values['電気']).toContain('流れない')
  })

  it('重なるリージョンでは、先のリージョンだけを使う', async () => {
    const region = () => rig('coal-run').toBlueprint().regions[0]!
    const twice = new Blueprint('x', 'litematic', 2975, [region(), region()])
    expect((await runAdAstra(twice, { pack: null, ports: [] })).probes).toHaveLength(1)
  })
})
