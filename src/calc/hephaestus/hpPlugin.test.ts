import { describe, expect, it } from 'vitest'
import { hephaestusBook } from '../../../tests/fixtures/hephaestus/hpBook'
import { castItems, fluidsOf, FUEL_TANK, HpBuild, slotsOf, tankOf, type FluidAmount, type FurnaceOptions, type SlotItem } from '../../../tests/fixtures/hephaestus/hpBuild'
import { Blueprint } from '../../domain/blueprint'
import { HORIZONTAL_DIRECTIONS } from '../../domain/direction'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { HpWorld } from './hpBlocks'
import { pourTicks } from './hpCasting'
import { Fuel, runFurnace, Tank, type Slot } from './hpMelt'
import { hephaestusPlugin, runHephaestus, STRUCTURE_DATA_MESSAGE } from './hpPlugin'
import { HpRecipes } from './hpRecipes'
import { readStructure, type FurnaceKind } from './hpShapes'
import { furnaceSize, HP_CONFIG, loadHpValues } from './hpValues'

const packOf = (book: RecipeBook | null = hephaestusBook(), config: string | null = ''): CalcModpack => ({ hasNamespace: () => true, config: async (p) => (p === HP_CONFIG ? config : null), ...(book ? { recipeBook: async () => book } : {}) })

async function run(make: (b: HpBuild) => void, pack: CalcModpack | null = packOf()) {
  const b = new HpBuild()
  make(b)
  const r = await runHephaestus(b.fx.toBlueprint(), { pack, ports: [] })
  const probe = (pos: Vec3) => Object.fromEntries((r.probes!.find((p) => p.pos.join() === pos.join())?.values ?? []).map((v) => [v.label, v.value.value]))
  return { ...r, probe, messages: r.issues.map((i) => i.message), assumed: r.assumptions.map((a) => a.message), summaryText: r.summary.map((s) => `${s.label} ${s.value.value}`) }
}

const MOLTEN = 'tconstruct:molten_'
const LAVA: FluidAmount = ['minecraft:lava', FUEL_TANK]
const BLOOD: FluidAmount = ['tconstruct:blazing_blood', FUEL_TANK]
const item = (id: string, required = 600, temp = 800, more: Partial<SlotItem> = {}): SlotItem => ({ id, required, temp, ...more })
const IRON = item('a:iron')
const O: Vec3 = [0, 0, 0]
const TANK = '1,1,2'

interface Melt extends FurnaceOptions {
  readonly items?: readonly SlotItem[]
  readonly fluids?: readonly FluidAmount[]
  readonly fuel?: FluidAmount | null
}
/** 内側 1×1×1（か inner）の炉。燃料は奥の壁 */
function furnace(b: HpBuild, kind: FurnaceKind, { items = [], fluids = [], fuel = LAVA, ...o }: Melt = {}): Vec3 {
  const inner = o.inner ?? [1, 1, 1]
  const back = [1, 1, inner[2] + 1].join()
  const stone = kind === 'smeltery' ? 'seared' : 'scorched'
  return b.furnace(O, kind, { ...o, swap: { [back]: [`${stone}_fuel_tank`, tankOf(fuel, FUEL_TANK)], ...o.swap }, data: { ...fluidsOf(fluids, 1), ...slotsOf(items, 1), ...o.data } })
}
const melted = async (kind: FurnaceKind, o: Melt, pack = packOf()) => {
  let pos = O
  const r = await run((b) => void (pos = furnace(b, kind, o)), pack)
  return { ...r, main: r.probe(pos) }
}

