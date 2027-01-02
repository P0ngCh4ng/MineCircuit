// レシピの共通の形と、Mod ごとの読み方（RecipeFormat）の決まり（docs/design.md「レシピ（Mod ごとの読み方）」）。
// jar の data/<namespace>/recipes/（1.21 は recipe/）と、Modpack の kubejs/data/ のレシピ JSON から、
// 読み方の表（index.ts）にある種類だけを読み、材料・処理時間・できる物だけを残す。KubeJS のスクリプトのレシピは、
// スクリプトを作り物の KubeJS で動かして集める（kubejsScripts/。#145）。
// ここには Mod の名前を出さない。Mod ごとの読み方は <mod>Recipes.ts に置く。

import type { ItemChanges } from '../itemChanges'
import { formatSnbt, parseSnbtCompound } from '../../nbt/snbt'
import type { ScriptRunSummary } from '../kubejsScripts/scriptTypes'
import type { ItemDataFiles } from '../itemData'
import type { ModLoader } from '../modMetadata'

/** レシピ1つ分。IndexedDB に保存し、Worker にも送るので、ただのデータだけにする */
export interface ProcessingRecipe {
  /** `create:milling/wheat`（namespace と、recipes/ の下のパス） */
  readonly id: string
  /** 種類の ID（`create:milling`、`minecraft:smelting`） */
  readonly type: string
  /** 材料のアイテムの ID（`minecraft:wheat`） */
  readonly items: string[]
  /** 材料のタグ（`forge:ores/iron`） */
  readonly tags: string[]
  /** 処理時間（tick）。書いていなければ 0 */
  readonly duration: number
  /** できる物（#127）。液体は含めない */
  readonly results: RecipeResult[]
  /** 液体の材料の ID（`minecraft:water`）。液体を材料にする種類だけが持つ（#235） */
  readonly fluids?: string[]
  /** 液体の材料のタグ（`c:honey`、`#` なし）。液体を材料にする種類だけが持つ（#235） */
  readonly fluidTags?: string[]
  /** 液体の材料の量（1つ目の液体の材料の `amount`）。書いていなければ持たない（#282） */
  readonly fluidAmount?: number
  /** 材料の並び。並びのある種類（作業台など）だけが持つ（#235） */
  readonly grid?: CraftingGrid
  /** 熱の条件。熱の要る種類のレシピで、条件があるものだけが持つ（#283） */
  readonly heat?: HeatRequirement
  /**
   * アイテムの材料の並び（1つが1つの材料。同じ物を2つ使うなら2つ並ぶ）。Create の処理のレシピだけが持つ（#283。TP-RECIPE-INGREDIENT-LIST）。
   * 作業台のレシピは grid から数える
   */
  readonly ingredients?: CraftingIngredient[]
  /** 液体の材料の並び（1つが1つの材料）。液体を材料にする種類だけが持つ（#283） */
  readonly fluidIngredients?: FluidIngredient[]
  /** できる液体の ID。液体ができる種類（ベイスンのレシピ・`create:emptying`）で、液体ができるものだけが持つ（#283・#322。TP-BASIN-FLUID-RESULT・TP-SMART-FLUID-PIPE） */
  readonly fluidResults?: string[]
  /** できる液体の量（1つ目の液体の `amount`）。ドレインのレシピ（`create:emptying`）で、書いてあるものだけが持つ（#315・#322。TP-ITEM-DRAIN-AMOUNT・TP-KJS-FLUIDS） */
  readonly fluidResultAmount?: number
  /** 手の物を減らさない（`keepHeldItem`、1.21 は `keep_held_item`）。デプロイヤーのレシピで true のものだけが持つ（#308。TP-DEPLOYER-HELD） */
  readonly keepHeldItem?: boolean
  /** 組み立て工程の途中の物（`transitionalItem`、1.21 は `transitional_item`）。組み立て工程のレシピだけが持つ（#308。TP-SEQ-READ） */
  readonly transitionalItem?: string
  /**
   * 組み立て工程の段のレシピ（書いてあるまま。1つ目の材料の置き換えは計算でする）。組み立て工程のレシピだけが持つ。
   * results は、段を進めた物に置き換わるので使わない
   */
  readonly sequence?: ProcessingRecipe[]
  /** 繰り返しの数（`loops`）。組み立て工程のレシピで、書いてあるものだけが持つ（書いていなければ版で決まる） */
  readonly loops?: number
  /** レシピの JSON の `group`。空でない文字を書いてあるものだけが持つ（KubeJS の条件の group。TP-KJS-FILTERS。#342） */
  readonly group?: string
  /** 機械を名指しするレシピ（Custom Machinery の `custom_machine`）だけが持つ。条件は書いてあるまま（#363。CM-RECIPE） */
  readonly machine?: MachineRecipe
  /** 1回に使う電気（Crafts & Additions の `charging` の `energy`）。その種類だけが持つ（#364。AD-CA-CHARGING） */
  readonly energy?: number
  /** 1 tick に使える電気の上限（Crafts & Additions 1.3.3 からの `charging` の `maxChargeRate`）。書いてあるときだけ持つ（AD-CA-CHARGING） */
  readonly maxChargeRate?: number
  /** 電気で動く機械のレシピ（TechReborn）だけが持つ。時間は duration、できる物は results（docs/techreborn.md「レシピ」） */
  readonly powered?: PoweredRecipe
  /** 物を溶かす・溶けた液体を混ぜる・型に流すレシピ（Hephaestus）だけが持つ。時間は duration、型からできる物は results（docs/hephaestus.md「レシピ」） */
  readonly molten?: MoltenRecipe
  /** 物を砕いて、確率でいろいろな物を出すレシピ（Extractinator）だけが持つ。items・tags・results は空（docs/extractinator.md「レシピ」） */
  readonly loot?: LootRecipe
  /** できた物をよそう入れ物の ID（Farmer's Delight の調理鍋）。書いてあるものだけが持つ（docs/farmers-delight.md「レシピ」） */
  readonly servedIn?: string
  /** 使う道具（Farmer's Delight のまな板）だけが持つ */
  readonly tool?: CraftingIngredient
  /** 材料の液体（物の材料なら 1 バケツ）に対する、できる液体の量の比（Ad Astra）。その種類だけが持つ（docs/ad-astra.md「レシピ」） */
  readonly ratio?: number
  /** 物の山 1 つにまとめて使うレシピ（Astral Additions の `shimmer_transmute`）だけが持つ（docs/astral-additions.md「レシピ」） */
  readonly batch?: StackBatch
  /** 材料の個数と、気体・注入物を使うレシピ（Mekanism）だけが持つ（docs/mekanism.md「機械」） */
  readonly measured?: MeasuredRecipe
  /** 気体・液体を使うレシピ（Mekanism）だけが持つ（docs/mekanism.md「気体と液体の機械」） */
  readonly flux?: FluxRecipe
  /** レーザーの基部で出る物のレシピ（Industrial Foregoing）だけが持つ。レンズは items、できる物は results か fluidResults（docs/industrial-foregoing.md「レーザー」） */
  readonly drill?: DrillRecipe
  /** 石工工場で作る石のレシピ（Industrial Foregoing）だけが持つ。できる物は results（docs/industrial-foregoing.md「石工工場」） */
  readonly stonework?: StoneworkRecipe
  /** 左右のブロックから物を作るレシピ（Create Mechanical Extruder）だけが持つ。材料は ingredients と fluidIngredients（docs/create-mechanical-extruder.md） */
  readonly extruding?: ExtrudingRecipe
  /** 電圧の段のある機械のレシピ（GregTech）だけが持つ。時間は duration（docs/gregtech.md「レシピ」） */
  readonly tiered?: TieredRecipe
  /** ローダーがレシピを登録する条件。項目の名前（`fabric:load_conditions` など）→ 書いてあるままの中身。条件を書いたものだけが持つ（#376。TP-RECIPE-CONDITIONS） */
  readonly conditions?: Readonly<Record<string, unknown>>
  /** `forge:conditional` の包みに書いた条件（なければ空）。包みの中のレシピだけが持つ */
  readonly wrapper?: Readonly<Record<string, unknown>>
  /** 条件に合わないときに、代わりに登録するレシピ（`forge:conditional` の `recipes` の次のもの）。あるものだけが持つ */
  readonly otherwise?: ProcessingRecipe
  /** レシピの JSON の文字。素材をまとめる Mod（Almost Unified）か、`recipe.json` を使うスクリプトのある Modpack を読むあいだだけ持つ */
  readonly source?: string
}

