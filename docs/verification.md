# 計算の確かめ方（網羅の計画）

計算プラグインの計算が、扱うブロックすべてについて正しいかを確かめる決まり。どの Mod の計算にも同じ決まりを使う。「網羅した」と言える範囲をはっきり決め、抜けをテストで見つけられるようにする。

規則そのものは、Mod ごとの書類に書く。この書類は、それをどう確かめ、どこまで確かめたかの決まりを扱う。Mod ごとの一覧の置き場所・対象の版・今の状態は、その Mod の確かめ方の書類に書く。

| 計算プラグイン | 規則の書類 | 確かめ方の書類 |
| --- | --- | --- |
| Create（回転・応力・物の通り道・輸送量・回転と反転・置き方） | [create-stress.md](create-stress.md)・[create-throughput.md](create-throughput.md) | [create-verification.md](create-verification.md) |

計算プラグインを足すときは、この表に行を足し、同じ形の確かめ方の書類を作る。

## 完了の基準

機能を「完了」と呼ぶための決まり（2026-12-27 に決めた）。アプリが「動く」と出した設計図が、ゲームでも同じに動くことを、ゲームの値と比べて確かめたら完了とする。テストが通っただけの機能は「実装済み」と呼び、完了と分ける。

完了は「Mod・版・機能」の組ごとに付ける（例：Create 0.5.1 の回転と応力）。Mod 全体やアプリ全体には付けない。公開してよいかを決める基準ではない（公開の条件は [spec.md](spec.md)「最初の公開」）。

### 計算の機能

次の4つをすべて満たしたら完了にする。

| 条件 | 満たしたと言える状態 | 確かめ方 |
| --- | --- | --- |
| 1. 範囲が決まっている | その Mod のすべてのブロックに「扱う」か「扱わない（理由）」が付いている。扱わないブロックがあれば、画面に出る | 自動テスト（一覧 1） |
| 2. 規則どおりに計算する | 規則ごとに出典とテストがある。分岐をテストがすべて通る | 自動テスト（段階 A・B、一覧 2〜5） |
| 3. 規則がゲームと合う | 動くか止まるかを変える規則は、すべてゲームの値と比べて合っている。数値だけを変える規則は、比べていなければ、その数に「ゲームで未確認」と画面に出る。さらに、扱うブロックの持ちうる状態が、すべてゲームの結果と合っている | 段階 D。ゲームが保存した値と比べた C も数える |
| 4. 設計図として動く | 実際に使う規模の設計図 5 つで、アプリとゲームの結果が合う。アプリが書き出した .nbt をゲームに置いて比べる | ゲームで比べる。最後に利用者が 1 つ見る |

- 「動くか止まるかを変える規則」には、物の種類と行き先を変える規則も入れる。どちらか迷う規則は、こちらに入れる。
- 「持ちうる状態」は、一覧 2 のプロパティの値の全組み合わせ。ゲームで作れない組み合わせと、結果に関係しない項目は、理由を書いて省ける。生データの項目・回る向き・載っている物の条件は、規則の試験台で確かめる。
- 許す差：動くか止まるか・物の種類と行き先・回転数・応力は、差を許さない（表示の丸めは除く）。処理の時間と 1 分あたりの個数は 5% まで。
- 設計図の数（5 つ）と 5% は仮の値。Create ではこの値で測り、合った。ほかの Mod で合わなければ直す。
- このアプリが決めた規則は、ゲームに比べる相手がないので、条件 3 から除く。

### 規則の影響と、比べた数

規則の影響は `tests/verification/ruleEffects.ts` に持つ。動くか止まるかを変えない規則だけを、理由を付けて並べる。並べていない規則は、ゲームと比べる側に入る。応力の値とポンプの量は、過負荷やボイラーの水不足で止まるかを変えるので、比べる側に入れる。

| 規則 | 動くか止まるかを変える | 比べた（C か D） | 試験台があり、まだ比べていない | 試験台がない | 動くか止まるかを変えない |
| --- | --- | --- | --- | --- | --- |
| 回転と応力（ST） | 91 | 91 | 0 | 0 | 1 |
| 物の流れと処理時間（TP） | 141 | 141 | 0 | 0 | 40 |
| 設計図の回転と反転（TF） | 19 | 19 | 0 | 0 | 6 |
| 置き方（PL） | 15 | 15 | 0 | 0 | 6 |
| アドオンと Custom Machinery（CA・AD・CM） | 87 | 87 | 0 | 0 | 1 |
| AE2（AE） | 32 | 32 | 0 | 0 | 3 |
| TechReborn（TR） | 41 | 41 | 0 | 0 | 0 |
| Astral Generators（AG） | 14 | 14 | 0 | 0 | 0 |
| Hephaestus（HP） | 28 | 28 | 0 | 0 | 0 |
| Extractinator（EX） | 7 | 7 | 0 | 0 | 0 |
| Extended Drawers（ED） | 14 | 14 | 0 | 0 | 0 |
| 入れ物の Mod（CT） | 22 | 22 | 0 | 0 | 0 |
| 溶岩が固まる所（CG） | 11 | 11 | 0 | 0 | 0 |
| Farmer's Delight（FD） | 17 | 17 | 0 | 0 | 0 |
| Astral Additions（AA） | 11 | 11 | 0 | 0 | 0 |
| Yttr（YT） | 33 | 33 | 0 | 0 | 0 |
| Ad Astra（AS） | 29 | 29 | 0 | 0 | 0 |
| Cooking for Blockheads（CB） | 12 | 12 | 0 | 0 | 0 |
| Vinery（VN） | 22 | 22 | 0 | 0 | 0 |
| Mekanism（MK） | 87 | 87 | 0 | 0 | 0 |
| Create Mechanical Extruder（CX） | 13 | 13 | 0 | 0 | 0 |
| Powah（PW） | 34 | 34 | 0 | 0 | 0 |
| Industrial Foregoing（IF） | 62 | 62 | 0 | 0 | 0 |
| GregTech（GT） | 50 | 50 | 0 | 0 | 0 |
| 合計 | 892 | 892 | 0 | 0 | 57 |

動くか止まるかを変えない 57 個のうち、45 個は数や動きの時間を画面に出すので、比べるまで印を付ける（design.md「ゲームで未確認の数値」）。残りの 12 個は見た目と置く操作の補助で、結果が設計図に見えているので付けない。