describe('Hephaestus の炉の形', () => {
  const shape = (kind: FurnaceKind, o: FurnaceOptions = {}) => {
    const b = new HpBuild()
    const pos = b.furnace(O, kind, o)
    return readStructure(new HpWorld(b.fx.toBlueprint(), null), kind, pos, o.facing ?? 'north')
  }
  const problem = (kind: FurnaceKind, o: FurnaceOptions) => {
    const s = shape(kind, o)
    return 'message' in s ? [s.message, s.pos?.join()] : s.inner.join()
  }

  it.each(HORIZONTAL_DIRECTIONS)('[HP-SHAPE] %s を向いた制御器の、奥と下を調べる', (facing) => {
    for (const kind of ['smeltery', 'foundry'] as const) expect(shape(kind, { inner: [3, 3, 3], facing, at: [1, 1] })).toMatchObject({ inner: [3, 3, 3], min: [0, 0, 0], max: [4, 3, 4] })
  })

  it('[HP-SHAPE][HP-TAGS] 溶鉱炉は角と床の縁を調べない。鋳造炉は要る', () => {
    const corner = { inner: [2, 1, 2] as const, swap: { '0,1,0': null } }
    const edge = { inner: [2, 1, 2] as const, swap: { '0,0,1': null } }
    expect([problem('smeltery', corner), problem('smeltery', edge)]).toEqual(['2,1,2', '2,1,2'])
    expect(problem('foundry', corner)).toEqual(['壁の角に使えないブロックか、空きがあります', '0,1,0'])
    expect(problem('foundry', edge)).toEqual(['床の縁に使えないブロックか、空きがあります', '0,0,1'])
  })

  it('[HP-SHAPE][HP-TAGS] 床と壁に使えないブロック、内側の物、大きすぎる内側', () => {
    expect(problem('smeltery', { swap: { '1,0,1': ['seared_fuel_tank'] } })).toEqual(['床に使えないブロックか、空きがあります', '1,0,1'])
    expect(problem('smeltery', { swap: { '1,1,2': ['scorched_bricks'] } })).toEqual(['壁に使えないブロックか、空きがあります', '1,1,2'])
    expect(problem('smeltery', { inner: [3, 2, 1], swap: { '3,2,1': ['seared_bricks'] } })).toBe('3,1,1')
    expect(problem('smeltery', { inner: [3, 1, 3], swap: { '3,1,3': ['seared_bricks'] } })).toEqual(['内側に空気でないブロックがあります', '3,1,3'])
    expect(problem('smeltery', { inner: [15, 1, 1] })).toEqual(['内側の幅が 14 を超えています。壁が足りないか、大きすぎます', undefined])
    expect(problem('smeltery', { swap: { '1,1,1': ['seared_bricks'] } })).toEqual(['制御器の奥が空いていません', '1,1,1'])
  })

  it('[HP-SHAPE] 合わない段の手前まで。制御器の段まで積めなければ、組み上がらない。使わない段のタンクは数えない', () => {
    const swap = { '1,2,2': ['seared_fuel_tank'], '0,2,1': null, '2,1,1': ['seared_fuel_tank'] } as const
    expect(shape('smeltery', { inner: [1, 2, 1], swap })).toMatchObject({ inner: [1, 1, 1], tanks: [[2, 1, 1]] })
    expect(problem('smeltery', { inner: [1, 2, 1], at: [1, 0], swap })).toEqual(['壁に使えないブロックか、空きがあります', '0,2,1'])
  })

  it('[HP-SHAPE] 鋳造炉の制御器は、床の縁にも置ける', () => {
    const at = (kind: FurnaceKind) => {
      const b = new HpBuild()
      const stone = kind === 'smeltery' ? 'seared' : 'scorched'
      const old = b.furnace(O, kind, {})
      b.block(old, `${stone}_bricks`).block([1, 0, 0], `${kind}_controller`, { facing: 'north' }, {})
      const s = readStructure(new HpWorld(b.fx.toBlueprint(), null), kind, [1, 0, 0], 'north')
      return 'message' in s ? s.message : s.inner
    }
    expect([at('foundry'), at('smeltery')]).toEqual([[1, 1, 1], '制御器の奥が空いていません'])
  })

  it('[HP-TAGS] Modpack のタグを読めれば、それを使う', async () => {
    const blockTags = { 'tconstruct:smeltery/floor': ['tconstruct:seared_bricks'], 'tconstruct:smeltery/wall': ['tconstruct:seared_glass'], 'tconstruct:smeltery/tanks': ['tconstruct:seared_fuel_tank'] }
    const with_ = (over: Partial<RecipeBook>) => melted('smeltery', {}, packOf(hephaestusBook(over)))
    expect((await with_({ blockTags, tagOwners: ['tconstruct'] })).messages[0]).toContain('壁に使えない')
    expect((await with_({ blockTags })).messages).toEqual([])
    expect((await with_({ tagOwners: ['tconstruct'] })).messages).toEqual([])
  })

  it('[HP-FURNACE-SIZE][HP-FUEL-RATE] ためられる液体と、減る燃料', async () => {
    expect([furnaceSize('smeltery', [3, 3, 3]), furnaceSize('foundry', [3, 3, 3])]).toEqual([{ capacity: 2_916_000, fuelRate: 4 * 810 }, { capacity: 9000 * 8 * 5 * 4 * 5, fuelRate: 1 + 4 }])
    const { main } = await melted('smeltery', { inner: [3, 3, 3] })
    expect(main).toEqual({ '内側の大きさ': '3×3、高さ 3', 'ためられる液体': '36 バケツ', '一度に溶かせる数': '27 個', '中の液体': 'なし' })
  })

  it('[HP-SHARED] 1 枚の壁を 2 つの炉で使うと、知らせる', async () => {
    const swap = { [TANK]: ['seared_fuel_tank', {}] } as const
    const at = async (x: number, z = 0) => (await run((b) => void (b.furnace(O, 'smeltery', { swap }), b.furnace([x, 0, z], 'smeltery', { swap })))).issues.filter((i) => i.message.includes('2 つの炉'))
    expect((await at(2)).map((i) => i.pos)).toEqual([[2, 1, 1]])
    expect([await at(3), await at(2, 2)]).toEqual([[], []])
  })

  it('[HP-SHAPE][HP-MOVED] 形の誤り・燃料のタンクがない・保存した場所の座標を知らせる', async () => {
    const r = await run((b) => {
      b.furnace(O, 'smeltery', { swap: { [TANK]: null }, data: { structure: nbt.compound({}) } })
      b.furnace([5, 0, 0], 'foundry')
      b.furnace([10, 0, 0], 'foundry', { inner: [15, 1, 1] })
    })
    expect(r.messages).toEqual([
      '溶鉱炉の形ができていません。内側の幅が 14 を超えています。壁が足りないか、大きすぎます。',
      '鋳造炉の壁に、燃料のタンクがありません。形はできていますが、動きません。',
      '鋳造炉の形ができていません。内側の幅が 14 を超えています。壁が足りないか、大きすぎます。',
      STRUCTURE_DATA_MESSAGE,
    ])
  })
})

