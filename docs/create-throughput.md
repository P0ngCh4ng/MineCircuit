# Create の輸送量と処理時間の仕様

作成日: 2026-10-27 / Issue: #125 / 設計: [design.md](design.md) / 回転の計算: [create-stress.md](create-stress.md)

Create の物を運ぶブロックが1秒に何個運べるか（輸送量）と、機械が1回の処理にかかる時間（処理時間）の規則を、Create のソースコードから読み取ってまとめる。回転数は応力の計算（create-stress.md）の結果を使う。コードは写さず、規則だけを書く。

## 対象と出典

| 環境 | 読んだソース |
| --- | --- |
| Create Astral（Fabric 1.18.2） | [Fabricators-of-Create/create](https://github.com/Fabricators-of-Create/create) の `mc1.18/fabric/dev`（commit `80ecefb`、`mod_version = 0.5.1-i`） |
| Create Astral（Fabric 1.18.2。物の通り道の照合、#280） | 同じリポジトリの commit `730774c`（`mod_version = 0.5.1-f`、Create Astral が使う版）と、Fabric API 1.6.4 の `fabric-transfer-api-v1`（Apache License 2.0）。照合した規則には「Fabric 0.5.1-f で確かめた」と書く |
| ATM10（NeoForge 1.21.1、Create 6.0） | [Creators-of-Create/Create](https://github.com/Creators-of-Create/Create) の `mc1.21.1/dev`（commit `7ff2760`）。違いは下の「バージョンの違い」 |

- Create のコードは MIT License。数値はコードの中の定数で、README の注記に出典を書く（create-stress.md と同じ）。
- 以下、ソースのパスは `src/main/java/com/simibubi/create/` からの相対パス。1 tick は 1/20 秒。
- **規則 ID。** 規則ごとに `TP-` で始まる ID を付ける（create-stress.md の `ST-` と同じ決まり。docs/verification.md「3. 規則の一覧」）。出典と確かめた段階は `tests/verification/rules.ts` に持つ。

## 何を出すか

- **輸送量**：運ぶブロックが、1秒に運べる個数の上限。前後の機械や入れ物の速さで、実際はこれより少なくなる。
- **処理時間**：機械が1回の処理にかかる時間と、1分に処理できる個数の上限。材料の供給が止まらない場合の値。
- どちらもプローブ（ブロックの値）に出す。物の入口を置いたときは、ラインの流れ（入る数・出る数）と律速の機械も出す（下の「律速（#168）」）。
- 計算に使った値には出どころを付ける。回転数の出どころ、設定ファイル、レシピ、仮定の値。

## 設定ファイルの項目

`TP-CONFIG` `create-server.toml`（create-stress.md「設定ファイルの場所」と同じファイル）から読む。なければ初期値。

| 項目 | 初期値 | 使う所 |
| --- | --- | --- |
| `logistics.defaultExtractionTimer` | 8（tick） | ファンネルが取り出す間隔 |
| `recipes.bulkPressing` | false | プレスが1回に押す個数（true ならスタックごと） |
| `recipes.bulkCutting` | false | ソーが1回に切る個数（true ならスタックごと。#282） |
| `fluids.mechanicalPumpRange` | 16（ブロック） | ポンプが圧力を届ける距離（`TP-SPOUT-PUMP`。#284） |
| `fluids.hosePulleyRange` | 128（ブロック） | ホースプーリーが液体を吸う深さ（`TP-SPOUT-HOSE-PULLEY`。#284） |
| `fluids.pipesPlaceFluidSourceBlocks` | true | 管の開いた口が、液体の水源を置くか。false なら置かずに消す（`TP-PUMP-OPEN-SINK`。#332） |
| `recipes.allowStonecuttingOnSaw` | true | ソーが石切台のレシピも使うか（`TP-SAW-STONECUTTING`。#283） |
| `recipes.allowShapedSquareInPress` | true | ベイスンの上のプレスが、作業台の 2×2・3×3 のレシピも使うか（`TP-BASIN-CRAFTING`。#283） |
| `recipes.allowShapelessInMixer` | true | ミキサーが、作業台の形のないレシピも使うか（`TP-BASIN-CRAFTING`。#283） |
| `recipes.allowBrewingInMixer` | true | ミキサーで醸造するか（`TP-BREWING-MIX`。#308） |

手元の Create Astral（2つのワールド）は、`bulkPressing`・`bulkCutting`・`defaultExtractionTimer` は初期値のまま（2026-10-27 に確認）。`recipes.allow*` の3つも初期値のまま（2026-11-30 に `defaultconfigs/` と2つのワールドの `serverconfig/` で確認。初期値は Create Fabric 0.5.1-f（`730774c`）の `infrastructure/config/CRecipes.java`）。`fluids.mechanicalPumpRange` は、`defaultconfigs/` と2つのワールドの `serverconfig/` のどれも **25**、`hosePulleyRange` は 128（2026-11-30 に確認）。Astral ではポンプが 25 ブロック届く。

## 輸送

### ベルト（`create:belt`）

`TP-BELT-RATE`

- 物は1 tick に |回転数| / 480 ブロック進む。1秒に |回転数| / 24 ブロック。
- 物と物の間は1ブロック空く。1秒に通る数は |回転数| / 24 個（の山）。
- 1つの山の個数は、入れたもので決まる。手やデポから入れたら1個、ファンネルや機械アームから入れたら最大 64 個。
- 出すもの：速さ（ブロック/秒）と、1個ずつのときと 64 個ずつのときの輸送量。
- 出典：`content/kinetics/belt/BeltBlockEntity.java`（`getBeltMovementSpeed`）、`content/kinetics/belt/transport/BeltInventory.java`（間隔）

`TP-BELT-ENTRY` ベルトに載せられる間隔。ファンネル・シュート・機械・前のベルトがベルトの同じ所へ次の物を載せられるのは、前の物が、載せた区間から1ブロックを超えて進んだあと。待つ長さは、物が始まる位置で決まる。

- 間隔は ⌊480 × 長さ / |回転数|⌋ + 1 tick。
- 横と上から載せるとき（ファンネル・シュート・横のベルト）：長さは 1 + 1/16 ブロック。物は区間の真ん中より 1/16 ブロック手前から始まる。16 RPM なら 32 tick、32 RPM なら 16 tick。1個ずつなら 37.5 個/分と 75 個/分（ゲームでも同じ）。
- 進む向きの後ろから載せるとき（ソー、前のベルト）：長さは 1 ブロック。
- Create 6 で、まっすぐ前のベルトから渡すとき：長さは 1.26 ブロック。物は 0.26 ブロック手前から始まる。0.5.1 は 1 ブロック。
- シュートから載せるときは、物がシュートの真ん中で待ち、ベルトが空いてから残りを落ちるので、2 tick を足す。シュートは 7 tick に1つの山までしか出さないので、短くても 7 tick。
- 出典：`content/kinetics/belt/transport/BeltInventory.java`（`canInsertAtFromSide`）、`content/kinetics/belt/BeltBlockEntity.java`（`tryInsertingFromSide`）

### 機械アーム（`create:mechanical_arm`）

`TP-ARM-RATE`

- 動く速さ：1 tick に min(256, |回転数|) / 1024 ずつ進み、1 で次の位置に着く。1回の移動は ⌈1024 / min(256, |回転数|)⌉ tick。
- 1往復は、取りに行く移動、置く先を探す、置きに行く移動、取る先を探す、の4つ。探す間も進み具合が 1 に着くまで待つので、どれも移動1回分（N tick）かかる。
  - 置く先を探すのは、進み具合が半分（⌈N / 2⌉ tick）を過ぎたあとの、11 tick ごとの見直しでも終わる。見直しまでの待ちは 0〜10 tick のどれかなので、平均を使う。
  - 1往復の平均 = 3N + ⌈N / 2⌉ +（t = 0〜10 の min(N − ⌈N / 2⌉, t) の平均）tick。64 RPM（N = 16）で 60.7 tick。
- 1回に取る数は最大 64 個（取る先の入れ物の中身による。6.0 は1つの枠から最大 64 個、置く先が受け取れる数まで）。
- 出すもの：1往復の時間と、1個ずつのときと 64 個ずつのときの輸送量。
- 出典：`content/kinetics/mechanicalArm/ArmBlockEntity.java`（`chasedPointProgress`）、`ArmInteractionPoint.java`（`extract` の 64）

### ファンネル（`create:andesite_funnel`, `create:brass_funnel`）

`TP-FUNNEL-RATE`

- 入れ物から取り出すとき、`defaultExtractionTimer`（初期値 8 tick）を数え終えた次の tick に取り出す。間隔は設定の値 + 1 で、初期値なら 9 tick（ゲームで 133 個/分）。
- 1回の数：安山岩のファンネルはフィルターが使えないので **1 個**。真鍮のファンネルは、フィルターの数（生データの `FilterAmount`。0 か、なければ 64）。
- 64 個になるのは、フィルターの数が使えない置き方のとき（ベルトに押し出さないベルトのファンネルなど）。ベルトのファンネル（`*_belt_funnel`）が入れ物から取り出して下に置くとき（`TP-BLOCK-BELT-FUNNEL-PUSH`。#251）も、間隔と数は同じ。
- 出すもの：1回の数と間隔、輸送量の上限（数 × 20 / 間隔 個/秒）。
- 回転とは関係ないので、回転数がなくても出す。
- 出典：`content/logistics/funnel/FunnelBlockEntity.java`（`getAmountToExtract`、`extractionCooldown`）、`foundation/blockEntity/behaviour/filtering/FilteringBehaviour.java`（`FilterAmount`）

### フィルター（#253）

`TP-FILTER`

- 真鍮のファンネル・真鍮のベルトのファンネルは生データの `Filter`、真鍮のトンネルは面ごとの `Filters`（`TP-BRASS-TUNNEL-FILTER`）に、フィルターの物（アイテムスタック）を持つ。安山岩のファンネルにはフィルターがない。
- 空（`id` がない・`minecraft:air`・数（`Count` か `count`）が 0）なら、何でも通す。
- ふつうの物なら、ID が同じ物だけを通す。NBT は比べない（フィルターを1つだけ付けたときは、ゲームも NBT を比べない。`FilterItemStack.test(world, stack)` が `matchNBT` を false で呼ぶ）。
- リストフィルターの中のふつうの物は、リストフィルターの「NBT も比べる」設定に従う（#328）。
  - 0.5.1-f まで：Fabric のリストフィルターは、この設定（`RespectNBT`）をいつも無視する（`ListFilterItemStack` の `shouldRespectNBT` が常に false。Fabric 0.5.1-f で確かめた）ので、Create Astral では NBT を比べないのがゲームと同じ。
  - 0.5.1-g から（1.18.2。版は `TP-VERSION`）：`RespectNBT` が true なら、ID と NBT（`tag`）が同じ物だけを通す（`ItemHandlerHelper.canItemStacksStack`）。ゲームは比べる前に、中の物の `tag` から `Enchantments` と `AttributeModifiers` を消す（`FilterItemStack.of`）。そのため、付呪のある物を入れたリストは、同じ付呪の物を通さない。Fabric 0.5.1-i（`80ecefb`）で確かめた。
  - 6.0：`components` の `create:filter_items_respect_nbt` が true なら、ID が同じで、物の NBT（`components`）が中の物の `components` と同じ物だけを通す（`FilterItem.testDirect` の `ItemStack.isSameItemSameComponents`）。物の NBT が分からないとき（下の `TP-FILTER-ATTRIBUTE`「物の NBT」）と、区別のある物（組み立て工程の途中の物・薬の物。区別は NBT に書かれるが、計算はその NBT の形を持たない）は決まらないので、通すとして仮定に載せる。ID が違えば NBT によらず通さない。
- フィルターで照らす物は、どこで照らしても同じものを使う（#328）：物の ID、区別（variant）、分かっている NBT（`TP-FILTER-ATTRIBUTE` の「物の NBT」）。物の入口の物とレシピでできた物も、区別と NBT を持ったまま運ぶ。
- リストフィルター（`create:filter`）なら、中の物のどれかに合えば通す。通さない一覧（ブラックリスト）なら逆。中の物もフィルターとして同じ読み方をする。中の物がないとき：
  - 0.5.1：`create:filter` そのものだけを通す（`ListFilterItemStack.test` が `FilterItemStack.test` に戻る。Fabric 0.5.1-f で確かめた）。
  - 6.0：`components` があれば、通さない一覧（`create:filter_items` があり `create:filter_items_blacklist` が true）なら何でも通し、ほかは何も通さない（`ListFilterItemStack.test` が `isBlacklist` を返す）。`components` がなければ 0.5.1 と同じ。
  - 1.18.2（0.5.1）：`tag.Items.Items` の各 `id`、`tag.Blacklist`。
  - 1.20.1（6.0。#494）：書き方は 1.18.2 と同じ `tag`。`tag` があって中の物がなければ、通さない一覧なら何でも通し、ほかは何も通さない。`tag` がなければ `create:filter` そのものだけを通す。「NBT も比べる」では、付呪のある物も NBT が同じなら通す（`FilterItemStack.of` が `Enchantments` を消すのは、フィルターそのものの `tag` からだけ）。
  - 1.21.1（6.0）：`components` の `create:filter_items` の各 `item.id`、`create:filter_items_blacklist`。
- 属性フィルター（`create:attribute_filter`）は下の `TP-FILTER-ATTRIBUTE`。ほかのフィルター（ID が `_filter` で終わるもの）は読めないので、何でも通すとして仮定に載せる。
- 使う所：入れるファンネル（合わない物は受け取らない）、取り出すファンネル・押し出すベルトのファンネル（合う物だけを取り出す）、取り込むベルトのファンネル（ベルトの上もデポの上も。合わない物は下を通り過ぎる）、真鍮のトンネル（面ごと）、スマートシュート、機械アームの置く点の見積もり（`TP-ARM-FIRST-ITEM`）、デプロイヤーの手の物（`TP-DEPLOYER-HELD`）、ソー（`TP-SAW-FILTER`）とベイスン（`TP-BASIN-FILTER`）のレシピのできる物。
- 出典：`content/logistics/filter/FilterItemStack.java`（`ListFilterItemStack.test`）、`content/logistics/filter/FilterItem.java`（`testDirect`）

`TP-FILTER-ATTRIBUTE` 属性フィルター（#316）。属性の一覧と、照らし方（一覧の種類）を持つ。

- 一覧の種類：どれか1つに合えば通す（`WHITELIST_DISJ`）、全部に合えば通す（`WHITELIST_CONJ`）、どれかに合えば通さない（`BLACKLIST`）。属性ごとに「反対にする」（合う・合わないを入れ替える）印を持つ。属性が1つもなければ、どれか1つは何も通さず、ほかの2つは何でも通す（6.0。0.5.1 は下）。
- 属性の照らし方：
  - `in_tag`：物がアイテムのタグに入るか。Modpack のアイテムのタグ（`TP-TAG-SOURCES`）で決める。Modpack がないとき、本体のタグ（`minecraft:`）で本体の jar を読めていないときは決まらない。
  - `added_by`：物を足した Mod。0.5.1 は物の ID の namespace（`Registry.ITEM.getKey`）。6.0 は `getCreatorModId`（NeoForge の `CommonHooks.getDefaultCreatorModId`）で、ふつうは ID の namespace だが、本体のエンチャントの本は中のエンチャントが1つならその namespace、ポーション（投げる・残留も）・効能付きの矢は薬の namespace になる。物の NBT が分からなければ決まらない（#323。下の「物の NBT」）。
  - レシピで決まる性質（#308）：洗える（0.5.1 の `standard_trait` の `WASHABLE`、6.0 の `create:washable`）・憑依できる（`HAUNTABLE`・`create:hauntable`）は、物を材料にする `create:splashing`・`create:haunting` のレシピがあるか（扇風機の `canProcess`）。砕ける（`CRUSHABLE`・`create:crushable`）は `create:crushing` か `create:milling`、焼ける（`SMELTABLE`・`create:smeltable`）は `minecraft:smelting`、燻せる（`SMOKABLE`・`create:smokable`）は `minecraft:smoking`、溶鉱炉で焼ける（`BLASTABLE`・`create:blastable`）は `minecraft:blasting` のレシピがあるか（`testRecipe`）。レシピは Modpack のもの（`TP-RECIPE-SOURCES`）で、材料は物の ID とタグで照らす。Modpack がなければ決まらない。
  - 堆肥にできる（`COMPOSTABLE`・`create:compostable`）は、本体の堆肥にできる物の表（`TP-COMPOSTER-CHANCE`）にあれば合う。本体の物（`minecraft:`）で表になければ合わない。Mod の物は、Mod が足しているかもしれないので決まらない。
  - `TP-ITEM-DURABILITY` KubeJS の起動のスクリプトは、物の最大の耐久を変えられる（`item.maxDamage = …`）。起動のスクリプトは動かさないので、変えた値は分からない。その書き方のあるスクリプトに ID がある物は、傷んでいるかだけを決め、「ひどく傷んでいる」は決まらないとして仮定に載せる（#494）。
    - 6.0（NeoForge 21.1）は、堆肥にできるかを data map（`neoforge:compostables`）だけで決める（`ComposterBlock.getValue` が data map の確率を返し、0 より大きければ合う）。Modpack の data map のファイル（下の「物のデータ」）があれば、NeoForge の分（本体の表と同じ）にそれを当てはめて決める。Mod の物も、どのファイルにもなければ合わない。Modpack がなければ上のとおり。
- 物のデータ（#333）：属性に使う、物ごとの値を書いたデータのファイルを、Modpack の Minecraft 本体の jar → jar（名前順。jar の中の jar は外の jar のあと）→ データパックと `kubejs/data/`（`TP-RECIPE-DATAPACKS` の順。#334）の順に読む（タグと同じ順。`TP-TAG-SOURCES`。ただし同じ ID のエンチャントが jar とその中の jar にあれば、外の jar のもの）。ワールドのデータパックは、画面で選んだワールドのものだけ読む。
  - エンチャント（1.21 から。`data/<ns>/enchantment/<名前>.json`）：`max_level`（1〜255 の整数）。同じ ID は後のものを使う。`neoforge:conditions` が書いてあるファイルは、使われるか分からないので、そのエンチャントの最大のレベルは決まらない。形が違うファイルは読まない。
  - NeoForge の data map（`data/neoforge/data_maps/item/furnace_fuels.json`・`compostables.json`）：`replace`（それまでの値を消す）、`values`（物の ID か `#タグ` → 値。値は `{ "burn_time": <数> }`・`{ "chance": <数> }` か数そのもの、`{ "value": …, "replace": … }` の形も読む）、`remove`（物の ID か `#タグ`、または `{ "key": … }`）。ファイルの順に、`replace` → `values` を書いた順 → `remove` を当てはめる（NeoForge の `DataMapLoader`）。タグは Modpack のアイテムのタグ（入れ子をたどったもの）で照らす。`neoforge:conditions` が書いてあるファイルや値は、当てはまるか分からないので、それが物に関わるなら決まらない。形が違うファイルは読まない（ゲームもそのファイルを使わない）。
  - NeoForge 自身の data map（NeoForge の jar にあり、Modpack の mods/ にはない）は、本体の燃料の表（`vanillaItems.ts`）と堆肥の表（`composter.ts`）を、最初のファイルとして使う（NeoForge 21.1 の `furnace_fuels.json`・`compostables.json` と同じ中身）。
  - 0.5.1 の `standard_trait` は、書いてある性質の名前のうち `StandardTraits` の順（`DUMMY`・`PLACEABLE`・`CONSUMABLE`・`FLUID_CONTAINER`・`ENCHANTED`・`MAX_ENCHANTED`・`RENAMED`・`DAMAGED`・`BADLY_DAMAGED`・`NOT_STACKABLE`・`EQUIPABLE`・`FURNACE_FUEL`・`WASHABLE`・`HAUNTABLE`・`CRUSHABLE`・`SMELTABLE`・`SMOKABLE`・`BLASTABLE`・`COMPOSTABLE`）で最初のものを使う（`readNBT`）。
  - 1.20.1 の 6.0 の書き方（#494）：`tag.MatchedAttributes` の要素に、`attributeId`（1.21.1 の `type` と同じ名前）と、属性ごとの項目を書く（`ItemAttribute.saveStatic`）。項目は、`in_tag` が `tag`、`added_by` が `modId`、`has_enchant` が `enchantId`、`shulker_fill_level` が `level`、`has_color` が `color`（番号）、`has_fluid` が `fluidId`、`has_name` が `name`、`book_author` が `author`、`book_copy` が `generation`。属性が1つも読めなければ、0.5.1 と同じく、そのものだけを通す。
    - 0.5.1 の書き方も読む（`AllItemAttributeLegacyDeserializers`）。ただし名前が変わった `color`・`shulker_level` は読まずに飛ばす（読むのは `has_color`・`shulker_fill_level`）。Forge 1.20.1 のサーバーで、飛ばすことを確かめた。
    - 照らし方：物の NBT は 1.18.2 と同じ `tag` から読む。`added_by`・液体の入れ物は 6.0 と同じ（牛乳の液体は `minecraft:milk`）。色のタグは `forge:dyes/<色>`。絨毯と馬鎧は装備の物に入らない。
  - ほかの属性は下の表（#323）。
- 物の NBT（#323）：属性の多くは物の NBT（1.18.2 は `tag`、1.21.1 は data component の `components`）で決まる。計算が物の NBT を知っているのは次の物だけ。
  - 設計図に保存された物：デプロイヤーの手の物（生データの `HeldItem`。手の物がフィルターに合うか。`TP-DEPLOYER-HELD`）。保存された NBT をそのまま読む。物の通り道は物の入口から始まるので、ベルト・デポ・入れ物に保存された物は運ばない。
  - 計算が作った、区別（variant）のある物：組み立て工程の途中の物と薬の物（docs/design.md「物と液体の ID のほかの区別」）。組み立て工程の段・薬の種類のほかに、属性に関わる NBT を持たない（`SequencedAssemblyRecipe.advance` は途中の物を新しく作り、スパウト・ミキサーは薬の種類だけを書く）。6.0 の `added_by` は、薬の物なら薬の namespace。
  - レシピの JSON に NBT が書いてある、できる物（#328）：Create の処理のレシピ（組み立て工程の最後の段でできる物も。#330）は、できる物を書いたとおりに新しく作る（`ProcessingOutput.rollOutput` が書いた物を写す）ので、NBT が全部分かる。0.5.1 は `results` の各項目の `nbt`（JSON の値か、SNBT の文字。値は JSON の文字にしてから SNBT として読む。`ProcessingOutput.deserialize` の `TagParser.parseTag`）を物の `tag` にする。6.0 は `components`（`ItemStack` の書き方）を物の `components` にする。JSON の値は SNBT と同じ読み方で NBT にする（数は小数点がなければ int、あれば double、`true`・`false` は byte）ので、ゲームが data component を書く型とは違うことがあるが、属性の照らし方は数の型を見ない。本体のレシピの結果は、1.21.1 なら `components` を読む。1.18.2 の本体のレシピ（Fabric）と、機械で作る作業台のレシピ（`create:mechanical_crafting`。本体の読み方を使う）は `nbt` を読まない。SNBT が読めなければ、書いていないのと同じにする。
  - 組み立て工程の段のレシピに書いたできる物（`TP-SEQ-STEP`。ソーのフィルターは、段を進めた物ではなく、これを照らす。`getResultItem`）も、書いた NBT で照らす（#330）。段を進めた途中の物は、上の区別のある物。
  - ほかの物（物の入口の物、NBT を書いていないレシピでできた物、KubeJS のスクリプトで作ったレシピでできた物）は、NBT が分からない。NBT で決まる属性は決まらないとして仮定に載せる。
  - NBT の違う物は、ID と区別が同じでも別の物として運ぶ（物の通り道の輪の見分けも、届く物・できる物の記録も）。
- 本体の物の性質（#323）：最大の数・最大の耐久・食べ物・ブロックを置く物（`BlockItem`）・装備の場所・燃料・染料の物（`DyeItem`）は、本体の物（`minecraft:`）なら物の ID で決まる。値は Minecraft 1.18.2・1.21.1 のもの（`calc/create/vanillaItems.ts`。最大の数は `calc/vanillaStackSize.ts`。出典は下）。両方の版にある物は、燃料と装備の場所のほかは同じ値。Mod の物は Mod のコードで決まるので、これらで決まる属性は決まらない。
  - 1.21.1 では最大の数・最大の耐久・食べ物も data component だが、本体がそれを物ごとに書き換えることはない（コマンドで書いたときだけ）。NBT が分からない物は、物の ID の値とみなす。NBT が分かる物は、書き換えた値（`minecraft:max_stack_size`・`minecraft:max_damage`）があればそれを使う。
  - 同じ考えで、本体の物の NBT のうち、本体が特定の物にしか付けないもの（署名された本の著者と写しの世代は `minecraft:written_book` だけ）は、ほかの本体の物には付いていないとみなす。
- 属性の表（0.5.1 は `standard_trait` の名前か属性の名前、6.0 は `type`。「NBT」は NBT が分かる物の照らし方、「分からないとき」は NBT が分からない物の扱い）：

| 属性（0.5.1 / 6.0） | 照らし方 | 分からないとき |
| --- | --- | --- |
| `DUMMY`（0.5.1 だけ） | 何にも合わない | 合わない |
| `PLACEABLE` / `create:placeable` | ブロックを置く物（`BlockItem`）か | 本体の物は表で決まる。Mod の物は決まらない |
| `CONSUMABLE` / `create:consumable` | 食べ物か（0.5.1 は `isEdible`、6.0 は `minecraft:food`） | 本体の物は表で決まる |
| `FLUID_CONTAINER` / `create:fluid_container` | 液体の入れ物の口を持つか（Fabric の `FluidStorage.ITEM`、NeoForge の `FluidHandler.ITEM`）。6.0 は下の「6.0 の液体の入れ物」 | 0.5.1 はいつも決まらない（Mod のコードが付ける）。6.0 は NBT によらない |
| `ENCHANTED` / `create:enchanted` | NBT：`Enchantments`（6.0 は `minecraft:enchantments`）が空でない。エンチャントの本の `StoredEnchantments` は見ない（`isEnchanted`） | 決まらない |
| `MAX_ENCHANTED` / `create:max_enchanted` | NBT：エンチャントのどれかが、そのエンチャントの最大のレベル以上か。下の「エンチャントの最大のレベル」 | 決まらない |
| `RENAMED` / `create:renamed` | NBT：`display.Name`（文字列）があるか。6.0 は `minecraft:custom_name` があるか | 決まらない |
| `DAMAGED` / `create:damaged` | 耐久のある物（最大の耐久が 0 より大きく、`Unbreakable`（6.0 は `minecraft:unbreakable`）がない）で、NBT の `Damage`（6.0 は `minecraft:damage`）が 0 より大きいか。`Damage` がなければ 0 | 本体の物で耐久のないものは合わない。ほかは決まらない |
| `BADLY_DAMAGED` / `create:badly_damaged` | `DAMAGED` で、`Damage` ÷ 最大の耐久 > 3/4 | `DAMAGED` と同じ |
| `NOT_STACKABLE` / `create:not_stackable` | 最大の数が 1 か、耐久のある物で傷んでいる（`isStackable` の反対） | 本体の物は表で決まる（耐久のある本体の物は、どれも最大の数が 1） |
| `EQUIPABLE` / `create:equipable` | 装備の場所が手でないか（0.5.1 は `LivingEntity.getEquipmentSlotForItem`、6.0 は `Equipable.get`）。盾は左手なので合わない。6.0 は絨毯（ラマ）と馬鎧（馬）も体なので合う | 本体の物は表で決まる |
| `FURNACE_FUEL` / `create:furnace_fuel` | 燃料か。0.5.1 は `AbstractFurnaceBlockEntity.getFuel`、6.0 は NeoForge の data map（`neoforge:furnace_fuels`）。燃料の物と燃料のタグの物（`minecraft:non_flammable_wood` に入る物を除く）が合う | 燃料の物・タグの物なら合う。本体の物でどれでもなければ合わない（Mod が本体の物を燃料に足すことは考えない。堆肥と同じ）。Mod の物でタグに入らなければ決まらない。タグが分からなければ決まらない。6.0 で Modpack の data map のファイル（上の「物のデータ」）があれば、本体の表にそれを当てはめた data map に入るか（燃える時間が 0 より大きいか）で決める。入らない Mod の物は、Mod のコード（`getBurnTime`）で燃料になるかもしれないので決まらない |
| `WASHABLE` など | 上の「レシピで決まる性質」 | NBT によらない |
| `in_tag`・`added_by` | 上 | `added_by` は上 |
| `in_item_group` / `create:in_item_group` | クリエイティブのタブに入るか | いつも決まらない（タブの中身は Mod のコードが決める） |
| `has_enchant` / `create:has_enchant` | NBT：物のエンチャント（エンチャントの本は `StoredEnchantments`、6.0 は `minecraft:stored_enchantments`）に、その ID があるか | 決まらない |
| `shulker_level` / `create:shulker_fill_level` | 本体のシュルカーボックス（`shulker_box` と 16 色）か。NBT：中身の数で、空（`empty`）・途中（`partial`）・いっぱい（`full`）。0.5.1 は `BlockEntityTag`、6.0 は `minecraft:container`。`LootTable`（6.0 は `minecraft:container_loot`）があれば合わない。中身が 27 個（6.0 は一番大きい枠の番号 + 1 が 27）なら、どの枠も最大の数まで入っていればいっぱい。最大の数は表で、Mod の物なら決まらない | シュルカーボックスでない本体の物は合わない。ほかは決まらない |
| `color` / `create:has_color` | 色の一覧に、その色があるか。下の「色」 | 本体の物は、花火のロケット（0.5.1 は花火の星も）でなければ決まる。Mod の物は決まらない（染料の物（`DyeItem`）か分からない） |
| `has_fluid` / `create:has_fluid` | 0.5.1（Fabric 0.5.1-f）は、物の液体を読む処理が空なので、何にも合わない。6.0 は液体の入れ物の口の中身（下の「6.0 の液体の入れ物」） | 0.5.1 は合わない。6.0 は NBT によらない |
| `has_name` / `create:has_name` | NBT：名前の文字が属性の名前と同じか。名前がなければ空の文字。0.5.1 は `display.Name` の JSON の文字（`text` と `extra`）。翻訳などの文字は決まらない。6.0 は下の「6.0 の名前」 | 決まらない |
| `book_author` / `create:book_author` | NBT：著者が属性の名前と同じか。0.5.1 はどの物でも `author`、6.0 は `minecraft:written_book_content` の `author`。なければ空の文字 | 署名された本でない本体の物は空の文字とみなす。ほかは決まらない |
| `book_copy` / `create:book_copy` | NBT：写しの世代が属性の世代と同じか。0.5.1 は署名された本（`WrittenBookItem`）で NBT があれば `generation`（なければ 0）、ほかは -1。6.0 は `minecraft:written_book_content` の `generation`（なければ 0）、なければ -1 | 署名された本でない本体の物は -1 とみなす。ほかは決まらない |
| `astralsorcery_amulet`・`astralsorcery_constellation`・`astralsorcery_crystal`・`astralsorcery_perk_gem`（0.5.1 だけ） | NBT の `astralsorcery` の中（`amuletEnchantments` の `ench`・`type`、`constellation` か `constellationName`、`crystalProperties.attributes` の `property`、`attribute_modifiers` の `type`）。星座は、ID に `shifting_star_` を含む物なら、ID からそれを除いたもの | Astral Sorcery には 1.18.2 の版がないので、`astralsorcery` の NBT はないとみなして決める |

- 色（`color`・`create:has_color`。`ColorAttribute.findMatchingDyeColors`）：
  - 染料の物の色があれば、その色だけ。染料の物（本体の 16 色の `<色>_dye`）ならその色。でなければ、色の順（白・橙・赤紫・空・黄・黄緑・桃・灰・薄灰・青緑・紫・青・茶・緑・赤・黒）に、その色の染料のタグ（0.5.1 は `c:<色>_dyes`（Porting Lib の ForgeTags）、6.0 は `c:dyes/<色>`）に入る最初の色。6.0 は黒のタグを見ない（NeoForge の `DyeColor.getColor` が `BLACK.getId()` の手前までしか見ない）。
  - 染料の物の色がなければ、花火の爆発の色と、ID の名前（namespace を除く）が `<色>_` で始まる色（#333）。
    - 花火の爆発：0.5.1 は花火のロケットの `Fireworks.Explosions`（compound のリスト）の各要素と、花火の星の `Explosion`。6.0 は花火のロケット・花火の星の `minecraft:fireworks` の `explosions` の各要素（6.0 の花火の星は、ふつう `minecraft:firework_explosion` を持ち `minecraft:fireworks` を持たないので、NBT が分からない花火の星は爆発がないとみなす）。
    - 爆発の色は `Colors`・`FadeColors`（6.0 は `colors`・`fade_colors`）の数で、花火の色がその数と同じ染料の色（`DyeColor.byFireworkColor`）。同じ数の色がなければ、その数は何の色にもならない。0.5.1 は int の配列だけを読む（`getIntArray`）。6.0 は int の配列か数のリスト（data component の読み方）。
    - 花火の色（`DyeColor` の3つ目の値。1.18.2 と 1.21.1 で同じ）：白 15790320、橙 15435844、赤紫 12801229、空 6719955、黄 14602026、黄緑 4312372、桃 14188952、灰 4408131、薄灰 11250603、青緑 2651799、紫 8073150、青 2437522、茶 5320730、緑 3887386、赤 11743532、黒 1973019。
- エンチャントの最大のレベル（`MAX_ENCHANTED`・`create:max_enchanted`。#333）：
  - 照らすエンチャント：0.5.1 は `EnchantmentHelper.getEnchantments`（エンチャントの本は `StoredEnchantments`、ほかは `Enchantments`）。各要素の `id`（namespace がなければ `minecraft:`）と `lvl`（整数にして 0〜255 に収める）。登録されていない ID は飛ばす（本体の namespace で表にない ID は登録されていないとみなす）。同じ ID が2つあれば後のもの。6.0 は `minecraft:enchantments` だけ（`getTagEnchantments`。エンチャントの本の `minecraft:stored_enchantments` は見ない）。
  - エンチャントがなければ合わない。どれかのレベルが最大のレベル以上なら合う。最大のレベルが分からないエンチャントがあり、ほかで合わなければ決まらない。
  - 最大のレベル：1.21.1（6.0）は上の「物のデータ」のエンチャントのファイル、なければ本体の 1.21.1 の値。1.18.2（0.5.1）は本体の 1.18.2 の値（`Enchantment.getMaxLevel` はコード）。Mod のエンチャントは、1.18.2 では決まらない。Mod が本体のエンチャントの最大のレベルをコードや設定で変えることは考えない。
  - 本体の値（`calc/create/vanillaEnchantments.ts`）：1.18.2 と 1.21.1 で同じ値。1.18.2 の「範囲攻撃」は `minecraft:sweeping`（1.21.1 は `minecraft:sweeping_edge`）。`swift_sneak` は 1.19、`breach`・`density`・`wind_burst` は 1.21 から。
- 6.0 の液体の入れ物（`create:fluid_container`・`create:has_fluid`。#333）：NeoForge 21.1 の `CapabilityHooks.registerFallbackVanillaProviders` は、クラスが `BucketItem` そのものの物と、牛乳の液体が有効なら牛乳のバケツに、`FluidBucketWrapper` を付ける（Create 6.0 は `NeoForgeMod.enableMilkFluid` を呼ぶ）。中身は1つで、バケツの液体（空のバケツは `minecraft:empty`、牛乳のバケツは `neoforge:milk`）。NBT によらない。
  - 本体の物：`minecraft:bucket`（`minecraft:empty`）・`water_bucket`（`minecraft:water`）・`lava_bucket`（`minecraft:lava`）・`milk_bucket`（`neoforge:milk`）が入れ物。ほかの本体の物は入れ物でない（粉雪・魚のバケツはクラスが違う）。
  - Create の物：`create:honey_bucket`（`create:honey`）・`create:chocolate_bucket`（`create:chocolate`。Registrate の `bucket()` は `BucketItem` を作る）が入れ物。ほかの Create の物は入れ物でない（Create 6.0 は物に液体の入れ物の口を付けない）。
  - ほかの Mod の物は、Mod のコードが付けるので決まらない。Mod が本体・Create の物に口を付けることは考えない。
- 6.0 の名前（`create:has_name`。#333）：`minecraft:custom_name`（JSON の文字）の文字（上の 0.5.1 と同じ読み方）を、もう一度 JSON として読む（Gson のゆるい読み方）。名前がなければ空の文字。文字が空なら空の文字。英字か `_` で始まり、英字・数字・`_` だけの文字（`true`・`false`・`null` を大文字小文字によらず除く）は、そのまま JSON の文字として読まれるので、その文字。ほかの文字は、読み方が込み入るので決まらない。
- 属性の値の読み方（上の「読み方」の続き）：0.5.1 は `has_enchant: { id }`、`shulker_level: { id }`（`empty`・`partial`・`full`。なければ何にも合わない）、`color: { id }`（色の番号。なければ紫、0〜15 の外なら白）、`has_fluid: { id }`、`has_name: { name }`、`book_author: { author }`、`book_copy: { generation }`（なければ 0）、Astral Sorcery は `{ enchName, enchType }`・`{ constellation }`・`{ property }`・`{ type }`。6.0 は `value` に、エンチャント・液体の ID、`empty`・`partial`・`full`、色の名前、名前、著者、世代（数）。
- 決まらない属性があっても、ほかの属性で結果が決まれば（どれか1つで合う属性がある、全部で合わない属性がある、通さない一覧で合う属性がある）、その結果を使う。決まらなければ、通すとして仮定に載せる。
- 読み方：
  - 1.18.2（0.5.1）：`tag.WhitelistMode`（0・1・2 の順に上の3つ）、`tag.MatchedAttributes` の各要素。要素は属性の名前の項目（`in_tag: { space, path }`、`added_by: { id }`、`standard_trait: { <性質>: 1b }` など）と `Inverted`。属性の名前は登録の順（`standard_trait`・`in_tag`・`in_item_group`・`added_by`・`has_enchant`・`shulker_level`・`color`・`has_fluid`・`has_name`・`book_author`・`book_copy`・Astral Sorcery の4つ）に探し、どれもなければその要素を飛ばす（`ItemAttribute.fromNBT`）。`tag` がない、または属性が1つもなければ、ふつうの物と同じく `create:attribute_filter` そのものだけを通す（`FilterItemStack.of`・`AttributeFilterItemStack.test` が `super.test` に戻る）。
  - 1.21.1（6.0）：`components` の `create:attribute_filter_whitelist_mode`（`whitelist_disj`・`whitelist_conj`・`blacklist`。なければ `whitelist_disj`）と `create:attribute_filter_matched_attributes` の各要素 `{ attribute: { type, value }, inverted }`（`type` は `create:in_tag`・`create:added_by` など、`value` はタグの名前・Mod の ID）。`components` がなければ、そのものだけを通す。`components` があれば、属性がなくても上の一覧の種類で決める（`FilterItemStack.of`）。
- リストフィルターの中の属性フィルターも、同じ読み方をする。
- 出典：0.5.1 は `content/logistics/filter/FilterItemStack.java`（`AttributeFilterItemStack`）・`ItemAttribute.java`（`StandardTraits`。Fabric 0.5.1-f で確かめた）・`kinetics/fan/processing/AllFanProcessingTypes.java`（`canProcess`）。6.0 は `content/logistics/filter/FilterItemStack.java`・`AttributeFilterWhitelistMode.java`、`content/logistics/item/filter/attribute/`（`ItemAttribute`・`AllItemAttributeTypes`（`testRecipe`・`singleton`）・`attributes/InTagAttribute`・`AddedByAttribute`）、`AllDataComponents.java`。#323 の属性は、0.5.1 は `content/logistics/filter/attribute/`（`EnchantAttribute`・`ShulkerFillLevelAttribute`・`ColorAttribute`・`FluidContentsAttribute`・`ItemNameAttribute`・`BookAuthorAttribute`・`BookCopyAttribute`・`astralsorcery/`）と Porting Lib 1.2.1304（`TagUtil.getColorFromStack`）・ForgeTags 2.1（`DyeColorBixin`。染料のタグの名前）、6.0 は `attributes/` の同じ名前のクラスと NeoForge 21.1（`DyeColor.getColor`・`CommonHooks.getDefaultCreatorModId`・`data/neoforge/data_maps/item/furnace_fuels.json`）。本体の物の性質（`vanillaItems.ts`）は、利用者の PC にある Minecraft 1.18.2・1.21.1 の jar で、`Items` の各物の最大の数・最大の耐久・食べ物・`BlockItem` か・装備の場所（1.18.2 は `LivingEntity.getEquipmentSlotForItem`、1.21.1 は `Equipable.get`）・燃料（`AbstractFurnaceBlockEntity.getFuel`）を調べ、物の ID の表に書き直した（1.18.2 は 1100 個、1.21.1 は 1332 個。両方にある物で違ったのは、1.21.1 で絨毯・馬鎧が体の装備になったことと、燃料の柵・柵のゲートが物からタグになったことだけ）。#333 は、Create 6.0 の `AllItemAttributeTypes.maxEnchanted`・`attributes/ColorAttribute`・`FluidContentsAttribute`・`ItemNameAttribute`・`Create.java`（`enableMilkFluid`）・`AllFluids.java`（`bucket()`）と Create Fabric 0.5.1-f の `ItemAttribute.StandardTraits.maxEnchanted`・`attribute/ColorAttribute`、NeoForge 21.1.266 のクラスファイルとデータ（`CapabilityHooks`・`FluidBucketWrapper`・`ComposterBlock.getValue`・`data/neoforge/data_maps/item/compostables.json`・`furnace_fuels.json`）。エンチャントの最大のレベルは、利用者の PC にある Minecraft 1.18.2 の jar の `Enchantments` と各エンチャントのクラスの `getMaxLevel`、1.21.1 の jar の `data/minecraft/enchantment/*.json` の `max_level` を、ID と数の表に書き直した。花火の色は 1.18.2・1.21.1 の `DyeColor` の値。

### シュート（`create:chute`, `create:smart_chute`）

`TP-CHUTE-RATE`

- 扇風機がなければ、物は重力で1秒に 4 マス落ちる。
- 扇風機の風があれば、風の強さ / 64 マス/秒（最大 20）。この版では扇風機の風は計算せず、重力だけで出す。扇風機がつながっているときは仮定に載せる。
- 1つのシュートには1つの山（最大 64 個）が入る。輸送量は、1個ずつなら 4 個/秒、64 個ずつなら 256 個/秒。
- 出典：`content/logistics/chute/ChuteBlockEntity.java`（`getItemMotion`）

`TP-CHUTE-PASS` シュートが次の山を受け取るまでの時間。中の物が下へ出るまで、次の物は入らない。

- 上から渡された物は 6 tick で下へ出る。真上の入れ物から自分で取り出すときは、取り出す 1 tick を足して 7 tick。
- シュートが2つ以上つながっているときは 8 tick。下のシュートが空くまで、物が真ん中（0.5）で待つから。
- 1回に送れるのは山1つ。1個ずつなら、1つのシュートで 200 個/分、2つ以上つなぐと 150 個/分。
- 扇風機がつながっているときは、この数で抑えない。
- 出典：`content/logistics/chute/ChuteBlockEntity.java`（`tick`・`handleDownwardOutput`）。Create Astral と ATM10 のサーバーで測った値と合った（2026-12-30）。

## 機械の処理時間

レシピの処理時間（`processingTime`、tick）を使う機械がある。どのレシピかの決め方は下の「レシピ」。

### メカニカルプレス（`create:mechanical_press`）

`TP-PRESS-TIME`

- 1回押す動きは 240 進むと終わる。1 tick に s = ⌊1 + (60 − 1) × min(|回転数| / 512, 1)⌋ 進む。
- 半分（120）で下りきり、そこで一度止まって押す。終わるのは 240 を超えた次の tick。1回は H = ⌈120 / s⌉ + ⌊120 / s⌋ + 2 tick。
- 1回で1個を押す。`bulkPressing` が true ならスタックごと。
- 型押し（バサンの上での圧縮）も同じ動き。
- レシピの処理時間は使わない。
- 出典：`content/kinetics/press/PressingBehaviour.java`（`CYCLE = 240`、`getRunningTickSpeed`）

### メカニカルミキサー（`create:mechanical_mixer`）

`TP-MIXER-TIME`

- 混ぜる時間 P = clamp(⌊log2(⌊512 / |回転数|⌋)⌋ × ⌈r × 15⌉ + 1, 1, 512) tick。r はレシピの処理時間 / 100（処理時間が 0 か書いていなければ 1）。
- 1回の処理は、下ろす 20 tick + P + 上げる 20 tick。1回でレシピ1回分。
- 混ぜ終えたときに次の材料がそろっていれば、上げずに次を混ぜる。材料が続くときは P + 1 tick ごとに1回。処理できる数はこれで計算する。
- 材料は2つ下のバサンの中身（生データ）から探す。
- 出典：`content/kinetics/mixer/MechanicalMixerBlockEntity.java`（`tick`）

`TP-MIXER-REFILL` 液体を待つミキサー。レシピの液体が 500 mB より多いと、ベイスンのタンク（1000 mB）には1回分しか入らない。混ぜ終えたときに次の液体がないので、毎回上げ下ろしする。

- 1回は 20 + P + max(20, 液体が溜まるまでの tick) tick。上げる間も液体は溜まる。
- 液体が溜まるまでの tick は、管で送る量（`TP-BASIN-FLUID-RATE`）で決まる。管で送る量で抑えないときは 0。
- 例：パンの生地（水 1000 mB）を 128 RPM で混ぜると 71 tick（16.9 個/分）。ゲームと一致した。

### 石臼（`create:millstone`）

`TP-MILLSTONE-TIME`

- 1個ごとに、残り時間をレシピの処理時間から始め、1 tick に clamp(⌊|回転数| / 16⌋, 1, 512) ずつ減らす。0 以下で1個できる。残り時間を決める tick では減らないので、1個にかかるのは ⌈処理時間 / 速さ⌉ + 1 tick。
- 出典：`content/kinetics/millstone/MillstoneBlockEntity.java`

### 粉砕ホイール（`create:crushing_wheel`）

`TP-CRUSHING-TIME`

- 2つのホイールの間に入ったスタックをまとめて処理する。速さ s = |回転数| / 50 × 4。
- 残り時間をレシピの処理時間から始める。結果ができるまでは、1 tick に clamp(s / ⌊log2(個数)⌋, 0.25, 20) ずつ減らす（1個なら 20）。20 を切ったら結果ができ、そのあとは clamp(s, 0.25, 20) ずつ減らし、0 以下で外に出す。
- 出すもの：1個ずつ入れたときと、64 個まとめて入れたときの時間。
- 物を出し終えた次の tick に、次の物が入る。材料が続くときの1回は、上の時間に 1 tick を足す。上がシュートなら 2 tick を足す（シュートの真ん中で待っていた物が落ちる時間）。
- レシピが分からないときの処理時間は 100（Create のコードの値）。
- 出典：`content/kinetics/crusher/CrushingWheelControllerBlockEntity.java`

`TP-CRUSHING-OUTLET` 出口の待ち。できた物が2種類以上のとき、下のブロックが1つずつしか受け取らなければ、2種類目からは前の物が進むまで中に残る。残っている間は、次の物が入らない。

- 1種類の待ち：下がシュートなら 6 tick（1 tick に 0.2 ブロックで1ブロック落ちて、出るまで）。下がベルトなら `TP-BELT-ENTRY` の間隔。ほかは 0。
- 1回の時間は、下のブロックが受け取るのにかかる時間より短くならない。1種類につき、シュート1つなら 6 tick、シュートが2つ以上つながっていれば 8 tick、ベルトなら `TP-BELT-ENTRY` の間隔。
- 待つ回数は、1回の処理で出る物の種類の数の平均 − 1。確率 c の物が n 個分の処理で出る割合は 1 − (1 − c)^n。

### メカニカルソー（`create:mechanical_saw`）

`TP-SAW-TIME`

- 入れたスタックをまとめて処理する。時間 = レシピの処理時間 × max(1, ⌊個数 / 5⌋)。
- 1 tick に clamp(|回転数| / 24, 1, 128) ずつ減らし、5 を切ったら結果ができ、残りを 20 にして同じ速さで減らす。
- レシピが分からないときの処理時間は 50（Create のコードの値）。
- 出典：`content/kinetics/saw/SawBlockEntity.java`（`start`、`tick`）

### デプロイヤー（`create:deployer`）

`TP-DEPLOYER-TIME`

- 速さ v = clamp(|回転数| × 2, 8, 512)。伸びる 1000、縮む 1000、待つ 500 を、1 tick に v ずつ進める。1回で1つの動作。
- 下の物を処理するときは、片道が E = ⌈1000 / v⌉ + 1 tick で、終わりの待ちは次の物を待つ間に済む。デポの上なら 2E tick で1個。ベルトの上なら `TP-BELT-MACHINE-GAP`。
- レシピの処理時間は使わない。
- 出典：`content/kinetics/deployer/DeployerBlockEntity.java`

`TP-DEPLOYER-RECIPE` ベルト・デポの2段上のデプロイヤーが使うレシピ（#308）。下の物と手の物（生データの `HeldItem`）で、次の順に探し、最初に見つかったものを使う（`DeployerBlockEntity.getRecipe`、`DeployerRecipeSearchEvent.addRecipe`。優先度が今のものより大きいときだけ探すので、同じ優先度の後のものは使わない）。

1. 手の物が紙やすり（`create:sand_paper`・`create:red_sand_paper`）なら、紙やすりで磨くレシピ（`create:sandpaper_polishing`。材料は下の物だけ）。0.5.1 は、合うものがなければほかを探さず、物は変わらずに通る。6.0 は 2 に進む（`TP-VERSION`）。
2. 組み立て工程の段のレシピ（`TP-SEQ-STEP`。優先度 100）。段のレシピの材料の1つ目が下の物、2つ目が手の物に合うもの。
3. 手で使うレシピ（`create:deploying`。優先度 50）。材料の1つ目が下の物、2つ目が手の物に合うもの（ID とタグ）。
4. 物を当てるレシピ（`create:item_application`。優先度 50。3 が見つかれば使わない）。材料の並びは 3 と同じ。

- 0.5.1-g からと 6.0 は、見つけたレシピが `_manual_only` なら、その種類のレシピはないものとする（`CAN_BE_AUTOMATED`。同じ種類のほかのレシピは探さず、次の種類へ進む。0.5.1-f までは調べない。`TP-RECIPE-MANUAL-ONLY`）。
- 合うものが2つ以上なら、ゲームがレシピを探す順（`TP-RECIPE-ORDER`。1 と 3・4 は `getRecipeFor`）で最初のものを使い、仮定に載せる（`TP-RECIPE-TIE` と同じ）。
- 合うレシピがなければ、デプロイヤーは動かず、物は変わらずに通る（`BeltDeployerCallbacks.onItemReceived` の `PASS`）。処理できる数は出さない。
- レシピを使うときは、1回の動作（`TP-DEPLOYER-TIME`）で1個処理し、できる物はレシピの `results`（確率は期待値）。物の流れの表示では、1回の動作のあいだ止まる。
- Modpack がなければ、手の物で変わるか分からないので、物は変わらずに通るとして仮定に載せる（処理できる数は 1回の動作で出す）。
- 出典：`kinetics/deployer/DeployerBlockEntity.java`（`getRecipe`）、`BeltDeployerCallbacks.java`（`onItemReceived`・`activate`）、`DeployerRecipeSearchEvent.java`

### ベルトの上の機械

`TP-BELT-MACHINE-GAP` ベルトの2段上のプレスとデプロイヤーは、処理の間だけ物を止める。次の物は1ブロック後ろで待っているので、離してから次の物が真下に着くまで G = ⌈480 / |ベルトの回転数|⌉ tick かかる。

- プレス：H + G − 1 tick で1個（H は `TP-PRESS-TIME`）。
- デプロイヤー：E + max(E, G) tick で1個（E は `TP-DEPLOYER-TIME`）。縮む間に次の物が来る。
- アドオンの機械（Crafts & Additions のテスラコイル）：T + G tick で1個（T は処理の tick。`AD-CA-CHARGING`）。
- 出典：`content/kinetics/belt/behaviour/BeltProcessingBehaviour.java`、`content/kinetics/press/BeltPressingCallbacks.java`、`content/kinetics/deployer/BeltDeployerCallbacks.java`

### 組み立て工程（`create:sequenced_assembly`。#308）

`TP-SEQ-READ` 組み立て工程のレシピの読み方。

- 材料は `ingredient`（1つ）、途中の物は `transitionalItem`（1.21 は `transitional_item`。`{ item }`・`{ id }`）、段は `sequence`（段のレシピの JSON の並び）、できる物は `results`、繰り返しは `loops`。
- 段のレシピの種類は `create:deploying`・`create:pressing`・`create:cutting`・`create:filling`（`IAssemblyRecipe` を持つもの）。ほかの種類の段があれば、ゲームは読み込みで失敗するので、組み立て工程ごと読まない。ほかの Mod が足した段の種類も読まない。途中の物か段がないものも読まない。
- 段 i のレシピの ID は `<組み立て工程の ID>_step_<i>`（0 始まり）。段のレシピの1つ目の材料は、最初の段は「途中の物か、組み立て工程の材料」、ほかの段は「途中の物」に置き換わる（`SequencedRecipe.fromJson`）。
- できる物の `chance` は重みで、ゲームは重みの合計で割った割合で1つを選ぶ（`rollResult`）。計算は割合を期待値として、できる物ごとに分けて流す。
- 繰り返しを書いていなければ、1.20.1 までは 0.5.1 も 6.0 も 5（`SequencedAssemblyRecipe` のコンストラクタ）、1.21.1 の 6.0 は 1（`optionalFieldOf("loops", 1)`）（`TP-VERSION`。1.20.1 は #494）。
- KubeJS のスクリプトでは `event.recipes.create.sequenced_assembly(できる物, 材料, [段のレシピ…])`（1.18 は `createSequencedAssembly`）に `.transitionalItem(…)`・`.loops(n)` を付ける。段には `event.recipes.create.deploying(…)` などで作ったレシピの値か、レシピの JSON を書く。できる物の確率は `Item.of(…).withChance(重み)`（1.21.1 は `CreateItem.of(物, 確率)`）。どの決まりで読むかは kubejs-create の版で決める（`TP-KJS-CREATE-VERSION`）。
- `TP-KJS-SEQ` スクリプトの組み立て工程は、kubejs-create の版（`TP-KJS-CREATE-VERSION`）ごとに次のように読む。
  - **1802（1.18.2。確かめた）**：kubejs-create 1802 の `SequencedAssemblyRecipeJS.create` と同じにする（#324）。
    - 途中の物を書かなければ `create:precision_mechanism`、繰り返しを書かなければ 4 を付ける（あとの `.transitionalItem(…)`・`.loops(n)` で変わる）。
    - 段を前から順に見る。スクリプトで作ったレシピの値（`event.recipes.createDeploying(…)`・`event.custom(…)` など）は、足したレシピから外す（`dontAdd`。それだけのレシピとしては足さない）。
    - 段に使えない種類のレシピの値か、レシピの値でないもの（JSON をそのまま書いたものなど。`Object must be a recipe`）があれば、そこで止まり、組み立て工程は足さない（KubeJS はエラーをログに出し、スクリプトは続ける。`RecipeFunction`）。止まるまでに見た段（止まった段がレシピの値ならそれも）は足さず、そこより後の段のレシピは、それだけのレシピとして残る。段が1つもなければ足さない。
    - 出典：Create Astral の jar の kubejs-create（1802.2.4）の `SequencedAssemblyRecipeJS`、KubeJS（1802.5.5）の `RecipeJS.dontAdd`・`RecipeEventJS`・`RecipeFunction`（利用者の PC の jar のクラスファイルを読んだ）
  - **2101（1.21.1。確かめた。#338）**：kubejs-create 2101.3.1 のスキーマ（`data/create/kubejs/recipe_schema/sequenced_assembly.json`）と、KubeJS 2101.7.2 の作り方に合わせる。
    - 値は `results`・`ingredient`・`sequence`・`transitional_item`・`loops` の順で、引数は3〜5つ（`sequenced_assembly(できる物, 材料, 段, 途中の物, 繰り返し)`。KubeJS は、スキーマの値の頭から、要る値の数より多い引数の並びを作る。`RecipeSchema.constructors`）。`.transitionalItem(…)`・`.loops(n)` でも付けられる（値の名前を camelCase にした関数）。
    - 途中の物と繰り返しを書かなければ、レシピの JSON に書き出さない。スキーマは初期値（`create:incomplete_precision_mechanism`・5）を持つが、KubeJS は `always_write` のない初期値を書き出さない（`KubeRecipe.initValues`・`serialize`）。Create 6.0 は `transitional_item` がないと読み込めない（`SequencedAssemblyRecipeSerializer` の `CODEC`）ので、途中の物のない工程は計算に使わない。繰り返しは Create の初期値（6.0 は 1。`TP-SEQ-READ`）。
    - 段は、前から順にレシピの値（`event.recipes.create.deploying(…)`・`event.custom(…)` の値）を受け取り、それだけのレシピとしては足さない（`NestedRecipeComponent.wrap` が `newRecipe = false` にし、`RecipesKubeEvent.applyChanges` が足したレシピから外す）。
    - レシピの値でない段（スクリプトのオブジェクト `{ type: … }`・文字など。`NestedRecipeComponent` が受け取るのは Gson の `JsonObject` だけ）があれば、そこでエラーになり、組み立て工程は足さない（KubeJS はエラーをログに出し、スクリプトは続ける。`RecipeTypeFunction.call`）。そこまでの段のレシピは足さず、後の段のレシピは残る。段が1つもなければ足さない。
    - 段に使えない種類のレシピの値があっても KubeJS は工程を作るが、Create が読み込めないので工程はない。段のレシピは、どれもそれだけでは足さない。
    - できる物の確率は 0〜1 に抑えてから重みとして割る（`TP-KJS-ITEMS`）。
    - 出典：kube-mods/KubeJS-Create の main（`b1f7084`、2101.3.1）の `recipe_schema/`・`KubeCreateOutput`、KubeJS 2101.7.2-build.381 の `NestedRecipeComponent`・`KubeRecipeEventOps`・`RecipesKubeEvent`・`RecipeTypeFunction`・`RecipeSchema`・`RecipeConstructor`・`KubeRecipe`・`ListRecipeComponent`（利用者の PC の jar のクラスファイル）、Create 6.0 の `SequencedAssemblyRecipeSerializer`
  - **1902・2001（1.19.2・1.20.1。確かめた。#340）**：kubejs-create 1902.2.4（Forge・Fabric）と 2001.3.0（Forge）の `SequencedAssemblyRecipeSchema` と、KubeJS 6 の本体（1902.6.2・2001.6.5。この2つは同じ作り方）に合わせる。2101 と同じ読み方で、できる物の確率だけが違う。
    - 値は `results`・`ingredient`・`sequence`・`transitionalItem`・`loops` の順で、引数は3〜5つ（`sequenced_assembly(できる物, 材料, 段, 途中の物, 繰り返し)`。KubeJS 6 は、スキーマの値の頭から、要る値（初期値のない値）の数より多い引数の並びを作る。`RecipeSchema.constructors`）。`.transitionalItem(…)`・`.loops(n)` でも付けられる（値の名前の関数。`RecipeFunction`）。
    - 途中の物と繰り返しを書かなければ、レシピの JSON に書き出さない。スキーマは初期値（`create:incomplete_precision_mechanism`・4）を持つが、KubeJS 6 は `alwaysWrite` のない初期値を値にも JSON にも入れない（`RecipeJS.initValues`・`serialize`、`RecipeKey.optional` の説明）。途中の物のない工程は Create が読み込めないので、計算に使わない。繰り返しは Create の初期値（`TP-SEQ-READ`）。
    - 段は、前から順にレシピの値を受け取り、それだけのレシピとしては足さない（`NestedRecipeComponent.read` が `newRecipe = false` にし、`RecipesEventJS.post` が `addedRecipeRemoveCheck` で足したレシピから外す）。
    - レシピの値でない段（スクリプトのオブジェクト `{ type: … }`・文字など。`NestedRecipeComponent.read` が受け取るのは、レシピの値と Gson の `JsonObject` だけ）があれば、そこでエラーになり、組み立て工程は足さない（KubeJS 6 はエラーをログに出し、壊れたレシピの値 `ErroredRecipeJS` を返して、スクリプトは続ける。`RecipeTypeFunction.call`）。そこまでの段のレシピは足さず、後の段のレシピは残る。段が1つもなければ足さない。
    - 段に使えない種類のレシピの値があっても KubeJS 6 は工程を作るが、Create が読み込めないので工程はない。段のレシピは、どれもそれだけでは足さない。
    - できる物の確率は `Item.of(…).withChance(重み)` の値をそのまま重みにする（KubeJS 6 は抑えない。`TP-KJS-ITEMS`）。
    - 出典：kube-mods/KubeJS-Create の 1902（Forge `b27fe85`・Fabric `6d28e04`）・2001（Forge `cd2962d`）の `SequencedAssemblyRecipeSchema`・`KubeJSCreatePlugin`、kube-mods/KubeJS の 1902.6.2（`9e04493`）・2001.6.5（`ba14254`）の `RecipeSchema`・`RecipeKey`・`RecipeConstructor`・`RecipeJS`・`RecipeTypeFunction`・`NestedRecipeComponent`・`ArrayRecipeComponent`・`RecipesEventJS`・`ErroredRecipeJS`
  - **版の分からないとき**（jar の版が分からない `ServerEvents.recipes`）：段に書いたレシピの値は足さず、JSON の段も読み、段に使えない種類があれば組み立て工程を足さない。途中の物と繰り返しは `.transitionalItem(…)`・`.loops(n)` で付けたものだけ（初期値は付けない）。
- 出典：`processing/sequenced/SequencedAssemblyRecipeSerializer.java`（`readFromJson`）、`SequencedRecipe.java`（`fromJson`）、`SequencedAssemblyRecipe.java`（コンストラクタ。6.0 は `SequencedAssemblyRecipeSerializer` の `CODEC`）

`TP-SEQ-STEP` 機械が段のレシピを使うとき。ソー・ベルトとデポの上のプレス・スパウト・デプロイヤーは、ふつうのレシピより先に、組み立て工程の段のレシピを探す（`SequencedAssemblyRecipe.getRecipe`）。

- 物がその組み立て工程の物か（`appliesTo`）：工程の材料に合う（ID とタグ。NBT は見ない）か、物が途中の物で、物の区別（`seq:<工程の ID>:<段>`。ゲームでは物の NBT の `SequencedAssembly`）がその工程のもの。
- 済んだ段の数は、物の区別の段（区別がなければ 0。どの工程のものかは見ない。`getStep`）。次の段は `sequence[済んだ段 % 段の数]`。その種類が機械の種類と違えば使わない。
- ソーとプレスは、段のレシピの材料を調べない。スパウトは段の1つ目の材料が物に合い、液体の材料がスパウトの液体に合うもの（`FillingBySpout`）、デプロイヤーは1つ目が下の物、2つ目が手の物に合うもの（`TP-DEPLOYER-RECIPE`）。ソーは、段のレシピに書いた1つ目のできる物が、ソーのフィルター（`TP-SAW-FILTER`）に合うときだけ使う。できる物に NBT が書いてあれば、その NBT で照らす（`TP-FILTER-ATTRIBUTE`。#330）。
- 合う組み立て工程が2つ以上なら、ゲームがレシピを探す順（`TP-RECIPE-ORDER`。組み立て工程の種類の一覧を `getAllRecipesFor` で前から探す）で最初のものを使い、仮定に載せる。
- 段のレシピが見つからなければ、ふつうのレシピを物の ID で探す（ふつうのレシピは NBT を見ない）。
- 処理時間・処理できる数は、その機械の規則に段のレシピを当てる（ソーは段のレシピの処理時間、スパウトは段のレシピの液体の量）。ソーの処理時間のプローブは、届く物が途中の物だけなら、物の通り道で使った段のレシピの処理時間を使う。
- 出典：`processing/sequenced/SequencedAssemblyRecipe.java`（`getRecipe`・`appliesTo`・`getNextRecipe`・`getStep`）、`kinetics/saw/SawBlockEntity.java`（`getRecipes`）、`kinetics/press/MechanicalPressBlockEntity.java`（`getRecipe`）、`fluids/spout/FillingBySpout.java`、`kinetics/deployer/DeployerBlockEntity.java`（`getRecipe`）

`TP-SEQ-RESULT` 段のレシピを使ったときにできる物（`enforceNextResult` で、段のレシピのできる物が置き換わる）。

- (済んだ段 + 1) ÷ 段の数（切り捨て）が繰り返しの数に届けば、組み立て工程のできる物（`TP-SEQ-READ` の割合）。
- 届かなければ、途中の物1個で、区別の段を1つ進める（`advance`）。
- 途中の物は、段が違えば別の物としてたどる（輪になったベルトを何度も回る）。同じ段で同じ所に2回届けば、輪として止める（`TP-PATH-LOOP`）。
- 出典：`processing/sequenced/SequencedAssemblyRecipe.java`（`advance`・`rollResult`）

`TP-DEPLOYER-HELD` 手の物（#308）。

- レシピを1回使うごとに、手の物は1個減る（道具なら耐久値が1減る）。減らないのは、レシピが `keepHeldItem`（1.18。1.21 は `keep_held_item`。KubeJS のスクリプトでは `.keepHeldItem()`）のとき（`create:deploying`・`create:item_application`。紙やすりで磨くレシピはいつも減る）と、手の物が壊れない（1.18 は物の `tag` の `Unbreakable`、1.21 は `components` の `minecraft:unbreakable`）とき。
- 減るときは、手に補給されるとして減らさずに数え、仮定に載せる（生データの数を書く）。補給されなければ、使い切ると手が空になり、物は止まる（`TP-JAM-DEPLOYER`）。
- 生データのフィルター（`Filter`。`TP-FILTER`）が手の物に合わなければ、手の物は手から出されるので手が空になり、物は止まる（`DeployerBlockEntity.tick` の `filtering.test`。`overflowItems` に移す）。
- 出典：`kinetics/deployer/BeltDeployerCallbacks.java`（`activate`。`shouldKeepHeldItem`・`Unbreakable`・`isDamageableItem`）、`ItemApplicationRecipe.java`、`DeployerBlockEntity.java`（`tick`）

## レシピ

石臼・粉砕ホイール・ソー・ミキサーは、レシピの処理時間で速さが変わる。

### 読む場所

`TP-RECIPE-SOURCES` 次の場所から読む。

| 場所 | 中身 |
| --- | --- |
| Minecraft 本体の jar の `data/minecraft/recipes/`（1.21 は `recipe/`） | 扇風機に使う料理のレシピ（かまど・溶鉱炉・燻製器）と、メカニカルクラフターに使う作業台のレシピ（#235）。同じ ID なら Mod の jar を優先 |
| Mod の jar の `data/<namespace>/recipes/`（1.21 は `recipe/`） | Mod が持つレシピ |
| Create 6 が起動のときに作るもの | 木を切るレシピと、コンクリートパウダーを洗うレシピ（下の `TP-RECIPE-RUNTIME`。#376）。jar にはない |
| Compressor が起動のときに作るもの | 同じブロック 9 個を圧縮する作業台のレシピと、戻すレシピ（下の `TP-RECIPE-RUNTIME`。#376）。jar にはない |
| Modpack の `kubejs/data/<namespace>/recipes/` | KubeJS のデータパックで足したレシピ。同じ ID なら jar より優先 |
| 選んだワールドの `saves/<ワールド>/datapacks/`、データパックを足す Mod のフォルダ | データパック（下の `TP-RECIPE-DATAPACKS`。#334）。同じ ID なら jar より優先。kubejs/data/ との順は版で決まる |
| Modpack の `kubejs/server_scripts/` | KubeJS のスクリプト。作り物の KubeJS の上で動かし、レシピを足す・消す・置き換える操作を集めて、上の2つに当てはめる（下の「KubeJS のスクリプトのレシピ」。#145） |

- 中身のないファイル（`{}`）、種類の書いていないファイル、壊れたファイル（`TP-RECIPE-SOURCES`）：ゲームは、優先度の低い同じ ID のレシピも使わない。データパックで Mod のレシピを消すのに使われる（#494）。
- 素材をまとめる Mod（Almost Unified）が入っていれば、その設定のとおりにレシピとタグを変える（[almost-unified.md](almost-unified.md)。#494）。
- `TP-RECIPE-TIME-FIELD` 処理時間の項目は、1.18 は `processingTime`、1.21（Create 6.0）は `processing_time`。どちらも書いていなければ 0。
- `TP-RECIPE-INGREDIENTS` 材料のうち液体（`amount` を持つもの、`fluid`・`fluidTag`）は、アイテムの材料には入れない。液体を入れるレシピ（`create:filling`）と、ベイスンのレシピ（`create:mixing`・`create:compacting`。#283）は、液体の材料を別に持つ（液体の ID は `fluid`、タグは 1.18 の `fluidTag`・1.21 の `tag`、1.21 の `neoforge:components` は `fluids`）。薬の液体の種類（1.18 の `nbt`・1.21 の `components`）も持ち、スパウトのレシピを選ぶのに使う（`TP-SPOUT`。#376）。
- `TP-RECIPE-HEAT` ベイスンのレシピ（`create:mixing`・`create:compacting`）の熱の条件は、1.18 は `heatRequirement`、1.21 は `heat_requirement`。値は `none`・`heated`・`superheated`。書いていなければ `none`。KubeJS のスクリプトでは `.heated()`・`.superheated()`・`.heatRequirement("heated")` で付ける（#283）。
- 材料の形は（`TP-RECIPE-INGREDIENTS`）`{ item }`・`{ tag }`・その配列のほか、NeoForge のいずれかの材料 `{ type: "neoforge:compound", ingredients: [...] }` の中も読む（Create 6.0 の Mod 連携のレシピ。`create:milling/compat/...` など、Create 6.0.10 の加工のレシピ 553 のうち 353 がこの形。2026-10-28 に確認）。1.21.2 からの文字列の形（`"minecraft:wheat"`、`"#c:crops/wheat"`）も読む。`{ item }` の ID に namespace がなければ（`book`）、`minecraft:` とする（できる物も同じ。#376）。NeoForge のブロックのタグ `{ type: "neoforge:block_tag", tag }`（泥を作るミキサーのレシピ。1.20.1 の Create 6.0 では `"create:block_tag_ingredient"`。#494）は、ブロックのタグにある物とする（#376）。
- NBT の条件のある材料（Forge の `{ type: "forge:nbt", item, nbt }` と `{ type: "forge:partial_nbt", item / items, nbt }`。`TP-RECIPE-INGREDIENTS`。#494）は、条件も読む。`forge:nbt` は NBT が全部同じ物だけ、`forge:partial_nbt` は書いた項目を含む物だけが合う。KubeJS 6 の `Item.of(id, NBT).strongNBT()`・`.weakNBT()` がこの 2 つになる。付けなければ、NBT は見ない。条件を使うのは Farmer's Delight の計算だけで、Create の計算は物の種類だけを見る
  - 差の材料 `{ type: "forge:difference", base, subtracted }`（NeoForge は `neoforge:difference`）は、`base` に当てはまり `subtracted` に当てはまらない物とする。当てはまる物は、スクリプトのあとのタグで決める。差の中にまた差があるものは読まない。読むのは Forge と NeoForge だけで、Fabric ではそのレシピを使わない（#494）。
  - Tinkers' Construct の、中身のない入れ物だけを受け取る材料 `{ type: "tconstruct:no_container", match }` は、`match` の物とする。中身があるかは見ない（#494）。
  - PneumaticCraft の、液体の入った入れ物の材料 `{ type: "pneumaticcraft:fluid", fluid, amount }` は、その液体のバケツ（`<液体の ID>_bucket`）と、PneumaticCraft のタンク 4 種とする（#494）。タンクの中身と量は見ない。液体をタグで書いたものは、当てはまる物が分からないので読まない。
  - レシピの種類に namespace がなければ（`"type": "crafting_shaped"`）、`minecraft:` とする（#494）。
- `TP-RECIPE-TYPES` 読むのは `type` が `create:milling`・`create:crushing`・`create:cutting`・`create:mixing`・`create:pressing`・`create:compacting`、スパウトとアイテムドレイン（#235）に使う `create:filling`・`create:emptying`、メカニカルクラフター（#235）とベイスン（#283。`TP-BASIN-CRAFTING`）に使う `create:mechanical_crafting`・`minecraft:crafting_shaped`・`minecraft:crafting_shapeless`、ソー（#283。`TP-SAW-STONECUTTING`）に使う `minecraft:stonecutting`、扇風機の処理（#235。下の「扇風機」）に使う `create:splashing`・`create:haunting`・`minecraft:smelting`・`minecraft:blasting`・`minecraft:smoking`、デプロイヤー（#308。`TP-DEPLOYER-RECIPE`）に使う `create:deploying`・`create:item_application`・`create:sandpaper_polishing`、組み立て工程（#308。`TP-SEQ-READ`）の `create:sequenced_assembly` のものだけ。材料（`ingredients` の `item` と `tag`）と処理時間（`processingTime`）とできる物（`results`）だけを持つ。
- `TP-RECIPE-TYPES` Create の処理のレシピで、できる物を `results` でなく `result` に書いたものは読まない。ゲームも読めずに飛ばす（#376）。
- `TP-RECIPE-TYPES` 同じ ID のレシピが、上のデータパックや `kubejs/data` で別の種類になっていれば、下のものは使わない。上のものが読まない種類でも同じ（#376）。
- `TP-RECIPE-INGREDIENT-LIST` Create の処理のレシピは、材料を `ingredients` の1つの項目ごとに1つの材料として並びも持つ（#283。同じ物を2つ使うレシピは、同じ項目を2つ書く）。項目が配列なら、そのどれかが合えばよい1つの材料。液体の材料も1つの項目ごとに分けて持つ。できる物の液体（`results` の `fluid`。1.21 は `{ id, amount }`）は、液体のできる物として別に持つ。KubeJS のスクリプトでは、材料の配列の1つが1つの材料で、`"2x minecraft:iron_nugget"` のように個数があれば、その数だけ並べる（kubejs-create 1802 の `ProcessingRecipeJS` が個数の分だけ材料を足す。2101 は処理のレシピのスキーマの `ingredients` が `sized_ingredient` を `spread` で分ける）。1902・2001 では、ミキサー・圧縮（`INGREDIENTS_UNWRAPPED`。`InputItem.unwrap`）だけが個数の分だけ並べ、ほかの種類（組み立て工程の材料も）は個数を捨てて1つの材料にする（KubeJS 6 の `RecipeJS.writeInputItem` が材料だけを書き、個数を書かない。#340）。`event.custom(json)` のミキサー・圧縮のレシピの `{ item, count }`・`{ tag, count }` も、KubeJS 6 は材料を書き直すので、個数の分だけ並べる（`InputItem.ofJson`）。
- `TP-RECIPE-STONECUTTING` 石切台のレシピ（`minecraft:stonecutting`）は、材料が `ingredient`、できる物が `result`（1.18 は ID の文字列、1.21 は `{ id, count }`）と `count`（1.18。書いていなければ 1）。KubeJS のスクリプトでは `event.stonecutting(出る物, 材料)`。
- `TP-RECIPE-TYPES` Minecraft の料理のレシピ（`minecraft:smelting` など）は、材料が `ingredient`（1つの材料か、そのどれか）、できる物が `result`（1.18 は ID の文字列で1個、1.21 は `{ id, count }`。`{ item, count }` も読む）。処理時間（`cookingtime`）は扇風機では使わないので読まない。
- `TP-RECIPE-CRAFTING` 作業台のレシピとメカニカルクラフターのレシピは、材料の並びも持つ。
  - 形のあるもの（`crafting_shaped`・`mechanical_crafting`）：`pattern`（上の行から、1文字が1マス、空白は空き）と `key`（文字 → 材料）。
  - 形のないもの（`crafting_shapeless`）：`ingredients`（材料1つが1マス）。
  - 材料は `{ item }`・`{ tag }`・そのどれか（配列）・文字列（1.21.2 から）。できる物は `result`（1.18 は `{ item, count }`、1.21 は `{ id, count }`）。
  - `mechanical_crafting` の左右を入れ替えた並びを受け付けるか：1.18 は `acceptMirrored`、6.0 は `accept_mirrored`。書いていなければ受け付ける。作業台の形のあるレシピは、いつも受け付ける。
  - 特別なレシピ（`crafting_special_…`・`crafting_decorated_pot` など、並びを持たないもの）は読まない。
- 読む種類を足したときは、保存してある Modpack の読み込みの結果を読み直す（保存の鍵の版を上げる）。
- `TP-RECIPE-CONDITIONS` 条件付きのレシピ（#376）。ローダーは、条件に合わないレシピを登録しない。Mod 連携のレシピのほとんどに付いていて、相手の Mod がなければ使われない（例：Crafts & Additions の、銅と金からローズゴールドを作るミキサーのレシピは `tconstruct` が要る）。 物のタグが空かどうかは、入っている Mod の物だけで決める。KubeJS の startup のスクリプトが物を登録する namespace（Create Astral の `createastral` など）も、入っているものに数える。
  - 条件を書く項目は、Fabric は `fabric:load_conditions`、Forge は `conditions`、NeoForge は `neoforge:conditions`。Modpack のローダーの項目だけを見る。
  - 見る条件：Mod が入っているか（`mod_loaded`・`all_mods_loaded`・`any_mod_loaded`。fabric.mod.json の `provides` の名前も入っているとする）、タグに物があるか（`item_tags_populated`・`fluid_tags_populated`・`tag_empty`、Crafts & Additions の `createaddition:has_fluid_tag`）、`not`・`and`・`or`・`true`・`false`。
  - ほかの Mod が足す条件のうち、次も見る（#494）。Mantle の `tag_filled`（`tag` に物がある）・`tag_combination_filled`（`match` の全部のタグにあり、`ignore` のどれにもない物がある）、CoFH Core の `tag_exists`（`tag` に物がある）、PneumaticCraft の `fluid_tag_present`（液体の `tag` に液体がある）。Forge の `item_exists` は、物の Mod が入っていなければ合わない。入っていれば決めない。
  - Thermal の `thermal:flag`（#494）：`mod_<Mod の ID>` は、その Mod が入っていなければ合わない。`beekeeper_armor`・`device_hive_extractor`・`device_soil_infuser`・`phytogro_explosives` は、Thermal Cultivation（`thermal_cultivation`）が入っていなければ合わない。ほかの印は決めない。ソースは読まず、Forge 1.20.1 のサーバーに残ったレシピから決めた。
  - 入っていない Mod の物は登録にないので、タグに書いてあっても数えない。
  - KubeJS のスクリプトを動かしたときは、スクリプトのあとのタグで、もう一度調べる（#376）。再現しないタグの書き方があれば、物のないタグが空かどうかは決めない。
  - `forge:conditional` は、`recipes` の項目を前から見て、条件に合う最初のレシピを使う。条件は項目ごとに書いてある。Fabric でも Porting Lib が読む（Copycats+ のレシピ）。
    - 包み（いちばん外側）にも条件があれば、それにも合うときだけ使う（#449）。
    - Fabric で KubeJS 1802 が入っていると、項目ごとの条件は調べられず、いつも1つ目を使う（#449。サーバーで確かめた。Hephaestus の鉱石の副産物が、条件に合わない `nickel` などになる）。包みの条件は調べる。
  - Hephaestus が足す条件（#449）：`tag_intersection_present`（`tags` の全部のタグに入っている物がある）と `tag_difference_present`（`base` に入っていて `subtracted` のどれにも入っていない物がある）。[hephaestus.md](hephaestus.md) の `HP-RECIPE-CONDITIONS`。
  - Fabric 用の jar に `mods.toml` も入っている Mod がある（Crafts & Additions）。Fabric の Mod のほうが多ければ、Fabric の Modpack とみなし、Forge の項目は見ない。
  - Mod の設定で決まる条件（#376）。Modpack のフォルダの設定ファイルを読む。読むのは、その Mod が入っているときだけ。

    | 条件の種類 | 設定の名前を書く項目 | 設定ファイル |
    | --- | --- | --- |
    | `createdeco:config` | `config` | `config/createdeco-common.toml` |
    | `dustrial_decor:config_enabled` | `config` | `config/dustrial_decor.json` |
    | `tconstruct:config` | `prop` | `config/tconstruct-common.toml` |

    - 設定の値は `true` か `false` だけ。TOML も JSON も、名前が同じ最初の行の値を使う。TOML の見出し（`[general]` など）は見ない。
    - `tconstruct:config` は、条件に書く名前と設定ファイルの名前が違う。`gravel_to_flint` → `addGravelToFlintRecipe`、`cheaper_netherite_alloy` → `cheaperNetheriteAlloy`、`wither_bone_conversion` → `witherBoneConversion`、`slime_recipe_fix` → `slimeRecipeFix`、`glass_recipe_fix` → `glassRecipeFix`。ほかの名前は、そのまま設定ファイルで探す。
    - Quark の `quark:flag`（`flag`。`config/quark-common.toml`。#494）：`flag` は、設定の項目の名前を小文字にし、空白を `_` にし、初めの `Enable` を除いた名前（`"Variant Chests"` → `variant_chests`）。`[分類.機能]` の細かい項目なら、`[categories]` の分類・`[分類]` の機能・その項目の全部が `true` のときだけ合う。分類 `oddities` は、別の Mod（Quark Oddities。`quarkoddities`）が入っているときだけ合う。名前の違う 13 個は表に持つ（`configConditions.ts`）。見つからない名前は決めない。ソースは読まず、設定ファイルと、Forge 1.20.1 のサーバーに残ったレシピ（1,271 個の条件）から決めた。
    - Create: Connected の `create_connected:feature_enabled`（`feature`。`config/create_connected-common.toml`。#494）：`[features]` のその機能が `false` なら合わない。`copycat_` で始まる機能は、`[feature_categories]` の `copycats` が `false` でも合わない。
    - 設定ファイルか、その名前の行がなければ、分からない条件として扱う（次の項目）。ただし、Mod の初期値が `false` と分かっている設定（Create Deco の `can_press_coins`、Dustrial Decor の `enableVerticalSlabs`）は `false` とする。ゲームを一度起動した Modpack には、設定ファイルがある。
  - 分からない条件（ほかの種類、設定ファイルで決められない条件、読めない jar があるときの一覧にない Mod、KubeJS が入っているか Minecraft 本体の jar を読めないときの空のタグ）があって決められなければ、使えるとみなす。
  - 同じ ID のレシピを重ねたあと、残ったものの条件を見る（上に重ねたファイルが条件に合わなければ、下のレシピも使われない）。
  - KubeJS のスクリプトの `event.custom` で足したレシピの条件は見ない。
- `TP-RECIPE-UNKNOWN-ITEM` 登録にない物を材料かできる物に書いたレシピは使わない（#376）。KubeJS のスクリプトが物を置き換えることがあるので、スクリプトのあとに調べる。
  - 材料は、どれか1つでも登録になければ使わない。いくつかの物のどれかでよい材料でも同じ。ゲームは、その材料を読めずにレシピごと捨てる。
  - 物が登録にあるかは、ID の namespace で見る。次のどれかなら、あるとみなす：`minecraft` など本体とローダーの名前（`BUILTIN_MODS`）、入っている Mod の ID と `provides` の名前、Mod の jar の `assets/` の namespace、KubeJS の startup のスクリプトが物を登録する namespace。
  - 読めない jar があれば、どの物もあるとみなす。
  - 見ないもの：液体、タグの名前、組み立て工程の途中の物と段の中の物。
  - 限界：Mod が入っていても、その Mod がその物を登録していないことは見つけられない（例：`astralgenerators:fusion_glass` は名前がファイルにあるが、ゲームには登録されていない）。
  - Create の処理のレシピのできる物が登録にないとき、ゲームはそれを空気として読み、レシピを残す（0.5.1 と 6.0 の `ProcessingOutput`）。アプリはレシピごと使わない。
- `TP-RECIPE-SUBSTITUTES` Yttr の、代わりに使える物（#376）。材料が物を名指ししていれば、代わりの物も受け付ける（例：`minecraft:iron_ingot` の材料に `yttr:ultrapure_iron`）。
  - `data/<namespace>/yttr_substitutes.json` を、jar・データパック・`kubejs/data/` から読む。左が代わりの物、右が元の物。名前の終わりの `?`（登録になくてもよい印）は外して読む。
  - ファイルは下から順に重ねる。元の物が同じなら、上のファイルの物を使う。
  - 足すのは、材料に書いた物だけ。タグの材料・できる物・Custom Machinery のレシピには足さない。並びのあるレシピはマスごとに、組み立て工程は段の中の材料にも足す。
  - `TP-RECIPE-UNKNOWN-ITEM` で除いたあとに足す。代わりの物が登録にあるかは見ない。
  - 同じ namespace のファイルは、一番上のパックの1つだけを使う。`replace` は見ない。材料に `"yttr:no_substitution": true` と書いてあれば、足さない（Yttr 7.626 のクラスファイルで読んだ）。
- `TP-RECIPE-CRAFTING-KINDS` 作業台のレシピと同じ書き方で、同じに動くほかの Mod の種類は、作業台のレシピとして使う（#376）。

  | 種類 | 使い方 |
  | --- | --- |
  | `travelersbackpack:backpack_shaped`・`mantle:crafting_shaped_retextured`・`computercraft:turtle`・`yttr:lamp_crafting` | `minecraft:crafting_shaped` |
  | `travelersbackpack:backpack_shapeless` | `minecraft:crafting_shapeless` |
  | `reborncore:padded` | まわりに空きがなければ `minecraft:crafting_shaped` |

  - `reborncore:padded` は、まわりの空きも照合する。まわりに空きだけの行か列があれば、読まない種類として扱う。メカニカルクラフターは、置いた物の範囲だけを照合するので作れない。
  - KubeJS のスクリプトには、元の種類のまま渡す（条件の `type` が元の種類に合う）。スクリプトのあとで、本体の種類に替える。置き換えは `TP-KJS-REPLACE`。
  - できる物に材料の NBT を写すことなどは、計算が使わないので見ない。
- `TP-RECIPE-FLUID-AMOUNT` 液体の量は整数で読み、端数を切り捨てる（#376。0.5.1 の `FluidIngredient.deserialize`・`FluidHelper.deserializeFluidStack`）。JSON のレシピの `amount` も、スクリプトの `Fluid.of(液体, 量)`・`.withAmount(量)`・`{ fluid, amount }` も同じ。
  - 1 より小さい値と、数でない値は読まない。量を書いていないレシピと同じに扱い、レシピは残す。
  - Custom Machinery のレシピは、JSON の量を書いてあるまま持つ。スクリプトの `Fluid.of` の量が読めなければ、そのレシピを作らない。
- KubeJS のスクリプト（`kubejs/server_scripts/`）で足した・変えたレシピは、スクリプトを動かして集める（下の「KubeJS のスクリプトのレシピ」）。手元の Create Astral は、Create の処理のレシピのほとんどをスクリプトで足している（2026-10-29 に確認。石臼 約 49・粉砕 約 77・ソー 約 49・ミキサー 約 361・プレス 約 14・圧縮 約 97。`kubejs/data/` のレシピ JSON は 52 個だけ）。

`TP-RECIPE-RUNTIME` Create 6 が起動のときに作るレシピ（#376）。Create 6 は、登録にあるアイテムの名前からレシピを作り、データパックとして足す（`RuntimeDataGenerator`）。jar にはないので、同じ規則で作る。Create 0.5.1 にはない。できる物が登録になければ作らない。

- 木を切る（`create:cutting`、50 tick）。木の名前は、終わりが `_log`・`_wood`・`_stem`・`_hyphae`・`_block`・`wood` のもの。
  - 名前は、木の種類（`oak`）・終わり（`_log`）・残り（あれば）に分ける。終わりにあたるところが2つ以上あれば、後のものを使う。
  - `stripped_` が前に付く名前（その前に別の言葉があってもよい）と、`_stripped` が後に付く名前（その後に残りがあってもよい）は、樹皮を剥いだもの。剥ぐ前の名前は、それを抜いたもの。前に付く名前では、木の種類の終わりのあとに残りがあってはいけない。
  - 剥いだものがない木では、`_` のない `wood`（`livingwood`）、数字の入った名前、`bioshroom_block` は使わない。
  - 樹皮を剥いだもの（`stripped_oak_log`、`oak_log_stripped`）がある木：原木 → 剥いだ原木 1個、剥いだ原木 → 板材 6個（終わりが `_block` なら 3個）。原木から直接は板材にならない。
  - 剥いだものがない木：原木をタグ `create:runtime_generated/compat/<namespace>/<木の名前>` に入れ、このタグ → 板材（個数は同じ）。
  - 板材 → 階段 1・ハーフブロック 2・フェンス 1・フェンスゲート 1・ドア 1・トラップドア 1・感圧板 1・ボタン 1・看板 1。
  - 板材の名前が違うもの：`ars_nouveau:blue_archwood` は `archwood`、`deeperdarker:blooming` は `bloom`。Botania の階段とハーフブロックは `<木>_planks_stairs`・`<木>_planks_slab`。
- コンクリートパウダーを洗う（`create:splashing`）と、コンクリート 1個。ゲームはブロックのクラスで選ぶ。クラスはファイルから分からないので、`minecraft:<色>_concrete_powder` だけを作る。Mod のコンクリートパウダーのものは作らない。
- 登録にあるかは、翻訳のキー・アイテムのモデル・ブロックの状態の定義で見る（`TP-KJS-TAGS` と同じ手がかり）。
- ID は `create:cutting/runtime_generated/compat/<namespace>/<材料>_to_<できる物>`。レシピのファイルの数（`TP-RECIPE-ORDER`）にも入れる。KubeJS のスクリプトは、これにも当てはまる。
- Compressor（Fabric）が入っていれば、圧縮のレシピも作る（#376。Create の版によらない）。材料は、安山岩・玄武岩・ブラックストーン・深層岩の丸石・丸石・深層岩・閃緑岩・土・エンドストーン・花崗岩・砂利・ネザーラック・砂・石の 14 種類。
  - 圧縮する（`minecraft:crafting_shaped`）：同じブロック 9 個（3×3）→ 1段上のブロック 1 個。8 段まで。
  - 戻す（`minecraft:crafting_shapeless`）：1個 → 1段下のブロック 9 個。
  - ブロックの ID は `compressor:<段>compressed_<材料>`。段は、1段目が空で、`double_`・`triple_`・`quadruple_`・`quintuple_`・`sextuple_`・`septuple_`・`octuple_` と続く。レシピの ID は、圧縮がブロックと同じ、戻すほうは終わりに `_sl` が付く。
  - Compressor 0.2.0 をゲームに入れ、読み込まれたレシピの中身で確かめた。
- Create 6.0.10 と Crafts & Additions だけのサーバーで、ゲームのログの数（157）と、作った数が同じだった。ソーで原木が剥いだ原木になることも、試験台 8 個でゲームと同じだった（2026-12-27）。板材から先とコンクリートは、ゲームで動かして比べていない。

`TP-RECIPE-SLICE-DICE` Create Slice & Dice が起動のときに作るミキサーのレシピ（#494）。Minecraft 1.20.1 の 3.6.0 で確かめた。ほかの版では作らない。

- Farmer's Delight の調理鍋のレシピ（`farmersdelight:cooking`）の全部から、`create:mixing` を作る。ID の終わりが `_manual_only` のものは除く。KubeJS のスクリプトとタグを当てはめたあとに作るので、スクリプトは当てはまらない。
- 材料の並びの最後に、よそう入れ物（ボウルかガラス瓶など。`FD-POT-SERVE`）を 1 つ足す。入れ物のない料理には足さない。時間とできる物は元のまま。
- 液体の入った物の材料は、液体に替える。液体は、`create:emptying` のレシピの 1 つ目のできる液体、なければバケツの中身 1,000 mB。同じ液体の物が 2 つ以上当てはまれば、量の少ないほう。
- 材料に、液体の入っていない物も当てはまるなら、レシピを 2 つ作る。1 つは液体を使い、もう 1 つは、液体の入っていない物だけを並びの最後に移す。液体が 3 種類以上になるなら、替えない。
- ID は `sliceanddice:cooking/<namespace>/<path>_<番号>`。番号は 0 から。
- 設定は `config/sliceanddice-common.toml` の `[basin_cooking]`：`enabled`（作るか。初期値 true）、`replace_fluid_containers`（液体に替えるか。初期値 true）、`heat_condition`（熱。初期値 `HEATED`）。
- まな板のレシピからは、スライサーのレシピ（`sliceanddice:cutting`）も作る。スライサーの計算はまだないので、アプリは作らない。
- 確かめ方：Desolate Planet 1.8.6.0 をサーバーで動かし、ゲームが作った 43 個の中身と比べた。全部同じだった。
- 出典：規則は、1.21.1 用の今のコード（MIT。commit `ec0e681a` の `RecipeInjection`・`MixingRecipeGenerator`）から読んだ。3.6.0 のコードは公開ライセンスでないので読んでいない。

`TP-RECIPE-FOLDER` レシピとタグのフォルダの名前（#376）。1.20.6 までは `recipes/`・`tags/items/`・`tags/blocks/`・`tags/fluids/`、1.21 からは `recipe/`・`tags/item/`・`tags/block/`・`tags/fluid/`。

- ゲームは自分の版のフォルダだけを読む。jar・データパック・`kubejs/data/` がもう片方のフォルダも持つときは、それを使わない（2つの版のサーバーで確かめた）。
- Minecraft の版が分からないときは、両方を使う。

`TP-RECIPE-DATAPACKS` データパック（#334）。読むのは利用者が選んだ Modpack のフォルダの中だけ。

- ワールド：Modpack に `saves/` の下のワールドがあれば、画面でデータパックを読むワールドを1つ選ぶ（docs/ui.md）。既定は「読まない」。選んだワールドと読んだパックは仮定に載せる。選んでいないときも、ワールドがあれば「選んでいない」ことを仮定に載せる。
- ワールドのパック：`saves/<ワールド>/datapacks/` の `.zip` のファイルと、`pack.mcmeta` のあるフォルダ（`FolderRepositorySource`）。ID は `file/<名前>`。zip は中に `pack.mcmeta` がなければ使わない。
- データパックを足す Mod：OpenLoader（Mod の ID `openloader`）があり、Minecraft 1.21.1 か、Forge の 1.20.1、Fabric の 1.18.2 のときだけ読む（調べたのは NeoForge 1.21.1 の OpenLoader 21.1.5、Forge 1.20.1 の 19.0.5、Fabric 1.18.2 の 12.0.1。#376・#494）。
  - 1.21.1：探す場所は `datapacks/`、`config/openloader/packs/` の順。パックでないフォルダは中へたどる（`data`・`assets` という名前のフォルダには入らない）。
  - パックは `.zip`・`.jar`（大文字小文字は見ない）のファイルと、`pack.mcmeta` のあるフォルダ。どちらも `pack.mcmeta` と `data/` があるものだけ使う。ID は `openloader/<絶対パス>`。ワールドを選ばなくても読む（ワールドによらず、いつも入る）。
  - 1.18.2・1.20.1：`config/openloader/data/` のすぐ下だけを見る。中のフォルダはたどらず、`datapacks/` も見ない。パックは `.zip`・`.jar` のファイルと、`pack.mcmeta` のあるフォルダ。ID は `data/<名前>`。
  - 設定：1.21.1 は `config/openloader/options.json` の `load_data_packs`・`load_datapacks_dir`・`additional_locations`、1.18.2・1.20.1 は `advanced_options.json` の `dataPacks` の `enabled`・`additionalFolders`。読めなければ初期値を使う。追加の場所が Modpack のフォルダの外なら読まず、仮定に載せる。
  - ほかの版の OpenLoader は読まず、読まなかったことを仮定に載せる。
- 重ねる順（優先度の低い順。`MinecraftServer.configurePackRepository`）：
  1. ワールドの `level.dat` の `Data.DataPacks.Enabled` の並び（見つかったパックだけ。OpenLoader のパックは、絶対パスの後ろが Modpack のフォルダからのパスと合うもの）。
  2. そのどちらにも書いていない新しいパック。ワールドのもの → OpenLoader のものの順で、それぞれ ID の順。`Disabled` に書いてあるワールドのパックは使わない（OpenLoader のパックは外せない）。1.20.1 は、ワールドのものと OpenLoader のものを分けずに ID の順に足す。`data/<名前>` の OpenLoader は、`file/<名前>` のワールドのパックより下になる（Forge 1.20.1 のサーバーで確かめた。#494）。
  3. `level.dat` がなければ、どれも新しいパックとする。
- jar との順：NeoForge・Forge では、データパックはどれも、Minecraft 本体と Mod の jar より上。
  - Fabric は、Mod の jar をまとめたパック（1.18.2 の ID は `Fabric Mods`）も `Enabled` の並びに入れる。並びでこれより前のデータパックは Mod の jar より下、あとのものは上になる。
  - ワールドを作るときに入っていたデータパックは、`Fabric Mods` より前になる。`level.dat` がないときも、ワールドのパックはどれも下とする。OpenLoader のパックは、並びになければ `Fabric Mods` のあとに入り、jar より上になる（1.18.2 のサーバーで確かめた。#376）。あとから足したデータパックは上になる（1.18.2 のサーバーの `datapack list` で確かめた）。
- `kubejs/data/` との順：1.18.2 の KubeJS（1802）は、いちばん上（`ServerScriptManager.wrapResourceManager` が最後に足す）。1.21.1 の KubeJS（2101）は、最後の zip（jar）のパックのすぐ上（`KubeFileResourcePack.findAfterModsIndex`。NeoForge の Mod の jar は数えない）。zip のパックがなければ、いちばん上。
- 読むもの：`data/<ns>/recipes/`（1.21 は `recipe/`）のレシピ、`data/<ns>/tags/` のアイテム・ブロック・液体のタグ（`TP-TAG-SOURCES`）、物のデータ（エンチャントと NeoForge の物の data map。`TP-FILTER-ATTRIBUTE`。#333）。読み方は `kubejs/data/` と同じ。レシピのファイルの ID は `TP-RECIPE-ORDER` の数に入れる。
- 出典：Minecraft 1.18.2・1.21.1 の `MinecraftServer`（`configurePackRepository`）・`FolderRepositorySource`・`PackRepository`・`WorldDataConfiguration`、NeoForge 21.1 の `ResourcePackLoader`、OpenLoader 21.1.5 の `OpenLoaderRepositorySource`・`PackType`・設定（`load_datapacks_dir`）、KubeJS 1802 の `ServerScriptManager`、KubeJS 2101 の `KubeFileResourcePack`。利用者の PC の jar のクラスファイルを読んだ（2026-12-01）。

### どのレシピか

1. `TP-RECIPE-BY-PATH` 物の入口からたどって、その機械に届く物が分かれば（下の「物の通り道」）、それを材料に持つレシピを使う。
2. `TP-RECIPE-BY-CONTENTS` 1 で決まらず、機械の生データに入っている物（入れ物の中身）があれば、それを材料に持つレシピを使う。
3. `TP-RECIPE-TAGS` 材料は、アイテムの ID とタグの両方で照らす。タグは jar・kubejs/data の `data/<ns>/tags/items/`（1.21 は `tags/item/`）を読み、入れ子のタグをたどって平らにしたもの。`replace: true` のファイルは前のファイルの中身を捨てる。KubeJS のスクリプトのタグのイベントで足した・消したものも当てはめる（下の「KubeJS のスクリプトのレシピ」）。集め方は下の「タグの集め方」。
4. `TP-RECIPE-TIE` 材料に合うレシピが2つ以上あれば、ゲームがレシピを探す順（下の `TP-RECIPE-ORDER`）で最初のものを使い、仮定に載せる。順が分からなければ ID の名前順で最初のものを使い、分からない理由を仮定に書く。サーバーの起動ごとに変わりうるなら、計算結果の「問題」にも警告を出す（下の `TP-RECIPE-VARIES`）。
   ベイスンのレシピは、材料の数の多い順に並べ（`TP-BASIN-ORDER`）、同じ数なら、`TP-RECIPE-VARIES` で順が決まるものはその順、ほかは ID の名前順。ソーは合うレシピを順に使う（`TP-SAW-FILTER`）。
5. `TP-RECIPE-FALLBACK` 1〜4 で決まらなければ、その種類のレシピの処理時間の範囲（最短〜最長）を出し、時間はCreate のコードの初期値（石臼・粉砕 100、ソー 50、ミキサー 100 として r = 1）で計算する。初期値を使ったことを仮定に載せる。プレス・圧縮は処理時間を使わないので、仮定には「レシピが分からない」とだけ書く。
6. `TP-RECIPE-NO-PACK` Modpack がなければ、5 の初期値だけで計算する。

`TP-RECIPE-ORDER` ゲームがレシピを探す順（#324）。機械は、種類ごとのレシピの一覧を前から探して、最初に合うものを使う（`RecipeManager.getRecipeFor`・`getAllRecipesFor` の `findFirst`。Create の `AllRecipeTypes.find`）。一覧の並びは、レシピを入れた Java の `HashMap` の並びで、次のように決まる。

- 並び：レシピの ID（`ResourceLocation`）のハッシュ h = 31 × hash(namespace) + hash(path)（`String.hashCode`）から、入れ物の番号 (h ^ (h >>> 16)) & (表の大きさ − 1) を出し、その小さい順。表の大きさは 16 から始め、入れた数が大きさの 0.75 倍を超えるたびに倍にする（`HashMap.resize`）。
- 表の大きさを決める数：

  | 版 | KubeJS | 一覧の作り方 | 表の大きさを決める数 |
  | --- | --- | --- | --- |
  | 1.18.2 | なし | すべてのレシピのファイルを1つの `HashMap` に読み（`SimpleJsonResourceReloadListener.prepare`）、その順に種類ごとの一覧を作る（`RecipeManager.apply`） | すべてのレシピのファイルの数 |
  | 1.18.2 | あり | KubeJS が `apply` を置き換え、すべてのレシピの `HashMap` から、種類ごとに新しい `HashMap` を作る（`RecipeManagerMixin`・`RecipeEventJS.post`） | その種類のレシピの数（スクリプトのあと） |
  | 1.20.1 | なし。または、レシピのイベントを受け取るスクリプトがない | 1.18.2 のなしと同じ | すべてのレシピのファイルの数 |
  | 1.20.1 | レシピのイベントを受け取るスクリプトがある | すべてのレシピの `HashMap` から、種類ごとに新しい `HashMap` を作る（KubeJS 2001 の `RecipeManagerMixin`・`RecipesEventJS.post`） | その種類のレシピの数（スクリプトのあと） |
  | 1.20.1 | Create Slice & Dice がある（KubeJS によらない。#494） | レシピを足したあと、すべてのレシピの `HashMap` を作り直し、その並びで種類ごとの一覧を作る | すべてのレシピの数（起動のときに作るものも入れた、最後の数） |
  | 1.21.1 | なし | 1.18.2 のなしと同じ（フォルダは `recipe/`） | すべてのレシピのファイルの数 |
  | 1.21.1 | あり | KubeJS が、読んだ `HashMap` を空にしてレシピを入れ直し（`RecipesKubeEvent`）、そのあと本体が一覧を作る。空にしても表は小さくならない | ファイルの数と、スクリプトのあとの数（ファイルの数 − 消した数 + 足した数）の大きい方 |

  すべてのレシピのファイルの数は、Minecraft 本体の jar・jar（jar の中の jar も）・読んだデータパック（`TP-RECIPE-DATAPACKS`）・kubejs/data/ の `data/<ns>/recipes/`（1.21 からは `recipe/`）の JSON の数。読まない種類のものも数え、同じ ID は1つ。
- 同じ入れ物の中の順（#334）：入れ物の中は入れた順。KubeJS がなければ、入れる順はファイルを読む順で決まるので、ゲームの表をそのまま作り直して決める。
  - ファイルを読む順：ファイルの場所（`<ns>:recipes/<path>.json`。1.21 は `recipe/`）の `ResourceLocation` の順（path、同じなら namespace。1.18.2 は `MultiPackResourceManager.listResources` の `Collections.sort`、1.21.1 は `TreeMap`）。同じ ID のファイルは上のパックのものを使うが、入れる順は ID で決まるので、どのパックのものかは順に関わらない。`.json` まで比べるので、`a-b.json` は `a.json` より先（`-` が `.` より小さい）。
  - 表の作り方は Java の `HashMap`（JDK 17・21 で同じ）のとおり：入れた数が大きさの 0.75 倍を超えると倍にし、入れ物の中を2つに分ける（並びは残る）。1つの入れ物に 9 つ以上集まると、表の大きさが 64 未満なら表を倍にし、64 以上なら入れ物を木にする（`treeifyBin`）。木の中はハッシュ、同じなら `ResourceLocation` の大小で並べ、新しい項目は親のすぐ後ろにつなぎ、根を先頭に移す（`putTreeVal`・`moveRootToFront`）。表を倍にして分けた木は、6 つ以下なら木をやめる（`split`）。
  - 確かめ方：同じキーを JDK 17 と JDK 21 の `HashMap` に入れた `keySet()` の並びと、アプリの並びを比べた（同じ入れ物に 12 個・木にした入れ物・同じハッシュのキー 16 個・木と分けが混ざるもの・3000 個のキー。どれも一致）。アプリの並べ方は、上の決まりだけを元に自前で組んでいて、JDK のコードは写していない。乱数で作った 3600 組のキーでも、JDK 21 の並びとすべて一致した（2026-12-27）。
- 順が分からないときは、ID の名前順で最初のものを使い、仮定に理由を書く：
  - Create Slice & Dice があるとき、最後の数ははばでしか分からない。アプリが読んだレシピの数（読まない種類が抜ける）と、ファイルの数に足した数を入れたもの（消えたものが残る）で、表の大きさが同じなら順を決める。違えば分からないとする。Desolate Planet では、どちらでも 65,536 になり、プレス機の試験台の 6 列がゲームと合った。同じ入れ物に入るレシピどうしの順も分からない。
  - KubeJS があって、選ぶレシピのうち2つが同じ入れ物に入るとき。1.18.2 の KubeJS は、すべてのレシピの表（読まない種類も入り、その数が分からない）の並びで種類ごとの表に入れ直す。1.21.1 の KubeJS は、並列に集めた表から入れ直すので、入れた順が決まらない（ファイルのレシピとスクリプトのレシピなら、ファイルのレシピが先。`TP-RECIPE-VARIES`）。表の大きさが 64 未満で1つの入れ物に 9 つ以上集まるとき（入れた順で表の大きさが変わる）も分からないとする。
  - KubeJS がなくても、レシピのファイルの ID の一覧がない（保存した古い読み込みの結果）とき、選ぶレシピがその一覧にないとき。
  - KubeJS のスクリプトが ID を決めずに足したレシピ（アプリの ID は `TP-KJS-IDS`）。ゲームの ID は、1.18.2 では JSON の MD5 から作る（`UtilsJS.getUniqueId`・`JsonIO.getJsonHashBytes`。同じ中身なら起動が違っても同じ）。1.21.1 では、できる物の ID など、種類ごとに決めた項目から作り（`RecipeSchema.buildUniqueId`。なければ JSON から）、同じ ID がもうあれば `_2`・`_3` を付ける（`RecipesKubeEvent.takeId`）。並列に付けるので、できる物が同じレシピが2つ以上あると、どれに付くかが起動ごとに変わった（12 組のうち 11 組。選ばれるレシピは変わらなかった）。
  - 1.18.2 の KubeJS で、作業台のレシピ（読まない特別なレシピの種類も `minecraft:crafting` の同じ一覧に入るので、数が分からない）。
  - KubeJS があって、スクリプトを動かしていない・動かせなかったとき。Minecraft の版が分からない・本体の jar を読めていないとき。1.18・1.20.1・1.21・1.21.1 のほかの版（調べていない）。
  - 順を決める値のないレシピの一覧（Modpack から作っていないもの）では、名前順にしたことだけを書く。
- 数に入らないもの（ゲームと順がずれることがある）：選んでいないワールドのデータパック、読まない版の OpenLoader の分、ほかのデータパックを足す Mod の分、1.18.2 の KubeJS の種類ごとの数のうち読めずに捨てたレシピ、作り物の KubeJS が再現しない呼び出しで足し・消すレシピ。1.21.1 の KubeJS のスクリプトが、ファイルのレシピを消してから同じ ID で足し直したもの（ファイルのレシピとして扱う）。
- 使う所：粉砕・石臼・プレス・扇風機・デプロイヤー（`TP-DEPLOYER-RECIPE`）・組み立て工程（`TP-SEQ-STEP`）・メカニカルクラフター（作業台、なければ `create:mechanical_crafting`）・アイテムドレイン・スパウト（`TP-SPOUT`）。
- 使わない所：ソー（`TP-SAW-FILTER`）。ベイスン（`TP-BASIN-ORDER`）は、1.21.1 で材料の組が同じレシピどうしだけに使う（`TP-RECIPE-VARIES`）。
- 出典：Minecraft 1.18.2・1.21.1 の `RecipeManager`（`apply`・`getRecipeFor`・`getAllRecipesFor`・`getRecipesFor`・`getRecipes`）・`SimpleJsonResourceReloadListener`・`ResourceLocation`（`hashCode`・`compareTo`）・`MultiPackResourceManager`（`listResources`）、Java の `HashMap`（JDK 17・21。`putVal`・`resize`・`treeifyBin`・`TreeNode`）、KubeJS 1802 の `RecipeManagerMixin`・`RecipeEventJS`、KubeJS 2101 の `RecipeManagerMixin`・`RecipesKubeEvent`、NeoForge 21.1 の `RecipeManager`。利用者の PC の jar のクラスファイルを読んだ（2026-11-30）。

`TP-RECIPE-VARIES` どのレシピになるかが、サーバーの起動ごとに変わりうる場合（#376）。候補のできる物（個数・確率・液体も）が違えば、機械の位置を付けて「問題」に警告を出す。「決まっているが、アプリには順が分からない」場合（`TP-RECIPE-ORDER`）は、仮定に載せるだけにする。

- 変わりうるのは、次の3つだけ。

  | 版 | 機械 | 条件 | 仕組み |
  | --- | --- | --- | --- |
  | 1.18.2（KubeJS の有無によらない） | ベイスン | 材料の数が同じ | `RecipeManager.getRecipes` が、すべてのレシピを `HashSet` に集める（`Collectors.toSet`）。レシピは `hashCode` を持たないので、並びはオブジェクトの同一性のハッシュで決まり、起動ごとに変わる。`BasinOperatingBlockEntity.getMatchingRecipes` は、`RecipeFinder` でこの並びから集め、材料の数だけで並べ替える |
  | 1.21.1（KubeJS の有無によらない） | ベイスン | 材料の数が同じで、材料の組（`RecipeTrie` の `AbstractRecipe.ingredients`。タグは中身の物の集まり。液体の材料も入る）が違う | `RecipeTrie` は材料に番号を付け、番号でたどる順にレシピを出す。1つのレシピに新しい材料が2つ以上あると、番号は `HashSet` の並び（物の同一性のハッシュ）の順に付くので、起動ごとに変わる |
  | 1.21.1 で KubeJS のスクリプトがレシピを変える | ベイスンとソーのほか、`TP-RECIPE-ORDER` を使う機械。ベイスンは材料の組が同じとき | 表の同じ入れ物に入るレシピのうち、ファイルのレシピどうしか、スクリプトが足したレシピどうし | `RecipesKubeEvent.applyChanges` が、表を空にして、ファイルのレシピ、スクリプトのレシピの順に入れ直す。どちらも `parallelStream` で `ConcurrentHashMap` に集めてから入れるので、同じ入れ物の中の順は、並列の処理の進み方で変わる |

- 順が決まるもの：
  - 1.21.1 のベイスンで、材料の組が同じレシピどうし。木の同じ場所に、レシピの表の順で入る。アプリは `TP-RECIPE-ORDER` の順で選ぶ。
  - 1.21.1 の KubeJS で、同じ入れ物に入るファイルのレシピとスクリプトのレシピ。ファイルのレシピが先。アプリもこの順で選ぶ。
  - 1.18.2 の KubeJS（1802）の、ベイスンとソーのほかの機械。ID も入れる順も決まった処理で決まる（`RecipeEventJS.post`。並列の処理はない）。同じ入れ物に入るものの順は、アプリには分からない。
- ソーは、合うレシピを順に全部使う（`TP-SAW-FILTER`）ので、警告を出さない。1.18.2 では、始まる順が起動ごとに変わる。
- ベイスンでは、届いた物だけで材料が全部そろうレシピどうしのときだけ警告を出す。そろわないレシピは、ほかの材料で決まる。
- 1.21.1 のベイスンで材料の組が違うものは、いつも変わるとは限らない。番号の付き方は、ベイスンが使うすべてのレシピとその順で決まり、アプリでは再現しないので、どれも「変わることがある」とする。
- 警告を出すのは、物の通り道で届いた物を処理する機械だけ。生データの中身だけでレシピを決めた機械と、液体の機械（アドオン）には出さない。
- ゲームで確かめた結果（2026-12-30）。同じ材料に合うレシピの組を種類ごとに 6 組ずつ足し、サーバーを起動し直して、先に選ばれるレシピが変わった組を数えた。「同じ入れ物」の組は、ID のハッシュが同じになる名前で作った。

  | 版 | 起動 | 比べた順 | 変わった組 |
  | --- | --- | --- | --- |
  | 1.18.2、KubeJS なし | 5 回 | ベイスン | 24 組のうち 23 組 |
  | 1.18.2、KubeJS あり | 6 回 | ベイスン | 60 組のうち 60 組 |
  | 1.18.2、KubeJS あり | 6 回 | 種類ごとの表（石臼・混合） | 108 組のうち 0 組。ID も毎回同じ |
  | 1.21.1、KubeJS なし | 5 回 | ベイスン、材料の組が同じ | 12 組のうち 0 組 |
  | 1.21.1、KubeJS なし | 5 回 | ベイスン、材料の組が違う | 12 組のうち 2 組 |
  | 1.21.1、KubeJS あり | 8 回 | 種類ごとの表（石臼・混合）、同じ入れ物のファイルどうし | 12 組のうち 8 組 |
  | 1.21.1、KubeJS あり | 8 回 | 同、同じ入れ物のスクリプトどうし | 12 組のうち 6 組 |
  | 1.21.1、KubeJS あり | 8 回 | 同、同じ入れ物のファイルとスクリプト | 12 組のうち 0 組。毎回ファイルのレシピが先 |
  | 1.21.1、KubeJS あり | 8 回 | 同、違う入れ物 | 72 組のうち 0 組 |
  | 1.21.1、KubeJS あり | 8 回 | ベイスン、材料の組が違う | 12 組のうち 4 組 |
  | 1.21.1、KubeJS あり | 8 回 | ベイスン、材料の組が同じ | 48 組のうち 6 組。どれも同じ入れ物のファイルどうしかスクリプトどうしで、種類ごとの表の順と同じ |
- 出典：上の `TP-RECIPE-ORDER` のもの、Create 0.5.1-f と 6.0.10 の `BasinOperatingBlockEntity`・`RecipeFinder`、6.0.10 の `RecipeTrie`・`RecipeTrieFinder`・`IntArrayTrie`・`AbstractVariant`、KubeJS 1802.5.5 の `RecipeEventJS`・`RecipeJS`・`UtilsJS`・`JsonIO`、KubeJS 2101.7.2 の `RecipesKubeEvent`・`KubeRecipe`・`RecipeSchema`・`RecipeManagerMixin`。サーバーの jar のクラスファイルを読んだ（2026-12-30）。

### タグの集め方（#127・#310）

`TP-TAG-SOURCES` アイテム・ブロック・液体のタグを、同じ読み方で集める。

| 種類 | 置き場所（1.21 は単数形） | 使う所 |
| --- | --- | --- |
| アイテム | `data/<ns>/tags/items/`（`tags/item/`） | レシピの材料（`TP-RECIPE-TAGS`） |
| ブロック | `data/<ns>/tags/blocks/`（`tags/block/`） | 計算の規則のうち、Create がブロックのタグで決めるもの（下の `TP-TAG-BLOCK`） |
| 液体 | `data/<ns>/tags/fluids/`（`tags/fluid/`） | レシピの液体の材料（`TP-SPOUT` の液体のタグ）、扇風機の処理の種類（`TP-FAN-CATALYST`） |

- 読む順：Minecraft 本体の jar → NeoForge・Forge の jar（共通のタグ `c:ingots/iron`・`forge:ingots/iron` の本体の物がここにある。design.md「Mod ローダーの jar」。#376）→ Mod の jar（名前順。jar の中の jar の分は、外の jar のあと）→ データパックと `kubejs/data/`（`TP-RECIPE-DATAPACKS` の順）→ KubeJS のスクリプトのタグのイベント（`TP-KJS-TAGS`）。同じタグのファイルは、後のものが値を足す。`replace: true` のファイルは、それより前の中身を捨てる。
- 値は ID か入れ子のタグ（`#minecraft:fences`）。`{ "id": …, "required": false }` は、なくてもよい値。入れ子は最後にたどって平らにする。
- 必ずなければならないタグ（`required: false` と書いていないもの）がないときと、タグが輪になっているとき、ゲームはそのタグを中身ごと捨てる。捨てたタグを指すタグも捨てる。アプリも、タグのファイルがすべてそろっていれば捨てる。KubeJS が入っているか、読めない jar・データパックがあれば、足りないだけかもしれないので、その値だけを飛ばす。
- 必ずなければならない ID が登録にないときも、ゲームはタグごと捨てる。アプリは登録の一覧を持たないので、残りの値を使う。
- NeoForge・Forge は、タグのファイルの `remove` に書いた物を、そこまでに入れた物から外す。Fabric は `remove` を読まない。
- ワールドのデータパックは、画面で選んだワールドのものだけ読む（`TP-RECIPE-DATAPACKS`）。
- Create Astral（2026-11-30）で、ブロックのタグは 892、値は平らにして 64577 個あった。KubeJS のスクリプトは `onEvent("tags.blocks", …)` で `minecraft:needs_iron_tool` からダイヤモンドの鉱石を外している（計算には使わないタグ）。

`TP-TAG-BLOCK` Create がブロックのタグ・液体のタグで決める規則は、Modpack のタグで決める。内蔵の表（Create の jar のタグと、その中の入れ子の本体のタグの中身）は、Modpack のタグが揃わないときだけ使う（#316）。

- タグの持ち主は、タグの名前の namespace の Mod（`create:fan_transparent` なら Create、`minecraft:campfires` なら本体）。持ち主の jar を読めたとき（Modpack の Mod の一覧にその Mod の ID がある。本体は本体の jar を読めたとき）は、Modpack のタグだけで決める。Modpack がタグから外したもの（`replace: true`、スクリプトの `remove`）は、内蔵の表にあっても入らない。
- 持ち主の jar を読めないとき（Modpack がないときも）は、内蔵の表と Modpack のタグのどちらかにあれば入る。
- 持ち主の jar は読めたが本体の jar を読めないときは、入れ子の本体のタグ（`#minecraft:campfires`・`#minecraft:fences`・`#minecraft:leaves`・`#minecraft:fire`）の中身が欠けるので、その分だけ内蔵の表で補う。
- 属性フィルターの `in_tag`（`TP-FILTER-ATTRIBUTE`）も、アイテムのタグを同じ考えで使う。内蔵の表はないので、本体のタグで本体の jar を読めていなければ決まらないとする。
- 使うタグ：

  | タグ | 規則 | 内蔵の表（Create Fabric 0.5.1-f の jar） | Create Astral の jar が足すもの（2026-11-30） |
  | --- | --- | --- | --- |
  | `create:fan_transparent`（ブロック） | 扇風機を通すブロック（`TP-FAN`） | ブレイズバーナー・火のついたブレイズバーナー・帆の枠・安山岩・真鍮・銅の格子・コピーキャットの土台・鉄格子、`#minecraft:campfires`・`#minecraft:fences`・`#minecraft:leaves`（本体の `*_fence`・`*_leaves`）。6.0 の `mangrove_roots`・銅の格子（`*copper_grate`）も入れる | Create Deco の格子・キャットウォーク、Copycats+ の土台。`#minecraft:fences`・`#minecraft:leaves` に入る他の Mod の柵・葉（Create Deco・Tinkers' Construct・Tech Reborn・Ad Astra・Chipped など） |
  | `create:fan_processing_catalysts/<種類>`（ブロックと液体） | 扇風機の処理の種類（`TP-FAN-CATALYST`） | 下の `TP-FAN-CATALYST` の表 | なし |
  | `create:passive_boiler_heaters`（ブロック） | ベイスンの真下の弱い熱（`TP-BASIN-HEAT`）、ボイラーの弱い熱（create-stress.md の `ST-RUN-BOILER-HEAT`） | ブレイズバーナー・火のついたブレイズバーナー・マグマブロック・溶岩、`#minecraft:campfires`・`#minecraft:fire` | Create Crafts & Additions の液体のブレイズバーナー（`createaddition:liquid_blaze_burner`） |
  | `minecraft:campfires`（ブロック） | 火の消えた焚き火（`lit=false`）は熱も処理の種類も出さない（`BlockHelper.isNotUnheated`、`AllFanProcessingTypes`） | 焚き火・ソウル焚き火 | なし |
  | `create:windmill_sails`（ブロック） | 風車の帆（create-stress.md の `ST-RUN-WINDMILL-SAILS`） | 帆の枠・16 色の帆、`#minecraft:wool`（本体の `*_wool`） | `#minecraft:wool` に入るほかの Mod の羊毛：Chipped の羊毛（`#chipped:*_wool`）、Defined's Blocks のパステルの羊毛、Ad Astra の `glacian_fur`（どれも各 jar の `data/minecraft/tags/blocks/wool.json`） |
  | `create:non_movable`・`c:relocation_not_supported`（ブロック） | 動かせないブロック（create-stress.md の `ST-RUN-WINDMILL-ASSEMBLE`） | Immersive Engineering のコネクタ・Bits and Chisels のブロック、`create:track` | `create:non_movable` は Create の jar の分だけ（ほかの jar は足さない）。`c:relocation_not_supported` に Steam 'n' Rails が線路（`railways:track_*`）を足す |

- 応力の計算（動かしたとき）も、同じ使い分けでブロックのタグを使う（create-stress.md の `ST-RUN-TAGS`。#313）。
- タグで決まらない規則は、内蔵の表のまま。大きな水車の周りの置き換えられるブロック（`ST-WATER-WHEEL-LARGE-SPACE`）は、1.18 は Material、1.20 からはブロックの性質（`canBeReplaced`）で決まり、タグではない。Farmer's Delight の jar が足す `create:fan_heaters` は、Create の jar にこのタグのファイルがなく、扇風機の規則（`AllFanProcessingTypes`）が見るのは `fan_processing_catalysts` のタグなので使わない。

### 機械が使うレシピの種類（#283）

機械によっては、Create の種類のほかに、Minecraft の作業台・石切台のレシピも使う。どれも設定（上の「設定ファイルの項目」）で切れる。Create Fabric 0.5.1-f（`730774c`）のソースで確かめた。

- `TP-SAW-STONECUTTING` ソーは、`create:cutting` に加えて、設定の `recipes.allowStonecuttingOnSaw` が true（初期値）なら石切台のレシピ（`minecraft:stonecutting`）も使う。選び方は `create:cutting` と同じ（`TP-SAW-FILTER`）。石切台のレシピの処理時間はいつも 50 tick（`SawBlockEntity.start` の `time = 50`。`CuttingRecipe` でなければ書き換えない）。Druidcraft の木工台のレシピ（`allowWoodcuttingOnSaw`）は、Create Astral に Druidcraft がないので読まない（`kinetics/saw/SawBlockEntity.java` の `getRecipes`・`start`・`applyRecipe`）。
- `TP-BASIN-CRAFTING` ベイスンの上の機械は、作業台のレシピも使う（`MechanicalPressBlockEntity.canCompress`・`matchStaticFilters`、`MechanicalMixerBlockEntity.matchStaticFilters`）。
  - プレス（圧縮）：`create:compacting` と、設定の `recipes.allowShapedSquareInPress` が true（初期値）なら、作業台のレシピ（形のあるもの・形のないもの）のうち、材料の数が 4 か 9 で、全部が同じ材料のもの（2×2・3×3 の正方形に同じ物を並べるレシピなど）。形のあるレシピの材料の数は、空きの行と列を除いた並びの、空きも数えたマスの数（Minecraft の `ShapedRecipe` の `getIngredients`）。
  - ミキサー：`create:mixing` と、設定の `recipes.allowShapelessInMixer` が true（初期値）なら、作業台の形のないレシピのうち、材料が2つ以上で、プレスが使うもの（上の条件）でないもの。
  - 作業台のレシピのできる物は `result` の物と数。作業台のレシピには熱と液体の条件がない。処理時間はないので、ミキサーは r = 1（`TP-MIXER-TIME`）。
  - 醸造（設定の `recipes.allowBrewingInMixer`）は、下の「醸造」（`TP-BREWING-MIX`）。
- `TP-RECIPE-MANUAL-ONLY` ID（`namespace:path` の path）が `_manual_only` で終わるレシピを、次の機械は使わない（`AllRecipeTypes.shouldIgnoreInAutomation`）。
  - ソー：`create:cutting`・`minecraft:stonecutting` のどちらも（`SawBlockEntity.getRecipes`）。
  - ベイスンの上のプレス・ミキサー：作業台のレシピだけ（`matchStaticFilters` は `create:compacting`・`create:mixing` の種類のレシピには当てはめない）。
  - メカニカルクラフター：作業台のレシピだけ（`RecipeGridHandler.isRecipeAllowed`。`create:mechanical_crafting` は使う）。
  - デプロイヤー（磨く・`create:deploying`・`create:item_application`）と、扇風機の焼く・燻す（`minecraft:smelting`・`minecraft:blasting`・`minecraft:smoking`）：0.5.1-g からと 6.0（`AllRecipeTypes.CAN_BE_AUTOMATED`。Fabric の `80ecefb` と 6.0 の `7ff2760` で確かめた）。見つけたレシピがこれなら、その種類のレシピはないものとする。Fabric 0.5.1-f までは調べないので、使う（版は `TP-VERSION`）。ただし 0.5.1-g から 0.5.1-i までも、扇風機の焼くで使う溶鉱炉のレシピ（`minecraft:blasting`。かまどのレシピがないときに探す）は `_manual_only` でも使う（`BlastingType.process` がここだけ調べない。ゲームでも確かめた）。6.0 は使わない。扇風機の洗う・憑依と、組み立て工程の段は、どの版でも調べない。
  - Create Astral は KubeJS のスクリプトで、作業台の形のないレシピに `_manual_only` の ID を付けている（`recipes/minecraft/shapeless.js`。2026-11-30 に確認）。

### 醸造（#308）

`TP-BREWING-MIX` ミキサーの醸造。設定の `recipes.allowBrewingInMixer` が true（初期値）なら、ミキサーはふつうのレシピ（`create:mixing` と作業台のレシピ）のあとに、醸造のレシピを足す（`MechanicalMixerBlockEntity.getMatchingRecipes`）。

- ふつうのレシピで、条件（`TP-BASIN-HEAT`・`TP-BASIN-FLUID`・`TP-BASIN-FILTER`）に合い、届いた物だけでそろうものがあれば、それを使う（`TP-BASIN-SUPPLIED`）。なければ、ベイスンに届いた物と、ベイスンの液体（生データの入るタンクと、回っているポンプが管で送るもの。薬の液体は区別も見る。`TP-BREWING-FLUID`）で醸造の組み合わせを探す。醸造もできなければ、ほかの材料があるものとして、ふつうのレシピを選ぶ。
- 醸造のレシピ1つは、元の液体 1 バケツ（1000 mB。Fabric は 81000 droplet）と材料1個で、できる液体 1 バケツ。熱する（fading 以上）必要がある。処理時間は書いていない（0）ので、ミキサーは r = 1（`TP-MIXER-TIME`）。熱が足りなければ、ほかのレシピと同じく物はここで止まる。
- 組み合わせ（`PotionMixingRecipes.createRecipes`。この順に並ぶ）：
  - 瓶の種類（飲む瓶・スプラッシュ・残留）ごとに、薬の組み合わせ（元の薬・材料・できる薬）を Minecraft の表の順に1つずつ。元とできる物は、同じ瓶の種類の薬の液体。
  - 入れ物を変える組み合わせ（飲む瓶 + 火薬 → スプラッシュ、スプラッシュ + ドラゴンブレス → 残留）を、薬ごと（薬の登録の順）に1つずつ。
  - 水の飲む瓶は、薬の液体でなく水（`minecraft:water`）になる（`PotionFluidHandler.getFluidFromPotion`）。ほかは薬の液体（`create:potion`）。
- 組み合わせの表は Minecraft のコードにあり、データのファイルにない。1.18.2 は `PotionBrewing.bootStrap`、1.21.1 は `PotionBrewing.addVanillaMixes` を読んで、計算の表（`calc/create/potionBrewing.ts`）に事実として書いた。0.5.1 は 1.18.2 の表、6.0 は 1.21.1 の表を使う（`TP-VERSION`）。1.18.2 の延長の材料はレッドストーンの線のブロックとして書かれているが、物はレッドストーンの粉（`minecraft:redstone`）。
- 2つ以上の液体で醸造できるなら、ミキサーは上の組み合わせの並び（材料ごとの一覧 `BY_ITEM` も同じ順）で最初に合うものを使う。計算も同じにし、仮定には載せない。Modpack がなければ、ふつうのレシピはないとして醸造し、仮定に載せる。
- `TP-BREWING-MODDED` ほかの Mod や KubeJS が足した醸造の組み合わせは、読めない（#324）。どれも Java のコードか startup スクリプトで登録し、データのファイルにないため。
  - Create は、`PotionBrewing` の薬の組み合わせ（Mod が `addMix` で足したものも、本体の組み合わせのあとに入る）と、0.5.1 は porting_lib の `BrewingRecipeRegistry`、6.0 は NeoForge の `PotionBrewing.getRecipes()` の `BrewingRecipe`（できる物が飲む瓶・スプラッシュ・残留のもの。組み合わせの並びの最後）を使う。
  - Create Astral（1.18.2 Fabric）では、Naturalist が `addMix` で、Hephaestus（Tinkers' Construct）が porting_lib の `BrewingRecipeRegistry` で足しており、ミキサーも使う。Yttr の組み合わせは Create の扱う瓶でないので使わない。MoreJS の `morejs.potion_brewing` は startup スクリプトのイベント（アプリは startup スクリプトを動かさない）で、Create Astral のスクリプトは使っていない。Fabric API（0.77）には醸造を足す口がない（Create Astral の jar のクラスファイルとスクリプトを読んだ。2026-11-30）。
  - 計算は Minecraft の表の組み合わせだけを使う。ベイスンに水か薬の液体があり、届いた物で醸造できなければ、「Mod が足した組み合わせは読めないので、醸造しないとした」と仮定に載せる。
- できる液体は、ほかの液体だけができるレシピと同じく、ベイスンの出口のタンクに入れる。液体の行き先はたどらない（`TP-BASIN-FLUID-RESULT`）。
- 出典：`kinetics/mixer/MechanicalMixerBlockEntity.java`（`getMatchingRecipes`）、`fluids/potion/PotionMixingRecipes.java`（`createRecipes`）、`infrastructure/config/CRecipes.java`（`allowBrewingInMixer`）

`TP-BREWING-FLUID` 薬の液体の区別。薬の液体（`create:potion`）は、薬と瓶の種類を液体の NBT に持つ。計算は液体の区別（`potion:<薬の ID>:<瓶の種類>`。docs/design.md「物と液体の ID のほかの区別」）にして持つ。

- 生データ：0.5.1 は液体の NBT（Forge は `Tag`、Fabric は `Variant` の `tag`）の `Potion` と `Bottle`（`REGULAR`・`SPLASH`・`LINGERING`。なければ `REGULAR`）。6.0 は `components` の `minecraft:potion_contents`（薬の ID の文字列か、`potion` を持つもの）と `create:potion_fluid_bottle_type`（なければ `regular`）。薬が書いていない（`minecraft:empty` を含む）ものは区別なし。
- 区別を読むのは、スパウトのタンク、ベイスンの入るタンク、管の先の Create の入れ物（液体タンクなど）の生データ。
- スパウトは、ガラス瓶に薬の液体を入れると、瓶の種類の薬の物（`minecraft:potion`・`splash_potion`・`lingering_potion`）にし、物の区別（`potion:<薬の ID>`）を付ける（`PotionFluidHandler.fillBottle`・`itemFromBottleType`）。液体の区別が分からなければ飲む瓶の薬として仮定に載せる。管で送る薬の液体の区別が2つ以上あれば、名前順で最初のものとして仮定に載せる。
- 出典：`fluids/potion/PotionFluid.java`、`fluids/potion/PotionFluidHandler.java`、`fluids/transfer/GenericItemFilling.java`

### 機械が処理を始める条件（#283）

ゲームでは、材料が届いても、次の条件を満たさないと機械は処理しない。条件に合わないレシピは「どのレシピか」の候補から外す。材料に合うレシピはあるのに、どれも条件に合わなければ、物はそこで止め、合わない理由をプローブに出す。条件を設計図から決められないときは、満たすとみなして仮定に載せる。

**ベイスン**（2段上のミキサー・プレス。`processing/basin/BasinRecipe.java` の `match`・`apply`）

- `TP-BASIN-HEAT` 熱の条件（`TP-RECIPE-HEAT`）は、ベイスンの真下のブロックの熱の強さで決まる（`HeatCondition.testBlazeBurner`、`BasinBlockEntity.getHeatLevelOf`）。

  | レシピの条件 | 処理する熱の強さ |
  | --- | --- |
  | `none` | どれでも（熱がなくてもよい） |
  | `heated` | `fading`・`kindled`・`seething` |
  | `superheated` | `seething` だけ |

  真下のブロックの熱の強さ（`BasinBlockEntity.getHeatLevelOf`）：ブレイズバーナー（`create:blaze_burner`）は下の `TP-BURNER-HEAT`。ほかに熱の強さ（`blaze`）を持つブロックは、保存したその値（生データに `fuelLevel` があれば、燃料から決める。create-addons.md の `AD-CA-BURNER`）。持たなければ、タグ `create:passive_boiler_heaters` のブロック（`TP-TAG-BLOCK`。火のついたブレイズバーナー（`create:lit_blaze_burner`）、マグマブロック、溶岩、火・ソウルファイア、焚き火・ソウル焚き火と、Modpack が足したもの）は `smouldering`。ただし火の消えた焚き火（タグ `minecraft:campfires` の `lit=false`）は熱なし。ほかは熱なし。
- `TP-BASIN-FLUID` 液体の材料（`TP-RECIPE-INGREDIENTS`）は、ベイスンに届く液体の中にあること。届く液体は、ベイスンの生データのタンク（`InputTanks`）の液体と、ベイスンにつながった液体の管を、回っているポンプが送る液体（スパウトと同じたどり方。`TP-SPOUT-FLUID`・`TP-SPOUT-PUMP`・`TP-SPOUT-VALVE`。ベイスンでは下の面からもたどる）。管の先にあってもポンプで送られないなら、その理由をプローブに出す。管が設計図の外へ続くなら、外から届くとみなして仮定に載せる。量は `TP-BASIN-FLUID-RATE` で抑え、液体が入り続けるとして仮定に載せる。液体の材料が2つ以上のレシピは、液体の材料ごとに、合う液体が届くこと（`BasinRecipe.apply` は液体の材料を1つずつ探す。`TP-RECIPE-INGREDIENT-LIST` の並びを読めないレシピは、どれか1つに合う液体が届けば満たすとする）。
- `TP-BASIN-FLUID-RATE` 管から送られる液体の量（#305）：レシピの液体の材料（1つ目の液体の材料の `amount`）が管からだけ届くとき（生データのタンクにその液体がないとき）、1分に処理できる回数を「送る量（`TP-PUMP-FLOW`。1分あたり）÷ 1回に使う液体の量」までにする。生データのタンクにある液体で処理するとき、量が分からないとき、送る量が分からないときは抑えない。合う液体が2つ以上届くときは、一番多く届く液体の量を使う（#315）。
- `TP-BASIN-SPOUT` ベイスンの出口の向き。ゲームは保存した `facing` をそのまま使わず、周りのブロックから決め直す（`BasinBlockEntity.updateSpoutput`。`lazyTick` で動く）。
  - 出せる向き（`BasinBlock.canOutputTo`）：隣のマスに当たり判定がなく（ファンネルなら、`facing` がその向きと違えばよい）、その1段下のブロックがその向きから物を受け取る（DirectBeltInput。`TP-RECEIVE-BELT`。止まっているベルトも含む）。チェストやホッパーの上には出さない。
  - 手で選んだ向き（生データの `PreferredSpoutput`）が出せるなら、その向き。なければ、手で閉じた向き（`DisabledSpoutput`）を除き、南・西・北・東の順で最後の向き。
  - 出せる向きがなければ `facing=down` になり、できた物はベイスンに残る。取り出すファンネル・機械アーム・下のシュートで先へ。
  - 出口から出すのは、できた物だけ。2段上に機械のないベイスンに入れた物は、出口から出ない。
  - 計算では：隣のマスの当たり判定は `TP-NO-COLLISION` の表で決める。保存した向きの隣だけは、表にないブロックでも空いているとみなす。
- `TP-BASIN-SPOUT-FILTER` 出口の先のブロックがレシピを選ぶフィルターを持つとき（ベイスン・ソー。`FilteringBehaviour.forRecipes`）、0.5.1-g までは、出す物をそのフィルター（`Filter`。`TP-FILTER`）でも照らす（`BasinBlockEntity.tryClearingSpoutputOverflow`）。合わない物は出ずに残り、ベイスンは次の処理をしない。0.5.1-h からと 6.0 は照らさない（`isRecipeFilter`。Fabric の `730774c` と `80ecefb`、6.0 の `7ff2760` で確かめた。版は `TP-VERSION`）。
- `TP-BASIN-FILTER` ベイスンのフィルター（生データの `Filter`）に、レシピのできる物（最初の結果）が合うこと（`TP-FILTER` と同じ照らし方）。できる物が液体だけのレシピは、フィルターを液体で照らす（`BasinRecipe.match`）。計算では液体のフィルターを照らせないので、フィルターがあれば合うとして仮定に載せる。
- `TP-BASIN-FLUID-RESULT` できる物が液体だけのレシピ（`results` が液体だけ）は、届いた物を使い、液体をベイスンの出口のタンクに入れる。物の通り道はそこで終わり、プローブにできる液体を書く。液体の行き先（管・スパウトなど）は、この版ではたどらない。
- `TP-BASIN-ORDER` 使えるレシピが2つ以上あれば、材料（アイテムの材料。液体は数えない）の数の多い順に並べて最初のものを使う（`BasinOperatingBlockEntity.getMatchingRecipes`）。同じ数なら、ゲームの順は起動ごとに変わりうるので、ID の名前順で最初のものを使い、仮定に載せる（`TP-RECIPE-TIE`）。できる物が違えば「問題」にも出す（`TP-RECIPE-VARIES`）。1.21.1 で材料の組が同じレシピどうしは、レシピの表の順（`TP-RECIPE-ORDER`）で決まる。0.5.1 は、候補を `RecipeManager.getRecipes()`（1.18.2 ではすべてのレシピを `HashSet` に集めたもので、並びはレシピのオブジェクトの同一性のハッシュで決まる）から集める（`RecipeFinder`）。6.0 は、材料の物のハッシュ（同一性）で作った木（`RecipeTrie`）から集める。どちらも並べ替えは同じ数のものの順を変えない。材料の数は `TP-RECIPE-INGREDIENT-LIST` の並びの数（作業台のレシピは `TP-BASIN-CRAFTING` の数え方）。
- `TP-BASIN-COUNT` 届いた物が、レシピのいくつの材料に合うか（k）を数え、1回の処理で k 個使うとする（2×2 の圧縮なら 4 個で1回）。できる物の数と処理できる数（1分あたり、届く物の個数）は、k で割り・掛けて出す。並びを読めないレシピは k = 1。
- `TP-BASIN-SUPPLIED` 2種類以上の物が届くベイスンでは、届く物だけで物の材料が全部そろうレシピを先に選ぶ（#376）。ゲームは、材料が全部そろったレシピだけを使う（`BasinRecipe.apply`）。 そろうレシピが2つ以上あれば、`TP-BASIN-ORDER` の順で前のレシピが、いちばん足りない材料がなくなるまで使う。残りの材料でそろえば、次のレシピも作る。
  - 選ぶ順は `TP-BASIN-ORDER`。そろうレシピがどれも条件（熱・液体・フィルター）に合わなければ、処理せず、物はここで止まる。
  - 処理の回数は、届く数 ÷ 使う数がいちばん小さい材料で決まる。ほかの材料は、それに合わせて使われる。
  - 届く物だけでそろうレシピがなければ、下のとおり、ほかの材料があるものとして選ぶ。
  - 届く物が1種類だけのときも同じ。条件に合い、その物だけでそろうレシピがあれば、それを選ぶ（強く熱したベイスンの丸石は溶岩になる）。なければ、ほかの材料があるものとして選ぶ。ほかの材料を設計図に入れ忘れているだけのことが多いので、このアプリの決めごと。
- 物の材料のうち、届いた物のほかの材料は、あるものとして仮定に載せる（`TP-BLOCK-BASIN`）。

**ブレイズバーナーの熱の強さ**

- `TP-BURNER-HEAT` ブレイズバーナーの熱の強さは、生データの燃料で決まる（`processing/burner/BlazeBurnerBlockEntity.java` の `tick`・`getHeatLevel`）。保存した `blaze` は、燃料が切れたあとの値に変わっていないことがある。
  - `blaze=none`（ブレイズのいない空のバーナー）は熱なし。`smouldering` はそのまま。
  - 生データの `isCreative=true` なら、保存した `blaze` のまま変わらない。
  - 生データの `fuelLevel` が 0（燃料なし）なら、次の tick に `smouldering` になる。`fuelLevel` が 1（ふつうの燃料）・2（ブレイズケーキ）なら保存した `blaze` を使うが、燃料は `burnTimeRemaining` の tick だけで切れるので、燃料を入れ続けるとして仮定に載せる。
  - `burnTimeRemaining` が 0 なら、次の tick に燃料が切れる。`fuelLevel` が 1 なら燃料がなくなって `smouldering`、2 ならふつうの燃料（燃える時間は `MAX_HEAT_CAPACITY` 10000 の半分の 5000 tick）に変わって `kindled`（燃料を入れ続けるとして仮定に載せる）。Fabric 0.5.1-f で確かめた。
  - 生データがなければ、保存した `blaze` を使い、燃料を入れ続けるとして仮定に載せる。
  - `TP-BURNER-FED` 設計図の中のデプロイヤー・機械アームが燃料を入れるバーナーは、保存した状態がくすぶり（`smouldering`）でも熱くなる（#376。`tryUpdateFuel`）。
    - 燃料：デプロイヤーが生データの手に持つ物（2つ先がバーナーで、回っていて、`Mode` が `USE`、信号がないとき）と、物の通り道の計算でバーナーに届いた物（`TP-BLOCK-BLAZE-BURNER`）。
    - ブレイズケーキとタグ `create:blaze_burner_fuel/special` の物は `seething`、ほかは `kindled`。燃料になる物かは調べず、燃料とみなす。手の物はなくならないとする。どちらも仮定に載せる。
    - 保存した燃料の熱と比べて、強い方を使う。`blaze=none` のバーナーと、`isCreative=true` のバーナーは燃料を受け取らない。
    - 届いた燃料は、次の計算で熱にする（熱が変わらなくなるまで計算し直す）。
    - 6.0 の data map（`create:superheated_blaze_burner_fuels`）で足した燃料は読まない。
  - 扇風機の触媒（`TP-FAN-CATALYST`）も、この熱の強さを使う。燻すのは `smouldering`、焼くのは `fading` 以上。

**粉砕ホイール**（`kinetics/crusher/CrushingWheelBlock.java` の `updateControllers`、`CrushingWheelControllerBlock.java` の `entityInside`・`updateSpeed`）

- `TP-CRUSHING-PAIR` 中心（`crushing_wheel_controller`）の両側（向き d と、その逆の −d）に粉砕ホイールがあり、2つの `axis` が同じで d の軸と違い、2つの回転数がどちらも 0 でなく、符号が逆のときだけ処理する（ゲームでは中心が `valid=true` になる）。同じ向きに回る・片方が止まる・軸が違うなら処理せず、物は中心で止まる。当てはまる組が2つ以上あれば、最初の組（d の軸が X・Y・Z の順）を使い、仮定に載せる。
  - Fabric 0.5.1-f の `updateControllers` は、`(自分の回転数 > 0) ≠ (相手の回転数 > 0)` と、自分の回転数が 0 でないことだけを見る。相手が止まっていても、自分の回転数が正なら中心が `valid=true` になり、片方だけが回る組で処理することがある（自分が負なら、相手が止まっていると `valid=false`）。計算では、片方でも止まっていれば処理しないとする（ゲームでも、どちらのホイールから中心を付け直したかで結果が変わるので、決められない）。
- `TP-CRUSHING-FACING` 中心の向きは、d を軸の正の向き（東・上・南）にとり、−d の側のホイールの回転数の符号 s を、ホイールの軸の単位ベクトル × d の単位ベクトル（外積）に掛けた向き（ゲームは組のどちらのホイールから決めても同じ向きになる）。向きが下なら、上から入った物を処理して下へ出す。上なら、物を上へはじき返すので（外向きに回る）、物は中心で止まる。水平なら、この版では扱わない。保存した `facing` と違えば、決めた向きを使ったことをプローブに出す。
  - 例：東西に並んだ、軸が Z のホイール。西のホイール（中心はその東）の回転数が負なら下、正なら上。南北に並んだ、軸が X のホイールでは、北のホイールの回転数が正なら下。
- `TP-CRUSHING-MILLING` 粉砕のレシピ（`create:crushing`）に合うものがなければ、石臼のレシピ（`create:milling`）を使う（`CrushingWheelControllerBlockEntity.findRecipe`）。

0.5.1（Forge の 1.20.1 版のソース）と 6.0 で同じ。Create Fabric 0.5.1-f（`730774c`。Create Astral の jar と同じ版）のソースでも確かめた（2026-11-30）。違うのは上の `TP-CRUSHING-PAIR` の片方だけが回る組だけ。

### KubeJS のスクリプトのレシピ（#145）

スクリプトはレシピを配列に並べ、`forEach` でまとめて登録することが多い（Create Astral の `recipes/create/milling.js` など）。文字列を探すだけでは取れないので、スクリプトを作り物の KubeJS の上で動かし、呼ばれた操作を集める。動かし方と安全の決まりは [design.md](design.md)「KubeJS のスクリプトを動かす」。

**動かす順。** `TP-KJS-ORDER` `kubejs/server_scripts/` の下の `.js` を、全部同じ1つの大域の中で、次の順に動かす。

- 先頭のコメント `// priority: <数>` の大きいものから。書いていなければ 0。同じなら、`server_scripts/` からのパスの名前順（大文字と小文字は区別しない）。
- `// ignored: true`（`ignore` も）のファイルは動かさない。`// requires: <modId>`（1.21 の KubeJS）の Mod が Modpack になければ動かさない。
- 先頭のコメントは、ファイルの頭の `//` の行だけを読む（空行は飛ばす）。
- この順と、ファイルどうしで大域を1つにすることは、KubeJS のソースで確かめた（`ScriptFile.compareTo`・`ScriptFileInfo`・`ScriptManager`。ブランチ 1802 と 2101。2026-10-29）。1.18 はパスではなくフォルダをたどった順で並べるが、Windows ではほぼ名前順になる。

**イベント。** `TP-KJS-EVENTS` 登録だけを受け付け、レシピとタグのイベントだけを、全ファイルを動かし終えてから呼ぶ。先にタグのイベントを、次にレシピのイベントを、それぞれ登録した順に呼ぶ（ゲームもタグを先に読む）。ほかのイベント（プレイヤー・ブロック・コマンドなど）は呼ばない。

| 書き方 | KubeJS の版（Minecraft） | 呼ぶもの |
| --- | --- | --- |
| `onEvent('recipes', fn)` | 1.18 | レシピ |
| `onEvent('item.tags', fn)` / `onEvent('tags.items', fn)` | 1.18 | アイテムのタグ |
| `ServerEvents.recipes(fn)` | 1.19〜1.21 | レシピ |
| `ServerEvents.tags('item', fn)` | 1.19〜1.21 | アイテムのタグ |
| `onEvent('block.tags', fn)` / `onEvent('tags.blocks', fn)` | 1.18 | ブロックのタグ（#310） |
| `onEvent('fluid.tags', fn)` / `onEvent('tags.fluids', fn)` | 1.18 | 液体のタグ（#310） |
| `ServerEvents.tags('block', fn)`・`ServerEvents.tags('fluid', fn)` | 1.19〜1.21 | ブロック・液体のタグ（`minecraft:block` などの書き方も。#310） |

**kubejs-create の版。** `TP-KJS-CREATE-VERSION` Create のレシピを足す呼び出しの読み方は、Modpack の jar の kubejs-create（Mod の ID `kubejs_create`）の版の頭の4桁（`1802`・`1902`・`2001`・`2101`）で決める（#338）。jar に版が書いていない・読めないとき（kubejs-create がないときも）は、イベントの書き方で決める（`onEvent` は 1802、`ServerEvents` は版が分からないとする）。版ごとの違いは `TP-KJS-SEQ`・`TP-KJS-PROCESSING-TIME`・`TP-KJS-ITEMS`。jar の版は、読み込みで集めた Mod の一覧（`mods.toml`・`neoforge.mods.toml`・`fabric.mod.json` の `version`）から取る。同じ書き方の KubeJS 本体の決まり（`.withChance` のエラー、KubeJS 6 のレシピを消す・置き換える相手など）は、Mod の ID `kubejs` の版で決める。KubeJS 6 は、版が 1902.6 以降の 1902 と、2001（1.19.2・1.20.1。レシピのスキーマを持つ版。1902.5 までは書き方が違うので含めない）。KubeJS 6 の決まりは 1902.6.2 と 2001.6.5 のソースで確かめた（同じ作り方）。KubeJS 1802・2101 の本体の決まり（消す・置き換える相手、条件、置き換え、JSON で足したレシピ、時間の文字、タグの `getObjectIds`）は、1802.5.5-build.569（Fabric）と 2101.7.2-build.381 のクラスファイルで確かめた（#342）。条件に書いた値を Rhino がどう渡すか（関数・1つだけの配列・正規表現の文字）は、Rhino 1802.2.1-build.255（Fabric）・2101.2.8-build.91 のクラスファイルで確かめた（#344）。関数の条件の返した値の変換、KubeJS 6 の関数の条件と `customFilter`、作り方（引数の数が同じ関数）の選び方、数と熱の値の変換は、[kube-mods/rhino](https://github.com/KubeJS-Mods/Rhino) のソース（1802 のブランチの先 `ab355c7`（1802.2.1）、1902 の `b0ab490`（1902.2.3）、2001 の `afe5010`（2001.2.3）、main の `c08084e`（2101.2.8）。MPL-2.0）で確かめた。main は 2101.2.8-build.91 より後の変更を含むことがあるので、2101 で使った `InterfaceAdapter.invoke`・`Context.jsToJava`・`internalConversionWeight`・`NativeJavaMethod.preferSignature`・`EnumTypeInfo.wrap` は build.91 のクラスファイルとも同じことを確かめた（#346）。この節で「どの版も」と書いた決まりは、1802・KubeJS 6・2101 で同じだったもので、版の分からないときも同じにする。

| kubejs-create | Minecraft | 見たもの | 確かめたこと |
| --- | --- | --- | --- |
| 1802.2.4 | 1.18.2 | jar のクラスファイルと KubeJS 1802.5.5 | 組み立て工程の初期値と段（#324） |
| 1902.2.4（Forge・Fabric） | 1.19.2 | ソース（`b27fe85`・`6d28e04`）と KubeJS 1902.6.2 のソース（`9e04493`） | 組み立て工程・処理時間・確率・材料の個数（#340） |
| 2001.3.0（Forge） | 1.20.1 | ソース（`cd2962d`）と KubeJS 2001.6.5 のソース（`ba14254`） | 1902 と同じスキーマと作り方（#340） |
| 2101.3.1 | 1.21.1 | ソース（main の `b1f7084`）と KubeJS 2101.7.2 のクラスファイル | 組み立て工程・処理時間・確率 |

**レシピのイベントで扱う呼び出し。** `TP-KJS-RECIPE-CALLS` レシピは、この節の上の「読む場所」と同じ形（材料・処理時間・できる物）に直す。読むのは同じ種類だけ。

| 呼び出し | すること |
| --- | --- |
| `event.recipes.createMilling(出る物, 材料)` など（`create` + 種類の名前。`createSplashing`・`createHaunting` も） | レシピを足す。1.18 の kubejs-create の書き方 |
| `event.recipes.create.milling(出る物, 材料)` など | レシピを足す。1.19 からの書き方 |
| `event.recipes.kubejs.shaped(…)`・`.shapeless(…)` | KubeJS 6 だけ。`event.shaped(…)`・`event.shapeless(…)` と同じレシピとして足す。`.modifyResult(…)` で変わるできる物は読まない（#494） |
| `event.smelting(出る物, 材料)`・`event.blasting(…)`・`event.smoking(…)`、`event.recipes.minecraft.smelting(…)` など | 料理のレシピを足す（扇風機の処理に使う。#235）。出る物は1つ |
| 上の2つに続く `.processingTime(n)`・`.id(id)` | 処理時間・ID を決める。`.processingTime` を呼ばないときは `TP-KJS-PROCESSING-TIME`。時間を文字で書いたときは `TP-KJS-TIME` |
| 上に続く、Create のレシピの値の関数（`.results(出る物)`・`.ingredients(材料)`・`.heated()`・`.keepHeldItem()`・`.sequence([…])` など） | `TP-KJS-SETTERS`。Create でないレシピの関数（料理の `.xp(…)` など）は何もしない |
| `event.custom(json)` | JSON を、jar のレシピ JSON と同じ読み方で読む。KubeJS 6・2101 では、KubeJS がいつも書き出す値を足してから読む（下の `TP-KJS-PROCESSING-TIME`・`TP-RECIPE-INGREDIENT-LIST`）。1802 は JSON をそのまま読む（`RecipeFunction.createRecipe` が JSON を読むだけで、`ProcessingRecipeJS.create` の初期値を書かない。#342）。KubeJS 6 の Create のレシピは、できる物を文字（`'2x thermal:copper_dust'`）で書いてもよい（#494） |
| `event.recipes.create.milling(json)` など、引数が1つのオブジェクト | KubeJS 1802・6・2101 では、その種類のレシピの JSON として `event.custom` と同じに読む（1802 は引数が1つで JSON のオブジェクトのとき。6・2101 は引数の数に合う並びがなく、引数がオブジェクトのとき。`RecipeFunction.createRecipe`・`RecipeTypeFunction.createRecipe`。#340・#342）。版の分からないときは読まない |
| `event.remove(条件)` | 条件に合うレシピを消す |
| `event.replaceInput(条件, 元, 先)`・`event.replaceOutput(条件, 元, 先)` | 条件に合うレシピの材料・できる物を置き換える |

- `TP-KJS-PROCESSING-TIME` `.processingTime(n)` を呼ばないときの処理時間（#338）：
  - 1802：100（`ProcessingRecipeJS`）。
  - 1902・2001（#340）：粉砕・ソー・石臼（`create:crushing`・`create:cutting`・`create:milling`）は 100 をいつも書き出す（`PROCESSING_TIME_REQUIRED` の `alwaysWrite`）。ほかの種類は、kubejs-create の初期値 100（`PROCESSING_TIME`）を KubeJS 6 が書き出さない（`alwaysWrite` がない。`RecipeJS.initValues`）ので、Create の初期値 0（ファイルのレシピに `processingTime` を書かないのと同じ）。値の並びは `results`・`ingredients`・`processingTime`・`heatRequirement`（デプロイヤーと物を当てるレシピは、さらに `keepHeldItem`）なので、3つ目の引数に数を書けばそれが処理時間、4つ目が熱の条件（`'heated'`・`'superheated'`）、5つ目が手の物を減らさないか（`true`）。`event.custom(json)`・引数が1つの JSON で足した粉砕・ソー・石臼のレシピも、`processingTime` を書かなければ 100 を書き足す（KubeJS 6 は JSON から作ったレシピにも初期値を入れてから JSON を読み、足すときに書き出す。`RecipeSchema.deserialize`・`RecipeComponent.readFromJson`・`RecipeJS.createRecipe`）。
  - 2101：粉砕・ソー・石臼は 100（`processing_with_time` の `always_write`）。ほかの種類は書き出さないので、Create の初期値 0（ファイルのレシピに `processing_time` を書かないのと同じ）。3つ目の引数に数を書けば、それが処理時間（`processing_time` は値の3つ目。`TP-KJS-SEQ` の引数の並びと同じ）。`event.custom(json)`・引数が1つの JSON で足した粉砕・ソー・石臼のレシピも、`processing_time`（`processingTime`）を書かなければ 100 を書き足す（ID のない JSON から作るレシピは、初期値を入れて `always_write` の値を書く印を付けてから JSON を読む。`RecipesKubeEvent.parseJson`・`RecipeSchema.deserialize`・`KubeRecipe.initValues`・`deserialize`。#342）。
  - 1802 の `event.custom(json)`・引数が1つの JSON：書き足さない（JSON に `processingTime` がなければ、Create の初期値 0。#342）。
  - 版の分からないとき：100。
- `TP-KJS-TIME` 処理時間（`.processingTime(…)`・3つ目の引数）を文字で書いたとき（#342）。数はどの版も、小数を切り捨てた tick。
  - KubeJS 6：`<整数><単位>` を前から探して足す（`UtilsJS.getTemporalAmount` の `(\d+)\s*(y|M|d|w|h|m|s|ms|ns|t)`）。単位は `t`（tick）・`s`・`m`（分）・`h`・`d`・`w`・`M`（月 = 1年 / 12）・`y`（31556952 秒）・`ms`・`ns`。`t` があれば tick と、ほかの単位のミリ秒 ÷ 50 を足し、なければミリ秒 ÷ 50（`getTickDuration`）。並びの順で `m` を `ms` より先に試すので、`"500ms"` は 500 分になる（ソースのとおり）。数が見つからない文字は 0。
  - 2101：前から `<数><単位>` を読む（`TimeJS.readTemporalAmount`。数は `0-9`・`.`・`-` の並び、間の空白は飛ばす）。単位は `ms`・`ns`（2文字を先に見る）と `y`・`M`・`d`・`w`・`h`・`m`・`s`・`t`。`t` があれば tick に、ほかはナノ秒を足して ÷ 50000000、なければナノ秒をミリ秒にして ÷ 50（`TickDuration.wrap`）。読めない文字（単位がない・数がない・空）はエラー（`Failed to parse temporal amount`）で、イベントの残りを飛ばす（`TP-KJS-ERRORS`）。
  - 1802：`.processingTime(int)` は数だけ。文字は読まず、再現しない呼び出しとして数える。
  - 版の分からないとき：1802 と同じ。
- `TP-KJS-SETTERS` Create のレシピの値の関数（#342・#344）。スクリプトで作ったレシピと、`forEachRecipe`・`findRecipes` で渡したレシピ（jar・kubejs/data の Create のレシピ。`TP-KJS-FOR-EACH`）の両方で呼べる。使える関数は、kubejs-create の版（`TP-KJS-CREATE-VERSION`）とレシピの種類で決まる。下の表にない組み合わせで呼ぶと、関数がないのでエラーになり、イベントの残りを飛ばす（1802 は `ProcessingRecipeJS`・`ItemApplicationRecipeJS`・`SequencedAssemblyRecipeJS` の関数だけを持つ。KubeJS 6 は `RecipeFunction` がレシピの値の名前の関数と Java の関数だけを返す。2101 はスキーマの値と `functions` の関数だけ）。

  | 関数 | 1802 | KubeJS 6・2101 |
  | --- | --- | --- |
  | `.processingTime(n)` | 処理のレシピ | 処理のレシピ |
  | `.heatRequirement(熱)`・`.heated()`・`.superheated()` | 処理のレシピ（熱はベイスンのレシピだけが使う） | 処理のレシピ |
  | `.keepHeldItem()` | デプロイヤー・物を当てるレシピ。`.keepHeldItem(false)` は減らすに戻す | デプロイヤー・物を当てるレシピ |
  | `.results(出る物)` | なし | 処理のレシピ・組み立て工程 |
  | `.ingredients(材料)` | なし | 処理のレシピ |
  | `.ingredient(材料)`・`.sequence([段…])` | なし | 組み立て工程 |
  | `.transitionalItem(物)`・`.loops(n)` | 組み立て工程 | 組み立て工程 |

  - 処理のレシピは、組み立て工程とメカニカルクラフターでない Create の種類。メカニカルクラフターは作業台のレシピの作り方なので、表のどの関数もない。
  - 値の読み方は、作るときの引数と同じ（`.results` は1つ目、`.ingredients`・`.ingredient` は2つ目。`TP-KJS-ITEMS`・`TP-RECIPE-INGREDIENT-LIST`。液体を抜く・ベイスンのレシピは、できる液体も）。`.sequence([段…])` は組み立て工程の3つ目の引数と同じ（`TP-KJS-SEQ`。段のレシピの値は足したレシピから外し、レシピの値でない段はエラー、使えない種類の段があれば工程は Create が読めないのでなくなる）。
  - 熱の値：1802 は書いた文字をそのまま JSON に書き、Create は `heated`・`superheated` に一字一句合うものだけを読む（ほかは熱なし。`ProcessingRecipeJS.heatRequirement`、Create Fabric 0.5.1 の `HeatCondition.deserialize`）。KubeJS 6 は大文字・小文字によらず `none`・`heated`・`superheated` のどれでもなければエラー（`ProcessingRecipeSchema.HEAT_REQUIREMENT` の `StringComponent.read`。4つ目の引数も同じ）。書いた文字をそのまま渡すので、大文字の混ざったもの（`'Heated'`）は、エラーにならずに熱なしになる（Forge 1.20.1 のサーバーで確かめた。#494）。2101 は Rhino が値を Create の `HeatCondition` に変える（`EnumComponent` の型 `EnumTypeInfo.wrap`。名前は KubeJS の `StringRepresentableMixin` で `none`・`heated`・`superheated`。#346）：
    - 文字は、大文字・小文字によらず `none`・`heated`・`superheated` のどれか。ほかの文字はエラー（`… is not a valid enum constant!`）で、イベントの残りを飛ばす。
    - 数は並びの番号（小数は 0 の方へ切り捨て。0 は `none`、1 は `heated`、2 は `superheated`）。ほかの番号はエラー。
    - 引数を書かない・`undefined` はエラー（`args[0]` がない・`undefined` は変えられない）。
    - `null` と空の文字は値なし（Rhino は `null` を返す）。KubeJS がレシピを書き出すときに「値がない」エラーになる（`KubeRecipe.serialize`）が、そのレシピがどうなるかは確かめていないので、熱なしにして数える。真偽・オブジェクトなどほかの値も、Rhino はそのまま渡す（`HeatCondition` でない値になる）ので、熱なしにして数える。
  - 版の分からないときの熱の値は、小文字にして読む（読めない値は熱なし）。
  - KubeJS 6 の `.heated()`・`.superheated()`・`.keepHeldItem()` に引数を書くとエラー（Forge 1.20.1 のサーバーで確かめた。#494）。
  - 渡したレシピ（jar・kubejs/data）を関数で変えたら、ゲームもそのレシピを書き直す（1802 は `ProcessingRecipeJS` が JSON に書いて `save()` し、`post` で JSON から作り直す。KubeJS 6・2101 は値の変わったレシピ `hasChanged()` を書き出し直す）。置き換えたレシピとして数える。
  - 版の分からないとき：スクリプトで作ったレシピでは、`.results`・`.ingredients`・`.ingredient`・`.sequence` は何もせず、ほかは当てはめ、エラーにはしない。渡したレシピの関数は再現しない（数える）。
  - 出典：kubejs-create 1802.2.4 の `ProcessingRecipeJS`・`ItemApplicationRecipeJS`・`SequencedAssemblyRecipeJS`・`KubeJSCreatePlugin`（jar のクラスファイル）と KubeJS 1802.5.5 の `RecipeJS.save`・`RecipeEventJS.post`、kubejs-create 1902・2001 の `ProcessingRecipeSchema`・`SequencedAssemblyRecipeSchema`・`KubeJSCreatePlugin` と KubeJS 6 の `RecipeFunction`・`RecipeComponentValueFunction`・`RecipeJS.setValue`・`hasChanged`・`RecipesEventJS.post`、kubejs-create 2101.3.1 の `recipe_schema/`（`base/processing.json` の `heated`・`superheated`、`base/item_application.json` の `keepHeldItem`）と KubeJS 2101.7.2 の `KubeRecipe`
- `TP-KJS-ITEMS` 出る物・材料には、文字列（`"minecraft:stone"`、`"3x minecraft:stone"`、`"#c:ores/iron"`）、`Item.of(id, 数)`、`.withChance(確率)`、`Ingredient.of(…)`、`CreateItem.of(id, 確率)`（1.21）、`{ item, count, chance }`、`{ tag }`、それらの配列を受け付ける。液体は、物としては見ない（下の `TP-KJS-FLUIDS`）。 `{ item, amount }` の `amount` も個数として読む（#376）。`Ingredient.of(…)` は `getStacks()`・`getItemIds()` で、当てはまる物を返す（タグならタグの物）。
  - KubeJS 6（Forge 1.20.1 のサーバーで確かめた。#494）：
    - 材料の `"/正規表現/"`・スクリプトの正規表現・`"@Mod"` は、合う物のどれか。アプリは、Modpack から分かるアイテムの ID（`TP-KJS-TAGS` の登録の手がかり）から選ぶ。登録にない ID も混ざることがあるが、手に入らない物なので計算は変わらない。path に `/` のある ID は選べない。
    - できる物に書いたタグと `Item.of('#タグ')` は、そのタグの最初の物。できる物に書いた正規表現も最初の物になるが、どれが最初かはアプリには分からない。
    - 登録にない ID のできる物は読まれない。アプリは登録の全部を知らないので、残す。
    - `Item.of(…).weakNBT()`・`.strongNBT()` は、その物だけの材料になり、`itemIds`・`stacks` を読める（#494）。
  - 2101 の `Item.of('#タグ')` はエラーになり、イベントの残りを飛ばす（#376）。
  - KubeJS 2101（Mod の ID `kubejs` の版が 2101）では、`Item.of(…)`・`Ingredient.of(…)` の物の `.withChance(…)` はエラーになる（KubeJS 2101.7.2 の `ItemStackKJS.withChance` が「Minecraft 1.21 では使えない」と投げる）。ファイルやイベントの残りは `TP-KJS-ERRORS` のとおり飛ばす（#338）。
  - KubeJS 6・kubejs-create 1902・2001（#340）：`Item.of(…).withChance(c)` の確率は、抑えずにそのまま書き出す（`ItemStackKJS.withChance`・`OutputItem.withChance`・`RecipeJS.writeOutputItem`）。処理のレシピでは 1 を超える確率は 1 と同じ（Create がいつも出す）なので 1 に抑え、組み立て工程では重みとして割る。スクリプトのオブジェクトで書いた `{ item, count, chance }` の `chance` は読まない（物と個数だけ。`OutputItem.of` と kubejs-create の `readOutputItem` が確率を読むのは Gson の `JsonObject` だけで、スクリプトのオブジェクトは `ItemStackJS.of` が物にする）。`event.custom(json)` の中の `chance` は読む。
  - kubejs-create 2101 のできる物（`create:processing_output`）の確率は 0〜1 に抑える：`CreateItem.of(物, 確率)`（確率を書かなければ 1）、`{ …, chance }`、`{ output: 物, chance }`（`KubeCreateOutput.of`・`wrapProcessingOutput` の `Mth.clamp`）。組み立て工程の重みも 1 を超えない（#338）。
  - kubejs-create 2101 の大域 `CreateProcessingOutput`（Create の `ProcessingOutput` のクラス。#344）：`CreateProcessingOutput.of(物, 確率)` は `CreateItem.of` と同じ（`ProcessingOutputMixin` で `KubeCreateOutput` を持たせ、Rhino はクラスの持つ口の static の関数も見せる。`CachedClassInfo.getAccessibleMethods`）。`new CreateProcessingOutput(物, 確率)` は確率を抑えない（`ProcessingOutput(ItemStack, float)`。組み立て工程では 1 を超える重みになり、処理のレシピでは 1 を超えればいつも出る）。`CreateProcessingOutput.EMPTY` は空の物。引数が2つでないときはエラーで、イベントの残りを飛ばす（#346）：引数が3つ・4つの作り方は、`Item` と `ResourceLocation` を1つ目に取る2つずつ（`(Item, int, float)`・`(ResourceLocation, int, float)` と、`DataComponentPatch` を足した4つのもの）で、KubeJS はどちらの型にも何でも変える型の作り方を持つ（`Item`・`ResourceLocation` の `TypeWrappers`。どの値も受け付ける）。Rhino 2101 は型の作り方のある型をどれも同じ近さ（`CONVERSION_EXACT`）とし、どちらも他方の型に入らないので、作り方を選べずエラーにする（`NativeJavaMethod.findFunction`・`preferSignature` の `PREFERENCE_AMBIGUOUS`、`msg.constructor.ambiguous`）。ほかの数の引数は合う作り方がない。2つの引数の確率は、下の数の変換のとおり（`float`）。確率が 0 以下・数でない（`NaN`）ときは、Create の書き出し（`CODEC_NEW` の `POSITIVE_FLOAT`）で何が起きるか確かめていないので、出ないものとする。
  - 数の引数の変換（Rhino。どの版も同じ。`NativeJavaObject.coerceTypeImpl`・`getConversionWeight`、2101 は `Context.internalJsToJava`・`coerceToNumber`。#346）：`.withChance(確率)`（1802・KubeJS 6 の `double`）、`CreateItem.of(物, 確率)`・`CreateProcessingOutput.of(物, 確率)`（`double`）、`new CreateProcessingOutput(物, 確率)`（`float`）の確率は、数ならそのまま、文字なら数に直す（JavaScript の `Number(…)` と同じ。読めない文字は `NaN`）。真偽・`null`・`undefined`・書かないときは、合う関数がなくエラー。`Item.of(物, 個数)` の個数（`int`）は、数なら 0 の方へ切り捨て、`NaN`・無限大・`int` に入らない数はエラー（`toInteger` の `reportConversionError`）。個数に文字を書いたときは、KubeJS 6 では NBT の作り方（`(ItemStack, CompoundTag)`。文字を受け付ける）が選ばれるなど版ごとに違うので、再現しない（個数を変えない）。
- `TP-KJS-FLUIDS` 液体（#322）：`Fluid.of(id, 量)`（1.18〜1.21）、`Fluid.water(量)`・`Fluid.lava(量)`、`.withAmount(量)`、`{ fluid, amount }`（1.18）・`{ id, amount }`（1.21。`amount` のあるもの）を、液体の ID と量として読む。`{ fluid, amount, nbt }` の `nbt`（薬の液体の種類など）も読み、その液体だけに合うレシピにする（#376）。`Fluid.of` に渡した NBT は読まない。量は書いたまま（Fabric は droplet）。量を書かない `Fluid.of(id)`・`Fluid.water()`・`Fluid.lava()` は、その版の KubeJS の 1 バケツにする（#334）：
  - 1.21.1（KubeJS 2101）：1000（`FluidWrapper.of`・`water`・`lava`）。
  - 1.18.2・1.19.2・1.20.1（KubeJS 1802・6）：Architectury の `FluidStack.bucketAmount()`（`FluidStackJS.of`・`UnboundFluidStackJS`・`FluidStackJS.fromJson`。1802 は共通のコードを Fabric の jar で見た）。Architectury はローダーごとの決まった数を返す：Forge は 1000、Fabric は 81000（`FluidStackHooksImpl.bucketAmount`。Architectury 4.12（1.18.2）・6.6（1.19.2）・9.2（1.20.1）のソース。#342）。ローダーは、Modpack の KubeJS（Mod の ID `kubejs`）の Mod の情報のファイルで決める（`mods.toml` は Forge、`neoforge.mods.toml` は NeoForge で 1000、`fabric.mod.json` は Fabric）。
  - ほかの Minecraft の版と、ローダーの分からないときは、量が分からないとする。量に数でないものを書いたときも同じ。
  - 1.18.2 の Fabric（kubejs-create 1802）では、材料に書いた `Fluid.of(…)`・`Fluid.water(…)` は空の液体（`minecraft:empty`、量 0）になり、そのレシピは動かない。`{ fluid, amount }`・`{ fluidTag, amount }` で書いた液体と、できる液体は、書いたとおりになる。サーバーが読んだレシピで確かめた（#376）。Forge の 1.18.2 は確かめておらず、書いたとおりとする。
  - `event.custom` の JSON の中に `Fluid.of(…)` をそのまま書くと、1.18.2 でも 1.21.1 でもレシピは足されない。1.18.2 の `Fluid.of(…).toJson()` は足される（#376）。1.20.1 も、材料に書くと足されない。できる物に書くと、空の物ができるレシピになる（#494）。
- `TP-KJS-FLUID-FIRST` 1.21.1（kubejs-create 2101）の処理のレシピは、材料とできる物の値を、液体として先に読む（値の型が `either<液体, 物>`。#376）。
  - 文字の `"#タグ"`・`"@Mod"`・`"/正規表現/"` と、スクリプトの正規表現は、いつも液体になる。`"2x #タグ"` は量 2、数を書かなければ 1000。物のタグのつもりで書いたレシピは、液体が要るレシピになる。
  - ID は、登録にある液体なら液体（`"250x minecraft:water"` は量 250、`"minecraft:water"` は 1000）。ほかの ID は物。登録にある液体は、Modpack から分かるもの（`TP-KJS-TAGS` の登録の手がかり）で見る。
  - `Ingredient.of("#タグ")`・`{ tag }`・配列の中の配列は、物のまま。組み立て工程の材料（`ingredient`）も物のまま。
  - 液体のオブジェクト（`{ fluid, amount }`・`{ id, amount }`・`{ tag, amount }`）は、どちらとしても読めず、レシピは作られない。イベントの残りは続く。
  - サーバーが読んだレシピの中身で確かめた。
  - KubeJS 6（kubejs-create 1902・2001）は、逆に物を先に読む（Forge 1.20.1 のサーバーで確かめた。#494）。
    - 材料の文字が物でなければ、空の液体になり、そのレシピは読まれない（`'minecraft:water'` は水にならない）。液体は `Fluid.of(…)`・`{ fluid, amount }`・`{ fluidTag, amount }` で書く。
    - できる物の文字が物でなければ液体で、量は 1 バケツ。`"250x minecraft:lava"` は読まれない。
    - `{ id, amount }`・`{ output, chance }` は、材料なら何にも合わない材料、できる物なら空の液体（レシピは読まれない）。材料の `{ tag, amount }` はアイテムのタグ。
    - ミキサー・圧縮でない種類も、液体の材料とできる液体を持つ。数の上限はない（0.5.1 と、1.20.1 の 6.0）。
- `TP-KJS-LIMITS` 1.21.1 の Create は、数の上限を超えるスクリプトのレシピを読まない（`Recipe has more … than supported`。#376）。組み立て工程は、段のどれかが読めなければ読まない。
  - 物の材料・できる物・液体の材料・できる液体の上限：石臼 1・4・0・0、粉砕 1・7・0・0、ソー 1・4・0・0、プレス 1・2・0・0、洗う・憑依 1・12・0・0、紙やすり 1・1・0・0、デプロイヤーと手で付ける 2・4・0・0、スパウト 1・1・1・0、ドレイン 1・1・0・1、ミキサーと圧縮 64・4・2・2。
  - 処理時間を書けるのは、石臼・粉砕・ソー・ミキサー・圧縮だけ。ほかの種類に 0 でない処理時間を書いたレシピは読まない。
  - 1.18.2 の Create は読む。
  - 出典：Create 6.0.10 の `ProcessingRecipe.validate` と種類ごとの `getMaxInputCount` など（jar のクラスファイル）。上限を超えたレシピ 5 種類を、サーバーのログで確かめた。
  - 液体の材料（スパウト・ベイスンのレシピ）は ID とタグ、`create:emptying` のできる液体（`TP-ITEM-DRAIN-AMOUNT`・`TP-SMART-FLUID-PIPE`）は1つ目の液体の ID と量、ベイスンのレシピのできる液体（`TP-BASIN-FLUID-RESULT`）は ID を使う。
  - `event.custom(json)` の中の `Fluid.of(id, 量)` も、`{ fluid: id, amount: 量 }` にしてからファイルのレシピと同じに読む。
- `TP-KJS-UNKNOWN-ITEM` 物の知らない項目（`.ignoreNBT()`・`.or(…)` など）は、物をそのまま返す。`Ingredient.of(/正規表現/)` は空の物にして、仮定に載せる。
- `TP-KJS-FILTERS` 条件（`event.remove` などの1つ目）は、版ごとに KubeJS が条件を作るのと同じに読む（1802 の `RecipeFilter.of`、KubeJS 6 の `RecipeFilter.of`、2101 の `RecipeFilter.wrap`。#344）。版の分からないときは KubeJS 6 と同じ。 1802 の `output` に ID だけを書いた条件と `replaceOutput` は、NBT の付いたできる物に合わない（`ItemStackJS.testVanilla` が NBT も比べる。#376）。タグの条件と、ほかの版は NBT を見ない。
  - 照らす相手は、どの版も jar・kubejs/data のレシピだけ。スクリプトで足したレシピ（それまでのファイル・イベントのものも）は、消す・置き換える・`forEachRecipe`・`findRecipes`・`countRecipes`・`containsRecipe` のどれの相手にもならない（1802 の `RecipeEventJS.forEachRecipe` などは `originalRecipes` だけを見て、足したレシピは `addedRecipes` に入る。KubeJS 6 の `RecipesEventJS.recipeStream`、2101 の `RecipesKubeEvent.recipeStream` も同じ。#340・#342）。
  - 条件の値の形ごとの読み方：

    | 値 | 1802 | KubeJS 6 | 2101 |
    | --- | --- | --- | --- |
    | 書かない・`null` | すべて | すべて | すべて |
    | 文字・正規表現 | すべて（オブジェクトでないので `ALWAYS_TRUE`） | `'*'` はすべて、`'-'` は何にも合わない。`/…/` の形と正規表現は ID の正規表現、ほかは ID | KubeJS 6 と同じ（正規表現の読み方は下） |
    | 関数 | すべて（オブジェクトでない） | すべて（下） | 関数の条件（下） |
    | 空の配列 | すべて | 何にも合わない | 何にも合わない |
    | 2つ以上の配列 | それぞれを条件として読み、どれか（すべてに合うものがあればすべて） | 同じ | 同じ |
    | 1つだけの配列 | 中の値がオブジェクトならその条件、ほかの値（文字・正規表現・関数も）はすべて | 同じ | 同じ |
    | オブジェクト | 下の項目のすべて | 同じ | 同じ |
    | 数など、ほかの値 | すべて | すべて | すべて |

    1つだけの配列は、配列から出した値をオブジェクトとしてだけ読む（1802 の `MapJS.of`、KubeJS 6 の `MapJS.of`、2101 の `Context.optionalMapOf`。Rhino 2101 の `isMapLike` は `Map` だけを見る）ので、`['create:milling/wheat']` はすべてのレシピに合う。
  - オブジェクトの項目：`or`（値を条件として読む。配列でなくてもよい）・`not`・`id`・`type`・`group`・`mod`・`input`・`output`。書いた項目のすべてに合うもの。1802 は `exact` も読む（下）。
  - 知らない項目は飛ばす（ほかの項目は使う）。名前は数えて仮定に載せる。知っている項目が1つもないとき（空のオブジェクトは、どの版もすべてに合う）：1802・KubeJS 6 はすべてのレシピに合う（`AndFilter` が空なので `ALWAYS_TRUE`・`ConstantFilter.TRUE`）。2101 はエラー（`Unable to parse recipe filter …`）で、イベントの残りを飛ばす。ほかの Mod が条件の項目を足す口（KubeJS 6 の `RecipeFilter.PARSE`、2101 の `RecipeFilterParseEvent`）があるが、KubeJS と kubejs-create は何も足さない。ほかの Mod が足す項目は分からないので、知らない項目として扱う。
  - `id`：文字は ID（namespace がなければ `minecraft:`）。正規表現の形の文字と正規表現は、ID の文字の中を探す正規表現（`find`）。読み方は下の「正規表現」。
  - `type`：namespace がなければ `minecraft:` の種類だけ（1802 は `UtilsJS.getID`、KubeJS 6 は `getMCID`、2101 は `ID.mc`。`milling` はどのレシピにも合わない。#340・#342）。
  - `mod`：ID の namespace。`group`：レシピの JSON の `group`（書いていなければ空の文字）と同じもの（`GroupFilter`）。
  - `input`：その物（タグなら、タグの物のどれか）を受け付ける材料のあるレシピ（1802 の `RecipeJS.hasInput` の `anyStackMatches`、KubeJS 6 の `ItemComponents.INPUT.isInput`、2101 の `IngredientComponent.matches`）。1802 は、読み方を知らない Mod のレシピでは、Mod が作ったレシピの材料とできる物も調べる（`useOriginalRecipeForFilters`。初期値で有効。Hephaestus は docs/hephaestus.md の `HP-RECIPE-KJS`）。`output`：できる物がその物（タグならタグの物のどれか）。物のないタグは、どのレシピにも合わない。2101 では、物にならない値（空気・空の文字）を書くとエラーになる（`RecipeFilter.wrap` の `reportRuntimeError`）。
  - 1802 の `exact: true`（`input`・`output` の物の一致を比べる）は、`input`・`output` を書いたときは再現せず、何も消さずに仮定に載せる。`input`・`output` がなければ何も変えない。`exact: false` は書かないのと同じ。ほかの版の `exact` は知らない項目。
  - 関数の条件（2101。#344）：関数を Java の条件の口にして（`Context.createInterfaceAdapter`）、レシピごとに `ctx`（`RecipeMatchContext`）を渡して呼び、返した値が真なら合う。`{ not: 関数 }`・`{ or: 関数 }`・2つ以上の配列の中の関数も使える。関数の中のエラーは、イベントの残りを飛ばす。
    - `ctx.recipe()` はそのレシピ。`getId()`・`getMod()`・`getGroup()`・`getPath()` は文字、`getType()`・`getOrCreateId()` は Java の ID（`==` で文字と比べられる。アプリは文字にする）、`id`・`type`・`group` も読める（ゲームの `id`・`type` は Java の値で、`===` で文字と比べると合わない。アプリは文字にする）。`hasInput(ctx, 物)`・`hasOutput(ctx, 物)` は上の `input`・`output` と同じ。Create のレシピなら値の関数（`TP-KJS-SETTERS`）も呼べる。ほかの項目は何もしない値にして数える。
    - 返した値は、真偽（`true`・`false`）でなければエラーで、イベントの残りを飛ばす（#346）。Rhino は、返した値を口の関数の型（`boolean`）に変える（`InterfaceAdapter.invoke` の `Context.jsToJava`）。真偽だけがそのまま通り、数・文字・オブジェクト・`undefined` は変えられずにエラー（`msg.conversion.not.allowed`。KubeJS の `KubeJSContext.internalJsToJavaLast` も `boolean` には何もしない）。`null` は Rhino がそのまま返し、Java の口が `boolean` にできずにエラー（`NullPointerException`）。`1`・`'yes'` のような値も合うとはならない。
    - KubeJS 6（1902・2001）の関数：すべてのレシピに合う（#346）。Rhino 1902.2.3・2001.2.3 は、引数を変えるときに型の作り方（`TypeWrappers`）を先に見る（`NativeJavaObject.coerceTypeImpl`。Java の口に変えるのはその後）。KubeJS 6 は条件の型に、何でも受け付ける型の作り方 `RecipeFilter.of` を持つ（`BuiltinKubeJSPlugin`）ので、関数は `RecipeFilter.of` に渡り、オブジェクトでない値として `ConstantFilter.TRUE` になる（1802 と同じ）。`event.remove(関数)` は、jar・kubejs/data のレシピをすべて消す。`{ not: 関数 }` は何にも合わない。版の分からないときは、関数を何も消さずに数える（2101 かもしれないので）。
    - `event.customFilter(値)`（1802・KubeJS 6。#346）：返す条件は、どの条件の引数に渡してもすべてのレシピに合う。返した値は Java の条件で、条件の引数に渡すと型の作り方がもう一度読む（`RecipeFilter.of`）。Java の条件はオブジェクトでも文字でもないので `TRUE` になる（1802 は `customFilter(RecipeFilter)` が `RecipeFilter.of` の値をそのまま返し、KubeJS 6 は `customFilter(Predicate)` が `filter::test` を返す）。KubeJS 6 では、値が関数かオブジェクトでなければエラー（Rhino が `Predicate` に変えられない。`null` は `filter::test` でエラー）。2101 には `customFilter` がない（イベントの知らない項目として数える）。版の分からないときも数えるだけにする。
  - 項目の値に配列を書いたとき（`{ id: ['a', 'b'] }`。#346）：`id`・`type`・`mod`・`group` は、どの版も何にも合わない。KubeJS は値を文字にしてから読み（`toString`）、配列の文字（Rhino 1802・1902・2001 の `NativeArray.toString` は `[a, b]`、1802 は `ListJS` の文字）は ID にならない（1802・KubeJS 6 は `getMCID` が `null` を返し、2101 は `ID.mc` のエラーで条件全体が `ConstantFilter.FALSE`）か、`mod`・`group` の文字と合わない。`input`・`output` の配列は、どれかの物（材料の書き方）として読む。
  - 正規表現（`/…/` の形の文字と、スクリプトの正規表現）：
    - 文字の読み方：1802・KubeJS 6 は、文字の全体が `/(.*)/([a-z]*)` の形（3文字以上）のときだけ。本体は最後の `/` まで。旗は `d`・`i`・`x`・`m`・`s`・`u` を読み、ほかの小文字は飛ばす（`UtilsJS.regex`）。2101 は `/` で始まる3文字以上。本体は次の `\` の付かない `/` まで（`\/` は `/` にする）。続く旗の文字（`d`・`i`・`x`・`m`・`s`・`u`・`U`）を読み、旗でない文字があればそこで止めて、残りは読まない（`RegExpKJS.read`。`'/a/gi'` は旗なし、`'/a/b/'` は本体 `a`）。
    - スクリプトの正規表現は、Rhino の `toString` と同じ文字（`/本体/` に旗 `g`・`i`・`m`、2101 は `y` も。この順）にしてから、上の読み方で読む（`NativeRegExp.toString`・`appendFlags`）。2101 では `/a/gi` の `i` は読まない。
    - 本体は Java の正規表現（`Pattern.compile`）。アプリは JavaScript の正規表現に直して使う。ID は小文字の英数字と `_`・`-`・`.`・`:`・`/` だけなので、改行や Unicode の大文字・小文字にかかわる違い（`d`・`u`・`U` の旗、`.`・`^`・`$` と改行）は結果に出ない。次の書き方は、同じ意味の JavaScript に直す：
      - 頭の旗のまとまり（`(?i)`・`(?is)`・`(?-i)` など。本体の頭に続けて書いたもの）→ 旗にする。
      - `\Q…\E` → 中の文字をそのまま探す（文字の組 `[…]` の中も）。
      - `\A` → 文字の始め、`\z`・`\Z` → 文字の終わり（`\Z` は最後の改行の前も）。
      - 強欲な数の指定（`*+`・`++`・`?+`・`{n,m}+`）と原子のまとまり `(?>…)` → 先読みと名前付きの後方参照（`(?=(?<p>…))\k<p>`）。数の後方参照（`\1`）と一緒に書いたものは、番号がずれるので直さない。
      - `x` の旗 → `\` の付かない空白と、`#` から行の終わりまでを除く（文字の組の中も。`\Q…\E` の中は除かない）。
    - 直せない書き方（途中の旗・`(?i:…)`、`\p{…}`・`\h`・`\v`・`\R`・`\G`・`\e`・`\a`・`\x{…}` など Java だけの書き方、文字の組の入れ子と `&&`、空の文字の組 `[]`、数の指定でない `{`、ほか JavaScript で読めないもの）は、何も消さずに仮定に載せる（ゲームでは KubeJS がエラーにするものも含む）。
- `TP-KJS-IDS` 操作は呼ばれた順に当てはめる。ID を決めずに足したレシピの ID は `kubejs:script/<ファイルのパス（.js なし）>/<その中の番号>` にする。ゲームの ID（1.18・1.19 は `<種類の namespace>:kjs_<…>`、1.20.1 は `<種類の namespace>:kjs/<…>`。`<…>` はレシピの JSON から作るハッシュか、できる物の ID。KubeJS 6 の `RecipeJS.getOrCreateId`）とは違うので、こうしたレシピがゲームのレシピの一覧のどこに入るかは分からない（`TP-RECIPE-ORDER`）。
- `TP-KJS-REPLACE` 置き換え（どの版も。#340・#342）：材料は、元の物（タグなら、タグの物のどれか）を受け付ける材料を、材料ごと先の物に替える（元のアイテムを含むタグの材料も、ほかの物も受け付ける材料も替わる。1802 の `RecipeJS.replaceInput` の `anyStackMatches`、KubeJS 6 の `InputItem.replaceInput`、2101 の `IngredientKJS.matches`・`replaceThisWith`）。材料の並び（`TP-RECIPE-INGREDIENT-LIST`）も同じに替える。並びのあるレシピ（作業台・メカニカルクラフター）は、マスごとに替える（#376）。先の物は配列でもよく、替えた材料は配列のどれかを受け付ける。物のないタグは何も替えない。相手は jar・kubejs/data のレシピだけ（`TP-KJS-FILTERS`）。2つの引数の古い書き方（`event.replaceInput(元, 先)`）は、すべてのレシピが相手。
  - 電気で動く機械のレシピ（TechReborn・Astral Generators）の置き換え。KubeJS 1802 だけが替える。1 つでも替えると、物の材料が全部書き直される。個数は残る。`nbt` の条件（`"empty"` など）は、替えていない材料からも消える。液体の材料は変わらない。先の物が 2 つ以上（配列）だと、Mod が読めない形になり、レシピがなくなる。圧延機（`shaped` の中）は替わらない。KubeJS 1802.5.5 と TechReborn 5.2.1 のサーバーで、置き換えたあとのレシピを読み出して確かめた（2026-12-31）。Astral Generators の `amount` が残るかは、確かめていない。
  - できる物は、元の物（タグなら、タグの物）と同じ物を先の物に替える。個数と確率は残す（1802 の `replaceOutput` の `withCount`・`withChance`、KubeJS 6 の `OutputItem.replaceOutput`、2101 の本体の物の `ItemStackKJS.replaceThisWith`）。
  - 2101 の Create のレシピのできる物（`create:processing_output`。機械で作るレシピと組み立て工程）は、確率を残し、個数は先の物の数にする（`ProcessingOutputRecipeComponent.replace`。`'minecraft:x'` なら 1 個）。
  - 作業台のレシピと同じに動くほかの Mod の種類（`TP-RECIPE-CRAFTING-KINDS`。#376）：KubeJS 1802 は、形のないレシピの材料（`ingredients`）を替え、形のあるレシピの材料（`key`）は替えない。できる物は、どちらも替える。KubeJS 6・2101 は、材料もできる物も替えない。版が分からないときも替えない。
  - 組み立て工程の途中の物も、KubeJS 6・2101 では置き換える（スキーマの `transitionalItem`・`transitional_item` はできる物の値）。1802 は置き換えない（`SequencedAssemblyRecipeJS` のできる物の並びに入らない）。
- `TP-KJS-FOR-EACH` `event.forEachRecipe`・`event.findRecipes` は、すべての種類のレシピを渡す。読まない種類（Farmer's Delight の料理など）も、元の JSON（`json`）とできる物（`getOriginalRecipeResult()`）を読めるので、それを元に作るレシピが集まる（#376）。読まない種類のできる物は、`result`・`results`・`output` などのよくある項目から探す。読む種類のレシピの元の JSON（`json`）も読める。KubeJS 2001（1.20.1）では、スクリプトが `json` の中身を変えると、変えた JSON からレシピを作り直す（`RecipeJS.getOriginalRecipe` がイベントのあとで `json` を読むため。実物の Desolate Planet の溶解室のレシピで、ゲームと比べた。#494）。ほかの版で変えたときは、変えずに数える。`replaceInput` などで変えたあとのレシピの `json` は再現せずに数える。先に消したレシピは渡さない。以前のアプリは読む種類だけを渡していて、実物の Create Astral で約 7,600 個のレシピが抜けていた。どの版も jar・kubejs/data のレシピだけを渡す（`TP-KJS-FILTERS`）。渡したレシピは `getId()`・`getType()`・`getMod()`・`getGroup()`・`getPath()`・`getOrCreateId()`・`id`・`type`・`group` を読め、`hasInput(ctx, 物)`・`hasOutput(ctx, 物)`（条件の `input`・`output` と同じ。引数の最後の物を見る）を呼べ、Create のレシピなら値の関数（`TP-KJS-SETTERS`）で変えられる（#344）。ほかの項目は何もしない値にして数える。

**タグのイベントで扱う呼び出し。** `TP-KJS-TAGS` `event.add(タグ, アイテム)`・`event.remove(タグ, アイテム)`・`event.removeAll(タグ)`・`event.removeAllTagsFrom(アイテム)`・`event.get(タグ).add(…)` など。jar・kubejs/data のタグを読んだあとに当てはめる。ブロック・液体のタグのイベントも同じ呼び出しで、その種類のタグだけを変える。値は `event.add(タグ, 値, 値, …)` のようにいくつでも並べて書け、並びを渡してもよい（1802 の `String...`、2001・2101 の `Object...`。#494）。`/正規表現/` と `@Mod` は、その種類の登録にある ID から選ぶ（手がかりは下と同じ）。`remove` は、そのタグのファイルに直に書いた値だけを外す（入れ子のタグから入るものは外さない）。KubeJS 6 のタグのイベントも同じ（`TagWrapper.add`・`remove`・`removeAll`、`TagEventJS.removeAllTagsFrom` は、そのタグに直に書いた値だけを足す・外す。1902.6.2・2001.6.5 で確かめた。#340）。`event.get(タグ).getObjectIds()` は、そのタグの値を前から順に、入れ子のタグをたどって集めた ID（重ねない）を返す（どの版も。1802 の `TagWrapper.getObjectIds`・`gatherIdsFor`、KubeJS 6 の `TagEventJS.gatherIdsFor`、2101 の `TagKubeEvent.gatherIdsFor`。自分のタグは二度たどらない。#342）。輪になったタグは、たどったタグを二度たどらない。
  - KubeJS は、そのタグの種類の登録（アイテム・ブロック・液体の Registry）にない ID を返さない（どの版も。1802 の `Registry.containsKey`、KubeJS 6 の `TagEventJS.getElementIds().contains`、2101 の `TagKubeEvent.getElementIds().contains`。#344）。アプリは登録そのものを持たないので、Modpack から分かる ID で決める：
    - 登録にあるとする：アイテムは翻訳のキー `item.<ns>.<path>` か、アイテムのモデル `assets/<ns>/models/item/<path>.json` のあるもの。ブロックは状態の定義（`assets/<ns>/blockstates/<path>.json`）のあるもの（KubeJS の startup のスクリプトで登録した立方体のブロックも）。液体は翻訳のキー `fluid.<ns>.<path>` のあるものと、本体の jar を読めたときの `minecraft:empty`・`water`・`flowing_water`・`lava`・`flowing_lava`（1.18.2 の本体の `Fluids` で確かめた）。
    - 登録にないとする（除く）：ID の namespace が Modpack のどこにもないもの（Mod の ID、jar の `assets/` の namespace（jar の中の jar も）、KubeJS の startup のスクリプトで登録する namespace、`minecraft` のどれでもない）。読めなかった jar があるときは、どの ID も除かない。
    - ほか（namespace はあるが、上で分からない ID）は残し、「getObjectIds で登録にあるか分からない ID」として数えて仮定に載せる。

**作り物の大域。** `TP-KJS-GLOBALS` `Item`・`Ingredient`・`Fluid` のほか、`Platform.isLoaded(modId)` は Modpack の Mod の一覧で答える。`Platform.isFabric()`・`isForge()`・`isNeoForge()` は、KubeJS の jar のローダーで答える（1.21.1 の NeoForge では `isForge()` も真。#376）。`console.log` などは何もしない。`global` は全ファイルで共有するただの入れ物、`settings`（1.18）は読み書きだけを受け付ける。`java(…)`・`Java.loadClass(…)`・`Utils`・`JsonIO`、ほかの Mod が足す大域（`NativeEvents` など、どこにも書いていない名前）、イベントの知らない項目は、何もしない作り物の値を返し、名前を数えて仮定に載せる（「KubeJS のスクリプトの呼び出しのうち、アプリで再現しないもの：…」）。ただし、ホストの機能の名前（`fetch`・`eval`・`Function` など）は、作り物にせず「定義されていない」のままにする。 `java('com.google.gson.JsonObject')`・`JsonArray` と `Java.loadClass`・`Utils.newList()` は、レシピの JSON を組み立てるのに要る分だけを再現する（#376）。ほかのクラスは何もしない値にして数える。

**うまく動かないとき。**

- `TP-KJS-ERRORS` ファイルを動かしていてエラーが起きたら、そのファイルの残りを飛ばし、次のファイルへ進む。イベントの中のエラーは、そのイベントの残りを飛ばす。KubeJS 2001 のレシピのイベントは、ほかのファイルで登録した関数の残りも動かさない（`EventHandler.post`。Forge 1.20.1 のサーバーで確かめた。#494）。ただし、そのファイルに再現しない呼び出しがあれば、ゲームでは起きないエラーの見込みなので、残りも動かす。1902 も同じかは確かめていない。どちらもファイルの名前とエラーを仮定に載せる。
- `TP-KJS-TIMEOUT` 全体で時間の上限（20 秒）を超えたら打ち切り、スクリプトの結果は使わない（jar・kubejs/data のレシピだけで計算し、仮定に「KubeJS のスクリプトを使えなかった（…）。スクリプトのレシピは入っていない」と載せる）。
- `TP-KJS-STARTUP` `startup_scripts/` のうち、`global` という名前を使うファイルだけを、`server_scripts/` より先に動かす（並べ方は同じ）。残すのは `global` に入れた値だけで、登録したイベントと、再現しない呼び出しの数は捨てる。変数は `server_scripts/` と分ける。エラーは `startup_scripts/` を付けた名前で仮定に載せる（#363。Create Astral は液体の量の単位を `global` に入れている）。
- `TP-KJS-ASSUMPTION` スクリプトを動かして集めたレシピを使ったときは、仮定に「KubeJS のスクリプトのレシピは、アプリの中で作り物の KubeJS を使って集めた。ゲームと違うことがある（足す n・消す m・置き換える k）」と載せる。

**手元の Modpack で動かした結果**（2026-10-29。読む6つの種類のレシピの数。左が jar・kubejs/data だけ、右がスクリプトのあと）：

| Modpack | 石臼 | 粉砕 | ソー | ミキサー | プレス | 圧縮 | スクリプト |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Create Astral（1.18.2、98 ファイル） | 175 → 211 | 170 → 213 | 405 → 448 | 44 → 314 | 38 → 178 | 22 → 88 | 足す 843・消す 245・置き換える 6、エラー 0、約 0.6 秒 |
| ATM10（1.21.1、169 ファイル） | 255 → 255 | 242 → 244 | 33 → 33 | 85 → 85 | 47 → 47 | 14 → 14 | 足す 2、エラー 9（ほかの Mod のレシピの所。Java のオブジェクトと startup_scripts の値を使うもの）、約 0.3 秒 |

## 物の通り道（#127）

`TP-PATH-INPUT` 利用者が仮の入出力「物の入口」（アイテム、入る数 個/秒）をブロックに付けると、そのブロックに物が入ってくるものとして、通り道をたどる。面は選ばない（#195）。物の入口からは、入れ物に直接入れるときと同じく、受け取る面を問わずに入れる（「上から」だけのシュートや、口の前からだけのファンネルにも入る）。出典は `content/` からの相対パス（Create Fabric `80ecefb`）。

### たどり方

- `TP-PATH-LOOP` 「どのブロックに、どの物が、1秒に何個届くか」を1つずつたどる。いまたどっている道の上で、同じブロックに同じ物が2度届いたら、その先はたどらない（輪になった通り道）。枝分かれしてから合流する道は、両方を先へ進める。たどるのは物の入口ごとに 256 か所まで。
- `TP-PATH-RECIPE` 機械に届いたら、レシピを当てて、できる物に変えて先へ進む。できる物が2つ以上あれば、それぞれを進める。数は 個数 × 確率 を掛ける。
- `TP-PATH-NO-RECIPE` レシピのない物が機械に届いたら、そこで止める（ゲームでは機械に入らないか、素通りする）。ベルトとデポの上のプレスだけは、ゲームと同じく、物を変えずに通す（`BeltPressingCallbacks.onItemReceived` の `PASS`。サーバーで確かめた。#376）。Modpack がなくレシピが分からないときは、プレスでも止める。プローブに「この物のレシピがない」と出す。
- `TP-PATH-SPLIT` 行き先が2つ以上（機械アームの置く先が複数など）なら、入る数を等しく分ける。機械アームの置く先1つずつと、取り出すファンネル（押し出すベルトのファンネルを含む）1つずつを、同じ重みの行き先として数える。
- `TP-PATH-MERGE` 1つのレシピで同じ物が2つの結果に出るとき（小麦粉と、確率付きの小麦粉など）は、1つの流れにまとめる。
- `TP-PATH-MULTI-INGREDIENT` 材料が2つ以上のレシピは、届いた物の k 個ごとに1回処理するとみなす。k は届いた物が合う材料の数（`TP-BASIN-COUNT`。材料の並びを読めないレシピは 1）。
- `TP-PATH-STOPPED` 回転で動くブロック（ベルト・ソー・粉砕ホイール・機械アーム・手に物を受け取ったデプロイヤー）が止まっていれば、そこで止める。ベルトやデポの上のプレス・デプロイヤーが止まっていれば、処理せずに素通りする（ゲームと同じ）。石臼やベイスンの上の機械が止まっていれば、そこで止める。
- `TP-PATH-REDSTONE` レッドストーンの信号で止まるブロック（ファンネル・機械アーム・イジェクター・スマートシュート・デプロイヤー）は、信号を計算しない（回路はたどらない）。設計図に保存された信号の状態（ブロック状態の `powered`、生データの `Powered`）を使う。信号が入っていて止めたときは、信号の源が設計図の外にあるかもしれないので、仮定に載せる。保存した状態がない（生データがない、`Powered` がない、`powered` のプロパティがない）ときは、信号は入っていないとして動かし、仮定に載せる（#281）。
- `TP-PATH-BATCH` 粉砕ホイールの「処理できる数」は、届くまとまり（`TP-LUMP`）で計算する。分からなければ、64 個まとめて入れたときの値を使う。
- `TP-LUMP` 物が一度に何個まとまって動くかの上限を、物の流れと一緒に持つ。ファンネルが取り出したら `TP-FUNNEL-RATE` の1回の数、シュートが取り出したら 16 個、機械アームが取り出したら 64 個まで。機械でできた物は、処理した数 × レシピの個数。同じ物がレシピに2行以上あれば（鉄鉱石の粉砕など）、できた分が1つの山にまとまるので、できたときの個数の平均を掛ける。石臼とベイスンの中に溜まってから取り出す物は 64 個。物の入口の物と、投げた物は分からないので、下の `TP-TRANSPORT-LIMIT` で抑えない。
- `TP-TRANSPORT-LIMIT` 運ぶブロックが送れる数で、物の流れを抑える。ベルトは `TP-BELT-ENTRY`・`TP-BELT-RATE`、ファンネルは `TP-FUNNEL-RATE`、機械アームは `TP-ARM-RATE` の、まとまりの大きさでの数。超えた分は先へ進まず、計算の問題に「運びきれません」と出す。
- `TP-TRANSPORT-SHARE` 運びきれないブロックに2つ以上の流れが来るなら、どの流れも同じ割合で減らす。前の計算での合計を使って計算し直し、割合が変わらなくなるまで続ける（40 回まで）。
- `TP-SAW-BULK` ソーの「処理できる数」は、設定の `recipes.bulkCutting` が false（初期値）なら1個ずつ、true なら 64 個まとめて入れたときの値を使う。ソーの中の入れ物は、false なら1つの枠に1個しか入らない（`SawBlockEntity` の `withSlotLimit(!bulkCutting)`、`ProcessingInventory.getSlotLimit`。#282）。
- `TP-PATH-OVERFLOW` 機械に届く数が、その機械の処理できる数（「機械の処理時間」の1分あたりの数）を超えたら、計算の問題に「処理が追いつかない」と出す。超えた分は処理されず、できる物の数は処理できる数から計算する。
- `TP-JAM-BYPRODUCT` 1回の処理で2種類以上の物ができる機械で、片方の物の先が追いつかないとき（#376）。追いつかない物は機械の中にたまる。石臼は、できた物の枠のどれかが上限（64 個）になると挽かない。だから、続けて動かすと機械全体が遅くなり、ほかの物も同じ割合に減る。
  - 1.21.1 の石臼だけは違う。枠の上限が 99 で、物は 64 個までしか重ならないので、いっぱいでも挽き続け、入らない物は消える。先の枠の物（レシピに先に書いてある物）が先に取り出される。同じファンネルやシュートで取り出すなら、先の物の行き先が追いつかないとき、後の物は出てこない。追いつくときは、取り出せる数の余りだけ出る。後の物が詰まっても、先の物は減らない。別のもの（ほかのファンネルなど）で取り出す物と、機械アームで取り出す物は減らさない。レシピの1つ目が確率でできる物なら、枠の順が決まらないので減らさない。
  - ほかの割合：追いつかない物の（先へ進めた数）÷（できるはずの数）。2種類以上が追いつかなければ、小さい方。割合が変わらなくなるまで計算し直す（`TP-TRANSPORT-SHARE` と同じ回数まで）。
  - 両方の物が同じファンネルやベルトを通るなら、そこで減る分は数えない（`TP-TRANSPORT-SHARE` で両方が減っているため）。
  - 途中に、1種類の物だけを作る機械があれば、その先が追いつかない分も数える。2種類以上を作る機械があれば、そこから先は数えない。
  - 追いつかない物そのものの数は減らさない。「処理が追いつきません」「運びきれません」は、今までどおり追いつかない所に出る。
  - 減らした機械には、減った割合を書く。
  - 止まる石臼でも、動かし始めは違う。追いつかない物が先の枠にあると、ファンネルはそれを先に取り出す。もう一方の物は、枠が 64 個になって機械が止まるまで、ほとんど出てこない。計算は、そのあとの、続けて動かしたときの数を出す。

### ブロックごとの規則

| 規則 | ブロック | 受け取る | 先へ送る |
| --- | --- | --- | --- |
| `TP-BLOCK-BELT` | ベルト（`slope` が `horizontal`・`upward`・`downward`） | どの面からでも | 進む向きに、つながったベルトの端まで進む。進む向きは `facing` の軸の上で、(回転数 < 0) XOR (軸が X) なら負の向き。端の1つ先（高さは端の区間と同じ）のブロックがベルトから受け取るなら渡す（`TP-RECEIVE-BELT`。チェストなどには渡さない）。空気なら、その下（3段まで）の最初のブロックに落ちるとして、仮定に載せる（落ちた先は `TP-RECEIVE-DROP`） |
| `TP-BLOCK-BELT-MACHINE` | ベルトの上の機械 | — | 水平の区間の **2段上** のプレス（ベルトの上の押し方、`create:pressing`）・デプロイヤー（`facing=down`。下の物と手の物のレシピ：`TP-DEPLOYER-RECIPE`。手が空なら止まる：`TP-JAM-DEPLOYER`）・スパウト（`TP-SPOUT`）。間の1段に当たり判定のあるブロックがあれば処理しない（`TP-NO-COLLISION`） |
| `TP-BLOCK-BELT-FUNNEL` | ベルトのファンネル（ベルトの区間の1段上） | — | `shape=pulling`、または `shape=pushing` でなく `facing` が進む向きの逆なら、下を通る物のうちフィルター（`TP-FILTER`）に合う物を取り込み、`facing` の反対側の入れ物に入れる。`facing` が進む向きと同じなら取り込まない。進む向きの逆を向いたファンネルが取り込めないときは、物はその前で止まる（`TP-JAM-BELT-FUNNEL`）。横を向いたファンネル（`pulling`）が取り込めないときは、物は下を通り過ぎる |
| `TP-BLOCK-BELT-FUNNEL-PUSH` | ベルトのファンネル（ベルトの区間かデポの1段上。#251） | — | `shape=pushing`、または平行の形（`retracted`・`extended`）で下のベルトの進む向きが `facing` と同じなら、`facing` の反対側の入れ物からフィルター（`TP-FILTER`）に合う物を取り出し、真下のベルト・デポに置く。真下がベルトでもデポでもなければ取り出さない。`powered=true` なら動かない（`FunnelBlockEntity.determineCurrentMode`・`activateExtractingBeltFunnel`） |
| `TP-BLOCK-DEPOT` | デポ（`create:depot`） | どの面からでも | 2段上のプレス・デプロイヤー・スパウトで処理する。そのあと、1段上の `pulling` のベルトのファンネル、取り出すファンネル、機械アームで先へ。1段上の `pulling` のベルトのファンネルが物を取り込めるなら、2段上の機械より先に取り込むので、処理しない（`TP-DEPOT-FUNNEL-FIRST`）。取り出すファンネル・機械アームも、処理の前の物を取り出す（`TP-TAKE-FIRST`） |
| `TP-BLOCK-CHUTE` | シュート（`create:chute`、`smart_chute`） | 上から。ベルトの端・トンネル・ドレインからは、口が開いていれば横からも（`TP-RECEIVE-BELT`） | 真下のブロックへ（斜めのシュートは `pos.below().relative(facing の反対)`）。扇風機があるときは仮定に載せ、下へ流れるものとする |
| `TP-BLOCK-SMART-CHUTE` | スマートシュート（`create:smart_chute`。#281） | 上から。`powered=true` なら受け取らず、出しもしない（置いた直後の既定の状態は `true` で、置いた所の信号で付け直す）。生データのフィルター（`Filter`。`TP-FILTER`）に合わない物は受け取らない | `TP-BLOCK-CHUTE` と同じ。受け取らないときは、上の入れ物から取り出さないので、物は上の入れ物に溜まる（`SmartChuteBlockEntity.canAcceptItem`・`canActivate`、`SmartChuteBlock`） |
| `TP-BLOCK-MILLSTONE` | 石臼 | どの面からでも | `create:milling`。できた物は下のシュート、取り出すファンネル、機械アームで先へ |
| `TP-BLOCK-CRUSHING` | 粉砕ホイールの中心（`crushing_wheel_controller`） | 上から（向きが `down`）。ベルトの端などからは横からも（`TP-RECEIVE-BELT`） | `create:crushing`（なければ `create:milling`。`TP-CRUSHING-MILLING`）。真下のブロックへ（`TP-RECEIVE-THROW`）。向きは保存した `facing` ではなく、2つのホイールの回る向きから決める（`TP-CRUSHING-PAIR`・`TP-CRUSHING-FACING`）。水平の向き（ベルトの上の粉砕）はこの版では扱わない |
| `TP-BLOCK-SAW` | ソー（`facing=up`） | どの面からでも | `create:cutting` と石切台のレシピ（`TP-SAW-STONECUTTING`。レシピの選び方は `TP-SAW-FILTER`）。回転軸が Z（`axis_along_first=false`）なら回転数 > 0 で +X、軸が X なら回転数 > 0 で −Z の隣のブロックへ（`TP-RECEIVE-THROW`） |
| `TP-BLOCK-BASIN` | ベイスン（`create:basin`） | どの面からでも | 2段上がミキサーなら `create:mixing`、プレスなら `create:compacting`（どちらも作業台のレシピも。`TP-BASIN-CRAFTING`。並べ方は `TP-BASIN-ORDER`）。材料が2つ以上のレシピは、届いた物を材料に持つものを選び、ほかの材料はあるものとして仮定に載せる。熱・液体の材料・フィルターの条件（`TP-BASIN-HEAT`・`TP-BASIN-FLUID`・`TP-BASIN-FILTER`）に合わないレシピは使わない。出口の向き（`TP-BASIN-SPOUT`）があれば、その向きの隣の1段下へ、なければ取り出すファンネル・機械アーム・下のシュートで先へ。取り出すものは、処理の前の物も取り出す（`TP-TAKE-FIRST`） |
| `TP-BLOCK-FUNNEL-INSERT` | ファンネル（`extracting=false`） | 口（`facing`）の前から。フィルター（`TP-FILTER`）に合わない物は受け取らない | `facing` の反対側の入れ物に入れる |
| `TP-BLOCK-FUNNEL-EXTRACT` | ファンネル（`extracting=true`、`powered=false`） | — | `facing` の反対側の入れ物から、フィルター（`TP-FILTER`）に合う物を取り出して放り出す。`facing` が上か下なら口の前のブロックへ（前が空気ならその下に落ちる）。水平なら、物はファンネルの中心から口の側へ 0.25、下へ 0.45 の所に出て、ファンネルの真下のブロックに落ちる（口の前のブロックには入らない。#253）（`FunnelBlockEntity.activateExtractor`）。下向きと水平のファンネルは、出した物がファンネルとその下に残っている間は次を出さないので、真下のブロックが落ちた物を拾わなければ（`TP-RECEIVE-DROP`）、1個出したところで止まる。計算では、その出す先を数えない（#280） |
| `TP-BLOCK-ARM` | 機械アーム | — | 生データの `InteractionPoints`（`Pos` はアームからの相対座標、`Mode` は `TAKE`・`DEPOSIT`）。物がある `TAKE` の点から、すべての `DEPOSIT` の点へ |
| `TP-ARM-FIRST-ITEM` | 機械アーム（Fabric。`TAKE` の点がいくつもの枠を持つ入れ物：石臼・ベイスンのできた物） | — | Fabric の機械アームは、入れ物から取るとき、最初の空でない種類の物（と同じ物を 64 個まで）だけを取ろうとする（`ArmInteractionPoint.extract` の `TransferUtil.extractAnyItem`）。その物がどの `DEPOSIT` の点にも入らなければ、その `TAKE` の点は飛ばし、ほかの種類の物も取らない。Forge は枠を順に見て、入る物を探す。石臼で、レシピの1つ目のできる物が必ずでき（確率 1）、どの `DEPOSIT` の点にも入らず、ほかのもの（下のシュート・ファンネル・別のアーム）も取り出さないなら、その物が最初の枠に残り続けるので、アームは2つ目からの物も取らないとする（#376。サーバーで確かめた）。ほかの入れ物と、1つ目が確率でできるレシピでは、中の並びが分からないので、届く物のうち、どの `DEPOSIT` の点にも入らない物（フィルターに合わない、リスポーンアンカーにグロウストーン以外）があれば、アームがそこから何も取らなくなることがあると仮定に載せる。版が 0.5.1（`TP-VERSION`）のときだけ。Fabric 0.5.1-f で確かめた |
| `TP-BLOCK-ARM-BELT` | 機械アーム（`TAKE` の点がベルトの区間。#253） | — | その区間を通る物を1つずつ止めて取る（`mechanicalArm/AllArmInteractionPointTypes.java` の `BeltPoint.keepAlive`）。計算では、アームの手が空いている間だけ止めるので、区間の先へ進む物と、`DEPOSIT` の点1つずつを、同じ重みの行き先として分け（`TP-PATH-SPLIT`）、仮定に載せる。次の区間の真鍮のトンネルに入れずに止まった物（`TP-BRASS-TUNNEL-FILTER`）は、全部取る |
| `TP-BLOCK-ARM-POWERED` | 機械アーム（信号。#281） | — | 生データの `Powered` が `true`（信号が入っている）なら、取りにも置きにも行かず、物を運ばない。取る点の物はそこに溜まる（`ArmBlockEntity.searchForItem` の `redstoneLocked`、`redstoneUpdate`） |
| `TP-ARM-POINT` | 機械アームの点（#285） | — | 点は、生データの `Type`（`create:basin` など）と、その位置のブロックが合うときだけ使う（`ArmInteractionPoint.deserialize` が `canCreatePoint` で調べる。`mechanicalArm/AllArmInteractionPointTypes.java`）。`basin` ベイスン、`belt` 上にトンネル（安山岩・真鍮）のないベルト（0.5.1-h からと 6.0 は `slope` が `vertical`・`sideways` のベルトを点にしない（`BeltBlock.canTransportObjects`）。0.5.1-g までは向きを見ないので、縦・横向きのベルトも点になり、ベルトの入れ物が物を受け取り・渡す。Fabric 0.5.1-f で確かめた。版は `TP-VERSION`。点の先では、縦・横向きのベルトはいつもどおり物を止めて仮定に載せる）、`blaze_burner` ブレイズバーナー、`chute` シュート・スマートシュート、`crafter` メカニカルクラフター、`crushing_wheels` 粉砕ホイールの中心、`deployer` デプロイヤー、`depot` デポ・重さ付きイジェクター・駅、`funnel` ファンネル（`extracting=true` と `shape=pushing` を除く）、`millstone` 石臼、`packager` パッケージャー・リパッケージャー、`saw` `facing=up` で回っているソー（計算では回っているかは見ない。止まったソーは物を処理しない）、`campfire`・`composter`・`jukebox`・`respawn_anchor`（Minecraft の同じ名前のブロック。焚き火は魂の焚き火を含む）。チェスト・金庫・ホッパーなど、表にないブロックは点にならない。合わない点・`Type` のない点・知らない `Type`（ほかの Mod が足した種類）・設計図の外の点は使わず、仮定に載せる |
| `TP-ARM-SELECT` | 機械アームの置く先の選び方（#285） | — | 生データの `ScrollValue`（選び方。0 順番、1 必ず順番、2 最初を優先）。2 なら、その物を受け取る `DEPOSIT` の点のうち、`InteractionPoints` の並びで最初の点へ全部置く。0 は、受け取る点へ等しく分ける（受け取らない点は飛ばす）。1 は、次の番の点だけを見る。その点が受け取らなければ、物を持ったまま動かなくなる。計算では、受け取らない点が1つでもあれば運ばないとする。ないときは 0（`ArmBlockEntity.searchForDestination`、`SelectionMode`）。受け取るかは、フィルターと、入る物の決まったブロック（リスポーンアンカー・コンポスター）で決める。計算では、置く先が受け取れなくなること（いっぱいになる）は扱わない |
| `TP-TUNNEL-CASING` | トンネル（安山岩・真鍮。#285） | — | 真下が `slope=horizontal` で `casing=true` のベルトのときだけ、トンネルとして働く。そうでなければ、下が変わったときに外れて落ちる（`BeltTunnelBlock.canSurvive`・`neighborChanged`）。計算では、合わないトンネルはないものとして通り道をたどり、問題に出す |
| `TP-BLOCK-INVENTORY` | ほかのブロック（チェスト、`create:item_vault` など） | 入れ物（下の表）なら、機械アーム・ファンネル・ホッパー・シュートなどが直接入れる物を受け取る。入れ物でないブロック（石など）は受け取らない（#280） | 取り出すファンネルと機械アームで先へ。どちらもなければ、そこで止まる（物が溜まる所） |
| `TP-BLOCK-VAULT` | 金庫（`create:item_vault`） | 組になった金庫と1つの入れ物 | ゲームは、同じ `axis` の金庫を、直方体の組（幅 3 まで、長さは幅の 3 倍まで）にまとめて、1つの入れ物にする（`ItemVaultBlockEntity` は中身を controller に持つ）。どれかに入った物を、同じ組のどれに付いた取り出すファンネル・機械アーム・下のホッパーからも出す。組の決め方は `TP-VAULT-SAVED`・`TP-VAULT-FORM` |
| `TP-BLOCK-COMPOSTER` | コンポスター（`minecraft:composter`） | Fabric API が入れ物にする（`ComposterWrapper`）。上の面から、堆肥にできる物（`TP-COMPOSTER-CHANCE`）だけを、`level` が 7 より小さい間だけ受け取る。機械アームは上の面から入れる（`ArmInteractionPoint.getHandler` が `Direction.UP`）。ファンネル・ホッパー・シュートが横や下から入れる物は受け取らない | 堆肥にするので、物はそこでなくなり、骨粉ができる（`TP-COMPOSTER-OUTPUT`）。Fabric 0.5.1-f と Fabric API 1.6.4 で確かめた（Forge 0.5.1 はコンポスターを入れ物にしない） |
| `TP-BLOCK-RESPAWN-ANCHOR` | リスポーンアンカー（`minecraft:respawn_anchor`） | 入れ物を持たない。機械アームだけが、グロウストーンを `charges` が 4 より小さい間だけ入れる（`AllArmInteractionPointTypes.RespawnAnchorPoint`。物の入口からも入れる） | 充填に使うので、物はそこでなくなる。4 回でいっぱいになり、そのあとは受け取らないが、計算では受け取り続けるとして仮定に載せる |
| `TP-CHUTE-PULL` | シュートの上の入れ物 | — | シュート・スマートシュートは、空いていれば、真上の入れ物（`TP-BLOCK-INVENTORY`）から物を取り出して下へ流す（`ChuteBlockEntity.handleInputFromAbove`）。スマートシュートは受け取る物（`TP-BLOCK-SMART-CHUTE`）だけを取り出す。1つの入れ物になっているもの（`TP-BLOCK-VAULT`・`TP-BLOCK-DOUBLE-CHEST`・中身を共有する送信機）は、どの部分の真下のシュートも取り出す |
| `TP-BLOCK-DOUBLE-CHEST` | ラージチェスト（`minecraft:chest`・`trapped_chest` の `type=left`・`right`。#253） | もう片方の半分と1つの入れ物 | もう片方は `type=left` なら `facing` を時計回りに、`right` なら反時計回りに回した向きの隣（同じブロックで `type` が逆のとき）。両方の半分に付いた取り出すファンネル・機械アーム・下のホッパーで先へ（Minecraft の `ChestBlock.getConnectedDirection`） |
| 下の節 | 重さ付きイジェクター・トンネル・ホッパー・スパウト・アイテムドレイン | — | 下の「物の動き（#233）」の「足すブロック」 |
| `TP-BLOCK-DEPLOYER-HAND` | デプロイヤーの手（機械アーム・ファンネルなどが入れたとき。#251） | どの面からでも | 生データの `Mode` が `USE`（なければ `USE`）なら、手の物を2つ先（`pos + 2 × facing`）のブロックに使う。そこがブレイズバーナーなら、燃料として渡す（`TP-BLOCK-BLAZE-BURNER`）。ほかのブロックに使ったときの結果と、`PUNCH` は扱わず、そこで止めて仮定に載せる。生データの `Powered` が `true`（信号が入っている）なら動かず、物は手に残る（`TP-PATH-REDSTONE`。#281）。1回の動作で1個使うので、処理できる数は `TP-DEPLOYER-TIME` の1分あたりの回数（`DeployerBlockEntity.activate`・`tick` の `redstoneLocked`、`BlazeBurnerBlock.use`） |
| `TP-BLOCK-BLAZE-BURNER` | ブレイズバーナー（`create:blaze_burner`） | 入れ物を持たないので、燃料を入れられるのは機械アームとデプロイヤーだけ（物の入口からも入れる）。ファンネル・シュート・ベルトからは受け取らない（#280） | 燃やすので、物はそこでなくなる。先へ送らず、溜まる物にも出る数にも入れない。ゲームでは、燃料でない物は受け取らず（デプロイヤーの手に残る）、燃える時間が 500 tick 以下になるまで次を受け取らない（`tryUpdateFuel`）。計算では燃料になるかと燃える時間を調べないので、届く物は全部燃やすとして仮定に載せる |
| `TP-BLOCK-UNKNOWN` | 表にない Create のブロック | 入れ物の口を持つもの（`TP-BLOCK-INVENTORY`）だけ。持たないもの（ケース・扇風機など）は受け取らない | そこで止め、仮定に載せる |

- `TP-VAULT-SAVED` 設計図に保存された金庫の組は、計算に使わない。ゲームでは、置いた位置が保存した位置（`LastKnownPos`）と違うと、金庫は組を外して `TP-VAULT-FORM` で組み直す（`ItemVaultBlockEntity.tick` の `onPositionChanged`。0.5.1 と 6.0 のサーバーで確かめた）。保存された組は、組み直した組と違うことを仮定に載せるためだけに読む。読み方：controller でない金庫は `Controller`（controller の位置）と `LastKnownPos`（自分の位置）を持ち、どちらもワールドの座標なので、差（`Controller` − `LastKnownPos`）を設計図の中の自分の位置に足して controller を探す。controller は `Controller` を持たない（か、自分の位置と同じ）金庫で、`Size`（幅）と `Length`（長さ）を持つ。組の範囲は controller から正の向きに、`axis=x` なら x に長さ・y と z に幅、`axis=z` なら z に長さ・x と y に幅（`ItemVaultBlockEntity.initCapability`）。つながった金庫のどれかの生データが足りないか合わない（controller が見つからない、向きが違う、範囲の外にいる）ときは、比べない。
- `TP-VAULT-FORM` 金庫は、ゲームの組み方（`ConnectivityHandler.formMulti`）をなぞって組む。どの金庫も1つずつの組から始め、順に1つずつ、まだ controller で組み直しを待っている金庫から組み方を探す（ゲームでは、ブロックエンティティが動き出す順。計算では y・z・x の小さい順とし、組が2つ以上に分かれるつながりは仮定に載せる）。
  - 探す範囲：始めの金庫から、x・y・z の負の向きの隣の金庫へ広げる（y は始めの金庫より 3 段下まで。向きの違う金庫も通る）。
  - 範囲の各金庫を角（一番小さい位置）として、幅 1〜3 のそれぞれで、正の向きに幅×幅の断面を長さの向きに何段並べられるかを数える（長さは幅の 3 倍まで）。断面のどこかが金庫でない、向きが違う、もっと幅の広い組に入っている、同じ幅で長さがいっぱいの組に入っている、ほかの組で角より小さい側か外にはみ出す controller を持つ、のどれかなら、そこで止める。数（幅×幅×段）が一番多い幅を選ぶ（同じなら広い方）。
  - 数が 2 以上の角を、数の多い順に組む（同じ数のときの順も、ゲームに合わせる。角に 0 からの番号を付け、番号 i の下に 2i+1 と 2i+2 を置く。入れるときは最後の番号に置き、上より数が多い間だけ上と入れ替える。取り出すのは番号 0 で、最後の番号の角を 0 に移し、下の方が数が多い間だけ、多い方（同じなら 2i+1）と入れ替える）。もう別の組に入った角は飛ばす。組むときは、範囲の金庫を元の組から外し（外れた金庫はまた組み直しを待つ）、新しい組に入れる。
- `TP-COMPOSTER-CHANCE` コンポスターに入れた物は、物ごとに決まった確率で `level` を 1 上げる（Minecraft の `ComposterBlock.COMPOSTABLES`）。確率は 0.3（種・葉・苗木など）、0.5（サボテン・サトウキビなど）、0.65（作物・花など）、0.85（干し草の俵・パンなど）、1（ケーキ・パンプキンパイ）で、表は `src/calc/create/composter.ts`。表にない物は堆肥にできないので受け取らない（`minecraft:` でない物は、ほかの Mod が足しているかもしれないので仮定に載せる）。Fabric API の入れ物（0.5.1）は、`level` が 0 のときも確率どおり（`ComposterWrapper.onFinalCommit`）。6.0 の機械アームが入れるときは Minecraft の入れ物（`ComposterBlock.getContainer`）を使い、`level` が 0 のときは必ず上がる（`ComposterBlock.addItem`）。
- `TP-COMPOSTER-MODS` Minecraft 1.20.1 では、次の Mod が本体の物の決まりを変える（#494）。ゲームの堆肥の表を書き出して確かめた。Immersive Weathering があると、垂れ根（`hanging_roots`）は堆肥にできない。Mod が垂れ根を自分の物に置き換え、表に合わなくなるため。Quark の設定「Compostable Toxins」（`config/quark-common.toml`）が true なら、青くなったジャガイモ（0.85）と腐った肉（0.3）も堆肥にできる。Mod の物は、これまでどおり受け取らないとして仮定に載せる。
- `TP-COMPOSTER-OUTPUT` `level` が 7 になると 20 tick 後に 8（いっぱい）になり、いっぱいの間は下の面から骨粉（`minecraft:bone_meal`）を 1 個取り出せて、取り出すと 0 に戻る（`ComposterWrapper.BottomStorage`）。入れ物は上の面（入れるだけ）と下の面（骨粉を出すだけ）にしかなく、横の面は入れ物を持たない（`ComposterWrapper.get` は横の面で null）。骨粉を取り出すのは、下のホッパー、下に付いた下向きの取り出すファンネル、下のシュート（`TP-CHUTE-PULL`）。機械アームは、6.0 では下の面から取り出せる（`ComposterPoint.extract`）が、0.5.1 では上の面を使うので取り出せない。骨粉 1 個に要る物の数は、確率 p なら 0.5.1 は 7 / p、6.0 は 1 + 6 / p（期待値）。届く物が r 個/秒なら、骨粉は 1 / (数 / r + 1 秒) 個/秒（いっぱいになるまでの 20 tick を足す）。取り出す先がなければ、骨粉はそこに溜まる（ゲームでは、いっぱいのまま物を受け取らなくなる）。届く物が2種類以上のときは、物ごとに別に数える（仮定に載せる）。

### 物が止まる所（#282）

ゲームでは、条件がそろわないと物がそこで止まり続け、後ろの物も進めなくなる（ベルトが詰まる）。素通りさせずに止める。

- `TP-JAM` 物が止まる所は、プローブの「物の通り道」に理由を書き、計算の問題（エラー）に「物がここで止まり、ベルトが詰まります」と理由を出す。止まった物は先へ進まないので、出る数（`TP-BOTTLENECK-IO`）に入らない。生産ラインの行に、止まる所の数を書き添える。条件を調べられないとき（生データがないなど）は止めずに、調べずに動くとしたことを仮定に載せる。

| 規則 | ブロック | 止まる条件 | 出典（`content/` から） |
| --- | --- | --- | --- |
| `TP-JAM-BELT-FUNNEL` | ベルトのファンネル（ベルトの区間の1段上で、`facing` が進む向きの逆、`shape` が `pushing` でない） | `powered=true`、フィルター（`TP-FILTER`）に合わない、後ろ（`facing` の反対側）が入れ物の口を持たない（ブロックがない、石など。`TP-BLOCK-INVENTORY`）。物はファンネルの前（区間の真ん中）で止まる。横を向いたファンネル（`pulling`）は、同じ条件でも物を止めずに通す | `kinetics/belt/transport/BeltFunnelInteractionHandler.java`（`checkForFunnels`。`blocking` なら `return true`） |
| `TP-JAM-DEPLOYER` | デプロイヤー（ベルト・デポの2段上、`facing=down`、回っている） | 生データの手の物（`HeldItem`）が空。叩く設定（`Mode` が `PUNCH`）と、レッドストーンの信号（生データの `Powered`）が入っているときは、物を処理せずに通す。信号で通したときは仮定に載せる（`TP-PATH-REDSTONE`。叩く設定は設計図の中の設定なので載せない。#281）。生データがないか `HeldItem` がなければ、手の物が分からないので、物は通るとして仮定に載せる。手の物がフィルターに合わないときも、手が空になるので止まる（`TP-DEPLOYER-HELD`）。手の物があるときのレシピは `TP-DEPLOYER-RECIPE` | `kinetics/deployer/BeltDeployerCallbacks.java`（`onItemReceived`・`whenItemHeld`。手が空なら `HOLD`）、`DeployerBlockEntity.java`（`read`） |
| `TP-JAM-SPOUT` | スパウト（`TP-SPOUT`） | 液体を入れられる物（`create:filling` のレシピの材料、バケツ、ガラス瓶、缶 `TP-FLUID-CAN`）で、タンクが空で、液体を足す管（`TP-SPOUT-FLUID` の 2）もない。またはタンクの液体の量が、1回に入れる量（レシピの液体の `amount`）より少なく、管もない（缶だけは、量が足りなければ空のまま通る）。生データがなく管もなければ、液体が分からないので、物は変わらずに通るとして仮定に載せる。管がなく、タンクの液体が足りるときは、入れられる数をプローブに書き、液体は足りるとして仮定に載せる | `fluids/spout/SpoutBlockEntity.java`（`onItemReceived`・`whenItemHeld`。タンクが空か量が足りなければ `HOLD`）、`fluids/spout/FillingBySpout.java`（`canItemBeFilled`・`getRequiredAmountForItem`） |
| `TP-JAM-DRAIN` | アイテムドレイン（`TP-ITEM-DRAIN`） | 液体を抜ける物で、ドレインの上以外の面に、液体を抜く管（つながる面がドレインを向いた液体の管・ポンプ・開いたバルブ）がない。管があっても、吸うポンプがない・行き先がどれも受け取らないときは同じ（`TP-ITEM-DRAIN-RATE`）。タンク（1500 mB）に1個分の液体が入らなくなると、物は真ん中で待ち続ける。計算は、流し続けたときの結果として、1個目から先へ進まないとする。空のタンクで先に処理する数（1500 ÷ 1個から抜く量（mB）の切り捨て。水入りバケツは 1 個）は、問題の文に書く。抜く量が分からなければ書かない（#376） | `fluids/drain/ItemDrainBlockEntity.java`（`SmartFluidTankBehaviour.single(this, 1500)`、`continueProcessing`。満杯なら `processingTicks = FILLING_TIME` に戻して待つ） |

- `TP-TAKE-FIRST` デポとベイスンは、処理の前の物も取り出せる。上に機械（デポはプレス・デプロイヤー・スパウト、ベイスンはミキサー・プレス・ふた）があっても、取り出すファンネル・機械アームと、ベイスンの真下のシュート・ホッパーのうち、その物を通すものがあれば、処理しないまま先へ出す。
  - 根拠：`logistics/depot/DepotItemHandler.java` の `extractItem` は、処理中かを調べない。`processing/basin/BasinBlockEntity.java` の `itemCapability` は、入る側と出る側の両方を口に出す。Create Astral（0.5.1-f）と ATM10（6.0.10）のサーバーに置いて、材料のまま出ることを確かめた（2026-12-27）。
  - できた物だけを出すには、取り出すファンネルにフィルターを付ける。フィルターで材料を通さなければ、処理してから出す。
  - 取り出すより速く物が届くときや、機械アームが動いている間は、残った物が処理される。量は計算せず、全部が先に取り出されるとして、仮定に載せる。
- `TP-EXACT-AMOUNT` 真鍮のファンネルのフィルターは「N 個まで」と「ちょうど N 個」を選べる（生データの `UpTo` が 1 なら「まで」。0 か、なければ「ちょうど」。`FilterAmount` が 0 なら数を見ない）。「ちょうど」なら、N 個そろうまで取り出さない。デポは届いたまとまりを1つだけ持ち、次の物を足さないので、N 個を持てない物は取り出せない。ベルトの物を取り込むベルトのファンネルも同じで、`TP-LUMP` のまとまりが N 個より少なければ取り込まない（前を向いたファンネルなら、物はその前で止まる）。例：水入りバケツは 1 個ずつしか重ならないので、「ちょうど 64 個」のファンネルは取り出さない。持てる物は、N 個以上のまとまりで届くとして仮定に載せる。チェストなどは物が溜まるので、待たずに取り出すとする。出典：`content/logistics/funnel/FunnelBlockEntity.java`（`getModeToExtract`）、`foundation/item/ItemHelper.java`（`extract`）
- `TP-DEPOT-FUNNEL-FIRST` デポの1段上に `pulling` のベルトのファンネル（`powered=false`）があり、物がフィルターに合い、後ろのブロックが入れ物の口を持てば（`TP-BLOCK-INVENTORY`）、デポは2段上の機械より先にファンネルへ渡す。物は処理されない（`logistics/depot/DepotBehaviour.java` の `tick`。`handleBeltFunnelOutput` が先）。
- `TP-SAW-FILTER` ソーのレシピ：材料に合う `create:cutting` と石切台（`TP-SAW-STONECUTTING`）のレシピのうち、`_manual_only` のもの（`TP-RECIPE-MANUAL-ONLY`）を除き、生データのフィルター（`Filter`。`TP-FILTER`）に、1つ目のできる物が合うものを使う。合うレシピが2つ以上なら、ソーは物ごとに順に使うので、届く数を等しく分ける（`RecipeIndex` を1つずつ進める）。合うレシピがなければ（フィルターに合わないときも）、物は切られずに待って、そのまま放り出される（`kinetics/saw/SawBlockEntity.java` の `getRecipes`・`start`・`applyRecipe`）。Modpack のレシピがなければ、今までどおり止めて仮定に載せる。Create Fabric 0.5.1-f（`730774c`）のソースで確かめた。
- `TP-SAW-PASS` 切らずに放り出すときの待ち時間：残り時間を 10 から始め（スタックの個数で増やさない）、`TP-SAW-TIME` と同じく 1 tick に clamp(|回転数| / 24, 1, 128) ずつ減らし、5 を切ったら残りを 20 にして減らし、0 以下で出す。物の流れの表示ではこの間止まり、処理できる数（1分あたり）もこの時間で出す（`bulkCutting` が true ならスタックごと。`TP-SAW-BULK`）。

`TP-NO-COLLISION` ベルト・デポの2段上の機械（`TP-BLOCK-BELT-MACHINE`）との間の1段で、当たり判定がないとみなすブロック（`BeltProcessingBehaviour.isBlocked` が `getCollisionShape` が空か、ファンネルかを見る）。Minecraft の `noCollission` のブロック（コードの中の値なので、名前で書く）。1.18.2 と 1.21.1 の本体のブロックの全部の状態を、ゲームのクラスと照らした（[create-verification.md](create-verification.md)「当たり判定を全部の状態で比べる」）：

| ブロック | ID |
| --- | --- |
| 空気・液体・火 | `air`・`cave_air`・`void_air`・`structure_void`・`light`・`water`・`lava`・`bubble_column`・`fire`・`soul_fire` |
| レッドストーン | `redstone_wire`・`lever`・`tripwire`・`tripwire_hook`・`*_button`・`*_pressure_plate`・`redstone_torch`・`redstone_wall_torch` |
| レール・松明 | `rail`・`powered_rail`・`detector_rail`・`activator_rail`・`torch`・`wall_torch`・`soul_torch`・`soul_wall_torch` |
| 看板・旗 | `*_sign`・`*_wall_sign`・`*_banner`・`*_wall_banner` |
| 草花・作物 | `grass`・`short_grass`・`tall_grass`・`fern`・`large_fern`・`dead_bush`・花（`dandelion`・`poppy` など）・`*_sapling`・`wheat`・`carrots`・`potatoes`・`beetroots`・`nether_wart`・`sugar_cane`・`sweet_berry_bush`・`brown_mushroom`・`red_mushroom`・`crimson_fungus`・`warped_fungus`・`crimson_roots`・`warped_roots`・`nether_sprouts`・`hanging_roots`・`spore_blossom`・`vine`・`glow_lichen`・`cave_vines`（`_plant`）・`weeping_vines`（`_plant`）・`twisting_vines`（`_plant`）・`seagrass`・`tall_seagrass`・`kelp`（`_plant`）・`*_coral`・`*_coral_fan`・`*_coral_wall_fan`・`cobweb`・`torchflower`（`_crop`）・`pitcher_plant`・`pink_petals`・`pumpkin_stem`・`melon_stem`・`attached_*_stem`・`mangrove_propagule`・`big_dripleaf_stem`・`small_dripleaf`・`sculk_vein`・`frogspawn` |
| 上に立つ生き物などにだけ当たり判定がある | `powder_snow` |
| ポータル | `nether_portal`・`end_portal`・`end_gateway` |

- 状態で変わるもの：
  - 雪（`snow`）は `layers=1` のときだけ当たり判定がない。
  - フェンスゲート（`*_fence_gate`）は `open=true` のときだけ。
  - 塀（`*_wall`）は、`up=false` で、4つの横がどれも `none` のときだけ。
  - `big_dripleaf` は `tilt=full` のときだけ。`pitcher_crop` は `half=upper` で `age` が 1 以上のときだけ。
- 植木鉢（`potted_*`）と、壁につるした看板（`*_wall_hanging_sign`）は、名前の終わりが上の表と同じでも当たり判定がある。
- 動いている途中のピストン（`moving_piston`）は、当たり判定があるとみなす。
- `minecraft:` でないブロックは、ファンネル（安山岩・真鍮のファンネルとベルトのファンネル。`isFunnel`）のほか、当たり判定があるとみなす。

### 受け取るブロック（#280）

物を渡す側によって、受け取れるブロックが違う。機械アーム・ファンネル・ホッパー・シュートの出口・ベイスンは、入れ物に直接入れる（`TP-BLOCK-INVENTORY`）。ベルトの端・トンネル・アイテムドレイン・イジェクター・ソー・粉砕ホイールは、受け取る側の **DirectBeltInput**（ベルトから直接入れる口）に入れ、なければ物として放り出す。チェスト・金庫・ホッパーは DirectBeltInput を持たないので、ベルトの端に置いても物は入らない。出典は Create 6.0（`7ff2760`）の `content/` からのパス。Create Fabric 0.5.1-f（`730774c`）のソースとも照合し、同じ規則であることを確かめた（違いはコンポスター `TP-BLOCK-COMPOSTER` と機械アーム `TP-ARM-FIRST-ITEM`・`TP-ARM-POINT`。「バージョンの違い」）。

`TP-RECEIVE-BELT` ベルトの端・真鍮のトンネル・アイテムドレインの出口から、隣のブロックへ渡す（`BeltInventory.resolveEnding`・`tick`、`ItemDrainBlockEntity`）。

- 隣のブロックに DirectBeltInput があり、その向きから受け取るなら入れる。受け取らない向きなら、物は端で止まる（放り出さない）。
- DirectBeltInput がなければ、こちら向きの面が固いブロックなら端で止まり、そうでなければ物として前に放り出す。計算では面の固さを調べないので、どちらでも物は渡らないとして端で止め、仮定に載せる（放り出された物の行き先はたどらない）。空気なら、下に落ちる（`TP-BLOCK-BELT`・`TP-RECEIVE-DROP`）。
- 計算では、DirectBeltInput は中に直接入れるので、受け取る面を問わない（シュート・粉砕ホイールに横から入る）。

| ブロック | DirectBeltInput が受け取る向き |
| --- | --- |
| デポ・重さ付きイジェクター・石臼・ベイスン・ソー・アイテムドレイン | どの向きからでも |
| ベルト | 回っていて、縦・横向き（`slope=vertical`・`sideways`）でなく、進む向きが正面からぶつかる向き（入ってくる向きの逆）でないとき（`BeltBlockEntity.canInsertFrom`） |
| シュート・スマートシュート | 口が開いているとき。斜めのシュート（`facing` が水平で `shape` が `intersection` でないもの）と、真上に下向きのシュート（スマートシュートを含む）があるものは閉じている（`ChuteBlockEntity.canDirectlyInsert`） |
| 粉砕ホイールの中心 | `facing=down` ならどの向きからでも。水平なら、その向きに進んできた物だけ（`supportsDirectBeltInput`） |
| ファンネル（入れるもの） | 上向きのときだけ（`FunnelBlockEntity.supportsDirectBeltInput`）。ベルトのファンネルは受け取らない |
| チェスト・金庫・ホッパー・ブレイズバーナーなど、上にないブロック | DirectBeltInput がない |

- ベルトの端の先の、ベルトの方を向いた水平の入れるファンネルは受け取らない（2026-12-27 に画面なしのサーバーで確かめた。0.5.1-f）。
- ベルトの端・アイテムドレインの先のホッパーは、DirectBeltInput を持たないが、放り出された物を吸い込む。計算では、入るとする（同じサーバーで、ベルトの端の先のホッパーに入ることを確かめた。アイテムドレインからは確かめていない）。真鍮のトンネルの横の出口からは、分けない。

`TP-RECEIVE-LAUNCH` 重さ付きイジェクターが投げる先（`EjectorBlockEntity.placeItemAtTarget`・`getTargetOpenInv`）。

- 投げる先のマスに DirectBeltInput があれば、向きを問わずに入れる。
- なければ物として落とす。落ちた物を拾うブロック（`TP-RECEIVE-DROP`）なら受け取り、ほかのブロック（チェストなど）の上には物が残る。

`TP-RECEIVE-THROW` ソーと粉砕ホイールの中心が、できた物を出す先（`SawBlockEntity`、`CrushingWheelControllerBlockEntity`）。

- 出す先に DirectBeltInput があり、その向き（ソーは回転の向き、粉砕ホイールは下向き）から受け取るなら入れる。受け取らない向きなら出さない。
- なければ物として放り出す。落ちた物を拾うブロックなら受け取り、ほかのブロックなら行き先はたどらず、仮定に載せる。

`TP-RECEIVE-DROP` 上から落ちてきた物（アイテムの実体）を拾うブロック（各ブロックの `entityInside`・`updateEntityAfterFallOn`、Minecraft のホッパー）。

- 拾う：ベルト（縦・横向きのベルトを除く。`BeltBlock.entityInside` が `canTransportObjects` でなければ何もしない）・デポ・重さ付きイジェクター・シュート・スマートシュート・石臼・粉砕ホイールの中心・ソー・ベイスン・アイテムドレイン・ファンネル（入れるもの）・ホッパー。
- ほかのブロック（チェスト・金庫・ブレイズバーナー・石など）は拾わず、物はその上に残る。計算では、そこで止める。

入れ物（`TP-BLOCK-INVENTORY`）：次のブロックと、生データ（ブロックエンティティ）のあるブロック。それ以外（石など）は入れ物でないので、シュートの出口・ファンネルの後ろ・ホッパーの先にあっても物を受け取らない。ファンネル・ベルトのファンネルの後ろでは、入れ物のほかに、入れ物の口を持つ Create のブロック（下の一覧）・ホッパー・コンポスター（`TP-BLOCK-COMPOSTER`）にも入れられる。ほかの Create のブロック（ケース・ブレイズバーナーなど）とリスポーンアンカーは入れ物の口を持たない（Fabric は `ItemStorage.SIDED`、NeoForge は `Capabilities.ItemHandler.BLOCK` で口を探す）。

- `minecraft:chest`・`trapped_chest`・`barrel`・`dispenser`・`dropper`・`furnace`・`blast_furnace`・`smoker`・`brewing_stand`・`crafter`・シュルカーボックス（色付きを含む）、`create:item_vault`・`create:stock_ticker`・ツールボックス（`create:…_toolbox`）

入れ物の口を持つ Create のブロック（0.5.1 は `getItemStorage`、6.0 は `registerCapabilities` のあるブロックエンティティ）：

- `andesite_tunnel`・`brass_tunnel`・`basin`・`belt`・`chute`・`smart_chute`・`creative_crate`・`crushing_wheel_controller`・`deployer`・`depot`・`item_drain`・`item_vault`・`mechanical_crafter`・`mechanical_saw`・`millstone`・`stock_ticker`・`weighted_ejector`・ツールボックス（`_toolbox`）
- 決まった物だけを受け取るもの：`packager`・`repackager`・`package_frogport`・ポストボックス（`_postbox`）は荷物、`track_station` は時刻表、`schematicannon` は火薬と置くブロック、`portable_storage_interface` は動く仕掛けとつながっている間だけ

例（テスト）：`src/calc/create/itemReceivers.test.ts`。

### 出すもの

- `TP-PATH-PROBE` 物が届いた機械のプローブ：「届く物」（物、1秒あたりの数、どこから）、「レシピ」（使ったレシピとできる物）。処理時間はそのレシピで計算する。
- `TP-PATH-PROBE` 物が溜まる所（先がない入れ物）のプローブ：溜まる物と、1秒あたりの数。
- 出どころは「仮の入出力」（入口の物と数）とレシピの出どころの弱い方。
- `TP-PATH-MOTIONS` 物の流れの表示（docs/ui.md「物の流れ」）に使う、物の動き（どこからどこへ、物、個/秒、速さ）。ベルトは区間ごとに1本。

### 扱わないもの

- 扇風機の風が物を押し流す動き、ベルトの上の粉砕、手に物を受け取ったデプロイヤーが2つ先のブロックに使った結果（ブレイズバーナーに燃料を入れるのは扱う。`TP-BLOCK-DEPLOYER-HAND`。ベルト・デポの上のデプロイヤーのレシピは扱う：`TP-DEPLOYER-RECIPE`）。届いたら素通りするか止まるとして、仮定に載せる。扇風機の処理（洗う・燻す・焼く・憑依）は扱う（`TP-FAN-RECIPE`）。メカニカルクラフターは扱う（`TP-CRAFTER`）。
- 放り出した物の正確な落ちる先、レッドストーンの信号そのもの（回路はたどらず、保存した状態を使う。`TP-PATH-REDSTONE`）。
- ブロックの当たり判定。`TP-NO-COLLISION` の表にないブロックは、当たり判定があるとみなす。

- 受け取る面：機械アーム・ファンネル・ベイスンが入れるときは、入れ物に直接入れるので面を問わない。シュートと粉砕ホイールが面で受け取るのは上からだけ（ベルトの端などから DirectBeltInput に入れるときは横からも。`TP-RECEIVE-BELT`）。水平の `facing` のベイスンの出す先が空気なら、ベイスンに溜まるとして仮定に載せる。

## 物の動き（#233）

物の流れの表示（docs/ui.md「物の流れ」）で、物の印をいつ、どこに置くかの規則。上の「物の通り道」で決めた「どこからどこへ、1秒に何個」に、ブロックごとの動き方とかかる時間を足す。印の位置は見た目のためのもので、輸送量・律速・届く数の計算には使わない。

数値は Create Fabric（`80ecefb`）から読んだ。Create 6.0（`7ff2760`）と違うものは、その行に書き添える。書いていないものは同じ。出典のパスは `content/` からの相対パス。

### 共通の規則

- `TP-MOTION-SHAPE` 物の動きは「どこから」「どこへ」「かかる時間」「道の形」で表す。道の形は、まっすぐ・弧（機械アーム）・放物線（イジェクター、放り出した物）の3つ。
- `TP-MOTION-WAIT` 機械で処理する間やデポで止まる間は、同じ場所にとどまる動きにする。待つ時間は上の「機械の処理時間」の1回分。届く数が処理できる数を超えても、待つ時間は1回分のままにする（詰まりは出さない）。
- `TP-MOTION-INSTANT` 移動しない受け渡し（ファンネルが後ろの入れ物に入れるなど）は、時間 0 の動きにする。印はその場で次のブロックに移る。
- `TP-MOTION-INVENTORY` 入れ物（チェスト、`create:item_vault` など）の中は描かない。入った印は消え、取り出すブロックの所に現れる。
- `TP-FALL-WIND` 空気の中を落ちる物が、同じ高さの扇風機の横向きの風を通ると、横へ流されて下のブロックに届かない。計算は下に届くとしたまま、計算の問題に「風で流されます」と出す（流される先は計算しない）。
- `TP-MOTION-THROWN` 放り出した物（ワールドに物として出たもの）は、Minecraft の落ちる物と同じに動かす。1 tick ごとに下向きの速さから 0.04 を引き、速さ全体に 0.98 を掛ける。落ちる先は「物の通り道」と同じ（真下の最初のブロック）で、そこに着くまでの時間をこの式で出す。
- `TP-MOTION-STOPPED` 回転数が 0 のブロックは動かさない（「物の通り道」と同じく、そこで止まる）。

### 今たどっているブロック

| 規則 | ブロック | 動き | 時間 |
| --- | --- | --- | --- |
| `TP-MOTION-FUNNEL-INSERT` | ファンネル（入れる） | 口の前の物を、後ろの入れ物に入れる | 0 |
| `TP-MOTION-FUNNEL-EXTRACT` | ファンネル（取り出す） | 入れ物から取り出し、口の前に置く。前がベルト・デポなら載せ、空気なら放り出す | 取り出す間隔は `defaultExtractionTimer`（8 tick）。動きは 0 |
| `TP-MOTION-BELT-FUNNEL` | ベルトのファンネル | 下のベルトの物が、区間の真ん中を過ぎたときに取り込む。`shape=extended` なら、区間の手前の端（真ん中から 0.499 手前）で取り込む | 0 |
| `TP-MOTION-CHUTE` | シュート | 上の端から下の端へ、まっすぐ落ちる。下のシュートには続けて渡す。下が空気なら、下向き 0.25 ブロック/tick で放り出す。上が入れ物なら、空いたときに取り出す（シュートは 16 個、スマートシュートはフィルターの数。数がなければ 64 個） | 1マス 1/4 秒（4 マス/秒）。扇風機の風があれば（押す強さ + 引く強さ）/ 64 マス/秒（最大 20）だが、この版では風は計算しない |
| `TP-MOTION-DEPLOYER-HAND` | デプロイヤーの手 | 受け取った物を手に持ち、1回の動作（伸びる・縮む・待つ）のあいだその場にとどまり、2つ先のブロックへ移る（#251） | `TP-DEPLOYER-TIME` の1回分。移るのは 0 |
| `TP-MOTION-ARM` | 機械アーム | 取る点で物をつかみ、置く点まで弧を描いて運ぶ。空の手で戻る動きは描かない | 運ぶ時間は移動1回分 N = ⌈1024 / min(256, \|回転数\|)⌉ tick。1往復 4N ごとに1回運ぶ |
| `TP-MOTION-DEPOT` | デポ | 入った物は、端から真ん中へ寄る（1 tick に残りの距離の 1/4 ずつ）。上のプレス・デプロイヤーの処理時間だけ止まり、そのあとアームやファンネルが取るまで待つ | 寄るのは約 10 tick。処理は「機械の処理時間」 |
| `TP-MOTION-BELT-MACHINE` | ベルトの上のプレス・デプロイヤー・スパウト | ベルトの区間の真ん中で止まり、処理の時間だけ待って、また進む | 「機械の処理時間」。スパウトは下の「スパウト」 |
| `TP-MOTION-MILLSTONE` | 石臼 | 中に入り、処理時間だけ待つ。できた物は中に溜まり、取り出すブロックで出る | 「機械の処理時間」 |
| `TP-MOTION-CRUSHING` | 粉砕ホイール | 上から落ちて真ん中に入り、処理時間だけ待ち、できた物を下へ放り出す | 「機械の処理時間」 |
| `TP-MOTION-SAW` | ソー（上向き） | 上に載った物が処理時間だけ待ち、できた物を回転の向きへ放り出す（横 1/16、上 1/8 ブロック/tick） | 「機械の処理時間」 |
| `TP-MOTION-BASIN` | ベイスン | 中に溜まり、上のミキサー・プレスの処理時間だけ待ち、出す向きへ移す | 「機械の処理時間」 |

出典：`logistics/funnel/FunnelBlockEntity.java`、`kinetics/belt/transport/BeltFunnelInteractionHandler.java`（`funnelEntry`）、`logistics/chute/ChuteBlockEntity.java`（`getItemMotion`、`getExtractionAmount`）、`logistics/chute/SmartChuteBlockEntity.java`、`logistics/depot/DepotBehaviour.java`、`kinetics/crusher/CrushingWheelControllerBlockEntity.java`、`kinetics/saw/SawBlockEntity.java`（出す動き）

### 足すブロック

#233 で「物の通り道」に足したもの（扇風機・メカニカルクラフターは #235）。通り道の規則（受け取る・先へ送る）と、動きを合わせて書く。「計算では」は、ゲームの動きを一定の流れに直すときの決めごと。

#### 重さ付きイジェクター（`create:weighted_ejector`）

`TP-EJECTOR`

- 受け取る：デポと同じく、どの面からでも。ただし投げる準備ができている（ばねを巻き終えた）間だけ。
- 投げる先：`facing`（水平。ゲームの `HORIZONTAL_FACING` の名前は facing）の向きに `HorizontalDistance` ブロック（0 なら 1）、上に `VerticalDistance` ブロックのマス（どちらも生データ）。そのマスのブロックに DirectBeltInput があれば入れ、なければそこに放り出す（`TP-RECEIVE-LAUNCH`）。間にブロックがあれば、当たった所に落ちる（この版では見ない）。
- 投げる時：載った物が真ん中まで寄り、数が生データの `ScrollValue`（1回に投げる数。0 なら数を問わない）に届いたとき。止まっていると投げない。
- `TP-EJECTOR-POWERED` 信号：生データの `Powered` が `true`（信号が入っている）なら投げない。物はデポと同じく受け取り、1段上の `pulling` のベルトのファンネル・取り出すファンネル・機械アームがあれば先へ、なければイジェクターに溜まる。ゲームは読み込んだときと隣が変わったときに、隣の信号で付け直す（`EjectorBlockEntity.ejectIfTriggered`・`initialize`・`updateSignal`。#281）
- 道の形：放物線。飛ぶ時間 T は、距離 h（横）と v（縦）から次で出す（`EntityLauncher`）。
  - yPeak = max(0, v + (h + 0.5) / 8) + (h ≤ 1 なら 1、それ以外は 4)
  - yMotion = √(2 yPeak / 13) + 0.015 yPeak
  - tPeak = ln(98 / (25 yMotion + 98)) / (2 ln 7 − 2 ln 5 − ln 2)
  - T = max(3, √(yPeak − yMotion) × 4.87 + 0.115 (yPeak − yMotion) + tPeak) tick
  - 途中の位置は、横が x(t) = −10.6033 xMotion (0.91ᵗ − 1)、縦が y(t) = −49.4983 yMotion × 0.98ᵗ + 49.4983 yMotion − 194.033 × 0.98ᵗ − 3.92 t + 194.033。xMotion は t = T で横の距離 h になる値。
- 次に投げられるまで：投げたあと、ふたが開き切るのに数 tick（約 4 tick）、そのあとばねを巻く。巻くのは 1 tick に (|回転数| / 256) / √(h² + v²) ずつ（h = v = 0 なら |回転数| / 256）で、1 から 0 まで。巻く時間は ⌈256 √(h² + v²) / |回転数|⌉ tick。
- 輸送量の上限：1回の数 ÷ （巻く時間 + 約 4 tick）。
- 計算では：生データに距離がなければ、横 1 ブロック先へ投げるとして仮定に載せる。投げる先のマスが空気なら、そこから下（3段まで）に落ちる。1回に投げる数と、輸送量の上限は物の通り道に入れない（ほかの運ぶブロックと同じ）。
- 出典：`logistics/depot/EjectorBlockEntity.java`（`getWindUpSpeed`、`tick`）、`logistics/depot/EntityLauncher.java`

#### 安山岩のトンネル（`create:andesite_tunnel`）

`TP-ANDESITE-TUNNEL`

- ベルトの水平の区間の1段上に置く。区間を通る物はそのまま進む。
- 2個以上の山がトンネルの区間に入るとき、左右の開いた口（トンネルの横に、受け取るベルトなどがある側）へ1個ずつ分ける。残りは先へ進む。1個ずつの物は分けない。
- 一定の流れとしては、入る山の数 × 1個ずつが左右へ、残りが先へ。1個ずつ流れるときは何も分けない。
- 動き：分けた物は、その場で横のベルトに移る（時間 0）。
- 計算では：物の入口の物は1個ずつ流れるとするので、横へは分けずに素通りする。横に口（ブロック）があれば、そのことを仮定に載せる。
- 出典：`kinetics/belt/transport/BeltTunnelInteractionHandler.java`（`flapTunnelsAndCheckIfStuck`）

#### 真鍮のトンネル（`create:brass_tunnel`）

`TP-BRASS-TUNNEL`

- ベルトの水平の区間の1段上に置く。横に並んでつながった真鍮のトンネルは、まとめて1つの分け先の組になる。
- 入った山をいったん預かり、`brassTunnelTimer`（10 tick）ごとに、組の出口（各トンネルの先のベルトと、横の開いた口）へ分ける。
- 分け方は生データの `ScrollValue`：0 分ける、1 必ず分ける、2 順番、3 必ず順番、4 近い方、5 ランダム、6 そろえる。一定の流れとしては、4 と 6 は最初の出口へ全部、ほかは出口の数で等しく分ける。
  - 最初の出口：そのトンネルの横（南・西・北・東の順）、なければ先、なければつながったトンネルの出口（`addValidOutputsOf`、`distribute`）。前の出口がいっぱいなら次の出口へ出すが、計算ではいっぱいになることは扱わない。
  - 6 は、つながったトンネルの全部に物がそろうまで待つ。計算では、いつもそろうとして仮定に載せる。
  - 横に口のあるトンネル1つでは 0〜4 と 6 を、つながったトンネルの組では 0 を比べた。5（ランダム）は比べていない。
  - 設計図を置くと、ゲームは、つなぎ直した組の分け方を隣のトンネルに合わせ、0 に戻すことがある（`updateTunnelConnections`。2つのサーバーで見た）。計算は、保存した分け方を使う。
- 動き：トンネルの区間で 10 tick 待ってから、それぞれの出口のベルトに移る。
- 分けるのは、ベルトの軸と違う向きの口（生データの `Flaps`）があるか、横のトンネルとつながっている（`ConnectedLeft`・`ConnectedRight`）ときだけ。そうでなければ預からずに、物はそのまま先へ進む（`hasDistributionBehaviour`）。
- 出口にするのは、口（生データの `Sides`）にある向きだけ。入ってきた向きには戻さない（`addValidOutputsOf`）。

`TP-BRASS-TUNNEL-EXIT`（#280）

- 横の出口は、そのマスのブロックに DirectBeltInput があり、その向きから受け取るとき（`TP-RECEIVE-BELT`）だけ。チェストなどには分けない。
- 前（ベルトの進む向き）の出口は、そのマスが DirectBeltInput で受け取るか、DirectBeltInput がなくて面が固くないとき（物として放り出す）。計算では、前のマスが空気なら出口にし、DirectBeltInput のないブロックなら面が固いとして出口にせず、仮定に載せる。
- その向きの pulling のベルトのファンネル（出口のマスの1段上で、`facing` がその向き）があれば、出口にしない。
- 出典：`logistics/tunnel/BrassTunnelBlockEntity.java`（`addValidOutputsOf`、`insertIntoTunnel`）。Create 6.0 のソースで確かめた。
- 計算では：組は、横（ベルトに直角）に並んだ、上に真鍮のトンネルがある同じ軸の水平のベルト（8 つまで）。出口は、各トンネルの区間の次の区間（ベルトの端なら端の先）と、組の両端のトンネルの区間の横のマスにあるブロック。生データに `Sides` があれば、その向きにない出口は使わない。`Flaps`・`Sides` がなければ、ブロックがあれば口とする（#253 より前と同じ）。
- 出典：`logistics/tunnel/BrassTunnelBlockEntity.java`（`SelectionMode`、`distributionProgress`、`hasDistributionBehaviour`、`addValidOutputsOf`）、設定の `logistics.brassTunnelTimer`

`TP-BRASS-TUNNEL-FILTER`

- 面ごとにフィルター（生データの `Filters` の、`Side` と `Filter`。`Side` は 2 北・3 南・4 西・5 東）を付けられる。中身は `TP-FILTER` と同じ読み方。
- 入る側（ベルトが進んできた側）のフィルターに合わない物は、トンネルに入れず、手前の区間の端で止まる（`BeltTunnelInteractionHandler.stuckAtTunnel`、`canInsert`）。分けないトンネルでも同じ。
- 出る側のフィルターに合わない物は、その出口に分けない（`testFlapFilter`）。
- 計算では：止まった物は、手前の区間を `TAKE` の点にする機械アームがあれば全部取られ（`TP-BLOCK-ARM-BELT`）、なければそこで止まる。面にフィルターがないとき、隣のブロックのフィルターを使う決まり（`testFlapFilter`）は扱わない。

#### ホッパー（`minecraft:hopper`）

`TP-HOPPER`

- 受け取る：上の入れ物から吸い込む。上から落ちてきた物も入る。
- 先へ送る：`facing`（下か横）の先の入れ物へ。
- `enabled=false`（信号が入っている）なら止まる。送らず、上の入れ物から吸い込まず、落ちた物も拾わない。ほかのブロックが入れた物は受け取る。
- 速さ：8 tick ごとに1個（2.5 個/秒）。中は入れ物として描かない。
- `TP-HOPPER-COVERED` 1.21.1 では、真上のブロックが1ブロック全部の形（扇風機・ガラス・石など）なら、落ちた物・ベルトが放り出した物を拾わない（`HopperBlockEntity.suckInItems`）。ハチの巣（タグ `minecraft:does_not_block_hoppers`）はふさがない。1.18.2 では拾う。計算では DataVersion 3837（1.20.5）から拾わないとする。形の分からないブロックは、ふさがないとして仮定に載せる。
- 計算では：上の入れ物（取り出すファンネル・機械アームと同じく、入れ物から先へ出す先の1つ）から吸い込む。届いた物は 8 tick 止まってから先へ。先がなければ、ただの入れ物。届く数が 2.5 個/秒を超えたら、プローブに出す。
- Minecraft の動きなので、Create のソースではない。

#### 扇風機（`create:encased_fan`）

`TP-FAN`

- 風の通り道は、扇風機の `facing` の側のマス（1 マス先から、届く距離まで）。押すときも引くときも同じマスで、風の向きだけが変わる。
- 風の向きは、回転数を `facing` の向きの符号に直した値（`facing` が east・up・south ならそのまま、west・down・north なら符号を逆に）が正なら `facing` の向き（押す）、負なら逆（引く）（`EncasedFanBlockEntity.getAirFlowDirection`、`convertToDirection`）。回転数が 0 なら風はない。
- 風の届く距離は lerp(min(|回転数| / 256, 1), 3, 20) ブロック（`fanPushDistance`・`fanPullDistance` の初期値 20、`fanRotationArgmax` の初期値 256）。1 マス先から順に見て、風を止めるブロックがあればそこまで（`AirCurrent.getFlowLimit`）：
  - 扇風機を通すブロック（タグ `create:fan_transparent`：ブレイズバーナー、帆の枠、鉄格子、柵、葉、焚き火など。Modpack のタグで決める。`TP-TAG-BLOCK`）と、当たり判定のないブロック（空気・水・溶岩・火と、液体のブロック）は通す。液体のブロックは、Modpack の液体のタグのどれかに同じ ID の液体があるブロックとする（Mod の液体のブロックは、液体と同じ ID のことが多い）。
  - 当たり判定が1ブロック全部なら、そのマスの手前で止まる。
  - 一部だけの形なら、風の向きに5本の線（面の (0.25, 0.25)・(0.25, 0.75)・(0.5, 0.5)・(0.75, 0.25)・(0.75, 0.75)）を通し、どれかが抜ければ通す。どれも当たれば、そのマスの中で止まる（そのマスまでは届く）。
  - 計算では、上の2つ目と3つ目を次の表で決める。表にないブロックは、1ブロック全部の形として手前で止める。

    | ブロック | 計算では |
    | --- | --- |
    | 上向き・下向きのファンネル（`create:andesite_funnel`・`brass_funnel`）で、風が水平 | 線が抜けるので通す（上向きは高さ −2/16〜8/16、下向きは 8/16〜18/16 の形） |
    | ほかのファンネル、ベルト（`create:belt`）、デポ（`create:depot`） | そのマスまで届いて止まる（ベルトの平らな所は 1〜15 × 3/16〜13/16、デポは高さ 13/16 の箱で、5本とも当たる） |

- 風の中の放り出した物は、風の向きへ押される。目標の速さは |回転数| / 512 ÷ （扇風機からの距離 / 届く距離）ブロック/tick で、1 tick に差の 1/8 ずつ近づく。
- シュートにつながった扇風機は、シュートの中の物の速さを変える（上の「シュート」）。
- 出典：`kinetics/fan/AirCurrent.java`（`rebuild`・`getFlowLimit`・`findMaxDepth`）、`kinetics/fan/IAirCurrentSource.java`（`getMaxDistance`）、`kinetics/fan/EncasedFanBlockEntity.java`、`kinetics/base/KineticBlockEntity.java`（`convertToDirection`）。0.5.1 と 6.0 で同じ。

`TP-FAN-CATALYST` 風の通り道の処理の種類（`AirCurrent.rebuild`、`FanProcessingType.getAt`）：

- 風の通り道のマスごとに、次の順で最初に当てはまる種類を見る（優先度の高い順）。

  | 種類 | そのマスにあるもの |
  | --- | --- |
  | 洗う（splashing） | 水（水源・流れる水、`waterlogged=true` のブロックも） |
  | 憑依（haunting） | ソウルファイア、火のついたソウル焚き火（`lit=true`）、ソウルの火のついたブレイズバーナー（`create:lit_blaze_burner` の `flame_type=soul`） |
  | 燻す（smoking） | 火、火のついた焚き火、ふつうの火のついたブレイズバーナー（`lit_blaze_burner` の `flame_type=regular`）、ブレイズバーナーの `blaze=smouldering` |
  | 焼く（blasting） | 溶岩（水源・流れる溶岩）、ブレイズバーナーの `blaze` が `fading`・`kindled`・`seething` |

- ブレイズバーナーの `blaze` は、保存した値ではなく、燃料から決めた熱の強さ（下の `TP-BURNER-HEAT`）を使う。燃料のない `kindled` は燻す風になる（#283）。

- 種類は、見つけたマスから風の進む向きに、次の種類が見つかるまで続く。押す風なら見つけたマスとその先（扇風機から遠い方）、引く風なら見つけたマスとその手前（扇風機に近い方）。どの種類もなければ、何もしない風。
- 種類を決めるタグ（`create:fan_processing_catalysts/<種類>`）は、Modpack のタグで決める（`TP-TAG-BLOCK`）。マスの液体（水浸しのブロックは水、液体のブロックはその ID）が液体のタグに入るか、マスのブロックがブロックのタグに入れば、その種類の候補。内蔵の表は Create の jar の中身（0.5.1。ブロックのタグとして、焼く：`blaze_burner`、燻す：`blaze_burner`・`lit_blaze_burner`・`fire`・`campfire`、憑依：`lit_blaze_burner`・`soul_fire`・`soul_campfire`。液体のタグとして、焼く：溶岩、洗う：水）。
- 候補でも、次のときはその種類にしない（`AllFanProcessingTypes` の `isValidAt`）。タグで足したブロックにも当てはめる。
  - 憑依・燻す：火の消えた焚き火（タグ `minecraft:campfires` の `lit=false`）。`flame_type` を持つブロックで、憑依は `soul`、燻すは `regular` でないもの。
  - 燻す：熱の強さ（`blaze`）を持つブロックで `smouldering` でないもの。焼く：熱の強さを持つブロックで `fading` より弱いもの。ブレイズバーナーの熱の強さは上のとおり燃料から決める。

`TP-FAN-RECIPE` できる物（`AllFanProcessingTypes` の `process`）：

| 種類 | 使うレシピ | レシピがないとき |
| --- | --- | --- |
| 洗う | `create:splashing` | 変わらない |
| 憑依 | `create:haunting` | 変わらない |
| 燻す | `minecraft:smoking` | 変わらない |
| 焼く | `minecraft:smelting`、なければ `minecraft:blasting`。ただし同じ物の `minecraft:smoking` のレシピが同じ物を作るなら（食べ物）、焼けて**なくなる** | 燃えない物（ネザライトなど）でなければ、焼けて**なくなる**。計算では燃えない物か分からないので、なくなるとして仮定に載せる |

- かかる時間は `fanProcessingTime`（150）× (⌊(個数 − 1) / 16⌋ + 1) + 1 tick。計算では1個ずつ（151 tick）とする。
- 風の中の物は全部同時に処理するので、扇風機は律速の機械にしない（処理できる数を持たない）。
- 出典：`kinetics/fan/processing/AllFanProcessingTypes.java`、`FanProcessing.java`。0.5.1 と 6.0 で同じ（6.0 は燃えない物を `DataComponents.FIRE_RESISTANT` で見る）。

`TP-FAN-ON-BELT` 風の中のベルト・デポ（`AirCurrent.findAffectedHandlers`、`FanProcessing.applyProcessing(TransportedItemStack…)`）：

- 風の通り道のマスと、風が水平ならその1段下のマスにあるベルト・デポの上の物を処理する。種類はそのブロック自身の種類（上の表。ふつうはない）、なければそのマスの風の種類。
- デポ：置いた物は処理が終わるまで（151 tick）とどまり、できた物が先へ進む。
- ベルト：物は止まらずに進み、風の中を続けて通る区間にいた時間が 151 tick に届いたら、その区間でできる物に変わって先へ進む。届かなければ変わらずに通り過ぎ、プローブに出す。区間1つの時間は 1 ÷ ベルトの速さ（秒）。

`TP-FAN-DROPPED` 風の中に放り出した物（`AirCurrent.tickAffectedEntities`、`FanProcessing.applyProcessing(ItemEntity…)`）：

- 落ちた物（取り出すファンネル・シュートの先・ベルトの端など、空気に出した物）が、受け取るブロックに断られて（フィルターに合わないファンネルなど）そこにとどまり、物のある所が風の通り道なら、処理してから、できた物をもう一度同じブロックに渡す。受け取られたら先へ、また断られたらそこに溜まる。
- 物のある所：ふつうは、断ったブロックのマスとその1つ上のマス。上向きのファンネルは、そのマスだけ。面の高さが 10/16 で、物の高さは 1/4 なので、1つ上のマスの風に触れない（`AllShapes.FUNNEL_FLOOR`。ゲームで確かめた）。
- 受け取るブロックがそのまま受け取る物は、処理されない（ファンネルは触れた物をすぐ吸い込む）。
- 計算では、風が物を押し流す動き（上の目標の速さ）はたどらず、物は落ちた所にとどまるとする。

- 計算では：扇風機のブロックそのものに物が届いたら、今までどおり止めて仮定に載せる。

#### スパウト（`create:spout`）

`TP-SPOUT`

- プレスと同じく、2段下のベルトの区間の真ん中か、デポの物に液体を入れる。間の1段に当たり判定のあるブロックがあれば入れない。
- 動き：液体を入れられる物なら、真ん中で 20 tick（`FILLING_TIME`）止まり、できた物になって進む。入れられない物は止まらずに通る（`onItemReceived` が `PASS`）。
- できる物（`FillingBySpout.fillItem`）：
  1. 材料の物と、スパウトの液体に合う `create:filling` のレシピ。レシピが薬の種類を書いていれば、その薬の液体だけに合う（`create:filling/glowstone` など。薬の種類が分からなければ合うとする。#376）。2つ以上あれば、ゲームの順（`TP-RECIPE-ORDER`）で最初のもの（仮定に載せる）。スパウトは、物に合うレシピをできる物の翻訳キー（`getDescriptionId`）の順に並べ直してから、液体の合うものを探す（`RecipeManager.getRecipesFor`）。翻訳キーはブロックか物かで変わり、計算では分からないので、できる物が違うレシピどうしは ID の名前順にして仮定に理由を書く。
  2. なければ、Create の決まり（`GenericItemFilling`）：バケツ（`minecraft:bucket`）は液体のバケツ（下の `TP-SPOUT-BUCKET`）。ガラス瓶（`minecraft:glass_bottle`）は、水なら `minecraft:potion`（水入り瓶）、Create のお茶（`create:tea`）なら建築家のお茶（`create:builders_tea`）、薬の液体（`create:potion`）なら瓶の種類の薬（`TP-BREWING-FLUID`）（`canFillGlassBottleInternally` が水・ポーション・お茶を受け付け、`fillItem` がお茶を `BUILDERS_TEA` にする。0.5.1 Fabric と 6.0 で同じ）。
  3. 缶は `TP-FLUID-CAN`。
  4. どれでもなければ、物は変わらずに通る。
- `TP-FLUID-CAN` 液体を入れて持ち運ぶ缶（#462。Create 0.5.1 の Fabric だけ）：
  | 缶 | 入る量（droplet） |
  | --- | --- |
  | `tconstruct:copper_can`（Hephaestus） | 9000 |
  | `morefluidcans:copper_can` | 9000 |
  | `morefluidcans:emerald_can` | 8100 |
  | `morefluidcans:brick_can` | 20250 |

  - 缶は、空か、上の量が入っているかのどちらか。入っている液体は、物の NBT の `fluid` に書く。できる缶も抜いた缶も、ID は変わらない。
  - スパウト：空の缶に、どの液体でも上の量を入れる。液体の入った缶は、変わらずに通る。
  - スパウトのタンクの液体が上の量より少ないと、空の缶は止まらずに、空のまま通る（レシピの物とバケツは止まる）。タンクが空なら、缶は液体が入っていても止まる（`TP-JAM-SPOUT`）。
  - 管で液体を足すスパウトでは、缶が来るまでに缶1個分がたまっているとし、仮定に載せる。
  - アイテムドレイン：液体の入った缶から上の量を抜き、空の缶にする。タンクに空きが足りなければ止まる（`TP-JAM-DRAIN`）。空の缶は変わらずに通る。
  - スマートな液体の管のフィルター：液体の入った缶は、その液体だけを通す。空の缶は何も通さない。
  - 薬の液体を入れた缶は、薬の種類を追わない。
  - Modpack の `create:filling`・`create:emptying` のレシピが缶に合えば、レシピを先に使う。
  - 出典：Hephaestus（`1.18.2-LTS` の `8fc0714`）と More Fluid Cans（`e9b6d5c`）の `CopperCanItem.java`・`CopperCanFluidHandler.java` など。サーバー（Create Fabric 0.5.1-f）で試験台 56 個を比べ、違い 0（2026-12-31。`tests/fixtures/create/fluidCanRigs.ts`）。
- `TP-SPOUT-BUCKET` バケツに入れた液体のバケツ（`Fluid.getBucket`。#284）：
  | 液体 | バケツ |
  | --- | --- |
  | `minecraft:water` | `minecraft:water_bucket` |
  | `minecraft:lava` | `minecraft:lava_bucket` |
  | `milk:still_milk`（Fabric の Create が入れる milk-lib の牛乳） | `minecraft:milk_bucket` |
  | `minecraft:milk`（Forge の牛乳） | `minecraft:milk_bucket` |
  | `create:honey` | `create:honey_bucket` |
  | `create:chocolate` | `create:chocolate_bucket` |

  表にない液体は `<液体の namespace>:<液体の名前>_bucket` として仮定に載せる。Fabric（0.5.1）はどの液体もバケツに入れようとする（`canFillBucketInternally` が常に true）。ハチミツ・チョコレートのバケツは `AllFluids` の `bucket()` で、ID は Create Astral の jar（`assets/create/models/item/`）で確かめた。
- 液体の名前：流れる液体（`flowing_` の付く ID）は水源の ID にして比べる（`minecraft:flowing_water` → `minecraft:water`）。Fabric の Create は milk-lib で牛乳の液体を入れ（`Milk.enableMilkFluid()`）、その ID は水源が `milk:still_milk`、流れるものが `milk:flowing_milk`（`flowing_milk` → `still_milk` にする）。
- 液体のタグ（レシピの `fluidTag`。Fabric の Create は牛乳に `c:milk`、ハチミツに `c:honey` を使う）：
  1. Modpack の液体のタグ（`data/<namespace>/tags/fluids/`、1.21 は `tags/fluid/`）を、本体の jar・jar・kubejs/data・KubeJS のスクリプトのタグのイベントから集め（`TP-TAG-SOURCES`。#310）、入れ子をたどって、タグに入る液体で照らす（流れるものも水源の ID にして比べる）。
  2. `minecraft:water`・`minecraft:lava` のタグには、本体の jar がなくても水・溶岩が入るとする。
  3. タグのファイルがなければ（Modpack がないときなど）、タグの名前の最後（`c:honey` の `honey`）が液体の名前（`still_` を除く）と同じなら合うとする。
  - Create Astral の jar で見た中身（2026-11-30）：`c:milk` は `milk:flowing_milk`・`milk:still_milk`（Create と Hephaestus の中の milk-lib）。`c:honey` は Create のハチミツと `#tconstruct:honey`。
  - Fabric では、`minecraft:water` の液体のタグに水でない液体も入る。Create（0.5.1）はハチミツ・チョコレートとその流れるものを、milk-lib は牛乳を、ほかの Mod（Ad Astra・Create Crafts & Additions など）も自分の液体を足す。`minecraft:water` のタグを材料にするレシピは、これらの液体でも合う（タグのファイルを読めば、そのとおりに計算する）。
- 生データの液体の書き方（どの入れ物も同じ。スパウト・ドレイン・ベイスン・液体タンク・ホースプーリー）：
  - Forge は `TankContent: {FluidName, Amount}`。1.21（NeoForge）は1段深い `TankContent: {Fluid: {id, amount}}`（`FluidTank.writeToNBT`。空なら `Fluid` がない）。量の単位は mB。
  - Fabric は `TankContent: {Variant: {fluid}, Capacity, Amount}`。量の単位は droplet（1 mB = 81。満杯のスパウトは 81000）。Create Astral（0.5.1 Fabric）で保存したワールドの生データで確かめた。
  - レシピの液体の量（`amount`）も、Fabric の Create は droplet で書く（ハチミツ入りの瓶は 20250 = 250 mB）。タンクとレシピの量は同じ単位なので、そのまま比べる。
  - Fabric（0.5.1）の量（droplet）：瓶1本は 27000（`FluidConstants.BOTTLE`、1/3 バケツ。Forge の 250 mB とは違う）、スパウトのタンクは 81000（1 バケツ）、アイテムドレインのタンクは 121500（1.5 バケツ）、ホースプーリーのタンクは 243000（3 バケツ）。
- `TP-SPOUT-FLUID` スパウトの液体（計算では）：
  1. 生データのタンク（Forge 1.18 は `Tanks[0].TankContent.FluidName`、1.21 は `Tanks[0].TankContent.Fluid.id`、Fabric は `Tanks[0].TankContent.Variant.fluid`）が空でなければ、その液体。
  2. 空なら、スパウトの上と横につながった液体の管（`create:fluid_pipe`・`encased_fluid_pipe` はつながる面のプロパティ、`glass_fluid_pipe` は `axis`、`mechanical_pump` は下の `TP-SPOUT-PUMP`、`fluid_valve` は下の `TP-SPOUT-VALVE`）をたどり、回っているポンプがスパウトへ送る液体の出どころを集める。出どころは、液体の水源（`level=0` の水・溶岩、`waterlogged=true` のブロックは水）、水・溶岩の入った大釜（0.5.1-g からと 6.0 の水は満杯の `level=3` だけ。0.5.1-f までは段によらない。どちらも1回に 1 バケツ）、蜜のたまった蜂の巣・ミツバチの巣（`honey_level=5`。`create:honey` を1回に 250 mB。`VanillaFluidTargets.drainBlock`）、空の大釜で上の鍾乳石（`pointed_dripstone`、下向き）の根もとの1つ上のブロックの、さらに上が水・溶岩の水源のもの（鍾乳石が大釜に垂らす液体）、生データのタンクに液体のある Create のブロック（液体タンク・スパウト・ドレイン・ベイスン）、ホースプーリー（下の `TP-SPOUT-HOSE-PULLEY`）。
  3. 見つかった液体が1つならそれを使い、2つ以上なら名前順で最初のものを使う。どちらも、管からたどったことを仮定に載せる。見つからないとき、生データがあれば（タンクが空）、液体を入れられる物はスパウトの下で止まる（`TP-JAM-SPOUT`。管が設計図の外へ続くときは除く）。生データもなければ、液体が分からないので物は変わらずに通るとして仮定に載せる。管の先に液体があっても、ポンプで送られていない（ポンプがない・止まっている・向きが逆・遠すぎる）ときは、その液体と理由を仮定に書く。管が設計図の外へ続くときも、外から送られるかは分からないと書く。
- `TP-SPOUT-PUMP` 機械仕掛けのポンプ（`create:mechanical_pump`）と、管の中の液体の動き：
  - 液体は、ポンプが管に圧力をかけたときだけ動く。ポンプのない管では動かない（管の液体はポンプがかけた圧力の向きにだけ流れる。`FluidTransportBehaviour`・`PipeConnection`）。
  - ポンプは回っている（回転数が 0 でない）ときだけ圧力をかける（`PumpBlockEntity.distributePressureTo` は回転数が 0 なら何もしない）。回る向き（回転数の符号）は見ない。圧力の強さは回転数の絶対値。
  - 6.0 では、ポンプは後ろ（`facing` の反対の面）から吸い、前（`facing` の面）へ押す（`isPullingOnSide(front)` は `!front`）。管がつながるのは `facing` の軸の2つの面だけ。生データに `Reversed=true` が残る古いポンプは、読み込むときに `facing` を逆にする（`read`・`scheduleFlip`）。計算でも、`Reversed=true` なら `facing` を逆にみなす。
  - 届く距離 R は、設定の `mechanicalPumpRange`（`create-server.toml` の `[fluids]`。なければ初期値 16。Create Astral は 25）。ポンプの前と後ろで別々に R ブロック。ポンプから管をたどり、ポンプから R − 1 ブロック目までの管に圧力が届く。その先の口（スパウト・液体の出どころ・次のポンプ）までは、ポンプから R ブロック以内。2つのポンプを向きをそろえてつなげば（前のポンプの前の面が、次のポンプの後ろにつながる）、次のポンプからまた R ブロック届く。
  - 計算では、スパウトから管をさかのぼり、スパウトの側へ押すポンプ（スパウトの側の面が前）で、回っているものを通ったときだけ、その先の液体がスパウトへ届くとする。止まったポンプ・逆向きのポンプは液体を通さない。スパウトとポンプの間、ポンプと出どころの間は、どちらも R ブロック以内（間の管は R − 1 ブロックまで。初期値なら 16 と 15、Astral なら 25 と 24）。回転数は回転の計算の結果を使う。結果がないときは、回っているとして仮定に載せる。
  - 出典：`fluids/pump/PumpBlockEntity.java`（`distributePressureTo`・`isPullingOnSide`・`read`）、`fluids/FluidPropagator.java`（`getPumpRange`）、`infrastructure/config/CFluids.java`（`mechanicalPumpRange`）。Create 6.0 と 0.5.1（Fabric）のソースで確かめた（#284）。0.5.1 も同じ：押す向きは `facing` だけで決まり（`isPullingOnSide` は `!front`）、回る向きは見ない。`Reversed=true` は読み込むときに `facing` を逆にする（`scheduleFlip`）。
- `TP-PUMP-PRESSURE` 管の圧力と、分かれ目での圧力の分かれ方（#315）：
  - 回っているポンプは、前と後ろの面ごとに、管に圧力をかける（`distributePressureTo`）。ポンプ自身の面の圧力は、いつも |回転数|（`PumpFluidTransferBehaviour.tick`）。
  1. ポンプの面から、つながった管を幅優先でたどる。ポンプからの距離は、ポンプの隣の管が 1。ポンプへ戻る口と、ほかのポンプの中はたどらない。
  2. 道の端（行き先）になる口：
     - 液体を出し入れするブロック：液体タンク・クリエイティブの液体タンク・ベイスン・ポータブル液体インターフェース、スパウト（下の面を除く）、アイテムドレイン（上の面を除く）、ホースプーリー（管のつながる面だけ。`TP-SPOUT-HOSE-PULLEY`）（`getFluidStorage`）。ほかの Mod のブロックも、液体を出し入れできるとみなす。
     - 開いた口（下の `TP-PUMP-OPEN-END`。空気・液体・大釜・蜂の巣・置き換えられるブロック・面の固くない水浸しにできるブロックなど）。設計図の外も空気とみなす。
     - 軸の合うポンプで、吸う・押すが逆のもの（押す側の端が、吸う側を向けたポンプにつながるなど）。吸う・押すが同じポンプは、端にもならず、たどりもしない。
     - 距離 R − 1 の管の、さらに先の口（R はポンプの届く距離。`TP-SPOUT-PUMP`）。ゲームはそこを端とみなす。
  3. 端まで続く道の上の口（道の上の管の、入る面と出る面。ポンプの面を含む）を、距離ごとに数える。その数を n とすると、その距離の口にかかる圧力は |回転数| ÷ max(1, n − 1)（`pressure / parallelBranches`）。端に届かない枝（行き止まり）の口は数えない。
  4. 分かれない1本の管では、どの距離でも口は2つ（入る面と出る面）なので、圧力は |回転数|。
     - 例：ポンプから 3 ブロック目の管が T 字に2つに分かれると、その管の口は3つ（入る面1つ、出る面2つ）なので、そこは |回転数| ÷ 2。その先の2本の管は、同じ距離に口が4つ並ぶので |回転数| ÷ 3。2本の長さが違えば、短い方が端に着いた先の距離では、口は長い方の2つだけになり、|回転数| に戻る。
  5. 2つ以上のポンプが同じ口に圧力をかけるときは、足し合わせる（`addPressure`）。
  - 計算では、このとおりにたどる。開いた口は `TP-PUMP-OPEN-END` で決める。スマートな液体の管（`smart_fluid_pipe`）は、軸の2つの面でつながる管としてたどる（圧力はフィルターによらず通る。`TP-SMART-FLUID-PIPE`。#322）。閉じたバルブも圧力は通す（`ValvePipeBehaviour` は管の軸でつながる。液体を通すかは `TP-SPOUT-VALVE`）。
  - 出典：`fluids/pump/PumpBlockEntity.java`（`distributePressureTo`・`searchForEndpointRecursively`・`hasReachedValidEndpoint`・`PumpFluidTransferBehaviour`）、`fluids/FluidTransportBehaviour.java`（`addPressure`）、`fluids/FluidPropagator.java`（`isOpenEnd`）、`fluids/pipes/VanillaFluidTargets.java`（`shouldPipesConnectTo`）、`fluids/pipes/valve/FluidValveBlockEntity.java`（`ValvePipeBehaviour`）、`getFluidStorage`（`SpoutBlockEntity`・`ItemDrainBlockEntity`・`BasinBlockEntity`・`HosePulleyBlockEntity`・`FluidTankBlockEntity`）。Create Fabric 0.5.1-f（`730774c`）と 6.0 のソースで確かめた（同じ）。
- `TP-PUMP-OPEN-END` 管の口の先が開いた口か（#322。`FluidPropagator.isOpenEnd`。ポンプの道の端 `TP-PUMP-PRESSURE` の 2 と、管が世界の液体を吸う・置く所 `OpenEndedPipe` を決める）。口の先のブロックを、上から順に見て、最初に決まったもの：
  1. 口の向きに液体を通せる管か、軸の合うポンプなら、開いた口でない（つながる）。
  2. `honey_level` のプロパティを持つブロック（蜂の巣・ミツバチの巣）と大釜なら、開いた口。大釜は、0.5.1-g からと 6.0 は `cauldron`・`water_cauldron`・`lava_cauldron`（`VanillaFluidTargets.canProvideFluidWithoutCapability`）、0.5.1-f までは本体のタグ `minecraft:cauldrons`（粉雪の大釜 `powder_snow_cauldron` も入る。`shouldPipesConnectTo`）。
  3. 口に向いた面が固い（当たり判定がその面をすき間なく覆う。葉は固くない。`BlockHelper.hasBlockSolidSide`）なら、開いた口でない。ただし、扇風機を通すブロック（タグ `create:fan_transparent`。`TP-TAG-BLOCK`）は面の固さを見ない。
  4. 液体を出し入れするブロック（`hasFluidCapability`。`TP-PUMP-PRESSURE` の 2 の一覧）なら、開いた口でない（行き先）。
  5. 置き換えられるブロック（壊せないものを除く）か、水浸しにできるブロック（`waterlogged` のプロパティを持つ）なら、開いた口。どちらでもなければ、開いた口でない（行き止まり）。
  - 置き換えられるブロック（1.18 の `Material.isReplaceable`、1.20 からの `canBeReplaced`。どちらも同じ顔ぶれ）：空気（`air`・`cave_air`・`void_air`）・`structure_void`・水・溶岩・`bubble_column`・火（`fire`・`soul_fire`）・雪（`snow`。層の数によらない）、草（`grass`・`short_grass`・`tall_grass`・`fern`・`large_fern`・`dead_bush`・`vine`・`glow_lichen`・`hanging_roots`・`nether_sprouts`・`crimson_roots`・`warped_roots`・`seagrass`・`tall_seagrass`）。`light` は壊せないので入らない（水浸しにできるので、5 で開いた口になる）。Mod の液体のブロック（Modpack の液体のタグに同じ ID の液体があるもの。`fluidBlock`）も、液体のブロック（`LiquidBlock`。1.18 は液体の `Material`、1.21 は `replaceable()`）なので置き換えられるとする（#332）。
  - 面が固いか（ゲームの当たり判定はコードの中にあるので、このアプリは次の表で決める。面が固いかを見るのは、2 で決まらず、置き換えられるか水浸しにできるブロックだけ。ほかのブロックは 5 で開いた口にならない）。ハーフブロック・階段・トラップドアは、名前の終わりのほかに、本体のブロックのタグ（`minecraft:slabs`・`minecraft:stairs`・`minecraft:trapdoors`）で決める。Modpack のタグを読めば、Mod が足したもの（名前の終わりが違うものも）も入る。タグ `minecraft:leaves` のブロックは、どの面も固くない（`hasBlockSolidSide` は葉を固いとしない。#332）：

    | ブロック | 固い面 |
    | --- | --- |
    | ハーフブロック（ID が `_slab` で終わるか、タグ `minecraft:slabs`） | `type=double` は全部の面、`bottom` は下、`top` は上 |
    | 階段（`_stairs`、タグ `minecraft:stairs`） | `half=bottom` は下、`top` は上。横は、`shape=straight` なら `facing` の面、`inner_left` なら `facing` とその左回り（上から見て反時計回り）の面、`inner_right` なら `facing` とその右回りの面。`outer_left`・`outer_right` は横の面なし |
    | トラップドア（`_trapdoor`、タグ `minecraft:trapdoors`） | 閉じていれば（`open=false`）、`half=bottom` は下、`top` は上。開いていれば `facing` の反対の面 |
    | はしご（`ladder`。Create の金属のはしご `_ladder` も） | `facing` の反対の面 |
    | 雪（`snow`） | `layers` が 2 以上なら下（`layers=1` は当たり判定がない） |
    | 焚き火（`campfire`・`soul_campfire`）・スカルクセンサー（`sculk_sensor`・`calibrated_sculk_sensor`）・スカルクシュリーカー（`sculk_shrieker`）・Create の座席（`_seat`）・列車の駅（`track_station`）・線路（`track`。坂の `shape` の `ae`・`an`・`as`・`aw` を除く） | 下 |
    | コピーキャットのパネル（`copycat_panel`） | `facing` の反対の面（`facing` がなければ下） |
    | マングローブの根（`mangrove_roots`）・銅の格子（`copper_grate` の仲間）・バリア（`barrier`）・Create のカートの組み立て機（`cart_assembler`）・台車（`small_bogey`・`large_bogey`）・ローラー（`mechanical_roller`） | 全部の面 |
    | ピストンの頭（`mechanical_piston_head`） | `facing` の面 |
    | 列車の操縦席（`controls`）・仕掛けの操作盤（`contraption_controls`） | 6.0 は `facing` の反対の面、0.5.1 はなし |
    | ファクトリーゲージ（`factory_gauge`。6.0） | 付いた面（`face=floor` は下、`ceiling` は上、`wall` は `facing` の反対） |
    | 足場（`scaffolding`。Create の金属の足場 `_scaffolding` も） | 上 |
    | ほかの水浸しにできるブロック（柵・塀・板ガラス・鉄格子・鎖・ランタン・チェスト・看板・レール・ろうそく・Create の軸や歯車など）、置き換えられるブロック | なし |

  - Minecraft と Create でない Mod のブロックは、液体を出し入れするかがソースなしでは分からないので、4 の液体を出し入れするブロック（`TP-PUMP-PRESSURE` の 2）とみなす。ただし、Mod の液体のブロック（`fluidBlock`）と、タグ `minecraft:leaves` のブロック、ハーフブロック・階段・トラップドア（名前の終わりかタグ）は、液体を出し入れしないとして、3・5 で決める（#332）。

  - 例：管の口の先が、水浸しでない下付きのハーフブロックなら、横と上から来た口は開いた口（液体を置ける）、下から来た口（ハーフブロックの下の面に当たる）は行き止まり。草や雪（1層）の先は開いた口、石や Create のケーシングの先は行き止まり。
  - 出典：`fluids/FluidPropagator.java`（`isOpenEnd`）、`fluids/pipes/VanillaFluidTargets.java`（6.0 の `canProvideFluidWithoutCapability`、0.5.1 の `shouldPipesConnectTo`）、`foundation/utility/BlockHelper.java`（`hasBlockSolidSide`）。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた。違うのは 2 の大釜だけ（0.5.1 は置き換えられるかを `Material.isReplaceable` で見る）。当たり判定の形は Minecraft の `SlabBlock`・`StairBlock`・`TrapDoorBlock`・`LadderBlock`・`SnowLayerBlock`・`CampfireBlock`・`SculkSensorBlock`・`SculkShriekerBlock` の形。
- `TP-PUMP-FLOW` ポンプが送る液体の量（#305・#315）：
  - 送る量：液体の出どころ（ポンプが吸う側の端）の口ごとに、その口の圧力（`TP-PUMP-PRESSURE`）を P とすると、1 tick に ⌊max(1, P / 2)⌋ mB を出どころから取り出す（`FluidNetwork.tick` の `transferSpeed`。出どころの口ごとに別々の `FluidNetwork`）。Fabric（0.5.1）は量を droplet で数え、⌊max(1, P / 2)⌋ × 81 droplet（同じ mB）。6.0 と 0.5.1 で同じ量。
  - 例：分かれない管で、256 RPM なら 1 tick に 128 mB（2560 mB/秒）、64 RPM で 32 mB（640 mB/秒）、16 RPM で 8 mB（160 mB/秒）、1 RPM でも 1 mB（20 mB/秒）。
  - 直列のポンプ（前のポンプの押す側が、次のポンプの吸う側につながる）では、出どころの口に圧力をかけるのは、出どころに近いポンプだけ（次のポンプの吸う側は、前のポンプで端になる）。送る量は、出どころに近いポンプの回転数で決まる。どのポンプも回っていないと、液体は先へ進まない。
  - 行き先：出どころから液体が流れる先の、液体を出し入れするブロックの口（`TP-PUMP-PRESSURE` の 2。圧力をかけるポンプの押す側の端。端が回っているポンプなら、その押す側の端も）と、開いた口（`TP-PUMP-OPEN-END`）。開いた口は、液体を置くと受け取らなくなる（`OpenEndedPipe` の `provideFluidToSpace` は、水源のある所に置かない）ので、ふつうは受け取る量が 0。置かずに消す液体だけを受け取り続ける（`TP-PUMP-OPEN-SINK`。#332）。
  - 行き先が2つ以上なら、取り出した量を行き先の口の数で等しく分ける（受け取れない行き先の分は、ほかの行き先へ回す。下の `TP-PUMP-SHARE`）。1つのブロックに2つ以上の口でつながれば、その口の数の分を受け取る。
  - 管の口から世界の液体（水源のブロック・水浸しのブロック）を吸うときは、1回に 1 バケツまで（`OpenEndedPipe` の `extract`）。吸った水源のブロックは消える（無限の水源なら、本体の決まりでまた水源になる）。
  - 計算では：
    1. 行き先に届く量は、液体の出どころの口ごとに「取り出す量 × 行き先の口の数 ÷ 全部の行き先の口の数」を出し、足し合わせる。
    2. 行き先が2つ以上あるときは、`TP-PUMP-SHARE` で分ける（満杯になる行き先の分は、ほかの行き先へ回す）。受け取り続けるとした行き先と分けたときは、仮定に載せる。割り切れない分は、平均にならす（ゲームでは、毎 tick 同じ行き先に 1 mB 多く回る）。
    3. 液体の出どころは尽きないとする（仮定に載せる）。
    4. ポンプの回転数が分からない（回っているとしたポンプ。そのことは仮定に載せる）ときと、たどった行き先にこのブロックが入らないときは、送る量で処理の数を抑えない。
    5. 2 と 3 の仮定は、送る量で処理の数を抑えたとき（送る量が機械の処理できる数より少ないとき）だけ載せ、プローブに送る量と1分の数を書く。圧力が分かれ目で割られたとき、ほかの行き先と分けたとき、満杯になる行き先の分が回ってきたときは、プローブにそう書く。
    6. 量の単位：行き先の生データのタンクが Fabric の形（`Variant`）なら droplet、Forge の形（`FluidName`・`id`）なら mB。生データのタンクがなければ版で決める（0.5.1 は droplet、6.0 は mB。`TP-VERSION`）。レシピの液体の量も同じ単位とみなす（Fabric の Create は droplet で書く）。
  - 出典：`fluids/pump/PumpBlockEntity.java`（`distributePressureTo`・`PumpFluidTransferBehaviour`）、`fluids/FluidNetwork.java`（`tick` の `transferSpeed`、`dividedTransfer`・`remainder` で行き先に分ける所）、`fluids/PipeConnection.java`（`manageFlows`。出どころの口ごとに `FluidNetwork` を作る）、`fluids/OpenEndedPipe.java`（`extract`・`provideFluidToSpace`・`removeFluidFromSpace`）。Create Fabric 0.5.1-f（`730774c`）と 6.0 のソースで確かめた（6.0 は `transferSpeed` に 81 を掛けない）。
- `TP-PUMP-SHARE` 行き先が受け取らなくなったときの分け直し（#322）：
  - ゲーム：出どころの口ごとに、毎 tick、取り出す量を行き先の口の数で等しく分け（割り切れない分は前の口から 1 ずつ多く）、行き先ごとに入れる。入れようとした量を受け取りきれなかった行き先は、その tick の残りから外し、残った量を、まだ外れていない行き先の口で分け直す。量がなくなるか、行き先がなくなるまで繰り返す。先に試しに入れて、入った量だけを出どころから取り出すので、どの行き先も受け取らなければ取り出さない。1つのブロックに2つ以上の口でつながる行き先は、口ごとに分けるが、ブロックが受け取る量は口の分を合わせて数える（`accumulatedFill`）。
  - クリエイティブの流体タンクは、入れた分を全部受け取る（`CreativeSmartFluidTank` の `fill`・`insert`）。
  - 計算では、しばらく動かしたあと（行き先のタンクが満杯になったあと）の、1 tick あたりの量で考える。行き先のブロックごとに、1 tick に受け取る量 c を決める：
    1. 送る量を数える行き先（スパウト・ベイスン・ボイラーの組）は、受け取り続ける（c に限りがない。届く量を出したいので）。
    2. クリエイティブの流体タンクは、受け取り続ける。
    3. エンジンか汽笛の付いた液体タンクの組（ボイラー）は、水を全部受け取り、水でない液体は受け取らない（`TP-PUMP-BOILER-SINK`。#332）。
    4. 液体タンク（同じ組のタンクは1つの行き先。組は、生データの `Controller` が同じタンク。生データがなければ、隣り合う同じタンク）とアイテムドレインは、満杯になると、抜かれる分だけ受け取る。c は、そのブロックの口（隣の管・ポンプの、そのブロックを向いた面）から、回っているポンプが吸って取り出す量（`TP-PUMP-FLOW`）の合計。吸うポンプがなければ 0（満杯になって受け取らない）。回転数の分からないポンプがあれば、受け取り続けるとし、仮定に載せる。
    5. ほかのスパウト・ベイスンは、使う分だけ受け取る（`TP-PUMP-DEMAND`。#332）。使う量が決まらなければ、受け取り続けるとし、仮定に載せる。
    6. 開いた口は、置かずに消す液体だけを受け取る（`TP-PUMP-OPEN-SINK`。#332）。ほかは 0。
    7. ホースプーリーは、ブロックの形のない液体（`TP-PUMP-OPEN-SINK` の表）を受け取らない（`HosePulleyFluidHandler.fill` は `hasBlockState` でない液体に 0）。ほかの液体は、世界へ液体を置く量が世界の形で決まるので、受け取り続けるとし、仮定に載せる。
    8. ポータブル液体インターフェース（動く仕掛けの中の入れ物）と、ほかの Mod のブロックは、受け取り続けるとし、仮定に載せる。
  - 分け方はゲームと同じ：取り出す量を全部の行き先の口で等しく分け、c が分けた量より少ない行き先は c だけ受け取るとして外し、残りをほかの行き先の口で分け直す（口の数 k のブロックは k 口分を受け取る）。割り切れない分は平均にならす。
  - 液体の出どころの口が2つ以上あれば、見つけた順に分け、行き先の c から、前の出どころが入れた分を引いて使う。
  - 例：64 RPM のポンプ（1 tick に 32 mB）の先で、スパウトと、液体を抜くポンプのない液体タンクに分かれる管では、タンクが満杯になったあとは 32 mB 全部がスパウトへ届く。タンクから 8 mB/tick を吸うポンプがあれば、タンクは 8 mB、スパウトは 24 mB。
  - 満杯になる行き先の分が回ってきたときは、プローブにそう書く（仮定ではない）。受け取り続けるとした行き先と分けたときだけ、仮定に載せる。
  - 出典：`fluids/FluidNetwork.java`（`tick` の `availableOutputs`・`dividedTransfer`・`remainder`・`accumulatedFill`、`simulate` で試してから入れる所）、`fluids/tank/CreativeFluidTankBlockEntity.java`（`CreativeSmartFluidTank`）。Create 6.0 と 0.5.1（Fabric。`730774c`。Transaction で試す）のソースで確かめた（同じ）。
- `TP-PUMP-DEMAND` ほかのスパウト・ベイスンが受け取る量（`TP-PUMP-SHARE` の c の 5。#332）：
  - ゲーム：スパウトのタンク（1 バケツ）とベイスンの入るタンクは、満杯になると、使った分だけ受け取る（`SmartFluidTankBehaviour`。タンクは中の液体と同じ液体だけを受け取る）。
  - スパウトが液体を使う先は、2段下（`below(2)`）：ベルト・デポ・重さ付きイジェクターの上の物（間の1段は `TP-NO-COLLISION` で機械を通すもの。`BeltProcessingBehaviour`）。6.0 はブロックにも入れる（`BlockSpoutingBehaviour`。`AllBlockSpoutingBehaviours`）：土・粗い土・根付いた土を泥にし、大釜・水入りの大釜を満たし、耕地を湿らせる。0.5.1 にブロックへ入れる決まりはない（ほかの Mod との組み合わせだけ）。
  - 計算では、行き先のスパウト・ベイスン（送る量を数える行き先でないもの）の c を、上から順に決める：
    1. スパウトの2段下が、物に入れる先（ベルト・デポ・重さ付きイジェクターで、間の1段が機械を通す）でなければ、物に液体を入れない。土・大釜は一度入れれば終わるので、0。6.0 の耕地は、乾くとまた入れる（乾くのは乱数で決まる）ので、受け取り続けるとし、仮定に載せる。Minecraft と Create でない Mod のブロック（Tinkers' Construct の鋳造台・Botania の花の祭壇など、ブロックへ入れる決まりを持ちうる）は、受け取り続けるとし、仮定に載せる。
    2. ベイスンの2段上がミキサー・プレスでなければ、液体を使わないので 0。
    3. 物の通り道の計算（「物の通り道」）では、物が届いて処理する量から決める。スパウトは、届く物のうち液体を入れる数（`TP-SPOUT-RATE` の速さまで）× 1回に入れる量（`TP-SPOUT-RATE` の量）。スパウトが使う液体（`TP-SPOUT-FLUID`）と違う液体は 0。ベイスンは、届く物で処理する回数（機械が処理できる数まで。送る量では抑えない）× 1つ目の液体の材料の量（`TP-BASIN-FLUID-RATE`）。その液体の材料に合う液体ごとに数える。届く物がなければ 0。量を書かないレシピ・2つ目からの液体の材料に合う液体は、決まらないので受け取り続けるとし、仮定に載せる。
       - 届く物の数は、送る量で抑えた上流の機械によって変わる。1回目は行き先の機械を受け取り続けるとして計算し、そこで決まった量で2回目を計算する。量が変わらなくなるまで繰り返す（4回まで。それでも変わるときは、最後の量を使い、仮定に載せる）。
       - 量の単位は、そのブロックの生データのタンクの形で決め（`TP-PUMP-FLOW` の 6）、mB にして分ける。
    4. 回転の計算（ボイラーの水 `ST-RUN-BOILER-WATER-FLOW`）では、届く物が分からないので、1・2 で決まらないものは受け取り続けるとし、仮定に載せる。
  - 例：64 RPM のポンプ（1 tick に 32 mB）の先にスパウトが2つあり、片方には物が 0.5 個/秒届いて 1回に 250 mB 使う（1 tick に 6.25 mB）なら、もう片方には 25.75 mB/tick 届く。下に何もないスパウトと分けるときは、32 mB/tick 全部が届く。
  - 出典：`fluids/spout/SpoutBlockEntity.java`（`tick`・`below(2)`・`BeltProcessingBehaviour`）、`AllBlockSpoutingBehaviours.java`・`api/behaviour/spouting/StateChangingBehavior.java`・`CauldronSpoutingBehavior.java`（6.0）、`processing/basin/BasinBlockEntity.java`（入るタンク）、`foundation/blockEntity/behaviour/fluid/SmartFluidTankBehaviour.java`。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた。届く物から決めるのと、繰り返すのはこのアプリの決めごと。
- `TP-PUMP-BOILER-SINK` ボイラーの組が受け取る液体（`TP-PUMP-SHARE` の c の 3。#332）：
  - 液体タンクの組の、どれかのタンクの隣に、そのタンクを向いた蒸気エンジン（`SteamEngineBlock.getFacing` が、タンクからエンジンへの向き）か汽笛（`create:steam_whistle`。`wall=true` なら `facing`、ほかは下の向きが、汽笛からタンクへの向き）があれば、ボイラーになる（`BoilerData.evaluate`・`isActive`）。
  - ボイラーの組は、タンクの代わりに `BoilerFluidHandler` で液体を受ける。水（流れる水も水源にして比べる。`FluidHelper.isWater`）は、入れた分を全部受け取って数える（タンクには入らない）。水でない液体は受け取らない。中から抜けない。
  - 計算では、ボイラーの組の c は、水なら限りがなく、水でなければ 0。液体が分からない（アイテムドレインから抜く液体が決まらない）ときは、受け取り続けるとし、仮定に載せる。
  - 出典：`fluids/tank/BoilerData.java`（`evaluate`・`isActive`・`BoilerFluidHandler`）、`fluids/tank/FluidTankBlockEntity.java`（ボイラーになると、組のタンクの液体の口を作り直す）、`decoration/steamWhistle/WhistleBlock.java`（`getAttachedDirection`）、`foundation/fluid/FluidHelper.java`（`isWater`）。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた（同じ）。
- `TP-PUMP-OPEN-SINK` 開いた口が、液体を置かずに消すとき（`TP-PUMP-SHARE` の c の 6。#332。`OpenEndedPipe` の `OpenEndFluidHandler.fill`・`provideFluidToSpace`）：
  - 開いた口の先（`TP-PUMP-OPEN-END`）に、液体を置こうとする。上から順に見て、最初に決まったもの：
    1. 先のブロックが、置き換えられるブロックでも水浸しにできるブロックでもない（蜂の巣・大釜など）なら、受け取らない。
    2. 6.0 は、液体が流れる液体の仲間（`FlowingFluid`）でなければ受け取らない（ふつうの液体はどれも仲間）。
    3. ブロックの形のない液体（下の表）は、置かずに消す（受け取り続ける）。0.5.1 は牛乳（タグ `c:milk`）も消す。
    4. 先に別の液体があれば受け取らない（液体どうしが混ざる反応だけが起きる。`FluidReactions.handlePipeSpillCollision`）。6.0 は流れる液体を水源の ID にして比べ、0.5.1 はそのまま比べる（0.5.1 では、同じ液体でも流れる液体があれば受け取らない）。
    5. 先が水源（水・溶岩の `level=0`、`waterlogged=true`）なら受け取らない。水浸しにできるブロックに、水でない液体は置かない。
    6. 6.0 は、設定の `pipesPlaceFluidSourceBlocks` が false なら、置かずに消す。
    7. 暑い次元（ネザーなど `ultraWarm`）では、水のタグ（`minecraft:water`）の液体は置かずに消す。
    8. 0.5.1 は、水浸しにできるブロックなら水浸しにして終わる。そのあと、設定の `pipesPlaceFluidSourceBlocks` が false なら、置かずに消す。
    9. ほかは、水源を置くか水浸しにして終わる（次からは 5 で受け取らない）。
  - 消す液体のうち、開いた口の効き目（`OpenPipeEffectHandler`。6.0 は水・溶岩・牛乳のタグ、薬、お茶。0.5.1 は薬・牛乳・水・溶岩・お茶）を持ち、ブロックの形のないものは、1回に 1 mB（Fabric は 81 droplet）だけ受け取る。行き先は毎 tick 1回ずつ入れるので、1 tick に 1 mB。ほかの消す液体は、限りなく受け取る。
  - ブロックの形のない液体：
    | 液体 | 版 |
    | --- | --- |
    | `create:potion`（薬）・`create:tea`（建築家のお茶）。どちらも `virtualFluid` | 6.0・0.5.1 |
    | `minecraft:milk`（NeoForge の牛乳） | 6.0 |
    | `milk:still_milk`（milk-lib の牛乳。Create は `Milk.enableMilkFluid` だけを呼び、置ける形を足す `enableMilkPlacing` は呼ばない） | 0.5.1 |
  - 計算では：
    1. 開いた口の c を、液体ごとに上のとおり決める。1 tick に 1 mB のもの（薬・お茶・牛乳）と、限りなく受け取るものがある。ほかは 0。
    2. 暑い次元かは設計図から分からないので、暑い次元でないとする。水のタグの液体を置ける開いた口が行き先にあるときは、そのことを仮定に載せる（暑い次元なら、その口で消え続ける）。水のタグは、Modpack の液体のタグ（0.5.1 は Create のハチミツ・チョコレートなども入る）、なければ水。
    3. 牛乳がブロックの形を持たないことは、Create と NeoForge・milk-lib のソースのうち読めたもので決めた。牛乳が開いた口の行き先にあるときは、仮定に載せる（ほかの Mod が牛乳を置けるようにすると、限りなく消える）。
    4. 表にない Mod の液体（0.5.1 でタグ `c:milk` に入る、ほかの Mod の牛乳も）は、置ける形があるとし、開いた口の行き先にあるときは仮定に載せる。
    5. 液体が分からない（アイテムドレインから抜く液体が決まらない）ときは、開いた口は受け取らないとする（今までどおり）。
  - 出典：`fluids/OpenEndedPipe.java`（`provideFluidToSpace`・`OpenEndFluidHandler.fill`、0.5.1 は `insert`・`EFFECT_HANDLERS`）、`AllOpenPipeEffectHandlers.java`（6.0）、`AllFluids.java`（`virtualFluid`）、`foundation/fluid/FluidHelper.java`（`hasBlockState`）、`infrastructure/config/CFluids.java`（`pipesPlaceFluidSourceBlocks`）、0.5.1 の `Create.java`（`Milk.enableMilkFluid`）。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた。
- `TP-SPOUT-RATE` スパウトが1分に液体を入れられる数（#305・#376）。1200 ÷ 次の 2 つの tick の大きいほう：
  - 入れる動きの tick：15 + max(6, ベルトが物の間を詰める tick + 1)。スパウトは、入れ始めて 15 tick で液体を使い、その 6 tick あとに次の物を始められる。ベルトの上では、次の物が来るまでの間（`TP-BELT-MACHINE-GAP`）も待つ。デポの上なら 21 tick で、約 57.1 個/分。
  - タンクに 1 回分が溜まるまでの tick。管から送られるとき（`TP-PUMP-FLOW`）だけ数える。1回に入れる量を need、1 tick に届く量を p とする。タンクは 1000 mB。
    - 1000 − need が 15 × p 以上なら、need ÷ p。
    - 少なければ、15 + (need − (1000 − need)) ÷ p の切り上げ。液体を使うまでの 15 tick に、タンクの空きの分しか溜まらないため。バケツ（1000 mB）では空きがなく、この間は少しも溜まらない。
  - 1回に入れる量は、レシピがあればレシピの `amount`、Create の決まりで入れるなら、バケツは 1 バケツ（1000 mB、Fabric は 81000 droplet）、ガラス瓶は瓶1本（250 mB、Fabric は 27000 droplet。`GenericItemFilling.getRequiredAmountForItem`・`PotionFluidHandler.getRequiredAmountForFilledBottle`。#332）。
  - 1回に入れる量（レシピに `amount` がない）が分からないとき、送る量が分からないとき、タンクの中身だけで入れるとき（`TP-SPOUT-REFILL`）は、入れる動きの tick だけで決める。
  - スパウトは律速の機械に入る（`TP-BOTTLENECK-MACHINES`）。処理できる数を超えて届いた物は、スパウトの下で待つ（処理されない分は先へ流れない）。
  - 例：64 RPM のポンプ（1 tick に 32 mB）とデポで水入り瓶（Forge は 250 mB）を作ると、溜まるのは 7.8 tick なので、21 tick に 1 個。8 RPM（1 tick に 4 mB）なら 62.5 tick に 1 個で、19.2 個/分。
  - ゲームで測った値（個/分。1.18.2 と 1.21.1 で同じ）：
    | 1回の量 | ポンプ | ベルト | ゲーム | 計算 |
    | --- | --- | --- | --- | --- |
    | 1000 mB | 32 RPM | 128 RPM | 15.4 | 15.4 |
    | 1000 mB | 64 RPM | 32 RPM | 25.6 | 25.5 |
    | 1000 mB | 256 RPM | 32 RPM | 38.7 | 38.7 |
    | 1000 mB | 256 RPM | 128 RPM | 52.1 | 52.2 |
    | 800 mB | 64 RPM | 64 RPM | 35.3 | 35.3 |
    | 250 mB | 64 RPM | 32 RPM | 38.7 | 38.7 |
    | 250 mB | 256 RPM | 128 RPM | 57.1 | 57.1 |
- `TP-SPOUT-REFILL` スパウトのタンクの中身と補給：
  - スパウトのタンクは、液体を入れるたびに減る。空になると、液体を入れられる物はスパウトの下で止まる（`whenItemHeld` は、タンクが空なら `HOLD`）。続けて入れるには、ポンプで管から補給され続ける必要がある。
  - 計算では、生データのタンクに液体があればその液体を使う。そのうえで、回っているポンプが管でスパウトに液体を送っていなければ、「タンクの中身を使い切ると止まる」と仮定に載せる（物は止めずに、入れ続けるとして計算する）。
  - 出典：`fluids/spout/SpoutBlockEntity.java`（`whenItemHeld`）。
- `TP-SPOUT-HOSE-PULLEY` ホースプーリー（`create:hose_pulley`）を液体の出どころとして読む：
  - 管がつながるのは、`facing` の反時計回りの面だけ（`HosePulleyBlock.hasPipeTowards`）。ほかの面から来た管は、ホースプーリーにつながらない。
  - 液体は、生データの `Tank`（Forge 1.18 は `FluidName`、1.21 は `Fluid.id` か `id`、Fabric は `Variant.fluid`）に液体があればその液体。空なら、ホースプーリーの真下を 128 ブロック（設定の `hosePulleyRange`、初期値 128）まで見て、空気でない最初のブロックが液体の水源（`level=0` の水・溶岩、`waterlogged=true` のブロックは水）ならその液体（ホースは空気の中を下り、液体に入って吸う）。どちらでもなければ出どころにしない。
  - ホースは、回転数が正のときに下り、負のときに上がる（`HosePulleyBlockEntity.tick` の `getMovementSpeed`。#376）。負なら吸わない。0 なら動かないので、保存した長さ（`Offset` の `Value` を切り上げたブロック数）の先が液体の水源のときだけ吸う。
  - 深さは設定の `hosePulleyRange`（`[fluids]`。なければ初期値 128）。ホースプーリーのタンクは 3 バケツ（Fabric は 243000 droplet）。
  - 出典：`fluids/hosePulley/HosePulleyBlock.java`（`hasPipeTowards`）、`fluids/hosePulley/HosePulleyBlockEntity.java`（`write` の `Tank`・`Offset`、タンクの大きさ）、`infrastructure/config/CFluids.java`（`hosePulleyRange`）。Create 6.0 と 0.5.1（Fabric）のソースで確かめた（管の口は `facing` の反時計回りの面で同じ。#284）。真下の見方は、このアプリの決めごと（下りている途中の長さは見ない）。
- `TP-SPOUT-VALVE` 液体のバルブ（`create:fluid_valve`）：
  - 管の軸は、`facing` の軸ではない。x・y・z の順で `facing` の軸を除いた2つのうち、`axis_along_first=false` なら1つ目、`true` なら2つ目（`FluidValveBlock.getPipeAxis`）。例：`facing=north` なら、`false` で x、`true` で y。回転の軸（`ST-AXIS-DIRECTIONAL`）とも違う。
  - 液体を通すのは、ブロック状態が `enabled=true` のときだけ（`ValvePipeBehaviour.canPullFluidFrom`）。
  - `enabled` は針（`pointer`。生データの `Pointer` の `Value`・`Target`・`Speed`）で決まる。回転数が変わると（`onSpeedChanged`）、針は、回転数が正なら 1 へ、0 か負なら 0 へ、1 tick に min(1, |回転数| ÷ 320) ずつ動く（`getChaseSpeed`）。針が 1 に着くと `enabled=true`、0 に着くと `enabled=false` にする（`tick`）。開き切る・閉じ切るまで ⌈320 ÷ |回転数|⌉ tick（16 RPM で 20 tick）。
  - 回転数が 0 のときは、針の速さも 0 なので、針はその場で止まり、`enabled` は変わらない。回っていたバルブが止まっても、開いていれば開いたまま、閉じていれば閉じたまま（#305 で直した。前は 0 なら閉じるとしていた）。
  - 回転数の符号は、バルブの回転の軸（`ST-AXIS-DIRECTIONAL`。管の軸とは違う）の正の向きが基準で、ほかの回るブロックと同じ（`getSpeed`）。バルブの `facing` で符号は逆にならない（`onSpeedChanged` は `getSpeed() > 0` だけを見る。バルブは回転数の符号を変えるブロックでない）。回転の軸が同じなら、`facing` が逆向きのバルブも同じ回転数で開く。
  - 計算では：回転数が正なら開き、負なら閉じる。0 のときと、回転の計算の結果がないときは、保存された状態を使う：生データの `Pointer` の `Value` が 1 なら開き、0 なら閉じる。それ以外（`Pointer` がない・途中の値）は、ブロック状態の `enabled`。
  - 出典：`fluids/pipes/valve/FluidValveBlock.java`（`getPipeAxis`）、`fluids/pipes/valve/FluidValveBlockEntity.java`（`onSpeedChanged`・`getChaseSpeed`・`tick`・`write`・`ValvePipeBehaviour`）、`kinetics/base/DirectionalAxisKineticBlock.java`（`getRotationAxis`）、`foundation/utility/animation/LerpedFloat.java`（`tickChaser`・`Chaser.LINEAR`・`writeNBT`）。Create 6.0 と 0.5.1（Fabric）のソースで確かめた（どちらも `speed > 0` のときだけ開く向きに動かす。#284・#305）。
- `TP-SMART-FLUID-PIPE` スマートな液体の管（`create:smart_fluid_pipe`。#322）：
  - つながる面は、管の軸の2つの面だけ。軸は、`face=wall` なら y、`floor`・`ceiling` なら `facing` の軸（`SmartFluidPipeBlock.getPipeAxis`・`SmartPipeBehaviour.canHaveFlowToward`）。
  - 圧力は、ふつうの管と同じに通る（フィルターによらない）。
  - 液体は、生データの `Filter`（物1つ。`FilteringBehaviour`）に合うものだけを、隣から管に入れる（`SmartPipeBehaviour.canPullFluidFrom`）。合わない液体は、この管より先へ流れない（`FilterItemStack.test` の液体の版）：
    1. フィルターが空（物がない・`minecraft:air`・数が 0）なら、何でも通す。
    2. リストフィルター（`create:filter`）で中の物の一覧がある（0.5.1 は `tag`、6.0 は `components`）なら、中の物のどれかに合えば通し（通さない一覧なら通さない）、どれにも合わなければ通さない（通さない一覧なら通す）。中の物と比べるときは、液体の区別（薬の種類）を、6.0 はフィルターの「NBT を見る」（`create:filter_items_respect_nbt`）のときだけ比べる。0.5.1-f まではいつも比べない（`ListFilterItemStack` は `tag` のあるとき `shouldRespectNBT` を false にする）。0.5.1-g からは、`RespectNBT` が true のときだけ比べる（`TP-VERSION`）。
    3. 属性フィルター（`create:attribute_filter`）・パッケージのフィルター（6.0 の `create:package_filter`）は、何も通さない（`AttributeFilterItemStack.test`・`PackageFilterItemStack.test` は液体に false）。
    4. ほかの物（一覧のないリストフィルター・属性フィルターを含む）は、その物から液体を抜いたときの液体（`GenericItemEmptying.emptyItem`。`TP-ITEM-DRAIN` のできる物と同じ順：ポーションは薬の液体 `create:potion`、`create:emptying` のレシピは1つ目のできる液体、液体のバケツはその液体）と同じ液体だけを通す。区別（薬の種類）も比べる。液体を抜けない物なら、何も通さない。
  - バケツの液体：`water_bucket` は水、`lava_bucket` は溶岩、`milk_bucket` は牛乳（`minecraft:milk`・`milk:still_milk`）、`create:honey_bucket`・`create:chocolate_bucket` は Create のハチミツ・チョコレート。魚・ウーパールーパー・オタマジャクシのバケツ（`MobBucketItem`）は水。ほかの `<名前>_bucket` は `<名前>` の液体とみなし、仮定に載せる（`TP-SPOUT-BUCKET` の逆）。空のバケツと粉雪のバケツは液体を抜けない。
  - 計算では：
    1. スパウト・ベイスン・ボイラーへ液体をたどるとき（`TP-SPOUT-FLUID`）、間のスマートな液体の管のフィルターに合わない液体は届かない（送られない理由「スマートな液体の管のフィルターが通さない」。ボイラーは、水がそれだけで届かないとき問題に「スマートな液体の管のフィルターが、水を通しません」と出す）。
    2. ポンプが送る量の行き先（`TP-PUMP-SHARE`）も、その液体を通さないスマートな液体の管の先の行き先は数えない。
    3. Modpack のレシピがなく、ポーション・バケツでもない物のフィルター（と、液体を書かない `create:emptying` のレシピの物）は、液体が決まらないので、通すとして仮定に載せる。ポーションの中身が分からないときも、通すとして仮定に載せる。リストフィルターの中のリストフィルターは 4 段まで読む（それより深いものは通さない。このアプリの決めごと）。
    4. アイテムドレインから液体を抜く管（`TP-ITEM-DRAIN-RATE`）のスマートな液体の管は、抜いた液体で照らす（`TP-SMART-PIPE-DRAIN`。#332）。
  - 出典：`fluids/pipes/SmartFluidPipeBlock.java`（`getPipeAxis`）、`fluids/pipes/SmartFluidPipeBlockEntity.java`（`SmartPipeBehaviour`）、`foundation/blockEntity/behaviour/filtering/FilteringBehaviour.java`（`write` の `Filter`、`test`）、`content/logistics/filter/FilterItemStack.java`（`test`・`resolveFluid`・`ListFilterItemStack`・`AttributeFilterItemStack`）。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた（同じ）。
- `TP-WATER-PURITY` Thirst Was Taken（Mod の ID `thirst`。1.20.1 の 1.4.0）があると、ポンプが水源か水浸しのブロックから吸った水には、清潔さ（生データの `Purity`）が付く（#494）。清潔さのある水と、ない水は別の液体になる。ただの水入りバケツのフィルターは、吸った水を通さない。フィルターの水入りバケツに清潔さが書いてあれば、値を比べられないので、通すとして仮定に載せる。タンクや大釜の水の清潔さは扱わない。出典：Thirst Was Taken の `MixinOpenEndedPipe`・`MixinGenericItemEmptying`・`MixinFluidBucketWrapper`（MIT。1.20.1 のブランチ）。サーバーの結果とも合った。
- 出典：`fluids/spout/SpoutBlockEntity.java`（`below(2)`、`onItemReceived`・`whenItemHeld`）、`fluids/spout/FillingBySpout.java`、`fluids/transfer/GenericItemFilling.java`、`kinetics/belt/behaviour/BeltProcessingBehaviour.java`。液体の管のたどり方は、このアプリの決めごと。

#### アイテムドレイン（`create:item_drain`）

`TP-ITEM-DRAIN`

- 受け取る：どの面からでも。上から入れた物は真ん中に置く。液体を抜ける物は1個ずつ受け取り、残りは入れた側に残る。
- 動き：入った面から反対の面へ、1 tick に 1/8 ブロックで通り抜ける。液体を抜ける物なら、真ん中で 20 tick 止まる。
- できる物（`GenericItemEmptying.emptyItem`）：
  1. ポーション（`minecraft:potion`・`splash_potion`・`lingering_potion`）は、ガラス瓶。
  2. 材料に合う `create:emptying` のレシピ。2つ以上あれば ID の名前順で最初のもの（仮定に載せる）。
  3. なければ、液体の入った物：液体のバケツ（ID が `_bucket` で終わるもの。空のバケツと粉雪のバケツ `powder_snow_bucket` を除く）は、空のバケツ（`minecraft:bucket`）。液体の入った缶は、空の缶（`TP-FLUID-CAN`）。
  4. どれでもなければ、物は変わらず、止まらずに通り抜ける。
- 抜いた液体はドレインのタンク（1500 mB。Fabric は 121500 droplet）に入り、管で運ばれる。抜く管がなければ、タンクが満杯になって止まる（`TP-JAM-DRAIN`）。管の先は、次の規則でたどる。
- `TP-ITEM-DRAIN-RATE` 抜いた液体を運び出す量（#305・#315）：管の液体は、ポンプの圧力でだけ動く（`TP-SPOUT-PUMP`）。ドレインから管をたどり、ドレインから離れる向きに押す（ドレインの側から吸う）回っているポンプが R ブロック以内にあれば、運び出す。
  - 運び出す量は、ドレインの隣の口（ドレインにつながる管・ポンプの面。ドレインが液体の出どころ）ごとに、その口の圧力（`TP-PUMP-PRESSURE`）で取り出す量（`TP-PUMP-FLOW`）の合計。ただし、口ごとに、吸ったポンプの先の行き先が受け取る量（`TP-PUMP-SHARE` の c の合計）までしか取り出さない（ゲームは、行き先に入った分だけ取り出す。#322）。
  - 行き先が受け取る量で抑えるのは、行き先がすべて c の決まるもの（抜くポンプのない・あるタンクとドレイン、開いた口・行き止まり・届く距離の端は 0）のときだけ。受け取り続ける行き先（クリエイティブの流体タンク、受け取り続けるとした行き先）があるか、ポンプの先の管が設計図の外へ続くときは抑えない。
  - 行き先がすべて受け取らない（ポンプの先が、抜くポンプのないタンクだけ・開いた口だけなど）ときは、運び出す量は 0 なので、ドレインのタンクが満杯になると物は止まる（`TP-JAM-DRAIN` と同じ）。
  - 1分に液体を抜ける数 = min(60 個、運び出す量（1分あたり）÷ 1個から抜く量（`TP-ITEM-DRAIN-AMOUNT`）)。1個から抜く量が分からなければ 60 個。ドレインは律速の機械に入る。
  - 抜く管はあるが、吸うポンプが見つからない（ポンプがない・止まっている・向きが逆・遠すぎる）ときは、液体は運び出されず、タンクが満杯になると物は止まる（`TP-JAM-DRAIN` と同じ）。管が設計図の外へ続くときは、外のポンプで運び出されるかもしれないので止めず、仮定に載せる。
  - 量の単位は、ドレインの生データのタンクの形で決める（`TP-PUMP-FLOW` の 6）。抑えたときは、受け取り続けるとした行き先があれば、そう仮定に載せる。
  - 抜く管にスマートな液体の管があれば、抜いた液体で照らす（`TP-SMART-PIPE-DRAIN`）。
- `TP-SMART-PIPE-DRAIN` アイテムドレインから液体を抜く管のスマートな液体の管（#332）：
  - ゲーム：スマートな液体の管は、フィルターに合う液体だけを、隣から管に入れる（`SmartPipeBehaviour.canPullFluidFrom`。`TP-SMART-FLUID-PIPE`）。ドレインから吸うポンプとの間、ポンプの先の行き先との間のどちらでも、合わない液体はその管より先へ流れない。
  - 抜いた液体は、抜いた物を決める順（`TP-ITEM-DRAIN` の「できる物」）で決まる：ポーションは薬の液体（`create:potion`）、`create:emptying` のレシピは1つ目のできる液体、液体のバケツはその液体（`TP-SMART-FLUID-PIPE` のバケツの液体）。牛乳のバケツは、6.0 なら `minecraft:milk`、0.5.1 なら `milk:still_milk`（Fabric の milk-lib）。
  - 計算では：
    1. ドレインから管をたどるとき、抜いた液体を通さないスマートな液体の管の先へはたどらない。その先のポンプは、ドレインから吸うポンプに数えない。吸うポンプがそれだけなら、抜いた液体は運び出されず、タンクが満杯になると物は止まる（`TP-JAM-DRAIN`。「抜いた液体を通さないスマートな液体の管の先は数えない」と書き添える）。
    2. 吸うポンプの先の行き先も、その液体を通さないスマートな液体の管の先は数えない（`TP-SMART-FLUID-PIPE` の計算の 2）。
    3. 運び出す量（`TP-ITEM-DRAIN-RATE`）は、口ごとに、フィルターを通る道のポンプの圧力だけで出す。
    4. 抜いた液体が決まらない（液体を書かないレシピ、表にないバケツ、版で液体の変わる牛乳のバケツ）ときと、フィルターで液体が決まらない（`TP-SMART-FLUID-PIPE` の計算の 3。薬の液体の区別は、届く物から決めないので比べられない）ときは、通すとし、仮定に載せる。
    5. 抜いた液体は、ボイラー・開いた口の行き先（`TP-PUMP-BOILER-SINK`・`TP-PUMP-OPEN-SINK`）にも使う。
  - 出典：`fluids/pipes/SmartFluidPipeBlockEntity.java`（`SmartPipeBehaviour.canPullFluidFrom`）、`fluids/transfer/GenericItemEmptying.java`（`emptyItem`）、`fluids/potion/PotionFluidHandler.java`（`getFluidFromPotionItem`）。Create 6.0 と 0.5.1（Fabric。`730774c`）のソースで確かめた。
  - 出典：`fluids/drain/ItemDrainBlockEntity.java`、`fluids/FluidNetwork.java`（`transferSpeed`）。ポンプをたどる向きと距離は、スパウトのたどり方（`TP-SPOUT-PUMP`）を逆にしたもの（このアプリの決めごと）。
- `TP-ITEM-DRAIN-AMOUNT` 1個から抜く液体の量（#315）。抜いた物を決める順（上の「できる物」）と同じに決める（`GenericItemEmptying.emptyItem`）：
  1. ポーションは瓶1本（Forge は 250 mB、Fabric は `FluidConstants.BOTTLE` = 27000 droplet。`PotionFluidHandler.getFluidFromPotionItem`）。
  2. `create:emptying` のレシピは、できる液体の量（`results` の1つ目の液体の `amount`。`EmptyingRecipe.getResultingFluid`）。単位はレシピのまま（Fabric の Create は droplet で書く。ハチミツ入りの瓶は 20250 = 250 mB）。1.18 の `{ fluid, amount }` と 1.21 の `{ id, amount }` のどちらも読む。
  3. 液体の入った物（液体のバケツ）は、入れ物から 1 バケツまで抜く（6.0 は `drain(1000)`、0.5.1 Fabric は `extractAnyFluid(tank, FluidConstants.BUCKET)` = 81000 droplet）。バケツは 1 バケツ入っているので 1 バケツ。缶は `TP-FLUID-CAN` の量。
  - KubeJS のスクリプトで足したレシピ（`event.recipes.create.emptying(…)`・1.18 の `event.recipes.createEmptying(…)`・`event.custom(…)`）も、できる液体の量を読む（`TP-KJS-FLUIDS`。#322）。
  - 量が分からない（`amount` を書かないレシピ、1 バケツの量が分からない版で量を書かない `Fluid.of(id)`。`TP-KJS-FLUIDS`）ときは、運び出す量で抑えない。
  - 出典：`fluids/transfer/GenericItemEmptying.java`（`emptyItem`）、`fluids/transfer/EmptyingRecipe.java`（`getResultingFluid`）、`fluids/potion/PotionFluidHandler.java`。Create Fabric 0.5.1-f（`730774c`。生成されたレシピ `data/create/recipes/emptying/honey_bottle.json`）と 6.0 のソースで確かめた。
- 先へ送る：反対の面の先のブロックが受け取るなら渡し、受け取らなければ放り出す。
- 計算では：上からと、入れ物として入れた物（機械アーム・ファンネル）は、ドレインに置かれ、取り出すファンネル・機械アームで先へ。
- 出典：`fluids/drain/ItemDrainBlockEntity.java`（`itemMovementPerTick`、`FILLING_TIME`）、`fluids/transfer/GenericItemEmptying.java`

#### メカニカルクラフター（`create:mechanical_crafter`）

`TP-CRAFTER`

- 受け取る：どの面からでも、入れ物として（ファンネル・機械アーム・ベルトの端など）。1台に入るのは1個。スロットカバーを付けたクラフター（生データの `Cover` が真）には入らない。
- 速さ s = |回転数| を 4〜250 に収めた値。止まっていれば組み立てない。
- すべてのクラフター（カバーの付いたものは除く）に材料が入ると、組み立てを始める。
- 段階ごとに、残りの数から毎 tick s を引き、0 より小さくなったら次の段階へ進む（数値 n の段階は ⌊n / s⌋ + 1 tick）。
  - 組み立て（`ASSEMBLING`）：1（Create 6.0。0.5.1 は 500、2台目からは max(100, s + 1)）。
  - 次のクラフターへ渡す（`EXPORTING`）：1000。前のクラフターがすべて渡し終えると、次のクラフターの組み立てが始まる。
  - 最後の1台で作る（`CRAFTING`）：2000。
- 1回にかかる時間は、矢印をたどって最後の1台までの、一番長い道の段階の合計。
- `TP-CRAFTER-GRID` クラフターの組（`RecipeGridHandler`）：
  - 矢印の向き（`facing` と `pointing` から決まる）の隣が、同じ `facing` のクラフターなら、そこへ渡す。2台の `pointing` が逆向き（上と下、左と右）なら渡さない。
  - 矢印の向き：`pointing=up` は上、`down` は下、`left` は `facing` を時計回りに回した向き、`right` は反時計回りに回した向き（`MechanicalCrafterBlock.getTargetDirection`）。
  - 組は、渡す・渡されるでつながったクラフターすべて。矢印の先がクラフターでない1台が、最後の1台。
  - 材料の並びは、最後の1台から見た位置。上が上、横は `facing` を反時計回りに回した向きが右（`GroupedItems.mergeOnto`）。
  - 入力をつないだクラフター（生データの `ConnectedInput`。`Controller` が偽なら、`Data` の1つ目がまとめ役への相対位置。まとめ役の `Data` がつないだクラフターの相対位置）は、どれに入れても、まとめ役の組の空いたクラフターに、上の段から順に1個ずつ入る（`ConnectedInputHandler`）。
- `TP-CRAFTER-RECIPE` できる物（`RecipeGridHandler.tryToApplyRecipe`）：
  1. 作業台のレシピ（`crafting_shaped`・`crafting_shapeless`）。形のあるものは、並びの空いていない範囲がパターンと同じ（左右を入れ替えたものも）なら合う。形のないものは、入っている材料の数と種類が合えば合う。
  2. なければ `create:mechanical_crafting`（左右の入れ替えは `accept_mirrored` のとき）。
  3. 合うレシピが2つ以上なら ID の名前順で最初のもの（仮定に載せる）。どれもなければ、材料は放り出される。
  4. 容器の残る材料は、できた物と一緒に出る（水・溶岩・牛乳のバケツ → バケツ、ハチミツ入りの瓶・ドラゴンブレス → ガラス瓶）。
- できた物は、最後のクラフターの矢印の先のブロックに入れる（入れ物・ベルトなど）。先が空気なら、最後のクラフターの前（`facing` の側）に放り出す。
- 計算では：
  - 組の材料は、物の入口からたどり終えてから、組ごとにまとめて処理する（組のすべてのクラフターへの材料がそろってから組み立てるため）。処理したあとに組に届いた物は、組み立てに入れない（仮定に載せる）。
  - 1台に届く物が1種類なら、並びは決まる。入力をつないだ組に2種類以上が届くときは、並びが分からないので、材料の数と種類だけで合うレシピを探し、仮定に載せる。
  - 1秒に作る数は、材料ごとの「届く数 ÷ 1回に使う数」の一番小さいものと、1回にかかる時間で作れる数の小さい方。速さは組のうち一番遅いクラフターのもの。使われない材料は、クラフターの前で詰まる（メモに書く）。
  - 材料が届かないクラフター（カバーのないもの）があれば、組み立てない（仮定に載せる。信号は `TP-CRAFTER-SIGNAL`）。
  - 律速の機械には入れない（届く物と作る物の数え方が違うため）。
- `TP-CRAFTER-TAKE` 組み立てを待つ材料（#376）：Fabric の 0.5.1 では、クラフターの中の材料を、真下のホッパー・シュートなどが取り出す。組み立てない組（材料が届かないクラフターがある、止まっている）の材料は、取り出されて先へ進むとする。材料が全部そろう組は、取り出すより先に組み立てるとして仮定に載せる（ゲームでは、そろうのが遅いと取り出されて作れなくなる）。6.0 では取り出せない。どちらもサーバーで確かめた。
- `TP-CRAFTER-SIGNAL` レッドストーンの信号（#281）：組のどれかのクラフターに信号が入った瞬間（入っていない状態から入った状態に変わったとき）、材料のあるクラフターが1台でもあれば、材料のないクラフターを空きとして組み立てを始める（`MechanicalCrafterBlockEntity.tick` の `wasPoweredBefore`、`checkCompletedRecipe(true)`、`RecipeGridHandler.getAllCraftersOfChainIf` の `poweredStart`）。信号はブロック状態にも生データにも保存されない（`wasPoweredBefore` は保存せず、読み込んだときは入っているとみなすので、読み込んだ時点の信号では始めない）。計算では信号は入らないとし、材料の届かないクラフターがある組は組み立てず、そのことを仮定に載せる。0.5.1（Fabric）は組の中に信号の入ったクラフターがあるかを調べ直し、6.0 は `poweredStart` だけを見るが、始めるのは信号の入ったクラフター自身からなので結果は同じ。
- 動き（`TP-MOTION-CRAFTER`）：
  - 材料は、矢印に沿って次のクラフターへまっすぐ移る。1台ごとに、組み立てと渡す段階の合計（1 + ⌊1000 / s⌋ + 1 tick）かかる。前のクラフターから受け取った材料も、自分の材料と一緒に次へ渡す。最後の1台に着いた材料は消える。
  - できた物は、最後の1台で作る段階（1 + ⌊2000 / s⌋ + 1 tick）だけその場にとどまり、矢印の先へ移る（入れ物なら時間 0、放り出すなら `TP-MOTION-THROWN`）。
  - 入力をつないだクラフターへ配る動き（`ConnectedInputHandler`）は、ゲームでも見えないので描かない。
- 出典：`kinetics/crafter/MechanicalCrafterBlockEntity.java`（`Phase`、`getCountDownSpeed`、`tryInsert`、`eject`）、`RecipeGridHandler.java`、`ConnectedInputHandler.java`、`MechanicalCraftingRecipe.java`、`MechanicalCraftingInput.java`

#### この版で扱わないもの

- チェーンコンベア・パッケージャー・フロッグポート（Create 6.0 だけにある）。
- 動く仕掛け（Contraption）と、ポータブルストレージインターフェース。
- イジェクターの飛ぶ道の途中のブロックとの当たり、扇風機の風の正確な形（ブロックの形による短い風）。

## 律速（#168）

物の入口を置いたとき、「入る数 → 各機械の処理量 → 出る数」を並べ、一番遅い所（律速）に印を付ける。物の通り道（上の節）でたどった結果を使う。

### 決め方

- `TP-BOTTLENECK-USAGE` 機械ごとの使用率 = 届く数 ÷ 処理できる数（どちらも 個/分）。処理できる数は「機械の処理時間」の1分あたりの数で、物の通り道で使ったレシピで計算する。
- `TP-BOTTLENECK-CHOOSE` 使用率が一番高い機械を律速とする。同じなら、先にたどった方（物の入口に近い方）。
- `TP-BOTTLENECK-IO` 入る数は、たどった物の入口の数の合計。出る数は、溜まる所（先がない入れ物）に届く数の合計。物の種類は分けずに足す。
- `TP-BOTTLENECK-HEADROOM` 律速の使用率が 100% 以下なら、入る数を「入る数 ÷ 使用率」まで増やせる（どの機械も、届く数は入る数に比例するため）。
- `TP-BOTTLENECK-OVER` 100% を超えたら、律速の機械は追いつかない（計算の問題「処理が追いつかない」も出る）。そのとき下流の機械に届く数は、上流で処理できた分だけになる。2つ以上の機械が追いつかないときは、入る数を減らしたときの律速が変わることがあるので、増やせる数・減らす数は出さない。
- `TP-BOTTLENECK-MACHINES` 処理できる数が決まるのは、レシピで処理した機械（石臼・粉砕ホイール・ソー・ミキサー・プレス）と、液体を入れる・抜く機械（スパウト `TP-SPOUT-RATE`・アイテムドレイン `TP-ITEM-DRAIN-RATE`。#305）だけ。ベルト・機械アーム・ファンネルも、まとまりの大きさ（`TP-LUMP`）が分かれば、運べる数を決めて律速に入れる。分からなければ入れない。
- `TP-BOTTLENECK-NO-PACK` Modpack がなく、レシピが分からない機械は、プローブの「処理時間」と同じく Create の初期値の処理時間（「どのレシピか」の 5）で処理できる数を出し、律速に入れる。出どころは仮定になる。機械でできる物は分からないので出る数に入らず、まとめの行にそう書く。
- `TP-BOTTLENECK-NONE` 処理する機械が1つもなければ、律速は出さず、入る数と出る数だけを出す。

### 出すもの

- `TP-BOTTLENECK-OUTPUT` 計算結果のまとめの「生産ライン」の行。入る数・律速の機械と使用率・出る数・増やせる数。行を押すと律速の機械へ移る。
- `TP-BOTTLENECK-OUTPUT` 律速の機械のプローブに「律速」の値（使用率）。
- 出どころは、物の通り道でたどった値（届く物・レシピ・溜まる物）の一番弱いもの。

### 例（テスト）

小麦（石臼のレシピの処理時間 150。できる物は小麦粉 1 + 2 × 0.25 = 1.5 個と種 0.25 個）を、石臼に 1 個/秒（60 個/分）入れ、できる物はデポに溜まる。

| 石臼の回転数 | 処理できる数 | 使用率 | 出る数 | まとめの行 |
| --- | --- | --- | --- | --- |
| 256 RPM | ⌈150 / 16⌉ + 1 = 11 tick で1個。109 個/分 | 55% | 60 × 1.75 = 105 個/分 | 入る 60 個/分 → 律速 石臼 109 個/分のうち 60 個/分（55%） → 出る 105 個/分。入る数は 109 個/分まで増やせる |
| 16 RPM | 151 tick で1個。7.95 個/分 | 755% | 7.95 × 1.75 = 14 個/分 | 入る 60 個/分 → 律速 石臼 7.95 個/分のうち 60 個/分（755%、追いつかない） → 出る 14 個/分 |

## 例（テスト）

回転数は設定ファイルなしの初期値で、すべて 64 RPM のとき。

| ブロック | 計算 | 結果 |
| --- | --- | --- |
| ベルト | 64 / 24 | 2.67 ブロック/秒。1個ずつなら 2.67 個/秒、64 個ずつなら 171 個/秒 |
| 機械アーム | N = ⌈1024 / 64⌉ = 16。3N + 8 + 平均 4.7 tick | 1往復 平均 3.04 秒。1個ずつなら 0.33 個/秒 |
| 安山岩のファンネル | 1 個 / 9 tick | 2.22 個/秒 |
| プレス | ⌊1 + 59 × 0.125⌋ = 8、120 / 8 × 2 + 2 | 32 tick（1.6 秒）で1個。38 個/分 |
| ミキサー（処理時間なし） | ⌊log2(8)⌋ × 15 + 1 = 46、+ 40 | 86 tick（4.3 秒）で1回。14 回/分 |
| 石臼（処理時間 100） | 100 / 4 + 1 | 26 tick（1.3 秒）で1個。46 個/分 |
| 粉砕ホイール（処理時間 100、1個） | 20 ずつ5回で 0、次の tick に外へ | 6 tick で1個 |
| ソー（処理時間 50、1個） | 2.67 ずつ 50→5 未満に17 tick、20→0 に8 tick | 25 tick で1個 |
| デプロイヤー | v = 128。1000/128 → 8、8、500/128 → 4 | 20 tick（1 秒）で1回 |

## バージョンの違い

Create 6.0（1.21.1）のソースと比べた（2026-10-27）。上の規則は Create Fabric 0.5.1 のもので、計算もこちらに合わせる。

| 項目 | Create Fabric 0.5.1（1.18.2） | Create 6.0（1.21.1） |
| --- | --- | --- |
| ミキサーの混ぜる時間 | 上限 512 tick | 上限なし |
| 粉砕ホイールの log2(個数) | 切り捨て（3 個なら 1） | 小数のまま（3 個なら 1.585）。1 個と 64 個では同じ |
| 機械アームの1回の数 | 入れ物全体から最大 64 個 | 1つの枠から最大 64 個、置く先が受け取れる数まで |
| レシピのフォルダ | `recipes/` | `recipe/` |
| 処理時間の項目 | `processingTime` | `processing_time` |
| 液体の材料 | `{ fluid / fluidTag, amount }` | `{ type, tag, amount }` |
| いずれかの材料 | 配列 | 配列か `{ type: "neoforge:compound", ingredients }` |
| 機械アームの点のベルト（`TP-ARM-POINT`） | 0.5.1-g まで、縦・横向きのベルトも点になる | 縦・横向きのベルトは点にならない |
| 機械アームが入れ物から取る物（`TP-ARM-FIRST-ITEM`） | 最初の種類の物だけ（Fabric。Forge は枠を順に見る） | 置く先が受け取る物を、枠を順に探す |
| コンポスター（`TP-BLOCK-COMPOSTER`） | 入れ物（Fabric API。Forge は入れ物にしない）。機械アームは骨粉を取り出せない。`level` 0 でも確率どおり（`TP-COMPOSTER-CHANCE`） | ファンネル・シュート・ホッパーは調べていない（同じとして扱う）。機械アームは下の面から骨粉を取り出せる。`level` 0 では必ず上がる |
| 中の物のないリストフィルター（`TP-FILTER`。1.20.1 は `tag`、1.21.1 は `components`） | `create:filter` そのものだけを通す | 通さない一覧なら何でも通し、ほかは何も通さない |
| リストフィルターの NBT を比べる設定（`TP-FILTER`） | Fabric は 0.5.1-f まで、いつも無視する | 設定に従う（物の NBT が分からなければ通すとして仮定に載せる。#328） |
| レシピのできる物の NBT（`TP-FILTER-ATTRIBUTE`） | Create のレシピの `nbt` | `components`（Create・本体のレシピ） |
| 属性のない属性フィルター（`TP-FILTER-ATTRIBUTE`） | `create:attribute_filter` そのものだけを通す | `components` があれば、どれか1つなら何も通さず、ほかは何でも通す |
| 属性フィルターの `added_by`（`TP-FILTER-ATTRIBUTE`） | 物の ID の namespace | `getCreatorModId`（本体のエンチャントの本・ポーション・効能付きの矢は中身の Mod） |
| 属性フィルターのエンチャントの最大のレベル（`TP-FILTER-ATTRIBUTE`） | 本体の 1.18.2 の表。Mod のエンチャントは決まらない | Modpack のエンチャントのファイル、なければ本体の 1.21.1 の表 |
| 属性フィルターの液体の入れ物（`TP-FILTER-ATTRIBUTE`） | `has_fluid` は何にも合わない。`FLUID_CONTAINER` は決まらない | 本体と Create のバケツ・牛乳のバケツ。ほかの本体・Create の物は入れ物でない |
| 属性フィルターの燃料・堆肥（`TP-FILTER-ATTRIBUTE`） | 本体の表とタグ | Modpack の NeoForge の data map も当てはめる |
| デプロイヤーの紙やすり（`TP-DEPLOYER-RECIPE`） | 磨くレシピがなければ、ほかのレシピを探さない | 磨くレシピがなければ、ほかのレシピを探す |
| クラフターの中の材料（`TP-CRAFTER-TAKE`） | 真下のホッパー・シュートなどが取り出す | 取り出せない |
| デプロイヤーと、扇風機の焼く・燻すの `_manual_only` のレシピ（`TP-RECIPE-MANUAL-ONLY`） | 0.5.1-f まで使う。溶鉱炉のレシピは 0.5.1-i でも使う | 使わない |
| ベイスンの出口の先のベイスン・ソーのフィルター（`TP-BASIN-SPOUT-FILTER`） | 0.5.1-g まで、合わない物を出さない | 照らさない |
| 組み立て工程の繰り返しの初期値（`TP-SEQ-READ`） | 5 | 1.20.1 は 5、1.21.1 は 1 |
| 組み立て工程の途中の物の JSON（`TP-SEQ-READ`） | `transitionalItem`、できる物は `{ item, chance }` | `transitional_item`、できる物は `{ id, chance }` |
| 醸造の組み合わせ（`TP-BREWING-MIX`） | Minecraft 1.18.2 の `PotionBrewing.bootStrap` | Minecraft 1.21.1 の `PotionBrewing.addVanillaMixes`（そよ風・浸食などが増える） |
| 薬の液体の生データ（`TP-BREWING-FLUID`） | 液体の NBT の `Potion`・`Bottle` | `components` の `minecraft:potion_contents`・`create:potion_fluid_bottle_type` |
| ゲームがレシピを探す順（`TP-RECIPE-ORDER`） | Minecraft 1.18.2。KubeJS があれば種類ごとの表（その種類の数で決まる） | Minecraft 1.21.1。KubeJS があっても、すべてのレシピの表 |
| ベイスンの同じ材料の数のレシピの順（`TP-BASIN-ORDER`） | `getRecipes()` の `HashSet`（決まらない） | `RecipeTrie`（決まらない。材料の組が同じならレシピの表の順。`TP-RECIPE-VARIES`） |
| 組み立て工程の段に書いたスクリプトのレシピ（`TP-KJS-SEQ`） | kubejs-create の版（1802・1902・2001）に合わせる（#340） | 1.21.1 の kubejs-create に合わせる |
| スクリプトのレシピの処理時間の初期値（`TP-KJS-PROCESSING-TIME`） | 1.18.2 は 100。1.19.2・1.20.1 は粉砕・ソー・石臼は 100、ほかは 0 | 粉砕・ソー・石臼は 100、ほかは 0 |
| 石臼の、できた物の枠がいっぱいのとき（`TP-JAM-BYPRODUCT`） | 止まる | 1.21.1 は止まらず、入らない物が消える（1.20.1 は、枠の上限が 64 なので止まるとした） |
| Create が起動のときに作るレシピ（`TP-RECIPE-RUNTIME`） | ない | 木を切る、コンクリートパウダーを洗う |
| スクリプトの置き換えと、作業台のレシピと同じに動くほかの Mod の種類（`TP-KJS-REPLACE`） | KubeJS 1802 は、形のあるレシピの材料のほかを替える。1902・2001 は何も替えない | 何も替えない |
| データパックを足す Mod（`TP-RECIPE-DATAPACKS`） | OpenLoader 12.0.1（Fabric）の `config/openloader/data/` を読む（Forge 1.20.1 の 19.0.5 も同じ） | OpenLoader 21.1.5 の `datapacks/` と `config/openloader/packs/` を読む |
| kubejs/data/ とデータパックの順（`TP-RECIPE-DATAPACKS`） | kubejs/data/ がいちばん上 | 最後の zip のパックのすぐ上 |
| 量を書かない液体（`TP-KJS-FLUIDS`） | Forge は 1000、Fabric は 81000（1.19.2・1.20.1 も同じ） | 1000 |
| Mod の醸造の組み合わせ（`TP-BREWING-MODDED`） | porting_lib の `BrewingRecipeRegistry` | NeoForge の `BrewingRecipe` |

ベルト・ファンネル・シュート・プレス・石臼・ソー・デプロイヤーの規則と、`defaultExtractionTimer`・`bulkPressing` の初期値は同じ。

`TP-VERSION` 設計図の版は、DataVersion で決める。1.20.1（3465）より前と、DataVersion のない設計図は 0.5.1、1.20.1 以降は 6.0 とみなす（1.20.1 には 0.5.1 と 6.0 の両方があるが、新しい 6.0 とする）。Forge と Fabric は見分けない（0.5.1 は Create Astral の Fabric の規則を使う）。0.5.1 の中の違いは、Modpack の Create の版の文字（`0.5.1-i` の `i`）で見分ける（`createRulesOf`）。Modpack がなければ 0.5.1-f とみなす。Fabric の `730774c`（0.5.1-f）と `80ecefb`（0.5.1-i）のソースを比べ、変わった文字は変更の履歴で決めた。

| 決まり | 新しくなった版 |
| --- | --- |
| 大釜（`TP-SPOUT-FLUID`・`TP-PUMP-OPEN-END`） | 0.5.1-g |
| リストフィルターの「NBT も比べる」（`TP-FILTER`・`TP-SMART-FLUID-PIPE`） | 0.5.1-g |
| デプロイヤーと扇風機の `_manual_only` のレシピ（`TP-RECIPE-MANUAL-ONLY`） | 0.5.1-g（溶鉱炉のレシピだけは 6.0） |
| 機械アームの点のベルトの向き（`TP-ARM-POINT`） | 0.5.1-h |
| ベイスンの出口の先のフィルター（`TP-BASIN-SPOUT-FILTER`） | 0.5.1-h |

## この版で扱わないもの

- 物の入口を置かないときの、設計図全体の流れ。
- 運ぶブロック（ベルト・機械アーム・ファンネル）の輸送量で決まる律速（上の「律速（#168）」）。
- シュートの扇風機の風と、扇風機の風が物を押し流す動き。規則は「物の動き（#233）」の「扇風機」に書いた。扇風機の処理は #235 で計算に入れた。
- チェーンコンベアとパッケージ（Create 6.0 だけにある）。
- 液体の出どころが尽きること。行き先のうち、使う量の決まらないもの（ポータブル液体インターフェース・ほかの Mod のブロック・ホースプーリー。受け取り続けるとする。`TP-PUMP-SHARE` の c の 7・8）。
- 暑い次元（ネザー）で、開いた口の水が消え続けること（暑い次元でないとする。`TP-PUMP-OPEN-SINK`）。
- Mod が足したコンクリートパウダーを洗うレシピ（`TP-RECIPE-RUNTIME`）。
- 選んでいないワールドのデータパックと、OpenLoader（1.21.1 と、Forge の 1.20.1、Fabric の 1.18.2 のもの）のほかのデータパックを足す Mod のレシピ（`TP-RECIPE-DATAPACKS`）。
- KubeJS のスクリプトのうち、上の「KubeJS のスクリプトのレシピ」の表にない呼び出しで作るレシピ（`forEachRecipe` でほかの種類から作るもの、Java のクラスを使うものなど）。
- 動く仕掛け（Contraption）のドリルやハーベスター。

## ゲームで確かめる手順

1. 平らなワールドで、クリエイティブのモーターを 64 RPM にする。
2. ベルト 10 ブロックに、ファンネルから丸石を流す。10 ブロックを進む時間を計る（3.75 秒のはず）。
3. 石臼に小麦を 64 個入れ、全部が粉になるまでの時間を計る（Create の小麦のレシピは処理時間 150 なので、1個 ⌈150 / 4⌉ + 1 = 39 tick、64 個で約 122 秒）。
4. プレスの下のデポに鉄インゴットを 64 個置き、全部が板になるまでの時間を計る（約 96 秒）。
5. 受け取るブロック（#280）：64 RPM のベルトの端に、チェスト・ホッパー・デポ・上向きのファンネル（下にチェスト）をそれぞれ置き、丸石を流す。デポ・ホッパー・上向きのファンネルに入り、チェストの前では止まるか放り出されること。ベルトの方を向いた水平のファンネル（後ろにチェスト）には入らないこと。
6. イジェクターの投げる先をチェストとホッパーにして、ホッパーにだけ入ること。チェストの横に取り出すファンネル（水平）を付け、真下をチェストにすると1個出したところで止まり、ホッパーにすると出し続けること。
7. 真鍮のトンネルの横にチェストを置き、そちらへは分けないこと。ブレイズバーナーの上に入れるファンネルを付けても燃料が入らないこと。
8. 物が止まる所（#282）。それぞれ、64 RPM のベルトに丸石（スパウト・ドレインはガラス瓶・水入りバケツ）を流し、物が止まり、後ろの物も止まることを見る。条件を満たすと流れることも見る。
   - 進む向きの逆を向いたベルトのファンネルに、レッドストーンの信号を入れる／フィルターに合わない物を流す／後ろの入れ物を壊す（`TP-JAM-BELT-FUNNEL`）。横を向いたファンネルなら、同じ条件で物が通り過ぎること。
   - 手が空のデプロイヤーを、ベルトの2段上に下向きに置く（`TP-JAM-DEPLOYER`）。手に物を持たせると通ること、叩く設定なら空でも通ること。
   - タンクが空で、管のないスパウトの下に、ガラス瓶を流す（`TP-JAM-SPOUT`）。
   - 管のないアイテムドレインに、水入りバケツを 2 個以上流す（1500 mB で満杯。2 個目で止まる）（`TP-JAM-DRAIN`）。
   - フィルターに合うレシピのないソー（フィルターに石を入れて、原木を流す）に原木を入れ、切られずに出てくること。フィルターなしで、レシピが2つある物（Create の板材など）が交互にできること（`TP-SAW-FILTER`）。
   - 初期値の設定で、ソーに原木を 64 個まとめて入れても、1個ずつ切ること（`TP-SAW-BULK`）。
   - 上に `pulling` のベルトのファンネル、2段上にプレスのあるデポに鉄インゴットを置き、押されずにファンネルに入ること（`TP-DEPOT-FUNNEL-FIRST`）。
   - 切るレシピのない物（丸石など）をソーに流し、出てくるまでの間が、64 RPM で 10 tick（10 → 5 未満に 2 tick、20 → 0 に 8 tick）であること（`TP-SAW-PASS`）。
9. 機械が使うレシピの種類（#283）。Create Astral で、次を見る。
   - ソーに石（`minecraft:stone`）を流し、石切台のレシピ（石のハーフブロック・階段・石レンガなど）が順にできること（`TP-SAW-STONECUTTING`）。
   - ベイスンの上のプレスに鉄塊を 9 個入れ、鉄インゴットが1個できること。ミキサーに形のない作業台のレシピの材料（`minecraft:mossy_cobblestone` の丸石とツタなど）を入れ、混ぜてできること（`TP-BASIN-CRAFTING`）。
   - Create Astral の `_manual_only` の作業台のレシピ（`createastral:washing_obsidian_manual_only` のマグマブロックと水入りバケツなど）の材料をミキサーに入れても、混ぜないこと（`TP-RECIPE-MANUAL-ONLY`）。
   - ミキサーで、材料が多いレシピと少ないレシピの両方に合う物を入れたとき、材料の多いレシピを使うこと（`TP-BASIN-ORDER`）。
   - 液体だけができるミキサーのレシピ（Create Astral のもの）で、液体がベイスンの出口のタンクに入ること（`TP-BASIN-FLUID-RESULT`）。
   - ベルトとその2段上のプレスの間に、松明・レッドストーンの粉・ボタンを置いても押すこと。石を置くと押さないこと（`TP-NO-COLLISION`）。
10. 機械が処理を始める条件（#283）は、試験台 `start-1-crushing-direction`（粉砕ホイールの回る向き）・`start-2-basin-heat`（ベイスンの熱・液体の材料・フィルター）・`start-3-fan-burner`（燃料のないブレイズバーナーを通る風）の手順で、満たさない組み方では処理しないことを見る。
11. つながりや形が壊れているブロック（#285）。アプリで作った設計図をゲームで置き、次を見る。
   - 機械アーム（`TP-ARM-POINT`）：アプリの生データで、取る点をチェストに、置く点をデポにしたアーム。ゲームでアームの点を見て（アームを持って選ぶと点が光る）、チェストが点にならず、物を運ばないこと。種類（`Type`）を消した点も使われないこと。
   - 機械アームの選び方（`TP-ARM-SELECT`）：置く点を2つにし、選び方を「最初を優先」にしたとき、最初の点にだけ置くこと。
   - トンネル（`TP-TUNNEL-CASING`）：`casing=false` のベルトの上にトンネルを置いた設計図。ベルトの区間を1つ壊して置き直したとき、トンネルが外れて落ちること。落ちる前に物が分けられるかも見る。
12. Fabric 0.5.1 との違い（#280。Create Astral で）。
   - 縦向きのベルトを機械アームの取る点・置く点にでき、物を取り・置けること（`TP-ARM-POINT`）。縦向きのベルトの上に落とした物は拾わないこと（`TP-RECEIVE-DROP`）。
   - 石臼で小麦を挽き（小麦粉と種ができる）、取る点をその石臼、置く点を小麦粉だけのフィルターの付いた真鍮のファンネル（後ろにチェスト）にしたアームが、石臼の先の枠に種があるとき何も運ばなくなること（`TP-ARM-FIRST-ITEM`）。
   - コンポスターの上に入れるファンネル（下向き）・ホッパーを付けると種が入り、横に付けたファンネルからは入らないこと。機械アームでも入ること（`TP-BLOCK-COMPOSTER`）。機械アームでリスポーンアンカーにグロウストーンを入れられること（`TP-BLOCK-RESPAWN-ANCHOR`）。
   - 後ろが石のベルトのファンネル（進む向きの逆を向く）の前で物が止まること（`TP-JAM-BELT-FUNNEL`）。
   - 2×1 につないだ金庫の片方に入れた物を、もう片方に付けた取り出すファンネルから出せること（`TP-BLOCK-VAULT`）。チェストの真下のシュートが、チェストの物を下へ流すこと（`TP-CHUTE-PULL`）。
   - 中の物のない、通さない一覧のリストフィルターを付けた真鍮のファンネルが、何も通さないこと（`TP-FILTER`）。
13. 結果がずれたら、ずれた量をこの書類の「未確認事項」に書く。

## 未確認事項

- 詰まった石臼から、機械アームで取り出す物の数（`TP-JAM-BYPRODUCT`）。ゲームで比べたのは、ファンネルで取り出すときだけ。
- ふさがれたホッパーが物を拾わなくなった Minecraft の版（`TP-HOPPER-COVERED`）。1.18.2 と 1.21.1 の間。1.20.1 では、どちらか分からない。
- 「ちょうど N 個」のフィルターを使うスマートシュート。計算は、N 個そろわなくても取り出すとしている。
- シュートに1個ずつ続けて入れたときの上限（7 tick に1個の見込み）。計算は、シュートでは物の流れを抑えない。
- デポに届く物のまとまりの数。計算しないので、`TP-EXACT-AMOUNT` で N 個を持てるデポは、N 個で届くとして仮定に載せる。
- ソーがベルトの上の物を処理するときの時間（ベルトの処理は別の経路）。
- 作り物の KubeJS で集めたレシピが、ゲームの中のレシピ（JEI などで見えるもの）と同じになるか（Create Astral で数を比べる）。
- イジェクターが投げてから次に受け取れるまでの、ふたの動きの tick 数（約 4 tick とした。ゲームで計る）。
- メカニカルクラフターの組み立てを始める時間。Create 6.0 の 1 を使う（0.5.1 の 500 と max(100, s + 1) のどちらになるかは、クラフターの並び方による）。
- 粉砕ホイールの回転数の符号と中心の向き（`TP-CRUSHING-FACING`）。ソースの式どおりかをゲームで見る（試験台 `start-1-crushing-direction`）。
- 材料の並び（`TP-RECIPE-INGREDIENT-LIST`）を持たないレシピ（読み込みの結果を保存した古いもの）は、液体の材料が2つ以上でも、どれか1つに合う液体が届けば満たすとしている。Modpack を読み直せば並びを持つ。
- 扇風機の風の中の物の速さ（式は読んだが、物の摩擦との組み合わせで実際の速さが変わる。ゲームで計る）。
- 機械アームの点・選び方・トンネルの規則（#285）が、ゲームと同じか。Create Fabric 0.5.1-f（`730774c`）のソースとは照合した（縦・横向きのベルトの点だけが違う。`TP-ARM-POINT`）。
- 物が止まる所（#282）の規則のうち、ベルトのファンネル（`TP-JAM-BELT-FUNNEL`）とデポ（`TP-DEPOT-FUNNEL-FIRST`）は、Create Fabric 0.5.1-f のソースでも同じことを確かめた。ほかはまだ照合していない。
- 受け取るブロックの規則（`TP-RECEIVE-*`・`TP-BRASS-TUNNEL-EXIT`）は、Create Fabric 0.5.1-f のソースとも照合した（#280）。ゲームで確かめたのは `TP-RECEIVE-BELT`・`TP-RECEIVE-LAUNCH`・`TP-RECEIVE-DROP`・`TP-BRASS-TUNNEL-EXIT`（docs/create-verification.md「画面なしのサーバーで比べる」）。
- 焚き火・ジュークボックスに機械アームが入れる物は、まだ計算しない。
- kubejs-create の 1902.2 より前（KubeJS 1902.5 の書き方）と、2101.3.1 のほかの版、KubeJS 2101.7.2 のほかの版は見ていない。版の頭の4桁が同じなら同じ決まりとした（`TP-KJS-CREATE-VERSION`）。KubeJS 6 は 1902.6.2・2001.6.5 のソースだけを見た。ほかの 1902.6・2001.6 の版も同じとした。
- 値の関数（`TP-KJS-SETTERS`）のうち、Create でないレシピの関数（料理の `.xp(…)`・作業台の値など）は再現しない。KubeJS 6・2101 の `.keepHeldItem(…)` に引数を書いたとき（KubeJS 6 は Java の引数のない関数だけ、2101 はスキーマの `set` の関数）は確かめていない（減らさないとした）。KubeJS 6 で大文字を含む熱の値（`'HEATED'`）を、Create 0.5.1（1.19.2・1.20.1）が読めるかは、そのソースが手元にないので確かめていない（熱があるとした）。2101 で熱の値に `null`・空の文字・真偽などを書いたときに、書き出しのエラーでそのレシピがどうなるかは確かめていない（熱なしとして数える。`TP-KJS-SETTERS`）。
- 確率が 0 以下・`NaN` のときの Create の書き出し（`POSITIVE_FLOAT`）は確かめていない（出ないものとする。`TP-KJS-ITEMS`）。`Item.of(物, 個数)` に文字の個数や 0 以下の個数を書いたときも確かめていない。
- ほかの Mod が足す条件の項目（`RecipeFilterParseEvent` など）は分からない（`TP-KJS-FILTERS`）。
- Java の正規表現のうち、JavaScript に直せない書き方（`TP-KJS-FILTERS` の正規表現）は、何も消さずに仮定に載せる。ゲームでは Java が読めずにエラーになるものもある。
- ゲームがレシピを探す順（`TP-RECIPE-ORDER`）のうち、1.18.2 の KubeJS があるときの、表の同じ入れ物に入るレシピどうしの順（読まない種類も入るすべてのレシピの表の並びで決まる。起動ごとには変わらない）と、スクリプトが ID を決めずに足したレシピの順。
- 1.21.1・1.20.1・1.18.2 のほかの OpenLoader の版と、ほかの Minecraft の版・Forge の 1.18.2 の OpenLoader は調べていない（`TP-RECIPE-DATAPACKS`）。
- 量を書かない液体の量（`TP-KJS-FLUIDS`）は、Architectury のブランチの先（4.12・6.6・9.2）のソースで見た。KubeJS 1902.6.2・2001.6.5 が使う Architectury 6.5.82・9.1.12 そのものは見ていない（どのブランチの先も、ローダーごとに決まった数を返すだけなので、同じとした）。1.18.2 の Forge の KubeJS の jar は見ていない（共通のコードは Fabric の jar と同じとした）。
- タグの `getObjectIds()`（`TP-KJS-TAGS`）で、namespace はあるが Modpack から登録にあるか分からない ID（翻訳もアイテムのモデルもない物、本体の jar を読めていないときの本体の ID など）は残している。KubeJS の startup のスクリプトで登録したアイテム・液体は読んでいない。本体の液体の5つは 1.18.2 の本体の jar で確かめ、ほかの版も同じとした。

## 参照したソース

上の各節の「出典」。Fabricators-of-Create/create の commit `80ecefb`（物の通り道の照合は `730774c`）と、Creators-of-Create/Create の commit `7ff2760`。パスはどちらも同じ。Fabric API の `ComposterWrapper`（`fabric-transfer-api-v1` 1.6.4。`TopStorage`・`BottomStorage`・`get`・`onFinalCommit`）。堆肥にできる物と確率（`TP-COMPOSTER-CHANCE`）は、Minecraft 1.21.1（6.0）の `ComposterBlock.bootStrap`（101 個。Mojang の対応表で名前を読んだ）と、1.18.2（0.5.1）の同じ処理（91 個。`Items`・`Blocks` の登録の名前で読んだ）。1.18.2 にないのは、1.19 からの物（マングローブの葉・苗・根）と 1.20 からの物（サクラの葉・苗木、ピンクの花びら、トーチフラワーとその種、ピッチャープラントとその莢）だけで、確率は同じ。`short_grass`（1.20.3 から）は、それより前は `grass`。表には両方を書く。金庫の組（`TP-VAULT-SAVED`・`TP-VAULT-FORM`）は、Create Fabric 0.5.1-f（`730774c`）と Create 6.0（`7ff2760`）の `ItemVaultBlockEntity`・`ConnectivityHandler`（同じ規則）。レシピ（「レシピ」の節。#283）は、Create Astral の jar と同じ Create Fabric 0.5.1-f（commit `730774c`、`mod_version = 0.5.1-f`）でも確かめた。ゲームがレシピを探す順（`TP-RECIPE-ORDER`。#324）は、Minecraft 1.18.2・1.21.1 の `RecipeManager`・`SimpleJsonResourceReloadListener`・`ResourceLocation`、KubeJS 1802・2101、NeoForge 21.1 のクラスファイル（利用者の PC の jar）。ベイスンの探し方（`TP-BASIN-ORDER`）は Create Fabric 0.5.1-f（`730774c`）の `BasinOperatingBlockEntity`・`RecipeFinder` と Create 6.0（`7ff2760`）の `RecipeTrie`。1.18 の KubeJS の組み立て工程（`TP-KJS-SEQ`）は kubejs-create 1802.2.4 と KubeJS 1802.5.5 のクラスファイル。醸造の組み合わせの順（`TP-BREWING-MIX`）は Create Fabric 0.5.1-f と Create 6.0 の `PotionMixingRecipes`。データパック（`TP-RECIPE-DATAPACKS`。#334）は、Minecraft 1.18.2・1.21.1、NeoForge 21.1、OpenLoader 21.1.5、KubeJS 1802・2101 のクラスファイル。量を書かない液体（`TP-KJS-FLUIDS`）は、KubeJS 1802・2101 と architectury 4.12（Fabric）のクラスファイル、[architectury/architectury-api](https://github.com/architectury/architectury-api) のソース（1.18.2 のブランチ 4.12 は `f1817cc`、1.19.2 の 6.6 は `cd74016`、1.20 の 9.2 は `22caa28`。GNU LGPLv3）の `FluidStackHooksImpl`（Forge・Fabric。#342）。KubeJS 1802・2101 の本体の決まり（`TP-KJS-FILTERS`・`TP-KJS-REPLACE`・`TP-KJS-FOR-EACH`・`TP-KJS-RECIPE-CALLS`・`TP-KJS-PROCESSING-TIME`・`TP-KJS-TIME`・`TP-KJS-SETTERS`・`TP-KJS-TAGS`。#342）は、KubeJS 1802.5.5-build.569（Fabric）の `RecipeEventJS`・`RecipeFunction`・`RecipeJS`・`filter/RecipeFilter`・`IngredientJS`・`MapJS`・`UtilsJS`・`BuiltinKubeJSPlugin`・`TagEventJS$TagWrapper` と kubejs-create 1802.2.4 の `ProcessingRecipeJS`・`SequencedAssemblyRecipeJS`、KubeJS 2101.7.2-build.381 の `RecipesKubeEvent`・`RecipeTypeFunction`・`KubeRecipe`・`schema/RecipeSchema`・`KubeRecipeFactory`・`filter/RecipeFilter`・`match/ReplacementMatch`・`ReplacementMatchInfo`・`component/IngredientComponent`・`RecipeComponent`・`TimeComponent`・`core/IngredientKJS`・`ItemStackKJS`・`util/TickDuration`・`TimeJS`・`tag/TagWrapper`・`TagKubeEvent` のクラスファイルと、kube-mods/KubeJS-Create の main（`b1f7084`）の `ProcessingOutputRecipeComponent`・`recipe_schema/`。KubeJS 6 の時間の文字と値の関数は、1902.6.2・2001.6.5 のソースの `TimeComponent`・`UtilsJS.getTemporalAmount`・`RecipeFunction`・`RecipeComponentValueFunction`。kubejs-create の版ごとの決まり（`TP-KJS-CREATE-VERSION`・`TP-KJS-SEQ`・`TP-KJS-PROCESSING-TIME`・`TP-KJS-ITEMS`。#338）は、kube-mods/KubeJS-Create のソース（1902 の Forge `b27fe85`・Fabric `6d28e04`、2001 の Forge `cd2962d`。GNU LGPLv3。main `b1f7084`。MIT License）の `ProcessingRecipeSchema`・`SequencedAssemblyRecipeSchema`・`KubeJSCreatePlugin`・`recipe_schema/`・`KubeCreateOutput` と、KubeJS 2101.7.2-build.381 のクラスファイル（利用者の PC の jar）。1.19.2・1.20.1 の KubeJS 6 の決まり（`TP-KJS-SEQ`・`TP-KJS-PROCESSING-TIME`・`TP-KJS-ITEMS`・`TP-RECIPE-INGREDIENT-LIST`・`TP-KJS-FILTERS`・`TP-KJS-REPLACE`・`TP-KJS-FOR-EACH`・`TP-KJS-IDS`・`TP-KJS-TAGS`・`TP-KJS-FLUIDS`。#340）は、kube-mods/KubeJS のソース（1902.6.2 は `9e04493`、2001.6.5 は `ba14254`。GNU LGPLv3）の `recipe/`（`RecipeSchema`・`RecipeKey`・`RecipeConstructor`・`RecipeJS`・`RecipeTypeFunction`・`RecipesEventJS`・`ErroredRecipeJS`・`component/`・`filter/RecipeFilter`・`SingleItemMatch`・`IngredientMatch`・`ReplacementMatch`）、`item/`（`InputItem`・`OutputItem`・`ItemStackJS`）、`fluid/`（`FluidStackJS`・`FluidWrapper`）、`server/tag/`（`TagEventJS`・`TagWrapper`）。#344 の条件の読み方・関数の条件・正規表現・値の関数・`getObjectIds` の登録（`TP-KJS-FILTERS`・`TP-KJS-SETTERS`・`TP-KJS-TAGS`・`TP-KJS-ITEMS`）は、KubeJS 1802.5.5 の `RecipeFilter`・`MapJS`・`ListJS`・`UtilsJS.parseRegex`・`TagWrapper`、KubeJS 2101.7.2 の `RecipeFilter.wrap`・`RecipeMatchContext`・`RegExpKJS`・`RegexIDFilter`・`ListJS`・`KubeRecipe`・`RecipeLikeKJS`・`TagKubeEvent`・`EnumComponent`、Rhino 1802.2.1-build.255（Fabric）の `NativeJavaObject.coerceTypeImpl`・`TypeWrappers`・`NativeRegExp.toString`、Rhino 2101.2.8-build.91 の `Context.optionalMapOf`・`isMapLike`・`NativeObject`・`NativeRegExp`・`CachedClassInfo`（どれも利用者の PC の jar のクラスファイル）、kubejs-create 1802.2.4 の `ProcessingRecipeJS`・`ItemApplicationRecipeJS`・`SequencedAssemblyRecipeJS`（jar のクラスファイル）、KubeJS 1902.6.2・2001.6.5 のソースの `RecipeFilter`・`MapJS`・`UtilsJS.regex`・`RecipeFunction`・`StringComponent`・`TagEventJS.gatherIdsFor`、kubejs-create 2001 の `ProcessingRecipeSchema`、main の `KubeJSCreatePlugin`・`ProcessingOutputMixin`・`KubeCreateOutput`・`ProcessingOutputRecipeComponent`・`CreateRecipeComponents`・`recipe_schema/`、Create 6.0（`7ff2760`）の `ProcessingOutput`・`HeatCondition`、Create Fabric 0.5.1-f の `HeatCondition.deserialize`、Minecraft 1.18.2 の `Fluids`。#346 の値の変換（`TP-KJS-FILTERS` の関数の条件・`customFilter`・配列の値、`TP-KJS-SETTERS` の 2101 の熱の値、`TP-KJS-ITEMS` の数の引数と `new CreateProcessingOutput`）は、[kube-mods/rhino](https://github.com/KubeJS-Mods/Rhino) のソース（1802 `ab355c7`・1902 `b0ab490`・2001 `afe5010`・main `c08084e`。MPL-2.0）の `NativeJavaObject.coerceTypeImpl`・`getConversionWeight`・`createInterfaceAdapter`・`InterfaceAdapter`・`VMBridge`・`NativeJavaMethod.findFunction`・`preferSignature`・`Context.jsToJava`・`internalJsToJava`・`getConversionWeight`・`internalConversionWeight`・`coerceToNumber`・`toInteger`・`util/wrap/TypeWrappers`・`type/EnumTypeInfo`・`NativeArray.toString`・`NativeObject`、Rhino 2101.2.8-build.91 の同じクラスファイル、KubeJS 1902.6.2・2001.6.5 のソースの `BuiltinKubeJSPlugin.registerTypeWrappers`・`RecipeFilter.of`・`RecipesEventJS.customFilter`・`ListJS`・`MapJS`・`UtilsJS.getMCID`・`parseRegex`・`ItemWrapper.of`・`NBTUtils.isTagCompound`（Rhino）、KubeJS 1802.5.5 の `RecipeFilter.of`・`RecipeEventJS.customFilter`・`MapJS.of`・`UtilsJS.wrap`・`getMCID`、KubeJS 2101.7.2 の `BuiltinKubeJSPlugin.registerTypeWrappers`・`TypeWrapperRegistry`・`KubeJSContext`・`RecipeFilter`・`ID`・`RecipeFunction`・`RecipeComponentValueFunction`・`RecipeComponent.wrap`・`EnumComponent`・`KubeRecipe.serialize`・`core/mixin/StringRepresentableMixin`・`ItemWrapper`（どれも利用者の PC の jar のクラスファイル）、kube-mods/KubeJS-Create の main の `KubeJSCreatePlugin`・`KubeCreateOutput`・`CreateRecipeComponents`・`recipe_schema/base/processing.json`、Create 6.0（`7ff2760`）の `ProcessingOutput`・`HeatCondition`。