このアプリが決めた規則は数えない。表の数が一覧と違うと、`ruleEffects.test.ts` が失敗する。

### Create Astral の Mod のブロックの範囲（条件 1）

Create Astral の Mod のブロックは、登録の全部をゲームに聞いた（`tests/verification/blocks/mods/`・`ae2-fabric-1.18.2.json`・`techreborn-1.18.2.json`）。`modBlocks.test.ts` が、次の 3 つを調べる。

- 生データか、物・液体の口があるブロックは、次のどれかにある。計算の結果に出る。計算しないと画面に出る（`UNCALCULATED_TABLES`）。計算が要らない理由がある（`tests/verification/modBlockReasons.ts`）。
- 物・液体の口のある面と、水浸しにできるブロックの固い面が、全部の状態でゲームと同じ（`AD-CONTACT`）。
- 表にあるブロックは、どれもゲームにある。

生データも口もないブロックは、物・液体・電気・回転を動かさないので、理由を書かない。そのうち、作物・土・信号など、置くと働くものは、計算しないと画面に出す。

計算しないブロックが設計図にあると、「計算しないブロック」の仮定に、ID・個数・理由が出る（`src/calc/uncalculated.ts`）。

### Create Astral の Mod のブロックの状態（条件 3）

計算するブロックの、全部の状態をゲームと比べた（2027-01-01）。

- 規則の試験台の中の 1 個のブロックを、まだ置いていない状態に替えた試験台を作る（`tests/verification/modStates.ts`）。
- アプリの計算の結果が、元の試験台と同じものだけを使う。元の期待値のまま、ゲームと比べる。
- 物・液体・電気が動く試験台を、先に使う。何も動かない試験台は、ほかの理由で止まっても合うため。規則どおりに動かない状態だけは、動かない試験台で比べ、`STAYS` に理由を書く（`tests/verification/modStates.test.ts`）。
- 組み合わせが 300 を超えるブロックは、始めと終わりの組み合わせから、プロパティを 1 つずつ変える（冷蔵庫だけ）。
- 水浸しの状態は除く。口のある面は、`AD-CONTACT` で全部の状態を比べてある。
- AE2 と TechReborn は、替えた設計図の計算から期待値を作る。

```
MINECIRCUIT_MOD_STATES_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> MINECIRCUIT_MOD_STATES_ONLY='^yttr$' npx vitest run tests/verification/modStates.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ>/yttr <報告の .json>
```

| Mod | 替えた試験台 | 違い |
| --- | --- | --- |
| AE2（1.18.2） | 77 | 0 |
| AE2（Forge 1.20.1） | 403 | 0 |
| TechReborn・GearReborn | 1409 | 0 |
| Hephaestus | 200 | 0 |
| Extractinator | 1 | 0 |
| Extended Drawers | 0（規則の試験台に全部ある） | — |
| Packages・Project Table | 18 | 0 |
| Trash Cans・Lootr・CC: Restitched | 80 | 0 |
| Farmer's Delight | 88 | 0 |
| Yttr | 128 | 0 |
| Ad Astra | 202 | 0 |
| Cooking for Blockheads | 607 | 0 |
| Astral Generators | 21 | 0 |
| Astral Additions | 0（規則の試験台に全部ある） | — |
| Vinery | 85 | 0 |
| Reinforced Chests | 15 | 0 |

比べて直した所：

- `HP-CHANNEL-SIGNAL` 水路に赤石の信号が入ると、下への口が開く。計算は保存された状態を使い、仮定に載せる。
- `YT-DOPPER-DOWN` 下向きの `dopper` が物を動かすと、ゲームが異常終了する。注意を出す。

### Create Astral の Mod の、実際に使う規模の設計図（条件 4）

設計図は `tests/fixtures/createastral/modFactoryRigs.ts`。5 つとも、いくつかの Mod を組み合わせて作る。置いてから 200・1,200・2,400 tick の生データを読み、最後の 60 秒に動いた物の数を、アプリが出す 1 分あたりの個数と比べる（差は 5% か 1 回分まで）。

| 設計図 | 中身 | 比べた所 |
| --- | --- | --- |
| 鋳造所 | Hephaestus の溶鉱炉・鋳造台・鉢と、Extended Drawers のドロワー | クラウドのサーバー |
| 台所 | Farmer's Delight の調理鍋と、Cooking for Blockheads のオーブン・入れ物 | クラウドのサーバー |
| 月の基地 | Ad Astra の発電機・圧縮機・燃料・酸素と、Packages・Extended Drawers | クラウドのサーバー |
| 仕分け | Extractinator・Yttr・Packages・Trash Cans・Lootr・CC: Restitched と、溶岩の固まる所 | クラウドのサーバー |
| Astral の工場 | Astral Generators・Vinery・Astral Additions・Reinforced Chests | 実物の Create Astral の写し |

- 始めの 4 つは、57 件を比べて違い 0 個（2027-01-01）。Astral の工場は、直したあとの 10 件で違い 0 個（2027-01-01）。
- Astral の工場で、`AG-PORT-EXPORT` の誤りを見つけた。電気の出口の隣に組立機を 3 台置くと、ゲームで例外が出て出口が止まる。アプリが知らせるように直し、設計図は組立機 1 台にした。
- AE2 と TechReborn は、設計図を 5 つずつ別に持つ（`ae2Plants.ts`・`trPlants.ts`）。