/** 左右のブロックから物を作るレシピの条件（Create Mechanical Extruder。CX-RECIPE-READ） */
export interface ExtrudingRecipe {
  /** 真下に置くブロックの ID。null は何でもよい */
  readonly catalyst: string | null
  /** 1 つ作るのに押す回数 */
  readonly bonks: number
  /** 要る回転数。書いていなければ 0 */
  readonly minSpeed: number
  /** 高さとバイオームの条件（書いてあるまま） */
  readonly world: readonly string[]
}

/** レーザーの基部で出る物の中身（Industrial Foregoing。IF-RECIPE-READ） */
export interface DrillRecipe {
  /** できる物がタグのとき、そのタグ。物なら results に入る */
  readonly outputTag?: string
  /** 高さの範囲ごとの重み。前から探して、始めに合うものを使う */
  readonly depths: readonly { readonly min: number; readonly max: number; readonly weight: number; readonly only: readonly string[]; readonly not: readonly string[] }[]
  /** 近くに要る生き物の ID */
  readonly entity?: string
}

/** 石を作るのに要る量と、減る量（mB。Industrial Foregoing。IF-RECIPE-READ） */
export interface StoneworkRecipe {
  readonly water: { readonly need: number; readonly uses: number }
  readonly lava: { readonly need: number; readonly uses: number }
}

/** 電圧の段のある機械のレシピの中身（GregTech。GT-RECIPE-READ） */
export interface TieredRecipe {
  /** 1 tick に使う電気の電圧（EU）。段もこれで決まる。使わないものは持たない */
  readonly use?: number
  /** 使う電流。1 なら持たない */
  readonly amps?: number
  /** 1 tick に作る電気（EU）。発電機だけが持つ */
  readonly make?: number
  readonly inputs: readonly TieredInput[]
  readonly fluidsIn: readonly TieredFluid[]
  readonly outputs: readonly TieredOutput[]
  readonly fluidsOut: readonly TieredFluid[]
  /** 動く条件の種類（`cleanroom` など） */
  readonly conditions?: readonly string[]
}

/** 材料1つ分。どれか1つが合えばよい */
export interface TieredInput {
  readonly items: readonly string[]
  readonly tags: readonly string[]
  readonly count: number
  /** 回路の番号。回路の材料だけが持つ */
  readonly circuit?: number
  /** なくなる確率（0〜1）。必ずなくなるものは持たない */
  readonly chance?: number
}

export interface TieredFluid {
  readonly fluids: readonly string[]
  readonly tags: readonly string[]
  /** mB */
  readonly amount: number
  readonly chance?: number
}

export interface TieredOutput {
  readonly item: string
  readonly count: number
  /** できる確率（0〜1）。必ずできるものは持たない */
  readonly chance?: number
}

/** 気体・液体などの種類（Mekanism） */
export type Substance = 'fluid' | 'gas' | 'infusion' | 'pigment' | 'slurry'

/** 気体・液体の量 */
export interface FluxAmount {
  readonly kind: Substance
  readonly id: string
  readonly tag?: true
  readonly amount: number
}

/** 気体・液体を使うレシピの中身（Mekanism。MK-FLUX-READ） */
export interface FluxRecipe {
  readonly inputs: readonly FluxAmount[]
  readonly outputs: readonly FluxAmount[]
  /** 逆の向き（気体を液体にする） */
  readonly back?: { readonly inputs: readonly FluxAmount[]; readonly outputs: readonly FluxAmount[] }
  /** 1 回の tick */
  readonly duration?: number
  /** 1 tick に足す電気 */
  readonly power?: number
  /** 電気に掛ける数 */
  readonly factor?: number
}

