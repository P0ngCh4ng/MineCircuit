# Create Astral の Mod の対応の一覧

作成日: 2026-12-31 / Issue: #440

Create Astral（Minecraft 1.18.2、Fabric）に入っている Mod を、計算の要るものと要らないものに分けた。順番に対応する。「完了」の意味は [verification.md](verification.md)「完了の基準」。

- 対象は、利用者の PC の Create Astral の `mods/` にある jar（169 個の Mod。2026-12-31）。
- ブロックの数は、画面なしのサーバーで起動した Create Astral の登録の一覧から数えた。
- 「計算しない」は、名前とブロックの一覧を見て決めた。「ソースを読んで決めたもの」のほかは、ソースを読んでいない。間違いが見つかったら「これから」に移す。

## 対応したもの（32 個）

ここに足したら、`scripts/versionSupport/supported.json` にも足す（[version-support.md](version-support.md)「新しい Mod を足すとき」）。

| Mod | ID | 版 | 内容 |
| --- | --- | --- | --- |
| Create | `create` | 0.5.1-f-build.1415+mc1.18.2 | 回転・応力・物・液体・熱（完了。[verification.md](verification.md)） |
| Create: Copycats+ | `copycats` | 2.2.2+mc.1.18.2-fabric | [create-addons.md](create-addons.md)（完了） |
| Create Ender Transmission | `createendertransmission` | 2.0.6-1.18.2-fabric | [create-addons.md](create-addons.md)（完了） |
| Create: Estrogen | `estrogen` | 4.1.0+1.18.2-fabric | [create-addons.md](create-addons.md)（完了） |
| Create Big Cannons | `createbigcannons` | 5.5.1+mc.1.18.2-fabric | [create-addons.md](create-addons.md)（完了） |
| Create Crafts & Additions | `createaddition` | 20230704a | [create-addons.md](create-addons.md)・[createaddition-power.md](createaddition-power.md)（完了） |
| Custom Machinery | `custommachinery` | 0.8.9 | [custom-machinery.md](custom-machinery.md)（完了） |
| Custom Machinery Create | `custommachinerycreate` | 1.0.2 | [custom-machinery.md](custom-machinery.md)（完了） |
| Applied Energistics 2 | `ae2` | 11.7.6 | [ae2.md](ae2.md)（チャンネルと電力を実装済み。まだ完了ではない） |
| Tech Reborn | `techreborn` | 5.2.1 | [techreborn.md](techreborn.md)（電気と機械を実装済み。まだ完了ではない） |
| Gear Reborn | `gearreborn` | 1.18.2-0.1.14 | 同上。足すのはレシピ |
| Astral Generators | `astralgenerators` | 2.0.0-alpha5 | [astral-generators.md](astral-generators.md)（実装済み。まだ完了ではない） |
| Hephaestus | `tconstruct` | 1.18.2-3.5.2.312 | [hephaestus.md](hephaestus.md)（溶鉱炉・鋳造・合金を実装済み。まだ完了ではない） |
| Extractinator | `extractinator` | 2.0.1 | [extractinator.md](extractinator.md)（実装済み。まだ完了ではない） |
| Extended Drawers | `extended_drawers` | 1.3.7+mc.1.18.2 | [extended-drawers.md](extended-drawers.md)（実装済み。まだ完了ではない） |
| Reinforced Chests | `reinfchest` | 2.2.0+1.18 | [containers.md](containers.md)（実装済み。まだ完了ではない） |
| Packages | `packages` | 3.4 | [containers.md](containers.md)（実装済み。まだ完了ではない） |
| Project Table Refabricated | `projecttable` | 1.0.3 | [containers.md](containers.md)（実装済み。まだ完了ではない） |
| CobbleGen | `cobblegen` | 5.3.4-BETA | [cobblegen.md](cobblegen.md)（実装済み。まだ完了ではない） |
| Farmer's Delight | `farmersdelight` | 1.18.2-1.2.5 | [farmers-delight.md](farmers-delight.md)（実装済み。まだ完了ではない） |
| More Fluid Cans | `morefluidcans` | 1.0.2 | [create-throughput.md](create-throughput.md) の `TP-FLUID-CAN`（実装済み。まだ完了ではない）。ブロックはない |
| Astral Additions | `astraladditions` | 1.5.4 | [astral-additions.md](astral-additions.md)（実装済み。まだ完了ではない） |
| Yttr | `yttr` | 7.626+1.18.2 | [yttr.md](yttr.md)（実装済み。まだ完了ではない） |
| Ad Astra | `ad_astra` | 1.0.9 | [ad-astra.md](ad-astra.md)（実装済み。まだ完了ではない） |
| Trash Cans | `trashcans` | 1.0.18 | [containers.md](containers.md)（実装済み。まだ完了ではない） |
| Lootr | `lootr` | 0.3.28.65 | [containers.md](containers.md)（実装済み。まだ完了ではない） |
| CC: Restitched | `computercraft` | 1.100.8 | [containers.md](containers.md)（物の枠だけを実装済み。まだ完了ではない）。プログラムは設計図に入らないので、動きは計算しない |
| Cooking for Blockheads | `cookingforblockheads` | 12.2.0 | [cooking-for-blockheads.md](cooking-for-blockheads.md)（実装済み。まだ完了ではない） |
| Milk Lib | `milk` | 0.3.2 | 牛乳の液体は、Create の計算が読む（[create-throughput.md](create-throughput.md) の `TP-SPOUT-BUCKET`）。ほかに計算するものはない |
| KubeJS | `kubejs` | 1802.5.5-build.569 | スクリプトで変えたレシピとタグを読む（実装済み） |
| KubeJS Create | `kubejs_create` | 1802.2.4-build.23 | 同上 |
| Compressor | `compressor` | 0.2.0 | 起動のときに足すレシピを読む（実装済み） |