```
MINECIRCUIT_MOD_FACTORIES_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/modFactories.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

#### 1 つの設計図で全部の Mod を試す

利用者がゲームで見るのは、この設計図 1 つ。上の 5 つ、AE2 と TechReborn の 5 つずつ、規則ごとに選んだ試験台を 1 枚に並べる。`/function minecircuit:start` だけで、置く・待つ・比べる・結果を出す、をゲームの中の関数が行う。中身は `tests/fixtures/createastral/modPlant.ts`、関数は `tests/verification/rigPack.ts`。

```
MINECIRCUIT_MOD_PLANT_OUT=<フォルダ> MINECIRCUIT_MODPACK=<Modpack のフォルダ> npx vitest run tests/verification/modPlantExport.test.ts
node scripts/gameCheck/plant.mjs <サーバーのフォルダ> <フォルダ>
```

- クラウドのサーバー（Astral Generators・Astral Additions・Vinery・Reinforced Chests がない）では、491 区画、12,512 件で違い 0 個（2027-01-01）。
- 実物の Create Astral の写しでは、561 区画、13,219 件で違い 0 個（2027-01-01）。このうち 54 区画は、「動かない」「変わらない」ことだけを見る。
- 利用者の Create Astral では、560 区画が合った（2027-01-01）。違ったのは、金入りブラックストーンを鋳造炉で溶かす 1 区画。ゲームは 8,666、期待値は 6,000 だった。利用者の設定では鉱石の倍率が 13 で、期待値は初期値の 9 で作っていた。サーバーの設定が、写したあとで初期値に戻っていたため。設定を戻して書き出し直すと、期待値は 8,666 になり、561 区画とも利用者のゲームの値と合う。
- 書き出す前に、サーバーの `config/` の値が元の Modpack と同じかを見る。前のサーバーが終わったことを確かめてから、次を起動する。2 つが同時に動くと、設定が初期値に書き直されることがある。
- 利用者のゲームの結果は、ワールドを閉じたあとの `data/scoreboard.dat` から読める。objective は `mc`。`ok` と `ng` が区画の数、`e<番号>_<n>v` がゲームの値。
- 1 回目は 584 区画のうち 31 区画が違った。30 区画は、期待値を Mod の初期の設定とレシピで作っていたことと、Lithium のホッパー、できた物の枠の詰まりが理由。設計図の中で材料の同じレシピが 2 つ重なった所も直した。
- 期待値は、遊ぶ Modpack の実物で書き出す。Modpack にない Mod の区画は入れない。
- 試験台だけのレシピも、データパックに入れる。
- 遊ぶ Modpack の設定・レシピ・Lithium で動きが変わるものは、それに合わせる。Ad Astra は設定の値で期待値を作る。レシピが消えている機械は「動かない」ことを見る。Lithium があれば、鍋の料理は鍋の中で数える。規則の試験台のうち、レシピか設定がなくて動かないものと、Lithium で変わるホッパーは入れない。アプリは、どれも画面で知らせる。
- AE2 のつながりは生データに出ない。搬入の部品に樽を付け、中の物が運ばれたかで見る。
- 入れないもの：明るさの計算が遅れて 1 回では決まらない太陽光の試験台、動くとゲームが異常終了する下向きの `dopper`、置く時刻で結果が変わる Lootr の置き換え、割合で決まる固まる所、値の並びと比べるボイラーと蒸気タービンの試験台。どれも、試験台を 1 つずつ置いて比べてある。

#### Forge 1.20.1 の Mod を 1 つのワールドで試す

AE2 15.4.12・Mekanism 10.4.16・Powah 5.0.11・Industrial Foregoing 3.5.28 の試験台と、Create 6.0.8 の全部の区画（[create-verification.md](create-verification.md)「1つの設計図で全部を試す」）を、1 枚の設計図に並べる。使い方は上と同じ。区画は `tests/verification/forgePlantParts.ts`、関数は `rigPack.ts` と `plantPack.ts` が作る。

```
node scripts/gameCheck/setup.mjs scripts/gameCheck/forgePlantServer.json <サーバーのフォルダ> --accept-eula
export MINECIRCUIT_MODPACK=<サーバーのフォルダ> MINECIRCUIT_RIGS_OUT=<フォルダ1> MINECIRCUIT_FACTORIES_OUT=<フォルダ2> MINECIRCUIT_FORGE_PLANT_OUT=<フォルダ3>
npx vitest run tests/verification/createTestRigsExport.test.ts tests/verification/factoryRigsExport.test.ts
npx vitest run tests/verification/forgePlantExport.test.ts
node scripts/gameCheck/plant.mjs <サーバーのフォルダ> <フォルダ3>
node scripts/gameCheck/plantWorld.mjs <サーバーのフォルダ> <フォルダ3> <ワールドを書くフォルダ> "<ワールドの名前>"
node scripts/gameCheck/plant.mjs <サーバーのフォルダ> <フォルダ3> <ワールドを書いたフォルダ>
```

- 最後の行は、渡すワールドの写しを開いて動かす。渡す前に必ず動かす。
- クラウドのサーバーでは、渡すワールドの写しで 821 区画の全部が合った（2027-01-02）。AE2 78・Mekanism 272・Powah 140・Industrial Foregoing 160・Create 171。Create の外の 650 区画で比べる値は 2,434 個。期待値をわざと間違えると、間違えた 548 区画の全部が「違う」になった。利用者のゲームでは、まだ確かめていない。
- 規則ごとに 4〜6 個の試験台を選ぶ。期待値は、その Mod の試験台のテストと同じ関数で作る。
- AE2 のつながりと電力は生データに出ない。`controller`・`growth_accelerator`・`molecular_assembler`・`io_port` などのブロックの状態（`powered`・`state`）で見る。状態に出ない規則のために、`ae2SeenRigs` を足した。
- Mekanism の電気は、生データに文字列で書いてある。関数が 1 文字ずつ読んで数に直す。大きい数は 32 ビットからあふれるが、差は正しい。
- Mekanism の原子炉の中身は、ワールドの `data/` に先に置く。だから、渡すのはデータパックだけでなくワールドにする。同じワールドで 2 回目を動かすと、原子炉の区画の中身が始めと違う。もう 1 回試すときは、ワールドを展開し直す。
- 高さ 60 に置く。高い所は気温が下がり、Mekanism の熱の値が変わる。区画のバイオームは、試験台を比べたときと同じにする（Industrial Foregoing は平原、ほかの 3 つは奈落）。時刻は正午で止める。
- 入れないもの：動物の要る試験台（同じ規則を、動物の要らない試験台で見る）、設定を変えた組、ブロックの全部の状態、でたらめに作った組。どれも画面なしのサーバーで比べてある。
- Mod を足すときは、`forgePlantParts.ts` の `FORGE_SUITES` に 1 つ足し、`forgePlantServer.json` に Mod を足す。1 辺は 512 まで（今は 499 × 448）。

### 計算ではない機能

作り始める前に、結果を何と比べるかを Issue に書く。比べる相手が決まらない機能は、作り始めない。

| 機能の種類 | 比べる相手 | 完了の条件 |
| --- | --- | --- |
| 設計図の読み書き、形式の変換 | ゲーム、またはその形式を使う Mod | 書き出したファイルを相手が読める。ブロックと生データが一致する |
| 材料やレシピの計算 | ゲームが実際に読み込んだレシピ | 選んだ完成品で、材料と個数が一致する |
| 表示と操作 | 仕様に書いた操作の手順 | 手順をブラウザの自動テストで最後まで通す。見た目は利用者が 1 回見る |

### 完了のあと

- ゲームと違う結果が見つかったら、その設計図を検証に足してから直す。直るまで、その組を完了から外す。
- Mod の版を足したら、新しい組として条件 1 から確かめる。手順は [version-support.md](version-support.md)。

### 完了にした組

利用者が決めた日を書く。ここにない組は「実装済み」と呼ぶ。

| Mod と版 | 機能 | 決めた日 |
| --- | --- | --- |
| Create 0.5.1（Create Astral。Minecraft 1.18.2） | 回転と応力 | 2026-12-30 |
| Create 0.5.1（Create Astral。Minecraft 1.18.2） | 物の流れと処理時間 | 2026-12-30 |
| Create 0.5.1-i（Fabric。Minecraft 1.18.2） | 回転と応力、物の流れと処理時間 | 2027-01-01 |
| Copycats+・Ender Transmission・Estrogen・Big Cannons・Crafts & Additions（Create Astral。Minecraft 1.18.2） | [create-addons.md](create-addons.md) で扱う計算（回転と応力・物・液体・熱・電気） | 2026-12-31 |
| Custom Machinery（Create Astral。Minecraft 1.18.2） | [custom-machinery.md](custom-machinery.md) で扱う計算（レシピ・周りの形・応力） | 2026-12-31 |
| Applied Energistics 2（Create Astral。Minecraft 1.18.2） | [ae2.md](ae2.md) で扱う計算（チャンネルと電力） | 2027-01-01 |
| TechReborn・GearReborn（Create Astral。Minecraft 1.18.2） | [techreborn.md](techreborn.md) で扱う計算（電気と機械） | 2027-01-01 |
| Astral Generators（Create Astral。Minecraft 1.18.2） | [astral-generators.md](astral-generators.md) で扱う計算 | 2027-01-01 |
| Hephaestus（Create Astral。Minecraft 1.18.2） | [hephaestus.md](hephaestus.md) で扱う計算（溶鉱炉・鋳造・合金） | 2027-01-01 |
| Extractinator（Create Astral。Minecraft 1.18.2） | [extractinator.md](extractinator.md) で扱う計算 | 2027-01-01 |
| Extended Drawers（Create Astral。Minecraft 1.18.2） | [extended-drawers.md](extended-drawers.md) で扱う計算 | 2027-01-01 |
| Reinforced Chests・Packages・Project Table・Trash Cans・Lootr・CC: Restitched（Create Astral。Minecraft 1.18.2） | [containers.md](containers.md) で扱う計算（CC: Restitched は物の枠だけ） | 2027-01-01 |
| CobbleGen（Create Astral。Minecraft 1.18.2） | [cobblegen.md](cobblegen.md) で扱う計算 | 2027-01-01 |
| Farmer's Delight（Create Astral。Minecraft 1.18.2） | [farmers-delight.md](farmers-delight.md) で扱う計算 | 2027-01-01 |
| More Fluid Cans（Create Astral。Minecraft 1.18.2） | [create-throughput.md](create-throughput.md) の `TP-FLUID-CAN` | 2027-01-01 |
| Astral Additions（Create Astral。Minecraft 1.18.2） | [astral-additions.md](astral-additions.md) で扱う計算 | 2027-01-01 |
| Yttr（Create Astral。Minecraft 1.18.2） | [yttr.md](yttr.md) で扱う計算 | 2027-01-01 |
| Ad Astra（Create Astral。Minecraft 1.18.2） | [ad-astra.md](ad-astra.md) で扱う計算 | 2027-01-01 |
| Cooking for Blockheads（Create Astral。Minecraft 1.18.2） | [cooking-for-blockheads.md](cooking-for-blockheads.md) で扱う計算 | 2027-01-01 |
| Vinery（Create Astral。Minecraft 1.18.2） | [vinery.md](vinery.md) で扱う計算 | 2027-01-01 |
| Create Astral 2.1.5b（Modpack 全体） | 2.1.5a と同じ。違う所は、計算に関わらない Mod 1 個と設定 3 個だけ（[modpacks/create-astral-2.1.5b.md](modpacks/create-astral-2.1.5b.md)） | 2027-01-01 |

根拠：

- 条件 4 の設計図 5 つは、Create の回転と物の流れで比べて合った（[create-verification.md](create-verification.md)「実際に使う規模の設計図をゲームと比べる」）。利用者も、全部を並べた設計図を Create Astral で動かして見た（2026-12-30）。
- 動くか止まるかを変える規則は、全部ゲームと比べ終えた（上の表。2026-12-30）。
- 状態ごとの比較は、Create の全部のブロックで済んだ。ゲームに残らない状態は、理由を付けて省いた（[create-verification.md](create-verification.md)「状態ごとにゲームと比べる」）。
- アドオンと Custom Machinery は、条件 1〜4 の比較をサーバーで済ませた。利用者も、492 区画を並べた設計図を自分の Create Astral で動かし、全部合った（[create-verification.md](create-verification.md)「アドオンの全部を試す」。2026-12-31）。
- AE2 から Vinery までの Mod は、条件 1〜4 の比較をサーバーで済ませた。利用者も、561 区画を並べた設計図を自分の Create Astral で動かした（上の「1 つの設計図で全部の Mod を試す」。2027-01-01）。

### まだ足りないもの（2026-12-31）

- AE2 15.4.12（Forge 1.20.1）は、チャンネルと電力の計算を画面なしのサーバーで比べ、違いは 0 個。利用者のゲームでは、まだ確かめていない（[ae2.md](ae2.md)「Forge 1.20.1 の結果」）。
- Mekanism（Forge 1.20.1）は、電気と、物・気体・液体を作る機械と、液体と気体の管と、物の輸送管と、熱と、誘導マトリクス・ダイナミックタンク・蒸発塔・ボイラー・蒸気タービン・核分裂炉・核融合炉・SPSだけを計算する（[mekanism.md](mekanism.md)）。サーバーでは合った。利用者のゲームではまだ見ていない（2027-01-02）。
- Create: Connected（Forge 1.20.1）は、サーバーでは合った（[create-connected.md](create-connected.md)）。利用者のゲームではまだ見ていない（2027-01-02）。
- Create Mechanical Extruder（Forge 1.20.1）は、サーバーでは合った（[create-mechanical-extruder.md](create-mechanical-extruder.md)）。利用者のゲームではまだ見ていない（2027-01-02）。
- Powah（Forge 1.20.1）は、電気とエナジャイジングオーブだけを計算する（[powah.md](powah.md)）。サーバーでは合った。利用者のゲームではまだ見ていない（2027-01-02）。
- Industrial Foregoing（Forge 1.20.1）は、機械と発電機とレーザードリルを計算する。コンベヤなどの物の流れは計算しない（[industrial-foregoing.md](industrial-foregoing.md)）。サーバーでは合った。利用者のゲームではまだ見ていない（2027-01-02）。
- GregTech CEu Modern 7.5.3（Forge 1.20.1）は、電気と、1 ブロックの機械と、蒸気のボイラーと機械と、液体のパイプだけを計算する（[gregtech.md](gregtech.md)）。サーバーでは合った。利用者のゲームではまだ見ていない（2027-01-02）。
- Create 6.0（ATM10）は、規則と設計図と、ブロックの全部の状態をゲームと比べて合った。完了とするかは、まだ決めていない。
- Crafts & Additions 1.3.3（Forge 1.20.1）は、サーバーでは合った（[createaddition-power.md](createaddition-power.md)・[create-addons.md](create-addons.md)）。利用者のゲームではまだ見ていない（2027-01-02）。
- Crafts & Additions の 1.21.1 の版（ATM10）は、一部だけを計算する（[create-addons.md](create-addons.md) の `AD-CA-VERSION`）。まだ完了にしていない。

## 「網羅した」の意味

手で並べた一覧は、並べ忘れに気づけない。そこで、確かめる対象を **外から決まる閉じた一覧** にして、その一覧の項目に抜けがないかをテストで調べる。一覧は次の5つ。

| 一覧 | 何の全部か | どこから取るか | 抜けの調べ方 |
| --- | --- | --- | --- |
| 1. ブロック | 対象の版の Mod のすべてのブロック | 利用者の jar の `assets/<namespace>/blockstates/` のファイル名 | すべての ID に、機能ごとの分類があること |
| 2. 状態 | 計算が読むプロパティと生データの項目の、とりうる値の全部 | jar の blockstates の `variants`・`multipart`、ゲームの登録（`blockDump.mjs`）、Mod のソース | 計算が読む項目の値の組み合わせを、テストが全部通ること |
| 3. 規則 | 書類に書いた規則の全部 | 書類（規則に ID を付ける） | すべての規則 ID に、出典とテストがあること |
| 4. 分岐 | 計算のコードのすべての分岐 | そのプラグインのフォルダ（`src/calc/<Mod>/`） | 分岐の網羅率。通らない分岐は理由付きで一覧にする |
| 5. 数値 | 計算に使う定数の全部 | そのプラグインのフォルダの定数 | すべての定数に、出典の規則 ID があること |

5つの一覧はつながっている。ブロック（1）は状態（2）を持ち、状態ごとに規則（3）が決まる。規則はコード（4）と数値（5）で実装される。どの向きにたどっても行き止まりがないことを調べる。

- ブロック → 規則：計算で扱うブロックには、規則がある。扱わないブロックには、扱わない理由がある。
- 規則 → テスト：規則には、それを確かめるテストがある。
- コード → 規則：分岐と定数には、それが実装する規則がある。書類にない動きはコードに置かない。

### 保証できること・できないこと

保証できること：

- 対象の版の Mod の、すべてのブロックについて、機能ごとに「扱う」か「扱わない（理由）」かが決まっている。
- 扱う規則はすべて、出典（Mod のソースのファイルと式）とテストを持つ。
- 計算のコードのすべての分岐と定数が、書類の規則に対応している。
- それぞれの規則を、下の A〜D のどの段階まで確かめたかが分かる。

保証できないこと：

- ゲームの動きそのもの。ソースを読み違えていればテストも同じように間違う。ゲームで測った（段階 D）規則だけが、ゲームと合っていると言える。
- 対象の版以外の Mod、その Mod のアドオン、ほかの Mod のブロック（入れ物として扱う一般の規則だけを確かめる）。
- KubeJS などで変えたレシピの中身（レシピの読み方は確かめるが、Modpack ごとの値は確かめない）。

## 1. ブロックの一覧

### 一覧の作り方

Mod はブロックの名前の一部をコードで組み立てることがある（色違い・木の種類違いなど）。そのため、ソースを読むだけでは全部が取れない。全部のブロックは、jar の `assets/<namespace>/blockstates/` に1つずつファイルがある。そこで、利用者の jar からファイル名だけを取り出して、版ごとの ID の一覧にする（`scripts/extractBlockIds.mjs`）。

- jar の blockstates には、見た目が変わらないプロパティと、ファイルを持たないブロックが出てこない。画面なしのサーバーで動かせる Mod は、ゲームに聞いて一覧を作る（`scripts/gameCheck/blockDump.mjs`）。アドオンの一覧はこの方法で作り直し、抜けていたプロパティが見つかった。Create の一覧には、同じ方法で聞いた結果から、抜けていたプロパティと値を書き足した（`scripts/mergeBlockStates.mjs`）。
- 取り出すのは ID（ファイル名）と、プロパティの値の範囲だけ。中身（モデル・テクスチャ・翻訳）は取らない。
- 一覧を作るスクリプトは、jar の場所を引数にとる。jar はリポジトリに入れない。

### 分類

ID ごとに、機能ごとの分類を持つ。機能はプラグインが計算するものから決める（Create なら回転のつながり・応力・物の通り道など）。値は「扱う（形・規則 ID など）」か「扱わない（理由）」。

「扱わない」には理由を書く（「#235 で足す」「物を運ばない」など）。理由のない「扱わない」は許さない。

Minecraft 本体のブロックは数が多いので、ID ごとには分類しない。計算が名前で扱うもの（ホッパー・チェストなど）だけを一覧に載せ、残りは「入れ物（ブロックエンティティがある）」「当たり判定がある」「空気」の一般の規則で扱う。

### 調べること（テスト）

- 一覧のすべての ID に、すべての機能の分類がある。
- コードが名前で扱う ID が、どれかの版の一覧にある。綴りの誤りや、版にないブロックを見つける。
- 分類が「扱う」の ID は、その機能のテストに出てくる。

## 2. 状態の組み合わせ

扱うブロックごとに、計算が読むプロパティと生データの項目を並べる。値の範囲は jar の blockstates（プロパティ）と Mod のソース（生データ）から取る。

- テストは表で全組み合わせを回す。計算の入力の符号（回転数の正・負・0 など）も組み合わせに入れる。
- 期待値は、コードの式をなぞらずに、規則から独立に書く（向きの表など）。
- 組み合わせが多すぎるときは、互いに関係しない項目に分け、それぞれを全部回す。分けた理由を書く。

## 3. 規則の一覧

- 規則の書類の規則に ID を付ける（例：`TP-BELT-DIR`、Create のベルトの進む向き）。表の行や箇条書きの1つが、1つの規則。ID の頭の文字は書類ごとに決める。
- 規則ごとに、出典（Mod のソースのファイルと式。版で違えば両方）と、確かめた段階（下の A〜D）を書く。
- テストの名前に規則 ID を入れる（`it('[TP-BELT-DIR] …')`）。
- 調べること：書類のすべての規則 ID がテストに出てくる。テストに出てくる ID がすべて書類にある。

## 4. コードの分岐

- プラグインのフォルダの分岐の網羅率を測る（Vitest の coverage。`vitest.config.ts`、`npm run coverage`）。
- 目標は分岐 100%。通らない分岐は、規則が書類にない（書類に足してテストを書く）か、要らない（消す）かのどちらか。
- どうしても通せない分岐（守りのための分岐など）は、理由付きで一覧にする。一覧にないのに通らない分岐があれば、テストを失敗させる。

## 5. 数値

- 計算に使う定数をすべて一覧にし、規則 ID と出典を付ける。
- README の「注記」に、出典とライセンスが書かれていることを確かめる。

### 一覧の作り方

名前の付いた定数だけを並べると、関数の中に直に書いた数（`Math.abs(rpm) / 24` の 24 など）が抜ける。そこで、プラグインのフォルダのテスト以外のファイルにある **数の字句すべて** を対象にする。

- 数は、それを含む宣言（一番外の定数・関数・クラスのメソッド）ごとにまとめる。一覧の見出しは `ファイル名#宣言の名前`（例：`createThroughput.ts#beltSpeed`）。行の番号は使わない（行がずれるたびに直すことになるため）。
- 0 と 1、配列の添字（`pos[2]` の 2）は数えない。どれも規則の値ではないため。