/** 材料の個数と、気体・注入物を使うレシピの中身（Mekanism。MK-RECIPE-READ） */
export interface MeasuredRecipe {
  /** ingredients の並びごとの個数 */
  readonly counts: readonly number[]
  /** 1 つ目の材料から除く物 */
  readonly except?: CraftingIngredient
  /** 使う気体か注入物。タグなら tag が true。物を気体か注入物に変えるレシピでは、できるもの */
  readonly chemical?: { readonly id: string; readonly tag?: true; readonly amount: number }
  /** 確率でできる副産物。results には入れない */
  readonly secondary?: RecipeResult
}

/**
 * 物の山 1 つにまとめて使うレシピの、山の個数の決まり。`exact` は count 個ちょうどの山だけ、`multiple` は count 個ごとに 1 回分（余りは消える）、
 * `any` は何個の山でも 1 回分
 */
export interface StackBatch {
  readonly count: number
  readonly mode: 'exact' | 'multiple' | 'any'
}

/** 読み方の表にない種類のレシピ。中身は読まず、KubeJS のスクリプトが元にするときのために JSON のまま持つ（TP-KJS-FOR-EACH。#376） */
export interface OtherRecipe {
  readonly id: string
  readonly type: string
  /** レシピの JSON（空白を除いた文字） */
  readonly json: string
}

/** 機械を名指しするレシピの中身。条件の意味は計算の側で決める（設計のルール 3） */
export interface MachineRecipe {
  /** 機械の ID（`createastral:distillery`） */
  readonly id: string
  /** 探す順。大きいものから。書いていなければ 0 */
  readonly priority: number
  /** 条件の並び（JSON の1つずつ。`type` はどれも namespace 付き） */
  readonly requirements: readonly Readonly<Record<string, unknown>>[]
  /** スクリプトの `.jei()` のあと。このあとに書いた条件は画面に出すだけで、レシピの条件に入らない */
  readonly displayOnly?: boolean
}

/** 電気で動く機械のレシピの中身（TechReborn。TR-RECIPE-READ） */
export interface PoweredRecipe {
  /** 1 tick に使う電気（E）。核融合炉では作る電気 */
  readonly power: number
  /** 材料の並び。個数と NBT の条件を持つ */
  readonly inputs: readonly PoweredIngredient[]
  /** 機械のタンクの液体（使うものか、できるもの）。amount は droplet（1 バケツ = 81,000） */
  readonly tank?: { readonly fluid: string; readonly amount: number }
  /** 高炉に要る熱 */
  readonly heat?: number
  /** 核融合炉の点火に要る電気（E） */
  readonly startPower?: number
}

/** 電気で動く機械の材料1つ分 */
export interface PoweredIngredient {
  readonly items: readonly string[]
  readonly tags: readonly string[]
  /** 入れ物の中の液体。holders は入れ物の ID（書いていなければどれでもよい） */
  readonly fluid?: { readonly id: string; readonly holders?: readonly string[] }
  readonly count: number
  /** 物の NBT。`empty` は NBT のない物だけ。文字は、この NBT と同じ物だけ（SNBT） */
  readonly nbt?: 'empty' | { readonly snbt: string }
}

/** 溶かす・混ぜる・型に流すレシピの中身（Hephaestus。HP-RECIPE-READ）。液体の量は droplet（1 バケツ = 81,000） */
export interface MoltenRecipe {
  /** 溶かす物か、型にする物。どれか1つが合えばよい。なければ空（型のいらないレシピ） */
  readonly item: readonly MoltenIngredient[]
  /** 入れる液体（混ぜる液体・型に流す液体・燃料）。1つが1つの材料で、その中のどれか1つが合えばよい */
  readonly fluids: readonly (readonly MoltenFluid[])[]
  /** できる液体。1つ目が主で、ほかは副産物 */
  readonly outputs: readonly MoltenOutput[]
  /** 要る温度。燃料では、燃えるときの温度 */
  readonly temperature: number
  /** 型がなくなる */
  readonly consumed?: true
  /** できた物を、型の枠に置く */
  readonly switchSlots?: true
  /** できる物をタグで書いてあるときの、そのタグ。results は空になる */
  readonly resultTag?: string
}

/** 溶かす物か型にする物の条件1つ分 */
export interface MoltenIngredient {
  /** 全部に合う物だけ */
  readonly every: readonly CraftingIngredient[]
  /** どれかに合う物は除く */
  readonly except?: readonly CraftingIngredient[]
  /** NBT のない物だけ */
  readonly plain?: true
}

/** 液体と量。id か tag のどちらか1つを持つ */
export interface MoltenFluid {
  readonly id?: string
  readonly tag?: string
  readonly amount: number
}

export interface MoltenOutput {
  readonly fluid: string
  readonly amount: number
  /** 鉱石の倍率の種類。書いてあれば、設定の倍率で量が変わる */
  readonly rate?: 'metal' | 'gem'
  /** 傷んだ物から取れる量の刻み。書いてあれば、傷みの分だけ量が減る */
  readonly unit?: number
}

/** 物を砕いて、確率でいろいろな物を出すレシピの中身（Extractinator。EX-RECIPE-READ） */
export interface LootRecipe {
  /** 材料。どれか1つが合えばよい */
  readonly input: CraftingIngredient
  /** 1つずつ、別に確率で決まる */
  readonly drops: readonly LootDrop[]
}

export interface LootDrop {
  /** できる物。この中から1つを、同じ確率で選ぶ */
  readonly items: readonly string[]
  readonly tags: readonly string[]
  /** できる確率（0〜1） */
  readonly chance: number
  /** 個数。min から max までが同じ確率 */
  readonly min: number
  readonly max: number
}

/** 液体の材料1つ分。どれか1つが合えばよい */
export interface FluidIngredient {
  /** 液体の ID（`minecraft:water`） */
  readonly fluids: string[]
  /** 液体のタグ（`c:milk`、`#` なし） */
  readonly fluidTags: string[]
  /** 液体の NBT（薬の液体の種類など）。書いてあるものだけが持つ。1.18 の `nbt` は `tag`、1.21 の `components` は `components`（#376） */
  readonly nbt?: ResultNbt
}

/** レシピの熱の条件。`heated` は熱する、`superheated` は強く熱する */
export type HeatRequirement = 'heated' | 'superheated'