describe('Hephaestus の溶かす・混ぜる', () => {
  it('[HP-MELT][HP-MELT-OUTPUT] 要る時間に達した次の回にできあがる。燃料は、溶岩だと 1 回ごとに使い切る', async () => {
    const r = await melted('smeltery', { items: [IRON] })
    // 600 ÷ 10 = 60 回進み、61 回目にできる。61 回目は 240 tick から始まり、2 tick 目に溶かす
    expect(r.main).toMatchObject({ '溶かし終えるまで': '12.05 秒', '使う燃料': '61 回分', '溶かしたあとの液体': `${MOLTEN}iron 111.11 mB` })
    expect(r.summaryText).toEqual([`溶けてできる ${MOLTEN}iron 111.11 mB（インゴット 1 個分）`])
    expect(r.messages).toEqual([])
    expect((await melted('smeltery', { items: [IRON], fuel: BLOOD })).main).toMatchObject({ '使う燃料': '41 回分' })
  })

  it('[HP-ORE-RATE][HP-BYPRODUCT][HP-CONFIG] 鉱石の倍率と副産物。設定で変わる', async () => {
    const ore = { items: [item('t:ore', 900)], fuel: BLOOD }
    expect((await melted('smeltery', ore)).summaryText).toEqual([`溶けてできる ${MOLTEN}iron 148.15 mB（インゴット 1.33 個分）`])
    expect((await melted('foundry', ore)).summaryText).toEqual([`溶けてできる ${MOLTEN}iron 111.11 mB（インゴット 1 個分）`, `溶けてできる ${MOLTEN}gold 37.04 mB（インゴット 0.33 個分）`])
    const v = await loadHpValues(packOf(null, '[recipes.ore_rates.smeltery]\nnuggetsPerMetal = 18\nshardsPerGem = 21\n[recipes.ore_rates.foundry_byproduct]\nnuggetsPerMetal = "a"\n'))
    expect([v.boost('smeltery', 'metal', 9000), v.boost('smeltery', 'gem', 8100), v.boost('foundry_byproduct', 'metal', 100), v.source, v.note]).toEqual([18_000, 16_200, 33, 'modpack', null])
    const none = await loadHpValues(packOf(null, null))
    expect([none.source, none.note]).toEqual(['builtin', `${HP_CONFIG} がないので、Hephaestus の内蔵の初期値を使った`])
  })

  it('[HP-MELT] 溶けない理由ごとに知らせる', async () => {
    const why = async (o: Melt) => (await melted('smeltery', o)).messages
    expect(await why({ items: [item('a:none', 0, 0)] })).toEqual(['溶鉱炉の 1 個は溶けません。a:none を溶かすレシピがありません。'])
    expect(await why({ items: [item('a:iron', 0, 0)] })).toEqual(['溶鉱炉の 1 個は溶けません。a:iron は、溶かす時間が保存されていません。入れ直すと溶けます。'])
    expect(await why({ items: [item('t:hot', 400, 1250)] })).toEqual(['溶鉱炉の 1 個は溶けません。t:hot には 1250 度が要りますが、燃料は 1000 度です。'])
    expect(await why({ items: [IRON], fuel: null })).toEqual(['溶鉱炉の 1 個は溶けません。燃料がありません。'])
    expect(await why({ items: [IRON], fuel: [LAVA[0], 500] })).toEqual(['溶鉱炉の 1 個は溶けません。途中で燃料がなくなります。'])
    expect(await why({ items: [IRON], fluids: [[`${MOLTEN}gold`, 107_000]] })).toEqual(['溶鉱炉の 1 個は溶けません。溶けた液体の入る空きがありません。'])
    // 時間が保存されていても、レシピがなければ溶けない
    expect(await why({ items: [item('a:none')] })).toEqual(['溶鉱炉の 1 個は溶けません。a:none を溶かすレシピがありません。'])
  })

  it('[HP-RECIPE-CONDITIONS] ふつうの鉱石は、/reload が要ることを知らせる', async () => {
    const r = await melted('smeltery', { items: [item('t:plain_ore', 0, 0)] })
    expect(r.messages[0]).toContain('/reload してから入れ直すと溶けます')
    expect(r.assumed.filter((a) => a.includes('/reload'))).toHaveLength(1)
  })

  it('[HP-MELT] 傷んだ物は、量が分からないと書く', async () => {
    const worn = async (id: string, damage: number) => (await melted('smeltery', { items: [item(id, 1000, 800, { tag: nbt.compound({ Damage: nbt.int(damage) }) })] })).assumed.filter((a) => a.includes('傷んで'))
    expect([await worn('t:armor', 5), await worn('t:armor', 0), await worn('a:iron', 5)].map((a) => a.length)).toEqual([1, 0, 0])
  })

  it('[HP-RECIPE-PICK] 合うレシピが 2 つあると、KubeJS がなければゲームの順、あれば仮定', async () => {
    const two = { items: [item('t:two', 400, 500)] }
    const uncertain = async (kubejs: boolean) => (await melted('smeltery', two, packOf(hephaestusBook({ order: { minecraft: '1.18.2', kubejs, files: 2, ids: ['t:two_a', 't:two_b'] } })))).assumed.filter((a) => a.includes('2つ以上あり'))
    expect([(await uncertain(false)).length, (await uncertain(true)).length]).toEqual([0, 1])
  })

  it('[HP-ALLOY] 材料がそろうと、4 tick に 1 回混ざる。鋳造炉は混ぜない', async () => {
    const fluids: FluidAmount[] = [[`${MOLTEN}gold`, 18_100], [`${MOLTEN}copper`, 60_000]]
    const r = await melted('smeltery', { fluids, inner: [2, 1, 1] })
    expect(r.main).toMatchObject({ '溶かし終えるまで': '0.3 秒', '混ざる': 't:bronze を 2 回', '溶かしたあとの液体': `${MOLTEN}gold 1.23 mB、${MOLTEN}copper 74.07 mB、${MOLTEN}bronze 888.89 mB` })
    expect((await melted('foundry', { fluids, inner: [2, 1, 1] })).main).toMatchObject({ '中の液体': `${MOLTEN}gold 223.46 mB、${MOLTEN}copper 740.74 mB` })
    // 使い切った液体は、並びから消える
    expect((await melted('smeltery', { fluids: [[`${MOLTEN}copper`, 27_000], [`${MOLTEN}gold`, 9000]] })).main).toMatchObject({ '溶かしたあとの液体': `${MOLTEN}bronze 444.44 mB` })
    expect((await melted('smeltery', { fluids: [[`${MOLTEN}copper`, 26_999], [`${MOLTEN}gold`, 9000]] })).main).not.toHaveProperty('混ざる')
  })

  it('[HP-ALLOY] 混ぜる順で結果が変わるときは、仮定に載せる', async () => {
    const book = hephaestusBook()
    const bronze = book.recipes.find((r) => r.id === 't:bronze')!
    const other = { ...bronze, id: 't:other', molten: { ...bronze.molten!, outputs: [{ fluid: `${MOLTEN}other`, amount: 36_000 }] } }
    const fluids: FluidAmount[] = [[`${MOLTEN}copper`, 27_000], [`${MOLTEN}gold`, 9000]]
    const assumed = async (b: RecipeBook) => (await melted('smeltery', { fluids }, packOf(b))).assumed.filter((a) => a.includes('でたらめ')).length
    expect([await assumed(book), await assumed({ ...book, recipes: [...book.recipes, other] })]).toEqual([0, 1])
  })

  it('[HP-FUEL] 最後に見たタンクを先に使い、なければ順に探す。残りの燃料から使う', () => {
    const fuel = new Fuel([null, { uses: 1, duration: 100, temperature: 1000 }, { uses: 1, duration: 150, temperature: 1500 }], 0, 0)
    const temperatures = [0, 1, 2].map(() => {
      fuel.take()
      return [fuel.temperature, fuel.left, fuel.used]
    })
    expect(temperatures).toEqual([[1000, 100, 1], [1500, 250, 2], [0, 250, 2]])
    fuel.burn(300)
    expect(fuel.left).toBe(0)
  })

  it('[HP-MELT] 燃料がないと、時間が 5 ずつ戻る。上限まで進めても終わらなければ、打ち切る', async () => {
    const recipes = new HpRecipes(hephaestusBook())
    const stack = { slot: 0, id: 'a:iron', count: 1, tagged: false, damaged: false }
    const slot = (time: number): Slot => ({ stack, picked: recipes.melting(stack), time, required: 600, temp: 800 })
    const go = async (time: number, cycles?: number) => runFurnace(recipes, await loadHpValues(null), { place: 'smeltery', slots: [slot(time)], tank: new Tank([], 108_000, false), fuel: new Fuel([], 0, 0), fuelRate: 810 }, 'forward', cycles)
    expect((await go(12)).left[0]!.time).toBe(-3)
    expect(await go(12, 1)).toMatchObject({ cut: true, left: [{ time: 7 }] })
    // 戻った時間がちょうど -1 になると、溶けたものとして扱われる
    expect(await go(4)).toMatchObject({ melted: 1, left: [] })
  })

  it('[HP-MELT] 保存された燃料が残っていれば、それで溶かす', async () => {
    const r = await melted('foundry', { items: [item('a:iron', 40)], fuel: null, data: { fuel: nbt.int(150), temperature: nbt.int(1000) } })
    expect([r.messages, r.main['使う燃料']]).toEqual([[], '0 回分'])
    expect((await melted('foundry', { items: [item('t:hot', 40, 1250)], fuel: null, data: { fuel: nbt.int(9) } })).messages[0]).toContain('燃料がありません')
  })

  it('[HP-MELT] とても長くかかる物は、途中で打ち切ったと書く', async () => {
    expect((await melted('smeltery', { items: [item('a:iron', 9_000_000)], fuel: ['minecraft:lava', 90_000_000] })).assumed).toContain('溶鉱炉の計算は、途中の時間で打ち切った')
  })
})