## これから（1 個）

上から順に進める。MIT などの公開ライセンスの Mod のソースは、公式の置き場所から取り寄せて読んでよい（2026-12-31 に利用者が決めた）。それ以外のライセンスの Mod は、取り寄せる前に毎回利用者に確かめる。

| 順 | Mod | ID | 版 | ブロック | 見るもの |
| --- | --- | --- | --- | --- | --- |
| 1 | Vinery | `vinery` | 1.1.4 | 104 | 加熱・発酵のレシピ |

## 計算しないもの：ソースを読んで決めたもの（11 個）

2026-12-31 と 2027-01-01 にソースを読んだ。使った版は [verification.md](verification.md)「規則を読み取るソース」。

| Mod | ID | ブロック | 理由 |
| --- | --- | --- | --- |
| Catwalks Inc. | `catwalksinc` | 14 | 通路・はしご・明かり。`crank_wheel` は、手で回して 0〜15 の赤石の信号を出す。計算は赤石の回路をたどらず、設計図に保存された状態を使う |
| Doodads | `doodads` | 7 | 道と台。`portable_nether` は、上のマスの溶岩が流れる距離と速さを変える。溶岩が固まる所の計算では扱わず、注意を出す（[cobblegen.md](cobblegen.md)「対象外」） |
| Campanion | `campanion` | 85 | テント・縄ばしご・いす・照明。`leather_tanner` は手で入れ、かかる時間は不規則 |
| Phonos | `phonos` | 0 | 音のブロック。物・液体・回転・電気を扱わない |
| CC:C Bridge | `cccbridge` | 5 | コンピューターの部品。動きは利用者のプログラムで決まる |
| Peripheralium | `peripheralium` | 1 | コンピューターの部品 |
| Unlimited Peripheral Works | `peripheralworks` | 0 | コンピューターの部品 |
| Create: Steam 'n Rails | `railways` | 88 | 線路・台車・信号・煙突。回るブロックも、物の出入りする口もない |
| Drink Beer | `drinkbeer` | 42 | 醸造の樽・調合台・取引の箱は、画面を開いて手で動かす。読んだソースは 3.0.2 で、入っている jar は 3.2.0 |
| FTB Quests | `ftbquests` | 10 | 物・液体・電気を入れる画面と、報酬の箱を開けるブロックがある。受け取る物・数とできる物は、ワールドのクエストの設定、チームの進み具合、抽選で決まる。どれも設計図に入っていない |
| st'ructure tools | `buildinggadgets` | 7 | 手で使う道具と、その台 |

## 計算しないもの：働きのないブロックだけ（21 個）

| Mod | ID | ブロック | 理由 |
| --- | --- | --- | --- |
| Chipped | `chipped` | 7513 | 飾りのブロックと、切り出しの作業台 |
| Create Deco | `createdeco` | 596 | 飾りのブロック。レシピは Create の計算が読む |
| Dave's Building Extended | `dbe` | 302 | 飾りのブロック。レシピは Create の計算が読む |
| Another Furniture | `another_furniture` | 140 | 家具 |
| Beautify | `beautify` | 53 | 飾りのブロック |
| Create: Interiors | `interiors` | 37 | 家具 |
| Dustrial Decor | `dustrial_decor` | 100 | 飾りのブロック |
| Defined's Blocks | `definedsblocks` | 70 | 飾りのブロック |
| Searchlight | `searchlight` | 21 | 明かり |
| Traveler's Backpack | `travelersbackpack` | 59 | 持ち歩く入れ物 |
| Blåhaj | `blahaj` | 3 | 飾り |
| Adopt a Floppa | `adoptafloppa` | 3 | 飾り |
| Automobility | `automobility` | 3 | 乗り物とその作業台 |
| Custom Portal Api | `customportalapi` | 1 | ポータル。ほかの Mod が使う部品 |
| Geckolib | `geckolib3` | 3 | ほかの Mod が使う部品と見本のブロック |
| Mystical Oak Tree | `mysticaloaktree` | 1 | 話す木 |
| Naturalist | `naturalist` | 2 | 生き物の卵など |
| Quests Additions | `questsadditions` | 1 | クエスト用 |
| Mobvote 2022 Sniffer | `sniffer` | 1 | 生き物の卵 |
| XP Crystals | `xpcrystals` | 7 | 経験値の結晶 |
| You're in Grave Danger | `yigd` | 1 | 墓 |