/** 1マス分の材料。どれか1つが合えばよい */
export interface CraftingIngredient {
  readonly items: string[]
  readonly tags: string[]
  /** 代わりに使える物を足さない（Yttr の `yttr:no_substitution`。TP-RECIPE-SUBSTITUTES）。書いてあるものだけが持つ */
  readonly exact?: true
  /** 物の NBT の条件（Forge の `forge:nbt` と `forge:partial_nbt`。TP-RECIPE-INGREDIENTS。#494）。partial は、書いた項目だけを比べる */
  readonly nbt?: { readonly snbt: string; readonly partial: boolean }
}

/** 作業台などのレシピの材料の並び（docs/create-throughput.md `TP-RECIPE-CRAFTING`） */
export interface CraftingGrid {
  /** 形のあるレシピの並び（上の行から、左から）。null は空き。形のないレシピなら null */
  readonly rows: (CraftingIngredient | null)[][] | null
  /** 形のないレシピの材料（1つが1マス）。形のあるレシピなら空 */
  readonly ingredients: CraftingIngredient[]
  /** 左右を入れ替えた並びも受け付ける */
  readonly mirrored: boolean
}

/** レシピの結果1つ分 */
export interface RecipeResult {
  /** アイテムの ID */
  readonly item: string
  /** 個数。書いていなければ 1 */
  readonly count: number
  /** できる確率（0〜1）。書いていなければ 1 */
  readonly chance: number
  /** できる物の NBT。レシピに書いてあって読めたものだけが持つ（#328） */
  readonly nbt?: ResultNbt
}

/**
 * レシピに書いたできる物の NBT（docs/create-throughput.md の TP-FILTER-ATTRIBUTE「物の NBT」）。
 * key は物のアイテムスタックのどこに入るか（1.18 の `nbt` は `tag`、1.21 の `components` は `components`）。
 * snbt は SNBT（項目を名前順に並べたもの。同じ NBT なら同じ文字）
 */
export interface ResultNbt {
  readonly key: 'tag' | 'components'
  readonly snbt: string
}

/** Modpack のレシピ全体 */
export interface RecipeBook {
  readonly recipes: readonly ProcessingRecipe[]
  /** kubejs/server_scripts/ にレシピを変えるスクリプトがあり、動かしていない・動かせなかった（スクリプトのレシピは入っていない） */
  readonly scriptsChangeRecipes: boolean
  /** スクリプトを動かした結果のまとめ。動かしていなければない（#145） */
  readonly scripts?: ScriptRunSummary
  /**
   * アイテムのタグ（`forge:ores/iron`、`#` なし）→ そのタグに入るアイテムの ID。入れ子のタグはたどって平らにしてある（#127）。
   * Minecraft 本体の jar・jar・kubejs/data のタグをまとめ、KubeJS のスクリプトのタグのイベントを当てはめたもの（動かせたとき）
   */
  readonly itemTags: Readonly<Record<string, readonly string[]>>
  /**
   * 液体のタグ（`c:milk`、`#` なし）→ そのタグに入る液体の ID（流れるものも）。入れ子はたどってある（#284）。
   * 集め方はアイテムのタグと同じ（kubejs/data とスクリプトのものも入る。#310）。Modpack がなければない
   */
  readonly fluidTags?: Readonly<Record<string, readonly string[]>>
  /**
   * ブロックのタグ（`create:fan_transparent`、`#` なし）→ そのタグに入るブロックの ID。入れ子はたどってある（#310）。
   * 集め方はアイテムのタグと同じ。Modpack がなければない。計算の規則のうち、ブロックのタグで決まるものに使う
   */
  readonly blockTags?: Readonly<Record<string, readonly string[]>>
  /**
   * タグを読んだ jar の Mod の ID（本体の jar を読めたら `minecraft`。名前順）。タグの namespace の Mod がここにあれば、
   * そのタグは持ち主の jar の中身を含む（計算の側は内蔵の表で補わない。#316）。Modpack がなければない
   */
  readonly tagOwners?: readonly string[]
  /** ゲームがレシピを探す順を決める値（docs/create-throughput.md の TP-RECIPE-ORDER。#324）。Modpack がなければない */
  readonly order?: RecipeOrderInfo
  /**
   * 物のデータ（エンチャントの最大のレベルと NeoForge の物の data map。io/modpack/itemData.ts。#333）。
   * Minecraft 本体の jar・jar・データパック（#334）・kubejs/data/ のものを読み込みの順にまとめたもの。Modpack がなければない
   */
  readonly itemData?: ItemDataFiles
  /** Mod と KubeJS の起動のスクリプトが変えた、物の決まり（io/modpack/itemChanges.ts。#494）。Modpack がなければない */
  readonly itemChanges?: ItemChanges
  /** 読んだデータパック（ワールドのものと、データパックを足す Mod のもの。TP-RECIPE-DATAPACKS。#334）。Modpack がなければない */
  readonly dataPacks?: DataPackSummary
}

/** 読んだデータパックのまとめ（TP-RECIPE-DATAPACKS。#334）。計算の仮定に載せる */
export interface DataPackSummary {
  /** 読んだワールド（`saves/` の下のフォルダの名前）。選んでいなければ null */
  readonly world: string | null
  /** Modpack にあるワールドの数 */
  readonly worlds: number
  /** 読んだデータパック（`file/<名前>`・`openloader/<パス>`。優先度の低い順） */
  readonly packs: readonly string[]
  /** 読まなかったデータパックとその理由（使わないパック、調べていない Mod のフォルダなど） */
  readonly skipped: readonly string[]
}

/**
 * ゲームがレシピを探す順を決める値（TP-RECIPE-ORDER）。RecipeManager はレシピを Java の HashMap に入れて、その並びで探す。
 * 並びは表の大きさで変わるので、レシピの数を持つ
 */