| 種類 | 何か | 要るもの |
| --- | --- | --- |
| `game` | Mod・Minecraft のソースから読んだ値（初期値・式の係数・時間） | 規則 ID（1つ以上）。そのファイルが README の「注記」に出典とライセンス付きで載っていること |
| `app` | このアプリが決めた値（見た目、たどる数の上限、誤差の許し、仮の入出力の初期値など） | 理由。規則があれば規則 ID |
| `math` | 規則によらない値（1分 = 60 秒、百分率の 100、ブロックの真ん中の 0.5、座標が3つ、文字列の長さなど） | 理由 |

### 調べること（テスト）

TypeScript の構文木を読んで次を調べる。

- コードのどの宣言の数も、一覧の同じ見出しの数と、重なりも含めて一致する。数を足す・変えると失敗するので、一覧も直すことになる。
- 一覧の見出しは、どれもコードにある（消した宣言が残らない）。
- `game` の規則 ID はどれも規則の一覧にある。`app`・`math` には理由がある。
- `game` の数があるファイルは、どれも README の「注記」に名前が出てくる。

## 確かめる段階

規則ごとに、どこまで確かめたかを記録する。

| 段階 | すること | 誰が |
| --- | --- | --- |
| A. ソースとの照合 | 規則と数値を、Mod のソースの式・定数と見比べる。対象のすべての版で見る | 開発 |
| B. 固定のテスト | 規則ごとに、コードで小さな設計図を作り、期待値をテストに書く（上の 2・3） | 開発 |
| C. 実在の設計図 | 公開されている設計図を手元で計算に通し、おかしな値・多すぎる仮定がないかを見る。設計図はリポジトリに入れない | 開発 |
| D. ゲームで測る | 試験台の設計図をゲームに置き、値・時間・行き先を測って、アプリの値と比べる | 利用者 |

