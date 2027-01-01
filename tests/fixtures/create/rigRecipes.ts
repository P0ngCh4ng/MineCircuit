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
/** スパウトの速さを測るレシピ（TP-SPOUT-RATE）。水の量（mB）→ 材料とできる物 */
export const FILLS: Readonly<Record<number, readonly [string, string]>> = {
  250: ['minecraft:coal_block', 'minecraft:black_dye'],
  800: ['minecraft:hay_block', 'minecraft:yellow_dye'],
  1000: ['minecraft:bone_block', 'minecraft:white_dye'],
}
/** 水を使うレシピ。古い形は、Fabric は droplet（1 mB = 81）、Forge は mB で量を書く */
const filling = (modern: boolean, forge: boolean, mb: number, item: string, result: string): Json => ({
  type: 'create:filling',
  ingredients: [{ item }, modern ? { type: 'neoforge:single', amount: mb, fluid: 'minecraft:water' } : { fluid: 'minecraft:water', amount: forge ? mb : mb * 81, nbt: {} }],
  results: made(result),
})
const shapeless = (items: readonly string[], result: string): Json => ({ type: 'minecraft:crafting_shapeless', ingredients: items.map((item) => ({ item })), result: { item: result, id: result, count: 1 } })

/** かまどの仲間のレシピ。火打石ができる。できる物は、1.18 は ID、1.21 はアイテムスタック */
const cooking = (type: string, item: string, modern: boolean): Json => ({ type: `minecraft:${type}`, ingredient: { item }, result: modern ? { id: 'minecraft:flint' } : 'minecraft:flint', experience: 0, cookingtime: 100 })

/** できる物1つ。nbt は 1.18 の SNBT、components は 1.21 の data component */
interface NbtResult {
  readonly item: string
  readonly nbt: string
  readonly components: Json
}

const repaired = (item: string): NbtResult => ({ item, nbt: '{RepairCost:1}', components: { 'minecraft:repair_cost': 1 } })
const enchanted = (item: string, id: string, lvl: number): NbtResult => ({
  item,
  nbt: `{${item.endsWith('_book') ? 'StoredEnchantments' : 'Enchantments'}:[{id:"${id}",lvl:${lvl}s}]}`,
  components: { [item.endsWith('_book') ? 'minecraft:stored_enchantments' : 'minecraft:enchantments']: { levels: { [id]: lvl } } },
})
const named = (item: string, name: string): NbtResult => ({ item, nbt: `{display:{Name:'{"text":"${name}"}'}}`, components: { 'minecraft:custom_name': JSON.stringify({ text: name }) } })
const damaged = (item: string, damage: number): NbtResult => ({ item, nbt: `{Damage:${damage}}`, components: { 'minecraft:damage': damage } })
const book = (author: string, generation: number): NbtResult => ({
  item: 'minecraft:written_book',
  nbt: `{title:"T",author:"${author}",generation:${generation},pages:[]}`,
  components: { 'minecraft:written_book_content': { title: 'T', author, generation, pages: [] } },
})
/** 土 64 個を slots 枠に入れたシュルカーボックス */
const shulker = (item: string, slots: number): NbtResult => {
  const all = Array.from({ length: slots }, (_, slot) => slot)
  return {
    item,
    nbt: `{BlockEntityTag:{Items:[${all.map((n) => `{Slot:${n}b,id:"minecraft:dirt",Count:64b}`).join()}]}}`,
    components: { 'minecraft:container': all.map((slot) => ({ slot, item: { id: 'minecraft:dirt', count: 64 } })) },
  }
}
const RED_FIREWORK = 11743532
const SHARPNESS = 'minecraft:sharpness'

/** 石臼で NBT の付いた物を2つ作るレシピ（TP-FILTER-ATTRIBUTE）。属性フィルターに、match は合い、miss は合わない */
export const NBT_MILLS: readonly { readonly name: string; readonly input: string; readonly match: NbtResult; readonly miss: NbtResult }[] = (
  [
    ['enchanted', '13', enchanted('minecraft:diamond_sword', SHARPNESS, 1), repaired('minecraft:diamond_axe')],
    ['max_enchanted', 'cat', enchanted('minecraft:diamond_sword', SHARPNESS, 5), enchanted('minecraft:diamond_axe', SHARPNESS, 4)],
    ['renamed', 'blocks', named('minecraft:stick', 'Bob'), repaired('minecraft:bone')],
    ['damaged', 'chirp', damaged('minecraft:iron_sword', 1), repaired('minecraft:iron_axe')],
    ['badly_damaged', 'far', damaged('minecraft:iron_sword', 200), damaged('minecraft:iron_axe', 100)],
    ['has_enchant', 'mall', enchanted('minecraft:enchanted_book', SHARPNESS, 1), enchanted('minecraft:diamond_axe', 'minecraft:unbreaking', 1)],
    ['has_name', 'mellohi', named('minecraft:stick', 'Bob'), named('minecraft:bone', 'Rob')],
    ['book_author', 'stal', book('Bob', 0), repaired('minecraft:bone')],
    ['book_copy', 'strad', book('Bob', 1), repaired('minecraft:bone')],
    ['shulker_empty', 'ward', repaired('minecraft:shulker_box'), shulker('minecraft:white_shulker_box', 1)],
    ['shulker_partial', '11', shulker('minecraft:shulker_box', 1), shulker('minecraft:white_shulker_box', 27)],
    ['shulker_full', 'wait', shulker('minecraft:shulker_box', 27), shulker('minecraft:white_shulker_box', 26)],
    [
      'firework_color',
      'pigstep',
      {
        item: 'minecraft:firework_rocket',
        nbt: `{Fireworks:{Explosions:[{Type:0b,Colors:[I;${RED_FIREWORK}]}]}}`,
        components: { 'minecraft:fireworks': { explosions: [{ shape: 'small_ball', colors: [RED_FIREWORK] }] } },
      },
      repaired('minecraft:blue_wool'),
    ],
  ] as const
).map(([name, disc, match, miss]) => ({ name, input: `minecraft:music_disc_${disc}`, match, miss }))

