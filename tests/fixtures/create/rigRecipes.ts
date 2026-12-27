// 試験台のためのレシピ（docs/create-verification.md「試験台だけのレシピ」）。データパックとしてサーバーに入れ、アプリにも読ませる。
// 材料は、どの Mod のレシピでもその機械で使わない物を選ぶ。1.18 の `recipes/` と 1.21 の `recipe/` の両方に、版の書き方で置く。

/** データパックのフォルダの名前 */
export const RIG_PACK = 'rig-recipes'

/** 同じ材料に当てはまるプレスのレシピが5つある物（TP-RECIPE-ORDER）。ゲームがどれを使うかは、レシピの ID のハッシュで決まる */
export const ORDER_ITEMS: readonly string[] = ['bone_block', 'bookshelf', 'jukebox', 'note_block', 'target', 'lodestone'].map((n) => `minecraft:${n}`)
const ORDER_NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo']
const DYES = ['red', 'green', 'blue', 'yellow', 'pink'].map((c) => `minecraft:${c}_dye`)

type Json = Record<string, unknown>

/** できる物。1.18 は item、1.21 は id で書く。どちらの版も、知らない項目は読み飛ばす */
const made = (item: string): Json[] => [{ item, id: item }]
const pressing = (ingredients: unknown[], result: string): Json => ({ type: 'create:pressing', ingredients, results: made(result) })
const shapeless = (items: readonly string[], result: string): Json => ({ type: 'minecraft:crafting_shapeless', ingredients: items.map((item) => ({ item })), result: { item: result, id: result, count: 1 } })

function recipes(modern: boolean): Record<string, Json> {
  const either: unknown[] = [{ item: 'minecraft:sponge' }, { tag: 'rigs:pressed' }]
  return {
    ...Object.fromEntries(ORDER_ITEMS.flatMap((item, k) => ORDER_NAMES.map((name, n) => [`order_${k}/${name}`, pressing([{ item }], DYES[n]!)]))),
    // そのどれかが合えばよい材料。1.21 は NeoForge の書き方
    either: pressing([modern ? { type: 'neoforge:compound', ingredients: either } : either], 'minecraft:clay_ball'),
    // 同じ ID の材料を2つと、別の材料を1つ
    twice: { type: 'create:mixing', ingredients: [{ item: 'minecraft:bell' }, { item: 'minecraft:bell' }, { item: 'minecraft:lectern' }], results: made('minecraft:brick') },
    // 手で作るだけのレシピと、そうでないレシピ
    mixed_manual_only: shapeless(['minecraft:loom', 'minecraft:composter'], 'minecraft:feather'),
    mixed: shapeless(['minecraft:grindstone', 'minecraft:smoker'], 'minecraft:stick'),
    // 必ずできる物が2つ（TP-ARM-FIRST-ITEM）
    mill_two: { type: 'create:milling', ingredients: [{ item: 'minecraft:conduit' }], results: [...made('minecraft:red_dye'), ...made('minecraft:green_dye')], processingTime: 50, processing_time: 50 },
    // 名前で除くのは作業台のレシピだけ
    create_manual_only: { type: 'create:mixing', ingredients: [{ item: 'minecraft:cauldron' }, { item: 'minecraft:anvil' }], results: made('minecraft:flint') },
  }
}

/** データパックの中のパスと JSON */
export function rigPackFiles(): Record<string, unknown> {
  const files: Record<string, unknown> = { 'pack.mcmeta': { pack: { pack_format: 9, supported_formats: [9, 48], description: 'MineCircuit' } } }
  for (const [folder, modern] of [['recipes', false], ['recipe', true]] as const) {
    for (const [name, json] of Object.entries(recipes(modern))) files[`data/rigs/${folder}/${name}.json`] = json
  }
  for (const folder of ['items', 'item']) files[`data/rigs/tags/${folder}/pressed.json`] = { values: ['minecraft:cake'] }
  return files
}