## 計算しないもの：ブロックを足さない（104 個）

登録の一覧に、この Mod のブロックが 1 つもない。画面・動きの速さ・道具・生き物・地形を変える Mod と、ほかの Mod が使う部品。

Alternate Current（`alternate-current`）、AppleSkin（`appleskin`）、Architectury（`architectury`）、AstralVinery（`astralvinery`）、Auto Config v1 Updated（`autoconfig1u`）、Autos'n'Rails（`autos_n_rails`）、Bad Packets（`badpackets`）、Balm（`balm-fabric`）、Better Advancements（`betteradvancements`）、Better Combat（`bettercombat`）、Building Wands（`wands`）、Cardinal Components API（`cardinal-components`）、Chassis（`chassis`）、Chunky（`chunky`）、Cloth Config v6（`cloth-config`）、Clumps（`clumps`）、CodeBebeLib（`codebebelib`）、Companion（`companion`）、CompleteConfig（`completeconfig`）、Configured Defaults（`configureddefaults`）、Create Custom Portal API Integration（`createcustomportalapiintegration`）、Create Track Crap（`chunkcorruptionpreventor`）、Datapack Portals（`datapackportals`）、Debugify（`debugify`）、Disable Portals（`disableportals`）、Drippy Loading Screen（`drippyloadingscreen`）、Ear Trinkets（`eartrinkets`）、Environmental Creepers（`environmentalcreepers`）、Estrogen Patches（`estrogenpatches`）、Explorer's Compass（`explorerscompass`）、Fabric API（`fabric-api`）、Fabric Language Kotlin（`fabric-language-kotlin`）、FancyMenu（`fancymenu`）、FastFurnace（`fastfurnace`）、FerriteCore（`ferritecore`）、Forge Config API Port（`forgeconfigapiport`）、FTB Chunks（`ftbchunks`）、FTB Library（`ftblibrary`）、FTB Teams（`ftbteams`）、Harvest with ease（`harvestwithease`）、Iceberg（`iceberg`）、idwtialsimmoedm（`idwtialsimmoedm`）、Immersive Aircraft（`immersive_aircraft`）、Item Filters（`itemfilters`）、Jade（`jade`）、Jade Addons（`jadeaddons`）、Konkrete（`konkrete`）、Krypton（`krypton`）、KubeJS Additions (Fabric)（`kubejsadditions`）、LazyDFU（`lazydfu`）、Leaves Us In Peace（`leaves_us_in_peace`）、Let Me Despawn（`letmedespawn`）、Limited Chunkloading Mod（`limitedchunks`）、Lithium（`lithium`）、Log Begone（`logbegone`）、MC Dungeons Weapons（`mcdw`）、Melody（`melody`）、Memory Leak Fix（`memoryleakfix`）、MidnightLib（`midnightlib`）、MixinTrace（`mixintrace`）、ModernFix（`modernfix`）、MoreJS（`morejs`）、Neruina（`neruina`）、No Chat Restrictions（`nochatrestrictions`）、Not Enough Recipe Book（`nerb`）、Observable（`observable`）、Packed Inventory（`packed-inventory`）、packorder（`packorder`）、Passive Piglins（`passivepiglins`）、Per Aspera（`per_aspera`）、Ping Wheel（`ping-wheel`）、PipeBlocker（`pipeblocker`）、Player Animator（`player-animator`）、PolaroidCamera（`polaroidcamera`）、Polymorph（`polymorph`）、Ponder-Overrides（`ponder_overrides`）、PonderJS（`ponderjs`）、Projectile Damage Attribute（`projectile_damage`）、Puzzles Lib（`puzzleslib`）、Rhino（`rhino`）、Roughly Enough Items（`roughlyenoughitems`）、Roughly Enough Loot Tables (RELT)（`roughly_enough_loot_tables`）、Roughly Enough Professions（`roughlyenoughprofessions`）、Roughly Enough Resources（`roughlyenoughresources`）、Sense（`sense`）、Server Tick（`servertick`）、ServerCore（`servercore`）、Show Me What You Got（`smwyg`）、Simple RPC（`simple-rpc`）、Smoke Signals（`smoke_signals`）、Smooth chunk save Mod（`smoothchunk`）、spark（`spark`）、SpoutingFix（`spoutingfix`）、Starlight（`starlight`）、Subterrestrial（`subterrestrial`）、Suggestion Tweaker（`suggestion_tweaker`）、SuperMartijn642's Core Lib（`supermartijn642corelib`）、The Death Penalty（`death_penalty`）、Towns and Towers（`t_and_t`）、Trinkets（`trinkets`）、Trowel（`trowel`）、WorldEdit（`worldedit`）、Xenon（`xenon`）、XLPackets（`xlpackets`）