describe('Hephaestus の溶解機と合金機', () => {
  const melter = (b: HpBuild, items: readonly SlotItem[], fluid: FluidAmount | null = null) => b.machine([0, 1, 0], 'seared_melter', { ...tankOf(fluid, 108_000), ...slotsOf(items, 3) })

  it('[HP-MELTER][HP-FUEL-SOLID] 下のヒーターで溶かす。固体の燃料は 800 度', async () => {
    const solid = async (id: string, count = 1) => {
      const r = await run((b) => melter(b.heater(O, id, count), [IRON]))
      return [r.probe([0, 1, 0])['使う燃料'], r.messages[0]]
    }
    expect(await solid('minecraft:coal')).toEqual(['1 回分', undefined])
    expect(await solid('minecraft:oak_planks', 2)).toEqual(['2 回分', undefined])
    expect(await solid('minecraft:stick')).toEqual([undefined, '溶解機の 1 個は溶けません。途中で燃料がなくなります。'])
    for (const id of ['minecraft:stone', 'x:coal']) expect((await run((b) => melter(b.heater(O, id), [IRON]))).assumed).toContain(`${id} の燃える時間が分からないので、燃料にならないとみなした`)
    expect((await run((b) => melter(b.heater(O, null), [IRON]))).messages).toEqual(['溶解機の 1 個は溶けません。燃料がありません。'])
  })

  it('[HP-MELTER] 液体は 1 種類だけ。下に燃料がなければ動かない', async () => {
    const r = await run((b) => melter(b.tank(O, LAVA), [IRON, item('t:copper', 400, 500)]))
    expect(r.messages).toEqual(['溶解機の 1 個は溶けません。溶けた液体の入る空きがありません。'])
    expect(r.probe([0, 1, 0])).toMatchObject({ '溶かしたあとの液体': `${MOLTEN}copper 111.11 mB` })
    expect((await run((b) => melter(b, [IRON]))).messages).toEqual(['溶解機の下に、燃料のタンクかヒーターがありません。動きません。'])
  })

  const alloyer = (b: HpBuild) => b.machine([1, 1, 1], 'scorched_alloyer', tankOf(null, 432_000))
  it('[HP-ALLOYER] 隣のタンクの液体を、4 tick に 1 回混ぜる', async () => {
    const make = (fuel: FluidAmount | null) => (b: HpBuild) => {
      alloyer(b.tank([1, 0, 1], fuel)).tank([1, 1, 0], [`${MOLTEN}gold`, 20_000]).tank([0, 1, 1], [`${MOLTEN}copper`, 90_000])
      b.faucet([1, 1, 2], 'south').tank([1, 0, 2], null)
    }
    const r = await run(make(LAVA))
    expect(r.probe([1, 1, 1])).toEqual({ 'レシピ': 't:bronze', '1 回（0.2 秒）にできる液体': `${MOLTEN}bronze 444.44 mB`, 'できる回数': '2 回' })
    expect(r.probe([1, 1, 2])).toEqual({ '流す液体': `${MOLTEN}bronze 888.89 mB`, '流す先': 'tconstruct:seared_fuel_tank（1, 0, 2）' })
    const dry = await run(make(null))
    expect([dry.messages, dry.probe([1, 1, 2])['流す液体']]).toEqual([['合金機の燃料がありません。'], 'なし'])
  })

  it('[HP-ALLOYER] 隣の溶解機は、溶かし終えたあとの中身。材料がそろわない、燃料がない', async () => {
    const r = await run((b) => {
      alloyer(b.tank([1, 0, 1], LAVA)).tank([2, 1, 1], [`${MOLTEN}gold`, 9000])
      b.tank([1, 0, 0], LAVA).machine([1, 1, 0], 'seared_melter', slotsOf([item('t:copper', 400, 500), item('t:copper', 400, 500)], 3))
    })
    expect(r.probe([1, 1, 1])).toEqual({ '動き': '混ぜられる液体がそろっていない', '届く液体': `${MOLTEN}copper 222.22 mB、${MOLTEN}gold 111.11 mB` })
    expect((await run((b) => void alloyer(b))).messages).toEqual(['合金機の下に、燃料のタンクかヒーターがありません。動きません。'])
    const saved = await run((b) => b.tank([1, 0, 1], LAVA).machine([1, 1, 1], 'scorched_alloyer', { ...tankOf(null, 432_000), fuel: nbt.int(5), temperature: nbt.int(600) }).tank([2, 1, 1], [`${MOLTEN}gold`, 9000]).tank([0, 1, 1], [`${MOLTEN}copper`, 90_000]))
    expect(saved.probe([1, 1, 1])['動き']).toBe('混ぜられる液体がそろっていない')
  })
})