export interface RecipeOrderInfo {
  /** Minecraft の版（`1.18.2`）。分からなければ null */
  readonly minecraft: string | null
  /** KubeJS（Mod の ID `kubejs`）が入っている */
  readonly kubejs: boolean
  /**
   * レシピのファイルの数（Minecraft 本体の jar・jar・kubejs/data/ の `data/<ns>/recipes/`（1.21 からは `recipe/`）の JSON。
   * 読まない種類のものも数え、同じ ID は1つ）。Minecraft 本体の jar を読めていなければ null
   */
  readonly files: number | null
  /**
   * そのレシピのファイルの ID（同じ ID は1つ。並びは決めない）。ゲームの表をそのまま作り、同じ入れ物に入るレシピの順も決めるのに使う（#334）。
   * Minecraft 本体の jar を読めていなければない
   */
  readonly ids?: readonly string[]
  /** 起動のときにたくさんのレシピを足し引きする Mod の ID（RecipeFormat の dumped）。あれば、レシピの数は分からない */
  readonly changedBy?: string
  /**
   * レシピを足す Mod（Create Slice & Dice）が、すべてのレシピの表の並びで、種類ごとの一覧を作り直すときの、その Mod が足すレシピの数。
   * 作り直す Mod がなければない（TP-RECIPE-ORDER。#494）
   */
  readonly reindexed?: number
}

/** jar・データパックにあるレシピのファイルの ID（読まない種類のものも。TP-RECIPE-ORDER）。フォルダの名前ごと */
export interface RecipeFileIds {
  /** `data/<ns>/recipes/`（1.20.6 まで） */
  readonly recipes: string[]
  /** `data/<ns>/recipe/`（1.21 から） */
  readonly recipe: string[]
}

/** 作り物の KubeJS が、ID を決めずに足したレシピに付ける ID の頭（TP-KJS-IDS）。ゲームでは中身から作る ID になる */
export const SCRIPT_RECIPE_ID_PREFIX = 'kubejs:script/'

/** 作り物の KubeJS がレシピを作るときに渡す値 */
export interface RecipeScriptContext {
  /** スクリプトで作ったレシピの ID を作る */
  nextId(): string
  /** 1.18 の KubeJS のイベント（`onEvent('recipes', …)` で登録したもの）を動かしている（TP-SEQ-READ） */
  readonly legacy: boolean
  /** Modpack の jar に書いた Mod の版（`kubejs_create` → `2101.3.1`）。Mod がない・版が分からなければ null（TP-KJS-CREATE-VERSION。#338） */
  modVersion(modId: string): string | null
  /** KubeJS の jar のローダー。分からなければ null */
  readonly loader?: ModLoader | null
  /** 登録にあると分かる液体の ID か（TP-KJS-FLUID-FIRST。#376） */
  isFluid?(id: string): boolean
  /** 登録にあると分かるアイテムの ID か */
  isItem?(id: string): boolean
  /** タグの最初の物（KubeJS 6 がタグをできる物にするとき。TP-KJS-ITEMS。#494）。分からなければ null */
  firstOfTag?(tag: string): string | null
  /**
   * 材料の中の `/正規表現/`（スクリプトの正規表現も）・`@Mod` を、合うアイテムのどれか（`{ ingredients: [ID…], count }`）に替える
   * （KubeJS 6。TP-KJS-ITEMS。#494）。ほかの版と、登録が分からないときは、そのまま返す
   */
  expand?(value: unknown): unknown
  /**
   * スクリプトが作ったレシピの値なら、足したレシピから外して返す（1.18 の kubejs-create の `dontAdd`。TP-SEQ-READ）。
   * レシピの値でなければ null（何も外さない）
   */
  take(value: unknown): ProcessingRecipe | null
  /**
   * ほかのレシピの中に書いたレシピ（組み立て工程の段の `event.recipes.create.deploying(…)` など。#308）を取り出す。
   * スクリプトが作ったレシピの値なら、足したレシピから外して返す。レシピの JSON なら読む。読めなければ null
   */
  nested(value: unknown): ProcessingRecipe | null
  /** 再現しなかったものを数えて仮定に載せる（2101 の熱の値の `null` など。#346）。省略は数えない */
  note?(name: string): void
}

/** スクリプトのレシピの関数1つ。引数はスクリプトが渡したまま。作れなければ null */
export type RecipeScriptBuilder = (ctx: RecipeScriptContext, args: readonly unknown[]) => ProcessingRecipe | null

/**
 * 作ったレシピの値に続けて呼ぶ関数1つ（`.heated()` など）。レシピを変えて返す。読めない値なら投げる（TP-KJS-SETTERS）。
 * ゲームがレシピを読めなくなる値（使えない段の組み立て工程など）なら null（作り物の KubeJS はレシピを外す。#344）
 */
export type RecipeScriptMethod = (recipe: ProcessingRecipe, args: readonly unknown[], ctx: RecipeScriptContext) => ProcessingRecipe | null