### ゲームで測る（D）

- 試験台はコードで作る（`tests/fixtures/<Mod>/`）。どれも、対象の版のブロックの一覧にあるプロパティをすべて書き、計算が考えたとおりに動き、ゲームで外れる置き方がないことをテストで確かめる。
- 作った .nbt は作業用のフォルダに書き出し、リポジトリに入れない。書き出すと、試験台ごとの手順と、アプリが出す期待値の表（「手順.md」）も作る。Modpack を渡すと、期待値をその Modpack の設定とレシピで計算する。
- 測った値は、規則ごとに記録する。合わなければ、規則とコードを直す。
- ゲームでしか分からないことは、先に D を行う。

### 実在の設計図で確かめる（C）

- 環境変数を渡したときだけ動くテストにする（ふだんの `npm run test` では飛ばす）。設計図と Modpack は利用者の PC にあるものを読むだけで、リポジトリには入れない。KubeJS のスクリプトは動かさない。
- テストを失敗させるのは、読めない・計算が止まる・一覧にない ID がある・値が数でない・設計図の外の位置が出る、など明らかな誤り。ゲームが保存した値との比較は、保存のあとで変えた設計図などでは違ってよいので、失敗にはせず報告に書き、違うものは1つずつ理由を見る。

## 記録

- 分類（1）と、規則ごとの段階（3）は、コードのデータに持つ。テストがそれを読んで抜けを調べる。
- 書類の状態の表は、そのデータから作る。手で二重に書かない。