describe('Hephaestus の蛇口・水路・鋳造台', () => {
  const pour = (fluid: FluidAmount | null, name: string, items: Record<number, string> = {}, more = {}) => run((b) => void b.tank([0, 1, 0], fluid).faucet([1, 1, 0], 'east').cast([1, 0, 0], name, items, more))
  const IRON_FLUID: FluidAmount = [`${MOLTEN}iron`, 90_000]
  const cast = async (...args: Parameters<typeof pour>) => (await pour(...args)).probe([1, 0, 0])

  it('[HP-CAST][HP-FAUCET][HP-FAUCET-FLOW] 型からできる物・要る液体・時間', async () => {
    expect([pourTicks(9000), pourTicks(81_000), pourTicks(1000)]).toEqual([12, 108, 2])
    expect(await cast(IRON_FLUID, 'seared_table', { 0: 't:cast' })).toEqual({ 'できる物': 'minecraft:iron_ingot', '要る液体': `${MOLTEN}iron 111.11 mB`, '流す時間': '0.6 秒', '冷える時間': '3 秒', '型': 't:cast（残る）' })
    expect(await cast(IRON_FLUID, 'seared_basin')).toMatchObject({ 'できる物': 't:block ×2', '流す時間': '5.4 秒' })
    // できた物だけが残っていれば、型に使う
    expect(await cast(IRON_FLUID, 'scorched_table', { 1: 't:cast' })).toMatchObject({ 'できる物': 'minecraft:iron_ingot' })
  })

  it('[HP-CAST] 流れない理由', async () => {
    const why = async (...args: Parameters<typeof pour>) => (await cast(...args))['動き']
    expect(await why(IRON_FLUID, 'seared_table', { 0: 't:cast', 1: 'a:iron' })).toContain('両方埋まっている')
    expect(await why(IRON_FLUID, 'scorched_basin')).toContain('型がない')
    expect(await why(IRON_FLUID, 'seared_table')).toContain('レシピがない')
    expect(await why(IRON_FLUID, 'seared_table', { 0: 'x:y' })).toContain('レシピがない')
  })

  it('[HP-CAST][HP-TAG-RESULT] できた物の置き場所、なくなる型、タグで書いたできる物、足りない液体', async () => {
    const gold: FluidAmount = [`${MOLTEN}gold`, 9000]
    expect(await cast(gold, 'seared_table', { 0: 'a:iron' })).toMatchObject({ 'できる物': 't:cast', '型': 'a:iron（なくなる）', 'できた物の置き場所': '型の枠' })
    expect(await cast(gold, 'seared_table', { 0: 'a:iron' }, { redstone: nbt.byte(1) })).not.toHaveProperty('できた物の置き場所')
    expect(await cast(IRON_FLUID, 'seared_table', { 0: 't:sand_cast' })).toMatchObject({ 'できる物': 'minecraft:iron_ingot' })
    expect(await cast(IRON_FLUID, 'seared_table', { 0: 't:empty_cast' })).toMatchObject({ 'できる物': '分からない（タグに合う物がない）' })
    expect((await pour([`${MOLTEN}iron`, 5000], 'seared_table', { 0: 't:cast' })).messages).toEqual(['型に流す液体が足りません。111.11 mB 要りますが、61.73 mB しかありません。'])
    const half = (id: string) => ({ tank: nbt.compound({ fluid: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(id) }), Amount: nbt.long(4500n) }) }) })
    expect(await cast(IRON_FLUID, 'seared_table', { 0: 't:cast' }, half(`${MOLTEN}iron`))).toMatchObject({ '要る液体': `${MOLTEN}iron 55.56 mB` })
    expect(await cast(IRON_FLUID, 'seared_table', { 0: 't:cast' }, half(`${MOLTEN}gold`))).toMatchObject({ '要る液体': `${MOLTEN}iron 111.11 mB` })
  })

  it('[HP-TAG-RESULT] 先に見る Mod の物がなければ、ID の順', () => {
    const pick = (iron: string[]) => {
      const recipes = new HpRecipes(hephaestusBook({ itemTags: { 'c:iron': iron } }))
      return recipes.result(recipes.of('casting_table').find((r) => r.id === 't:sand')!)
    }
    expect([pick(['z:iron', 'a:iron', 'b:iron', 'c:iron']), pick(['z:iron', 'create:iron', 'tconstruct:iron'])]).toEqual(['a:iron', 'tconstruct:iron'])
  })

  it('[HP-DRAIN][HP-FAUCET] 炉の排液口から、1 つ目の液体を流す。炉の外の排液口からは流れない', async () => {
    const make = (z: number) => (b: HpBuild) => {
      const swap = { '1,1,2': ['seared_fuel_tank', tankOf(LAVA, FUEL_TANK)], ...(z === 2 ? { '3,1,2': ['seared_drain'] } : {}) } as FurnaceOptions['swap']
      b.furnace(O, 'smeltery', { inner: [3, 1, 1], swap: swap!, data: { ...fluidsOf([[`${MOLTEN}gold`, 9000]], 1), ...slotsOf([IRON], 3) } })
      if (z !== 2) b.block([3, 1, z], 'seared_drain', { facing: 'south' })
      b.faucet([3, 1, z + 1], 'south').cast([3, 0, z + 1], 'seared_table', { 0: 'a:iron' })
    }
    const joined = await run(make(2))
    expect([joined.messages, joined.probe([3, 0, 3])['できる物']]).toEqual([[], 't:cast'])
    const apart = await run(make(3))
    expect([apart.messages, apart.probe([3, 1, 4])['流す液体']]).toEqual([['排液口が、組み上がった溶鉱炉や鋳造炉の一部になっていません。'], 'なし'])
    // 溶かし終えても空の炉
    const empty = await run((b) => {
      furnace(b, 'smeltery', { inner: [3, 1, 1], swap: { '3,1,2': ['seared_drain'] } })
      b.faucet([3, 1, 3], 'south')
    })
    expect(empty.probe([3, 1, 3])).toEqual({ '流す液体': 'なし', '流す先': 'なし' })
  })

  it('[HP-CHANNEL] 水路は下が先。下に流せないときだけ横へ', async () => {
    const r = await run((b) => {
      b.tank([2, 3, 0], IRON_FLUID).faucet([2, 3, 1], 'south')
      b.channel([2, 2, 1], ['down', 'east', 'west']).cast([2, 1, 1], 'seared_table', { 0: 't:cast' })
      // 東は、行き止まりの水路の下と、南へ続く輪
      b.channel([3, 2, 1], ['down', 'south'], ['west']).channel([3, 1, 1], []).channel([3, 2, 2], ['north'], ['north']).cast([1, 2, 1], 'seared_basin')
    })
    expect(r.probe([2, 3, 1])).toMatchObject({ '流す先': 'tconstruct:seared_table（2, 1, 1）', 'いっぱいになったあとの先': 'tconstruct:seared_basin（1, 2, 1）' })
    expect(r.probe([2, 1, 1])).not.toHaveProperty('流す時間')
    expect(r.probe([1, 2, 1])).toHaveProperty('できる物')
  })
})