/** 作り物の KubeJS で、ある Mod のレシピを作る関数（kubejsScripts/fakeKubeJs.ts が使う） */
export interface RecipeScriptApi {
  /** `event.recipes.<namespace>.<name>(…)` の name（`mechanicalCrafting` のような書き方も）→ 関数。知らない名前は null */
  builder(name: string): RecipeScriptBuilder | null
  /** 1.18 の `event.recipes.<namespace><Name>(…)`（`createMilling`）の形も受け付ける */
  readonly prefixedNames?: boolean
  /** `event.<name>(…)`（KubeJS が本体のために持つ `event.smelting`・`event.shaped` など） */
  readonly eventMethods?: Readonly<Record<string, RecipeScriptBuilder>>
  /** スクリプトに見せる大域（Mod の KubeJS の連携が足すもの。`CreateItem` など）。note は再現しなかった呼び出しを数える */
  globals?(note: (name: string) => void): Readonly<Record<string, unknown>>
  /**
   * 作ったレシピの値に続けて呼べる関数（`.heated()` など。#283）。名前 → レシピを変える関数。
   * そのレシピに関わらない呼び出しなら、レシピをそのまま返す
   */
  readonly recipeMethods?: Readonly<Record<string, RecipeScriptMethod>>
  /**
   * その版のそのレシピに値の関数 name がないなら、エラーの文（作り物の KubeJS が投げる）。あれば・分からなければ null（TP-KJS-SETTERS。#344）。
   * `processingTime` もここで聞く
   */
  methodError?(recipe: ProcessingRecipe, name: string, ctx: RecipeScriptContext): string | null
  /** jar・kubejs/data のレシピ（`forEachRecipe` で渡したもの）に値の関数を当てはめる版か（TP-KJS-SETTERS。#344）。なければ当てはめない */
  editsExisting?(recipe: ProcessingRecipe, ctx: RecipeScriptContext): boolean
  /** スクリプトで足したレシピを、ゲームが読めるか（材料の数の上限など。TP-KJS-LIMITS）。なければ読めるとする */
  readable?(recipe: ProcessingRecipe, ctx: RecipeScriptContext): boolean
  /**
   * スクリプトが JSON で足したレシピ（`event.custom(json)`・KubeJS 6 の引数が1つの JSON）を読む。type は types のどれか。
   * KubeJS が JSON に書き足す値（いつも書き出す初期値など。#340）を足してから読む。なければ read と同じ
   */
  readJson?(ctx: RecipeScriptContext, id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null
}

/** 起動のときに作るレシピを決めるのに使うもの */
export interface RuntimeRecipeContext {
  /** Mod の ID → 版 */
  readonly modVersions: Readonly<Record<string, string>>
  /** 登録にあると分かるアイテムとブロックの ID */
  readonly items: ReadonlySet<string>
}

/** Mod が起動のときに作るレシピとタグ（TP-RECIPE-RUNTIME） */
export interface RuntimeRecipeFiles {
  /** レシピの ID → 1.21 の形のレシピの JSON */
  readonly recipes: Readonly<Record<string, unknown>>
  /** アイテムのタグの名前 → 中の物の ID */
  readonly itemTags: Readonly<Record<string, string[]>>
}

/** ある Mod（namespace）のレシピの読み方 */
export interface RecipeFormat {
  /** 種類の ID の namespace（`create`・`minecraft`） */
  readonly namespace: string
  /** 読む種類（namespace を外した名前） */
  readonly types: readonly string[]
  /** スクリプトで消しても残る種類。Mod が、読んだレシピをその場で自分の表に入れ、先に入ったものを使い続ける（Hephaestus の燃料） */
  readonly staysWhenRemoved?: readonly string[]
  /** レシピ JSON を読む。type は types のどれか。読めなければ null */
  read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null
  /** 作り物の KubeJS でこの Mod のレシピを作る関数。なければスクリプトからは集めない */
  readonly script?: RecipeScriptApi
  /** Mod が起動のときに、登録にある物から作るレシピ。jar にはない。なければ作らない */
  runtime?(context: RuntimeRecipeContext): RuntimeRecipeFiles
  /** Mod が起動のときに作るレシピのうち、ゲームがフォルダに書き出したもの。アプリで作り直せないほど多い Mod だけが持つ */
  readonly dumped?: DumpedRecipes
}

/** Mod がレシピを書き出すフォルダ（`<root>/data/<namespace>/recipes/<folders のどれか>/`） */
export interface DumpedRecipes {
  readonly modId: string
  /** Modpack のフォルダからのパス */
  readonly root: string
  readonly namespace: string
  readonly folders: readonly string[]
}

/** jar・データパックの中のレシピのパス。1: namespace、2: recipes/ の下のパス（.json なし） */
export const RECIPE_PATH = /^data\/([^/]+)\/recipes?\/(.+)\.json$/

/** 空のレシピのファイルの ID の入れ物 */
export function emptyRecipeFileIds(): RecipeFileIds {
  return { recipes: [], recipe: [] }
}

/** レシピのファイルの ID を、フォルダの名前（`recipes/`・`recipe/`）ごとに入れる。path がレシピのファイルでなければ何もしない */
export function addRecipeFileId(ids: RecipeFileIds, path: string): void {
  const m = /^data\/([^/]+)\/(recipes?)\/(.+)\.json$/.exec(path)
  if (!m) return
  ;(m[2] === 'recipes' ? ids.recipes : ids.recipe).push(`${m[1]}:${m[3]}`)
}

/** レシピを ID でまとめる。同じ ID なら後のものを使う */
export function mergeRecipes<T extends { readonly id: string }>(...lists: readonly (readonly T[])[]): T[] {
  const byId = new Map<string, T>()
  for (const list of lists) for (const r of list) byId.set(r.id, r)
  return [...byId.values()]
}

// ---- 読み方の部品（Mod ごとの読み方から使う） ----

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 作業台の形のレシピを読む（TP-RECIPE-CRAFTING）。並びが読めなければ null。
 * shapeless は `ingredients`、形のあるものは `pattern` と `key`。できる物は `result`。
 * readMirrorFlag なら `accept_mirrored`（`acceptMirrored`）が false のときだけ左右を入れ替えない。そうでなければ常に入れ替えてよい
 */
export function readCraftingRecipe(
  id: string,
  type: string,
  data: Record<string, unknown>,
  shape: { readonly shapeless: boolean; readonly readMirrorFlag: boolean },
): ProcessingRecipe | null {
  const results = readResults([data.result])
  if (results.length === 0) return null
  let grid: CraftingGrid
  if (shape.shapeless) {
    if (!Array.isArray(data.ingredients)) return null
    const ingredients = data.ingredients.map(readIngredient)
    if (ingredients.length === 0 || ingredients.some((i) => i === null)) return null
    grid = { rows: null, ingredients: ingredients as CraftingIngredient[], mirrored: true }
  } else {
    const pattern = data.pattern
    const key = data.key
    if (!Array.isArray(pattern) || !pattern.every((r) => typeof r === 'string') || !isObject(key)) return null
    const rows: (CraftingIngredient | null)[][] = []
    for (const row of pattern as string[]) {
      const cells: (CraftingIngredient | null)[] = []
      for (const c of row) {
        if (c === ' ') {
          cells.push(null)
          continue
        }
        const ing = readIngredient(key[c])
        if (!ing) return null
        cells.push(ing)
      }
      rows.push(cells)
    }
    if (rows.length === 0) return null
    const mirror = data.accept_mirrored ?? data.acceptMirrored
    grid = { rows, ingredients: [], mirrored: !shape.readMirrorFlag || mirror !== false }
  }
  const items = new Set<string>()
  const tags = new Set<string>()
  for (const ing of [...grid.ingredients, ...(grid.rows ?? []).flat()]) {
    for (const i of ing?.items ?? []) items.add(i)
    for (const t of ing?.tags ?? []) tags.add(t)
  }
  return { id, type, items: [...items], tags: [...tags], duration: 0, results, grid }
}

/** namespace のない ID（`book`）は、ゲームが `minecraft:` として読む */
function withDefaultNamespace(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`
}

/** 1マス分の材料を読む。読めなければ null */
export function readIngredient(value: unknown): CraftingIngredient | null {
  const items = new Set<string>()
  const tags = new Set<string>()
  collectIngredients(value, items, tags)
  const exact = isObject(value) && value['yttr:no_substitution'] === true
  const wanted = isObject(value) && (value.type === 'forge:nbt' || value.type === 'forge:partial_nbt') ? resultNbt(value, true) : null
  const nbt = wanted ? { nbt: { snbt: wanted.snbt, partial: (value as Record<string, unknown>).type === 'forge:partial_nbt' } } : {}
  return items.size + tags.size > 0 ? { items: [...items], tags: [...tags], ...(exact ? { exact } : {}), ...nbt } : null
}

/**
 * 液体の材料を集める（#235）。読める形：
 * - 1.18：`{ fluid, amount }`・`{ fluidTag, amount }`
 * - 1.21：`{ type: 'neoforge:single', fluid, amount }`・`{ type: 'neoforge:tag', tag, amount }`・`{ type: 'neoforge:components', fluids, components, amount }`
 */
export function collectFluidIngredients(value: unknown, fluids: Set<string>, tags: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectFluidIngredients(v, fluids, tags)
    return
  }
  if (!isObject(value)) return
  const isFluid = 'amount' in value || 'fluid' in value || 'fluidTag' in value
  if (!isFluid) return
  if (typeof value.fluid === 'string') fluids.add(value.fluid)
  // 1.21 の `neoforge:components`。`fluids` は ID・`#タグ`・その配列
  for (const f of Array.isArray(value.fluids) ? (value.fluids as unknown[]) : [value.fluids]) {
    if (typeof f === 'string') (f.startsWith('#') ? tags : fluids).add(f.replace(/^#/, ''))
  }
  if (typeof value.fluidTag === 'string') tags.add(value.fluidTag)
  if (typeof value.tag === 'string') tags.add(value.tag)
}

/** PneumaticCraft の、液体を入れて持てるタンク */
const PNEUMATIC_TANKS = ['small', 'medium', 'large', 'huge'].map((size) => `pneumaticcraft:${size}_tank`)

/** 液体の入った入れ物の材料に当てはまる物。その液体のバケツとタンク */
export const fluidContainers = (fluid: string): string[] => [`${fluid}_bucket`, ...PNEUMATIC_TANKS]

/**
 * 液体の入った入れ物の材料（PneumaticCraft の `pneumaticcraft:fluid`。TP-RECIPE-INGREDIENTS。#494）か。当てはまる物は、その液体のバケツとタンク。
 * 液体をタグで書いたものは、当てはまる物が分からないので読まない
 */
export function isFluidContainer(value: unknown): value is { fluid: string } {
  return isObject(value) && value.type === 'pneumaticcraft:fluid' && typeof value.fluid === 'string'
}

/** 液体の材料か（`amount`・`fluid`・`fluidTag` を持つもの） */
function isFluidValue(value: unknown): value is Record<string, unknown> {
  return isObject(value) && !isFluidContainer(value) && ('amount' in value || 'fluid' in value || 'fluidTag' in value)
}

/**
 * 材料の並びを読む（TP-RECIPE-INGREDIENT-LIST）。配列の1つの項目が1つの材料（項目が配列なら、そのどれか）。
 * 液体と、読めない項目は除く
 */
export function readIngredientList(value: unknown): CraftingIngredient[] {
  const list = Array.isArray(value) ? value : [value]
  return list.filter((v) => !isFluidValue(v)).flatMap((v) => readIngredient(v) ?? [])
}

/** 液体の材料の並びを読む（1つの項目が1つの材料）。液体でない項目は除く */
export function readFluidIngredientList(value: unknown): FluidIngredient[] {
  const list = Array.isArray(value) ? value : [value]
  const out: FluidIngredient[] = []
  for (const v of list) {
    if (!isFluidValue(v)) continue
    const fluids = new Set<string>()
    const tags = new Set<string>()
    collectFluidIngredients(v, fluids, tags)
    const data = resultNbt(v, true)
    if (fluids.size + tags.size > 0) out.push({ fluids: [...fluids], fluidTags: [...tags], ...(data ? { nbt: data } : {}) })
  }
  return out
}

/** できる物のうち液体の ID（1.18 は `{ fluid, amount }`、1.21 は `{ id, amount }`） */
export function readFluidResults(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const v of value) {
    if (!isObject(v) || !('amount' in v || 'fluid' in v)) continue
    const id = typeof v.fluid === 'string' ? v.fluid : typeof v.id === 'string' ? v.id : null
    if (id !== null) out.push(id)
  }
  return out
}

/** 液体の量。ゲームは整数で読むので、端数を切り捨てる（TP-RECIPE-FLUID-AMOUNT）。1 より小さい値と、数でない値は null */
export function wholeAmount(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.trunc(v) : null
}

/** できる液体の量（1つ目の液体の `amount`。`EmptyingRecipe.getResultingFluid`）。なければ null（#315） */
export function fluidResultAmount(value: unknown): number | null {
  if (!Array.isArray(value)) return null
  const first = value.find((v) => isObject(v) && ('amount' in v || 'fluid' in v))
  const amount = isObject(first) ? first.amount : null
  return wholeAmount(amount)
}

/** 液体の材料の量（最初に見つかった液体の材料の `amount`）。なければ null（#282） */
export function fluidIngredientAmount(value: unknown): number | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const a = fluidIngredientAmount(v)
      if (a !== null) return a
    }
    return null
  }
  if (!isObject(value) || !('fluid' in value || 'fluids' in value || 'fluidTag' in value || 'tag' in value)) return null
  const amount = value.amount
  return wholeAmount(amount)
}

