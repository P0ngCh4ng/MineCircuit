# MineCircuit

工業Mod（Createなど）の設計図を、ゲームの外で確認・編集・計算するアプリ。ブラウザ版と、Windows用のデスクトップ版（予定）がある。

- 設計図を3Dと2Dで表示し、1段ずつ中身を確認する
- ブロック数と寸法を数え、2点間の距離を測る
- ブロックを置く・消す・回転し、.nbt で書き出す
- Modpackのフォルダを読み込み、ブロック名の表示と足りないModの検出をする
- Modごとの計算プラグインで、応力などを計算する（予定）

ファイルは利用者のPCの中（ブラウザ版はブラウザ内）だけで処理し、外部に送信しない。デスクトップ版も通信しない。

デスクトップ版のインストーラーはコード署名をしていないため、Windowsが警告を出すことがある。

デスクトップ版は [GitHub のリリース](https://github.com/P0ngCh4ng/MineCircuit/releases) に置く（Windows 用の .msi と .exe）。自分でビルドするときは、Rust（rustup）と Visual Studio の C++ ビルドツールを入れて `npm install` のあと `npm run tauri:build` を実行する。

![MineCircuit の画面](docs/images/ui-edit-3d.png)

- 仕様: [docs/spec.md](docs/spec.md)
- クラス設計: [docs/design.md](docs/design.md)
- 画面構成: [docs/ui.md](docs/ui.md)
- UIプロトタイプ: [prototype/index.html](prototype/index.html)（ChromeかEdgeで開く）
- 開発ガイド（Claude Code 用）: [CLAUDE.md](CLAUDE.md)

## ライセンス

[MIT License](LICENSE)

## 注記

MineCircuit は非公式のツールです。Mojang Studios・Microsoft、および Create をはじめとする各Modの作者とは関係がなく、承認も受けていません。

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

- Minecraft および各Modのテクスチャ・モデル・翻訳ファイルなどは、このリポジトリにもアプリにも含めません。アプリは、利用者のPCにあるファイルをその場で読み込むだけで、外部に送信しません。
- Minecraft は Mojang Synergies AB の商標です。各Modの名前・データの権利は、それぞれの作者に帰属します。
- 計算に使う各Modの初期値などをアプリに含める場合は、出典とライセンスをこのファイルに記載します。
  - Create の応力の初期値・回転数・ベルトの長さの上限・ボイラーと風車の段階・動力源が動く条件（大きな水車の周り、ボイラーの水、蒸気エンジンの軸、ガントリーの台車、風車の組み立てと一緒に動かせる数 2048、動かせるかの設定 `movableObsidian`・`movableSpawners`・`amethystMovement` の初期値、Create の jar の `create:non_movable` のタグのブロック、流体タンクの組の幅 3・高さ 32、水車の上で水が広がらない向き。#279）（[docs/create-stress.md](docs/create-stress.md)、`src/calc/create/createDefaults.ts`・`createBeltConnector.ts`・`kineticGraph.ts`・`createRunning.ts`・`waterWheel.ts`）：[Create](https://github.com/Creators-of-Create/Create)（Copyright (c) The Create Team / The Creators of Create）と [Create Fabric](https://github.com/Fabricators-of-Create/create)（Copyright (c) 2019 simibubi）のソースコードから読み取った数値。#279 の動力源の規則は Create Fabric 0.5.1-f（`730774c`）のソースでも確かめた。置き換えられるブロック（大きな水車の周り）と雪の扱いが変わる DataVersion 3463 は、Minecraft 1.18 の Material の決まりと Minecraft Wiki の「Data version」による。どちらもコードは MIT License。Create のアセット（`src/main/resources/assets/`）は All Rights Reserved で、このアプリには含めません。
  - 液体の広がりと流れの向き（[docs/create-stress.md](docs/create-stress.md)「水車の水の流れ」、`src/calc/fluidFlow.ts`）：Minecraft 本体の液体の決まり（水は1マスごとに量が1減り、4マス先まで下へ落ちる所を探す。溶岩は2減り、2マス先まで。流れの向きの求め方）。ゲームの動きとして知られている決まりを、このアプリの言葉で書き直したもの。Minecraft のコードやデータは含めません。
  - Create のベルトとブレイズバーナーの部品のモデルの選び方（`src/io/assets/partialModels.ts`）：上と同じ Create・Create Fabric のソースコード（`BeltRenderer`・`BlazeBurnerRenderer`。MIT License）から、どの状態でどの部品のモデルをどの向きで描くかを読み取って書き直したもの。モデルとテクスチャそのものは含めず、利用者の jar から読みます。
  - チェストの絵の切り出し方（`src/io/assets/chestModel.ts`）：Minecraft 本体のチェストの絵（`textures/entity/chest/*.png`）の並び方を見て、どの範囲をどの面に貼るかを書いたもの。絵そのものは含めず、利用者の jar・リソースパックから読みます。
  - シュルカーボックスの絵の切り出し方（`src/io/assets/shulkerModel.ts`）：Minecraft 本体のシュルカーボックスの絵（`textures/entity/shulker/*.png`）の並び方を見て、どの範囲をどの面に貼るかを書いたもの。絵そのものは含めず、利用者の jar・リソースパックから読みます。
  - Custom Machinery の機械の見た目（`src/io/modpack/customMachinery.ts`、`src/io/assets/blockEntityAppearance.ts`）：機械の定義（データパックの `machines/*.json`）の `appearance.block` と、生データの `machineID` の形だけを使い、Modpack にある定義をその場で読みます。定義やモデルはアプリに含めません。
  - Create の輸送量と処理時間、物の動き（[docs/create-throughput.md](docs/create-throughput.md)、`src/calc/create/createThroughput.ts`・`createItemPath.ts`・`itemReceivers.ts`・`itemMotion.ts`・`fanCurrent.ts`・`mechanicalCrafter.ts`・`spoutDrain.ts`・`pipePressure.ts`・`blazeBurner.ts`・`crushingWheel.ts`・`machineRecipes.ts`・`collision.ts`・`composter.ts`・`itemVault.ts`・`deployerRecipes.ts`・`sequencedAssembly.ts`・`potionBrewing.ts`）：Create Fabric のソースコード（MIT License）の定数と規則（イジェクターの投げる道の式、トンネル・スパウト・ドレインの時間など）を読み取って書き直したもの。ベルトの端・イジェクター・トンネルから受け取れるブロックと、落ちた物を拾うブロック（#280）は、Create 6.0 のソース（MIT License）から読み取った。物が止まる所の条件（ベルトのファンネル・デプロイヤー・スパウト・ドレイン・ソーのフィルター、ドレインのタンク 1500 mB、設定の `bulkCutting` の初期値 false。#282）は Create 6.0 のソースコード（MIT License）から読み取った。レッドストーンの信号で止まる機械アーム・イジェクター・スマートシュートの条件（`Powered`・`powered`、スマートシュートのフィルター）は、Create（1.21.1 の 6.0 系。MIT License）のソースから読み取り、0.5.1 のソースでも同じことを確かめた。デプロイヤーの信号（`Powered`）、メカニカルクラフターの信号（設計図に保存されないこと）、クラッチ・ギアシフト・調整できるチェーンギアシフト・ガントリーのシャフトの信号の状態（`powered`・`Signal`。#281。[docs/create-stress.md](docs/create-stress.md) の `ST-REDSTONE-SAVED`）は、Create Fabric 0.5.1（`Fabricators-of-Create/create` の `730774c`。MIT License）のソースから読み取り、6.0 のソースでも同じことを確かめた。液体の管とポンプ・バルブ・ホースプーリー（ポンプの届く距離 16、ホースプーリーの届く深さ 128、押す向き、バルブの管の軸）は、[Create](https://github.com/Creators-of-Create/Create) 6.0 のソースコード（MIT License）から読み取った規則と設定の初期値で、Create Fabric 0.5.1-f のソースコード（MIT License）でも同じことを確かめた（#284）。管の分かれ目での圧力の分かれ方（距離ごとの口の数で割る）、送る量を行き先に等しく分けること、ドレインのレシピのできる液体の量、ボイラーの水の段階1つ 10 mB/tick（#315。`createRunning.ts`・`createDefaults.ts`）は、Create Fabric 0.5.1-f と 6.0 のソースコード（`PumpBlockEntity`・`FluidNetwork`・`GenericItemEmptying`・`BoilerData`。MIT License）から読み取った。届く距離は、利用者の Modpack の `create-server.toml`（`[fluids]`）にあればその値を使う。スパウトがバケツ・ガラス瓶に入れてできる物（牛乳・ハチミツ・チョコレートのバケツ、お茶を入れた瓶は `create:builders_tea`）と、Fabric の量（瓶 27000、スパウト 81000、ドレイン 121500 droplet、ホースプーリー 3 バケツ）は Create Fabric 0.5.1-f のソースコード（`AllFluids`・`GenericItemFilling`。MIT License）から読み取った。液体のタグ（`c:milk` など）は、利用者の Modpack の jar からその場で読む。機械が処理を始める条件（ベイスンの熱・液体の材料・フィルター、ブレイズバーナーの燃料、粉砕ホイールの回る向き。#283）は、Create（Creators-of-Create/Create の `7ff2760`、MIT License）の `BasinRecipe`・`HeatCondition`・`BlazeBurnerBlockEntity`・`CrushingWheelBlock` から読み取った。物の通り道の規則（受け取るブロック、ベルトのファンネルとデポの止まる所、機械アームの点と取る物、フィルター、ブレイズバーナーの燃料、つながった金庫、シュートが上の入れ物から取り出す動き、リスポーンアンカーの充填の上限 4。#280）は、Create Fabric（Fabricators-of-Create/create の `730774c`、0.5.1-f、MIT License）のソースと照合した。コンポスターを入れ物とする規則（上の面から入れ、下の面から骨粉を出す。段が 7 になってから骨粉ができるまでの 20 tick。#307）は、[Fabric API](https://github.com/FabricMC/fabric) 1.6.4 の `fabric-transfer-api-v1`（Apache License 2.0）の `ComposterWrapper` から読み取った。堆肥にできる物と段が上がる確率（`src/calc/create/composter.ts`。#307）は、Minecraft 1.18.2・1.21.1 の `ComposterBlock` の値を、利用者の PC にある Minecraft の jar のクラスファイルから読み取って、物の ID と確率の表に書き直したもの（Minecraft のコードやデータそのものは含めません）。つながった金庫の組の大きさと組み方（幅 3、長さは幅の 3 倍まで、`ConnectivityHandler.formMulti` の順。#307）は、Create Fabric 0.5.1-f（`730774c`）と Create 6.0（`7ff2760`）のソースコード（MIT License）から読み取った。設計図の版（DataVersion 3465 = 1.20.1 より前を 0.5.1 とみなす）はこのアプリの決めごとです。機械が使うレシピの種類（ソーの石切台のレシピと処理時間 50、切らずに放り出すまでの 10、ベイスンの作業台の 2×2・3×3（材料の数 4・9）と形のないレシピ、`_manual_only` のレシピ、ベイスンのレシピを材料の多い順に選ぶこと、液体だけができるレシピ、設定の `allowStonecuttingOnSaw`・`allowShapedSquareInPress`・`allowShapelessInMixer` の初期値 true。#283）は、Create Fabric 0.5.1-f（Fabricators-of-Create/create の `730774c`、MIT License）の `SawBlockEntity`・`MechanicalPressBlockEntity`・`MechanicalMixerBlockEntity`・`BasinOperatingBlockEntity`・`BasinRecipe`・`AllRecipeTypes`・`CRecipes` から読み取った。ベルトの上の機械との間に置ける、当たり判定のないブロックの一覧（`collision.ts`）は、Minecraft 1.18.2 のブロックの性質として知られているものを、名前で書いたもの（Minecraft のコードやデータは含めません）。デプロイヤーが使うレシピの順（紙やすりで磨く・組み立て工程の段・手で使う・物を当てる）、手の物が減る・減らない条件、紙やすりの物の ID と、組み立て工程の読み方・段の選び方・段の進め方（繰り返しの初期値 0.5.1 は 5、6.0 は 1。#308）は、Create Fabric 0.5.1-f（`730774c`）と Create 6.0（`7ff2760`）のソースコード（`DeployerBlockEntity`・`BeltDeployerCallbacks`・`ItemApplicationRecipe`・`SequencedAssemblyRecipe`・`SequencedRecipe`。MIT License）から読み取った。ミキサーの醸造の組み合わせ（`src/calc/create/potionBrewing.ts`。#308）は、Minecraft 1.18.2 の `PotionBrewing.bootStrap` と 1.21.1 の `PotionBrewing.addVanillaMixes` を、利用者の PC にある Minecraft の jar のクラスファイルから読み取って、元の薬・材料・できる薬の表に書き直したもの（Minecraft のコードやデータそのものは含めません）。醸造のレシピの作り方（1 バケツ、熱する、設定の `allowBrewingInMixer` の初期値 true）と薬の液体の生データの形は、Create Fabric 0.5.1-f（`730774c`）と Create 6.0（`7ff2760`）のソースコード（`PotionMixingRecipes`・`PotionFluid`・`PotionFluidHandler`・`MechanicalMixerBlockEntity`。MIT License）から読み取った。レシピは利用者の Modpack の jar と kubejs/data/ からその場で読み、kubejs/server_scripts/ のスクリプトはアプリの中の作り物の KubeJS で動かして集めます（外部には送りません）。どれもアプリには入れません。
  - Create の基本の部品の一覧（`src/calc/create/createBasicBlocks.ts`）：Modpack がないときの棚に出すブロックの ID と既定の状態。ID と状態の形は上と同じ Create・Create Fabric のソースコード（MIT License）から読み取ったもの。名前はアプリで書いたもので、Create の翻訳ファイルは使いません。
  - Create の歯車の設置規則と置き方の補助（`src/calc/create/createPlacement.ts`）：Create Fabric のソースコード（`CogWheelBlock.isValidCogwheelPosition`、`CogwheelBlockItem` の placement helper。MIT License）の規則を読み取って書き直したもの。
  - Create のつながりと形の規則（#285。[docs/create-stress.md](docs/create-stress.md)「7. ベルト」「8. チェーンコンベア」「10. 動く仕掛け」「置けるか」、[docs/create-throughput.md](docs/create-throughput.md) の `TP-ARM-POINT`・`TP-ARM-SELECT`・`TP-TUNNEL-CASING`、`src/calc/create/beltChain.ts`・`armPoints.ts`・`kineticGraph.ts`・`createItemPath.ts`・`createPlacement.ts`）：Create 1.21.1（6.0 系、`Creators-of-Create/Create` の `7ff2760`。MIT License）のソースコード（`BeltBlock.initBelt`・`onRemove`、`ChainConveyorBlockEntity.removeInvalidConnections`、`AllArmInteractionPointTypes`、`ArmBlockEntity` の `SelectionMode`、`BeltTunnelBlock.canSurvive`、`ICogWheel`）から読み取った規則と、選び方の値（0 順番・1 必ず順番・2 最初を優先）、ベルトの最短の長さ（2区間）。
  - Create Crafts & Additions の電力の初期値と規則（[docs/createaddition-power.md](docs/createaddition-power.md)、`src/calc/createaddition/`）：[Create Crafts & Additions](https://github.com/mrh0/createaddition)（作者 MRH0 ほか）の jar（1.7.2 と Fabric 1.18.2 の 20230704a）のクラスファイルから読み取った設定の初期値（256 RPM のときの電力・応力、効率、接続と蓄電池の上限など）と、生データの形（電線の `nodes`）。コードは MIT License。電気の来ないモーターを回さない・足りないモーターを止めて回転を計算し直す・使う量の分からないブロックを受け取れる上限で数える、などの扱いはこのアプリの決めごとです（ソースとはまだ照合していません）。jar・アセット・翻訳ファイルはこのアプリに含めず、利用者の Modpack からその場で読みます。