it('[HP-CHANNEL-SIGNAL] 信号の入っている水路を通るときは、信号の源を仮定に載せる', async () => {
  const notes = async (powered: string) => {
    const r = await run((b) => void b.tank([2, 3, 0], ['t:iron', 9000]).faucet([2, 3, 1], 'south').channel([2, 2, 1], ['down'], [], powered).cast([2, 1, 1], 'seared_table', { 0: 't:cast' }))
    return r.assumed.join().includes('HP-CHANNEL-SIGNAL')
  }
  expect([await notes('true'), await notes('false')]).toEqual([true, false])
})

describe('Hephaestus の生データとレシピの、欠けた所', () => {
  it('[HP-MELT] 物や液体の ID がない枠は飛ばす。時間がない枠は、溶けない物とみなす', async () => {
    const data = {
      inventory: nbt.compound({ items: nbt.list('compound', [nbt.compound({ slot: nbt.byte(0) }), nbt.compound({ id: nbt.string('a:iron') })]) }),
      tank: nbt.compound({ fluids: nbt.list('compound', [nbt.compound({ Amount: nbt.long(5n) })]) }),
    }
    const r = await run((b) => void b.furnace(O, 'smeltery', { swap: { [TANK]: ['seared_fuel_tank', tankOf(LAVA, FUEL_TANK)] }, data }))
    expect(r.messages).toEqual(['溶鉱炉の 1 個は溶けません。a:iron は、溶かす時間が保存されていません。入れ直すと溶けます。'])
    expect(r.probe([1, 1, 0])['中の液体']).toBe('なし')
    const cast = await run((b) => void b.tank([0, 1, 0], [`${MOLTEN}iron`, 90_000]).faucet([1, 1, 0], 'east').block([1, 0, 0], 'seared_basin', {}, { Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0) })]) }))
    expect(cast.probe([1, 0, 0])['できる物']).toBe('t:block ×2')
  })

  it('[HP-MELT] 入る空きがなければ、入れない', () => {
    const tank = new Tank([{ id: 'a:f', amount: 100 }], 100, false)
    tank.fill('a:g', 5)
    expect(tank.fluids).toEqual([{ id: 'a:f', amount: 100 }])
  })

  it('[HP-MELTER][HP-FUEL] 溶解機にある液体に足す。燃料にならない液体では動かない', async () => {
    const make = (fluid: FluidAmount, fuel: FluidAmount) => run((b) => void b.tank(O, fuel, 'scorched_ingot_tank').machine([0, 1, 0], 'seared_melter', { ...tankOf(fluid, 108_000), ...slotsOf([IRON], 3) }))
    expect((await make([`${MOLTEN}iron`, 9000], LAVA)).probe([0, 1, 0])).toMatchObject({ '溶かしたあとの液体': `${MOLTEN}iron 222.22 mB` })
    expect((await make([`${MOLTEN}iron`, 9000], ['minecraft:water', 9000])).messages).toEqual(['溶解機の 1 個は溶けません。燃料がありません。'])
  })

  it('[HP-ALLOY] できる液体が材料より多く、入りきらなければ混ざらない', async () => {
    const book = hephaestusBook()
    const recipes = book.recipes.map((r) => (r.id === 't:bronze' ? { ...r, molten: { ...r.molten!, outputs: [{ fluid: `${MOLTEN}bronze`, amount: 40_000 }] } } : r))
    const fluids: FluidAmount[] = [[`${MOLTEN}copper`, 99_000], [`${MOLTEN}gold`, 9000]]
    const mixed = async (b: RecipeBook) => '混ざる' in (await melted('smeltery', { fluids }, packOf(b))).main
    expect([await mixed(book), await mixed({ ...book, recipes })]).toEqual([true, false])
    // 温度が足りないときも混ざらない
    expect((await melted('smeltery', { fluids, fuel: null, data: { fuel: nbt.int(9), temperature: nbt.int(600) } })).main).not.toHaveProperty('混ざる')
  })

  it('[HP-RECIPE-READ] 除く材料に入っている物は合わない。ほかの Mod のレシピは見ない', async () => {
    const add = readRecipe('t:raw', { type: 'tconstruct:melting', ingredient: { type: 'forge:difference', base: { tag: 'c:iron' }, subtracted: { item: 'a:iron' } }, result: { fluid: `${MOLTEN}iron`, amount: 90 }, temperature: 1, time: 1 })!
    const other = readRecipe('a:mill', { type: 'create:milling', ingredients: [{ item: 'a:iron' }], results: [{ item: 'a:x' }] })!
    const recipes = new HpRecipes(hephaestusBook({ recipes: [add, other] }))
    const found = (id: string) => recipes.melting({ slot: 0, id, count: 1, tagged: false, damaged: false })?.recipe.id
    expect([found('a:iron'), found('z:iron'), recipes.of('alloy')]).toEqual([undefined, 't:raw', []])
    // forge:nbt の材料は、NBT の付いた物に合わない
    const plain = readRecipe('t:plain', { type: 'tconstruct:melting', ingredient: { type: 'forge:nbt', item: 'a:p' }, result: { fluid: `${MOLTEN}iron`, amount: 90 }, temperature: 1, time: 1 })!
    const only = new HpRecipes(hephaestusBook({ recipes: [plain] }))
    expect([false, true].map((tagged) => only.melting({ slot: 0, id: 'a:p', count: 1, tagged, damaged: false }) !== null)).toEqual([true, false])
  })
})