/**
 * できる物を読む。1.18 は `{ item, count?, chance?, nbt? }`、1.21 は `{ id, count?, chance?, components? }`。
 * 液体（1.18 は `{ fluid, amount }`、1.21 は `{ id, amount }`）と、ID が文字列でないものは見ない。
 * `components` はいつも読み、`nbt` は legacyNbt のときだけ読む（1.18 の本体のレシピは Fabric では `nbt` を読まない。#328）
 */
export function readResults(value: unknown, weights = false, legacyNbt = false): RecipeResult[] {
  if (!Array.isArray(value)) return []
  const results: RecipeResult[] = []
  for (const v of value) {
    if (!isObject(v) || 'amount' in v || 'fluid' in v) continue
    const item = typeof v.item === 'string' ? v.item : typeof v.id === 'string' ? v.id : null
    if (item === null) continue
    const count = typeof v.count === 'number' && Number.isFinite(v.count) && v.count >= 1 ? Math.floor(v.count) : 1
    // weights なら、確率を 1 で抑えない（組み立て工程のできる物の重み。#308）
    const chance = typeof v.chance === 'number' && Number.isFinite(v.chance) && v.chance >= 0 ? (weights ? v.chance : Math.min(v.chance, 1)) : 1
    const nbt = resultNbt(v, legacyNbt)
    const id = withDefaultNamespace(item)
    results.push(nbt ? { item: id, count, chance, nbt } : { item: id, count, chance })
  }
  return results
}