const milling = (input: string, results: Json[]): Json => ({ type: 'create:milling', ingredients: [{ item: input }], results, processingTime: 50, processing_time: 50 })

/** 繰り返しを書いていない組み立て工程（TP-SEQ-READ）。プレスの段が1つ。0.5.1 は 5 回、6.0 は 1 回でできる */
export const SEQUENCE = { input: 'minecraft:nautilus_shell', between: 'minecraft:heart_of_the_sea', output: 'minecraft:emerald' } as const
const sequence = (): Json => {
  const between = made(SEQUENCE.between)[0]
  return {
    type: 'create:sequenced_assembly',
    ingredient: { item: SEQUENCE.input },
    transitionalItem: between,
    transitional_item: between,
    sequence: [pressing([{ item: SEQUENCE.between }], SEQUENCE.between)],
    results: made(SEQUENCE.output),
  }
}

function recipes(modern: boolean, forge: boolean): Record<string, Json> {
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
    mill_two: milling('minecraft:conduit', [...made('minecraft:red_dye'), ...made('minecraft:green_dye')]),
    no_loops: sequence(),
    ...Object.fromEntries(Object.entries(FILLS).map(([mb, [item, result]]) => [`fill_${mb}`, filling(modern, forge, Number(mb), item, result)])),
    // NBT の付いた物ができるレシピ
    ...Object.fromEntries(NBT_MILLS.map(({ name, input, match, miss }) => [`nbt_${name}`, milling(input, [miss, match].map((r) => ({ ...made(r.item)[0], ...(modern ? { components: r.components } : { nbt: r.nbt }) })))])),
    // デプロイヤーと扇風機が使わないレシピ（0.5.1-g から。TP-RECIPE-MANUAL-ONLY）
    deploy_manual_only: { type: 'create:deploying', ingredients: [{ item: 'minecraft:lantern' }, { item: 'minecraft:stick' }], results: made('minecraft:brick') },
    deploy: { type: 'create:deploying', ingredients: [{ item: 'minecraft:soul_lantern' }, { item: 'minecraft:stick' }], results: made('minecraft:brick') },
    smoke_manual_only: cooking('smoking', 'minecraft:lantern', modern),
    smoke: cooking('smoking', 'minecraft:soul_lantern', modern),
    smelt_manual_only: cooking('smelting', 'minecraft:observer', modern),
    smelt: cooking('smelting', 'minecraft:dropper', modern),
    blast_manual_only: cooking('blasting', 'minecraft:dispenser', modern),
    blast: cooking('blasting', 'minecraft:piston', modern),
    polish_manual_only: { type: 'create:sandpaper_polishing', ingredients: [{ item: 'minecraft:barrel' }], results: made('minecraft:brick') },
    polish: { type: 'create:sandpaper_polishing', ingredients: [{ item: 'minecraft:beehive' }], results: made('minecraft:brick') },
    // 名前で除くのは作業台のレシピだけ
    create_manual_only: { type: 'create:mixing', ingredients: [{ item: 'minecraft:cauldron' }, { item: 'minecraft:anvil' }], results: made('minecraft:flint') },
  }
}

/** フォルダの名前で結果が変わる物（TP-RECIPE-FOLDER）。1つ目はフォルダごとに別の物になり、2つ目は 1.18、3つ目は 1.21 のタグのフォルダだけにある */
export const FOLDER_ITEMS: readonly string[] = ['minecraft:spyglass', 'minecraft:clock', 'minecraft:compass']

/** データパックの中のパスと JSON。1.18 と 1.21 のフォルダを両方持つ。ゲームは自分の版のフォルダだけを読む。forge は、1.20.1 までの Forge に渡すとき */
export function rigPackFiles(forge = false): Record<string, unknown> {
  const files: Record<string, unknown> = { 'pack.mcmeta': { pack: { pack_format: 9, supported_formats: [9, 48], description: 'MineCircuit' } } }
  for (const [folder, tags, modern] of [['recipes', 'items', false], ['recipe', 'item', true]] as const) {
    const all = {
      ...recipes(modern, forge),
      folder: pressing([{ item: FOLDER_ITEMS[0] }], modern ? 'minecraft:green_dye' : 'minecraft:red_dye'),
      folder_tag: pressing([{ tag: 'rigs:folder' }], 'minecraft:feather'),
    }
    for (const [name, json] of Object.entries(all)) files[`data/rigs/${folder}/${name}.json`] = json
    files[`data/rigs/tags/${tags}/pressed.json`] = { values: ['minecraft:cake'] }
    files[`data/rigs/tags/${tags}/folder.json`] = { values: [FOLDER_ITEMS[modern ? 2 : 1]] }
  }
  return files
}