describe('Hephaestus の計算プラグイン', () => {
  it('Modpack やレシピがなくても、形と大きさを出す', async () => {
    const r = await run((b) => {
      furnace(b, 'smeltery', { items: [IRON] })
      b.tank([5, 0, 0], LAVA).machine([5, 1, 0], 'seared_melter').tank([7, 0, 0], LAVA).machine([7, 1, 0], 'scorched_alloyer')
      b.tank([9, 1, 0], LAVA).faucet([10, 1, 0], 'east').cast([10, 0, 0], 'seared_table')
    }, null)
    expect(r.messages).toEqual([])
    expect(r.assumed).toContain('Modpack のレシピがないので、溶ける物・燃料・型からできる物は計算していない')
    expect(r.probe([10, 1, 0])['流す液体']).toBe('minecraft:lava 4,000 mB')
  })

  it('炉・溶解機・合金機・蛇口・排液口・鋳造台のどれかがあれば計算する。重なる位置は、先のリージョンだけ', async () => {
    const supports = (make: (b: HpBuild) => void) => {
      const b = new HpBuild()
      make(b)
      return hephaestusPlugin().supports(b.fx.toBlueprint(), null)
    }
    expect([supports((b) => void b.faucet(O, 'down')), supports((b) => void b.block(O, 'seared_bricks')), supports((b) => void b.fx.place(O, 'minecraft:stone'))]).toEqual([true, false, false])
    const one = () => new HpBuild().tank([0, 1, 0], LAVA).faucet(O, 'down').fx.toBlueprint().regions[0]!
    const twice = new Blueprint('x', 'litematic', 2975, [one(), one()])
    expect((await hephaestusPlugin().run(twice, { pack: null, ports: [] })).probes).toHaveLength(1)
  })

  it('向きを書いていないブロックは、北を向くとみなす', async () => {
    const r = await run((b) => {
      b.block([0, 1, 0], 'seared_faucet').tank([0, 1, 1], LAVA).block([5, 0, 0], 'smeltery_controller', { facing: 'odd' }).block([7, 0, 0], 'smeltery_controller')
      b.block([9, 1, 0], 'seared_faucet', { facing: 'odd' }).block([9, 1, 1], 'seared_table', {}, castItems({}))
    })
    expect(r.probe([0, 1, 0])['流す液体']).toBe('minecraft:lava 4,000 mB')
    expect(r.probe([9, 1, 0])['流す液体']).toBe('なし')
    expect(r.messages).toHaveLength(2)
  })
})