/**
 * できる物に書いた NBT。1.21 は `components`（JSON の値）。1.18 の `nbt` は JSON の値か SNBT の文字で、
 * JSON の値は JSON の文字にしてから SNBT として読む（Create の `ProcessingOutput.deserialize`）。なければ・読めなければ null
 */
export function resultNbt(v: Record<string, unknown>, legacyNbt: boolean): ResultNbt | null {
  const read = (key: ResultNbt['key'], text: string): ResultNbt | null => {
    const tag = parseSnbtCompound(text)
    return tag ? { key, snbt: formatSnbt(tag) } : null
  }
  if (isObject(v.components)) return read('components', JSON.stringify(v.components))
  if (!legacyNbt) return null
  if (isObject(v.nbt)) return read('tag', JSON.stringify(v.nbt))
  return typeof v.nbt === 'string' ? read('tag', v.nbt) : null
}

/**
 * 材料から、アイテムの ID とタグを集める。液体は見ない。読める形：
 * - `{item}`・`{tag}`・その配列（入れ子の配列も）
 * - NeoForge のいずれかの材料 `{ type: 'neoforge:compound', ingredients: [...] }`（Mod 連携のレシピ。#139）
 * - 文字列 `"minecraft:wheat"`・`"#c:ores/iron"`（1.21.2 からの形）
 */
export function collectIngredients(value: unknown, items: Set<string>, tags: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectIngredients(v, items, tags)
    return
  }
  if (typeof value === 'string') {
    if (value.startsWith('#')) tags.add(value.slice(1))
    else if (value.includes(':')) items.add(value)
    return
  }
  if (isFluidContainer(value)) {
    for (const id of fluidContainers(value.fluid)) items.add(id)
    return
  }
  // 液体の材料（1.21 は `{ type, tag, amount }`、1.18 は `{ fluid / fluidTag, amount }`）は見ない
  if (!isObject(value) || 'amount' in value || 'fluid' in value || 'fluidTag' in value) return
  if (value.type === 'neoforge:compound') {
    collectIngredients(value.ingredients ?? value.children, items, tags)
    return
  }
  // 中身の入っていない入れ物だけを受け取る材料（1.20.1 の Tinkers' Construct）。中身は見ず、物だけを読む
  if (value.type === 'tconstruct:no_container' && 'match' in value) {
    collectIngredients(value.match, items, tags)
    return
  }
  if (DIFFERENCE_TYPES.has(value.type)) {
    const tag = differenceTag(value.base, value.subtracted)
    if (tag) tags.add(tag)
    return
  }
  if (typeof value.item === 'string') items.add(withDefaultNamespace(value.item))
  // `forge:partial_nbt` は、物を並べて書ける。NBT の条件は readIngredient が読む
  if (value.type === 'forge:partial_nbt') collectIngredients(value.items, items, tags)
  if (typeof value.tag === 'string') tags.add(BLOCK_TAG_TYPES.has(value.type) ? `${BLOCK_TAG_PREFIX}${value.tag}` : value.tag)
}

/**
 * ブロックのタグの材料（NeoForge の `neoforge:block_tag` と、1.20.1 の Create 6.0 の `create:block_tag_ingredient`。泥のミキサーのレシピが使う。TP-RECIPE-INGREDIENTS。#376）を、
 * アイテムのタグと区別する印。`Modpack` が、この名前のアイテムのタグに、ブロックのタグの物を入れる
 */
export const BLOCK_TAG_PREFIX = 'block_tag/'
/**
 * 差の材料（Forge の `forge:difference` と NeoForge の `neoforge:difference`。base から subtracted を除く。TP-RECIPE-INGREDIENTS。#494）を、タグの名前にする印。
 * `difference/<base>|<subtracted>`。どちらも ID と `#` 付きのタグを `,` で並べる。`Modpack` が、この名前のアイテムのタグに、当てはまる物を入れる
 */
export const DIFFERENCE_PREFIX = 'difference/'
const DIFFERENCE_TYPES: ReadonlySet<unknown> = new Set(['forge:difference', 'neoforge:difference'])

/** 差の材料のタグの名前。base が読めないか、差の中にまた差があれば null */
function differenceTag(base: unknown, subtracted: unknown): string | null {
  const [from, without] = [base, subtracted].map((v) => {
    const items = new Set<string>()
    const tags = new Set<string>()
    collectIngredients(v, items, tags)
    return [...items, ...[...tags].map((t) => `#${t}`)].join(',')
  }) as [string, string]
  return from === '' || `${from}${without}`.includes('|') ? null : `${DIFFERENCE_PREFIX}${from}|${without}`
}

/** 差の材料のタグ（DIFFERENCE_PREFIX）の物。tagItems は、ふつうのタグの物 */
export function differenceItems(tag: string, tagItems: (tag: string) => readonly string[]): string[] {
  const [from, without] = tag.slice(DIFFERENCE_PREFIX.length).split('|').map((list) => list.split(',').flatMap((id) => (id.startsWith('#') ? tagItems(id.slice(1)) : [id])))
  const drop = new Set(without)
  return [...new Set(from)].filter((id) => !drop.has(id))
}

const BLOCK_TAG_TYPES: ReadonlySet<unknown> = new Set(['neoforge:block_tag', 'create:block_tag_ingredient'])