## 規則を読み取るソース

計算の規則と数値は、次のソースを読んで決めている（版ごとの細かい出典は各書類と README の「注記」）。どれもリポジトリには入れない。作業のたびに、手元の作業用のフォルダ（リポジトリの外）へ取り寄せて読む。

| もの | 取り寄せ先 | 使った版 |
| --- | --- | --- |
| Create 6.0（NeoForge 1.21.1） | [Creators-of-Create/Create](https://github.com/Creators-of-Create/Create) の `mc1.21.1/dev` | commit `7ff2760`（6.0.11） |
| Create 6.0（Forge 1.20.1） | [Creators-of-Create/Create](https://github.com/Creators-of-Create/Create) の `mc1.20.1/dev` | commit `5881242`（6.0.8） |
| Create Fabric 0.5.1（Create Astral） | [Fabricators-of-Create/create](https://github.com/Fabricators-of-Create/create) の `mc1.18/fabric/dev` | commit `80ecefb`（0.5.1-i）と `730774c`（0.5.1-f。Create Astral の jar は 0.5.1-f build 1415） |
| kubejs-create | [KubeJS-Mods/KubeJS-Create](https://github.com/KubeJS-Mods/KubeJS-Create) のブランチ `1902/forge`・`1902/fabric`・`2001/forge`・`main` | 1902.2.4・2001.3.0・2101.3.1。1802 は Create Astral の jar（1802.2.4）のクラスファイル |
| KubeJS | [KubeJS-Mods/KubeJS](https://github.com/KubeJS-Mods/KubeJS) のブランチ `1802`・`1902`・`2001` | 1802（`6c27b26`）・1902.6.2・2001.6.5。1802・2101 は利用者の Modpack の jar（1802.5.5・2101.7.2）のクラスファイル |
| Architectury API | [architectury/architectury-api](https://github.com/architectury/architectury-api) のブランチ `1.18.2`・`1.19.2`・`1.20` | 4.12・6.6・9.2（ブランチの先頭。KubeJS が使う 6.5.82・9.1.12 そのものではない） |
| Rhino | [KubeJS-Mods/Rhino](https://github.com/KubeJS-Mods/Rhino) のブランチ `1802`・`1902`・`2001`・`main` | 1802.2.1・1902.2.3・2001.2.3・2101.2.8 |
| Applied Energistics 2 | [AppliedEnergistics/Applied-Energistics-2](https://github.com/AppliedEnergistics/Applied-Energistics-2) のタグ `fabric/v11.7.6`・`forge/v15.4.12` | commit `d47b936`（Create Astral の jar と同じ版）・`5a544ce`（Forge 1.20.1） |
| Tech Reborn（RebornCore を含む） | [TechReborn/TechReborn](https://github.com/TechReborn/TechReborn) のタグ `5.2.1` | commit `a174509`（Create Astral の jar と同じ版） |
| Gear Reborn | [loleq2105/gearreborn](https://github.com/loleq2105/gearreborn) の `1.18` ブランチ | commit `cf34ac1` |
| Astral Generators | [tobynguyen27/astral-generators](https://github.com/tobynguyen27/astral-generators) のタグ `v2.0.0-alpha5` | commit `bf8e14d`（Create Astral の jar と同じ版） |
| Hephaestus | [Alpha-s-Stuff/TinkersConstruct](https://github.com/Alpha-s-Stuff/TinkersConstruct) の `1.18.2-LTS` ブランチ | commit `8fc0714` |
| Extractinator | [AlexNijjar/Extractinator](https://github.com/AlexNijjar/Extractinator) の `1.18` ブランチ | commit `3bf4efc` |
| Extended Drawers | [MattiDragon/ExtendedDrawers](https://github.com/MattiDragon/ExtendedDrawers) の `1.18` ブランチ | commit `85cc169`（1.3.7。タグは別の版のコミットに付いている） |
| Reinforced Chests | [Aton-Kish/reinforced-chests](https://github.com/Aton-Kish/reinforced-chests) のタグ `v2.2.0+1.18` | 2.2.0+1.18 |
| Packages | [quat1024/packages](https://github.com/quat1024/packages) の `1.18.2` ブランチ | commit `0d3e8c4`（3.4.0.1） |
| Project Table Refabricated | [Erdragh/ProjectTableRefabricated](https://github.com/Erdragh/ProjectTableRefabricated) のタグ `1.0.3-build.100+mc1.18.2` | 1.0.3 |
| CobbleGen | [null2264/CobbleGen](https://github.com/null2264/CobbleGen) のタグ `v5.3.4` | commit `98738ac` |
| Farmer's Delight（Forge） | [vectorwing/FarmersDelight](https://github.com/vectorwing/FarmersDelight) のブランチ `1.20` | commit `e854d56d`（1.3.4。1.3.2 から変わったコードは `ModBlocks.java` だけで、計算に関係しない。MIT） |
| Farmer's Delight | [newhoryzon/farmers-delight-fabric](https://github.com/newhoryzon/farmers-delight-fabric) のタグ `1.18.2-1.2.5` | commit `241b8f4` |
| More Fluid Cans | [MikoTheBoi/morefluidcans](https://github.com/MikoTheBoi/morefluidcans) | commit `e9b6d5c`（1.0.2） |
| Astral Additions | [ethanicusss/AstralAdditions](https://github.com/ethanicusss/AstralAdditions) | commit `cdde321`（1.5.3。CC0-1.0） |
| Yttr | [exa/Yttr](https://git.sleeping.town/exa/Yttr) の 1.19.2 | commit `ecbf8c0`（8.19）。コード（`src/main/java`。MIT）だけを読む。画像とデータ、1.18.2 のソースは All Rights Reserved なので読まない |
| Ad Astra | [terrarium-earth/ad-astra](https://github.com/terrarium-earth/ad-astra) の `1.18.x` | commit `af1d414`（1.0.10。MIT） |
| Trash Cans | [SuperMartijn642/TrashCans](https://github.com/SuperMartijn642/TrashCans) の `fabric-1.18` | commit `69fbb49`（1.1.3.1。All Rights Reserved。利用者が今回だけ読むことを許可した） |
| Lootr | [LootrMinecraft/Lootr](https://github.com/LootrMinecraft/Lootr) の `fabric-1.18` | commit `cc70613`（0.3.28.65。MIT） |
| CC: Restitched | [cc-tweaked/cc-restitched](https://github.com/cc-tweaked/cc-restitched) の `mc-1.18.x/stable` | commit `69a2c28`（1.100.8。ComputerCraft Public License。利用者が今回だけ読むことを許可した） |
| Cooking for Blockheads | [TwelveIterationMods/CookingForBlockheads](https://github.com/TwelveIterationMods/CookingForBlockheads) の `1.18.x` | commit `43ece2b`（12.2.2。All Rights Reserved。利用者が今回だけ読むことを許可した） |
| Vinery | [Let-s-Do-Collection/Vinery](https://github.com/Let-s-Do-Collection/Vinery) の `1.19.2` の履歴 | commit `95be6f12`（1.1.4。All Rights Reserved。利用者が今回だけ読むことを許可した） |
| Mekanism・Mekanism Generators | [mekanism/Mekanism](https://github.com/mekanism/Mekanism) の `1.20.x` ブランチ | 10.4.16（MIT） |
| Create Crafts & Additions | [mrh0/createaddition](https://github.com/mrh0/createaddition) | commit `42b6f2d`（1.3.3。Forge 1.20.1。MIT） |
| Create: Connected | [hlysine/create_connected](https://github.com/hlysine/create_connected) | commit `868374d`（1.2.2。AGPL v3.0） |
| Create Mechanical Extruder | [oierbravo/create-mechanical-extruder](https://github.com/oierbravo/create-mechanical-extruder) の枝 `mc1.20.1/dev` | commit `073408c`（1.6.11。LGPL v3.0） |
| Powah | [Technici4n/Powah](https://github.com/Technici4n/Powah) のタグ `v5.0.11` | 5.0.11（`b7343d0`。LGPL v3.0） |
| Industrial Foregoing | [InnovativeOnlineIndustries/Industrial-Foregoing](https://github.com/InnovativeOnlineIndustries/Industrial-Foregoing) の枝 `release-1.20` | 3.5.28（`87708b8`。MIT License） |
| Titanium | [InnovativeOnlineIndustries/Titanium](https://github.com/InnovativeOnlineIndustries/Titanium) の枝 `1.20` | 3.8.37（`a1a3166`。LGPL v3.0） |
| GregTech CEu Modern | [GregTechCEu/GregTech-Modern](https://github.com/GregTechCEu/GregTech-Modern) のタグ `v7.5.3-1.20.1` | 7.5.3（LGPL v3.0） |
| FTB Quests | [FTBTeam/FTB-Quests](https://github.com/FTBTeam/FTB-Quests) の `1.18/main` | commit `432babe`（1802.3.16。All Rights Reserved。利用者が今回だけ読むことを許可した） |
| Drink Beer | [lekavar/DrinkBeer](https://github.com/lekavar/DrinkBeer) の `1.17` | commit `0d34b54`（3.0.2。AGPL-3.0） |
| Milk Lib | [TropheusJ/milk-lib](https://github.com/TropheusJ/milk-lib) の `1.18` ブランチ | commit `3e37af3` |
| Catwalks Inc. | [Reoseah/catwalks-incorporated](https://github.com/Reoseah/catwalks-incorporated) のタグ `1.18.2` | commit `fc7f115`（1.3.0） |
| Doodads | [ReillyGregorio/doodads](https://github.com/ReillyGregorio/doodads) の `1.18` ブランチ | commit `f84c27b` |
| Campanion | [terraformersmc/campanion](https://github.com/terraformersmc/campanion) のタグ `v3.0.3` | commit `4dd892b` |
| Phonos | [FoundationGames/phonos](https://github.com/FoundationGames/phonos) の `1.18.2` ブランチ | commit `d303c38`（0.3+1.18.2） |
| CC:C Bridge | [tweaked-programs/cccbridge](https://github.com/tweaked-programs/cccbridge) のタグ `v1.5.1-1.18.2` | commit `4a2d26a` |
| Create: Steam 'n Rails | [Layers-of-Railways/railway](https://github.com/Layers-of-Railways/railway) の `1.18/dev` ブランチ | commit `c448fd1`（1.4.4。Create Astral の jar は 1.4.8） |
| Peripheralium | [SirEdvin/Peripheralium](https://github.com/SirEdvin/Peripheralium) の `1.18` ブランチ | commit `ee70992`（0.4.23-pre.1。Create Astral の jar は 0.4.22） |
| Unlimited Peripheral Works | [SirEdvin/UnlimitedPeripheralWorks](https://github.com/SirEdvin/UnlimitedPeripheralWorks) の `1.18` ブランチ | commit `42e2113` |
| st'ructure tools | [ProjectET/BuildingGadgets-Fabric](https://github.com/ProjectET/BuildingGadgets-Fabric) の `1.18-fabric` ブランチ | commit `1daba53`（1.0.22） |
| Sense（Astral Generators が使う） | [tobynguyen27/sense](https://github.com/tobynguyen27/sense) の `legacy` ブランチ | commit `c5a9631` |
| Minecraft・NeoForge・Fabric API | 利用者の PC の jar（Modpack のフォルダ）のクラスファイルとデータ | Minecraft 1.18.2・1.21.1、NeoForge 21.1、Fabric API 1.6.4 |

- **新しいソースを取り寄せる前に、利用者に確かめる。** 何を、どこから取るかを伝えてから取る。
- **取り寄せたソースは読むだけにする。** ビルドも実行もしない。zip は空のフォルダに1つずつ展開し、読むためのスクリプトは別のフォルダに置く。
- jar のクラスファイルは `javap` で読む。jar も、そこから書き出したものも、リポジトリに入れない。
- **読んだコードを写さない。** 規則を書類に書き、書類から自分で組む。手順・変数の名前・関数の分け方をなぞらない。とくに MIT でないもの（JDK・KubeJS・Custom Machinery・Estrogen・Copycats+・Minecraft 本体）は、書いたあとに見比べる。
- ソースから決まらないことは、各書類の「未確認事項」に残す。推測で埋めない。

## 決めたこと

- **ブロックの ID の一覧はリポジトリに入れる。** 名前とプロパティの値の範囲だけで、モデル・テクスチャ・翻訳は入れない。CI で抜けを調べられるようにするため。一覧には、取り出した jar のファイル名と版を書く。
- **`@vitest/coverage-v8` を開発用の依存に足す。** 分岐の網羅率を測るため。アプリには入らない。
