# Create Crafts & Additions の電力計算の仕様

作成日: 2026-11-28 / Issue: #276 / 設計: [design.md](design.md)「Mod ごとのものを足す口」

Create Crafts & Additions（namespace `createaddition`。以下 C&A）の電力（FE）と、Create の回転とのやりとりの規則を、C&A の jar から読み取ってまとめる。2つ目の計算プラグイン（spec.md「開発の順番」7）の仕様。コードは写さず、規則だけを書く。

## 対象のバージョンと出典

| 環境 | Minecraft | C&A | 読んだもの |
| --- | --- | --- | --- |
| ATM10 | NeoForge 1.21.1 | 1.7.2 | 手元の ATM10 の `mods/createaddition-1.7.2.jar`（`META-INF/neoforge.mods.toml` の `version = "1.7.2"`） |
| Create Astral | Fabric 1.18.2 | 20230704a | 手元の Create Astral の `mods/createaddition-fabric-1.18.2-20230704a.jar`（`fabric.mod.json` の `version`） |
| Desolate Planet 1.8.6.0 | Forge 1.20.1 | 1.3.3 | 公式のソース（[mrh0/createaddition](https://github.com/mrh0/createaddition) の `42b6f2d`。MIT。リポジトリの外に置き、読むだけ。#494） |

- 1.7.2 と Fabric 版は、jar のクラスファイルを `javap -c` で読み、定数と分岐を確かめた（2026-11-28）。
- C&A のコードは MIT License（`neoforge.mods.toml`・`fabric.mod.json` の `license`）。数値はコードの中の定数なので、README の注記に出典を書いて内蔵する。テクスチャ・モデルなどの assets は使わない。
- 以下、クラス名は `com/mrh0/createaddition/` からの相対で書く。1.7.2 のクラス名（`…BlockEntity`）で書き、Fabric 版（`…TileEntity`）で違うところは「バージョンの違い」に書く。

**規則 ID。** 規則ごとに `CA-` で始まる ID を付ける。テストの名前に `[CA-…]` の形で入れる。規則の一覧にも入れる（#286。Mod ごとに分けて `tests/verification/createAdditionRules.ts`。`tests/verification/rules.test.ts` が Create の一覧と一緒に調べる）。どの規則も、ソースとの照合（A）ではなく、固定のテスト（B）と、画面なしのサーバーで比べたもの（D。#376・#237。1.3.3 は #494）で確かめた。比べ方と結果は [create-verification.md](create-verification.md)「電気をゲームと比べる」。出典は jar のクラス名か、このアプリが決めたものかを書く。

## 単位

- **電力**：FE/t（1 tick あたりの Forge Energy。Fabric 版は Team Reborn Energy の E/t だが、数は同じ）。1 秒は 20 tick。
- **蓄えた電気**：FE。
- **回転数・応力**：Create と同じ（docs/create-stress.md「単位と符号」）。

## 値の出どころ

design.md の「値の出どころ」に当てはめる。

| 値 | ① | ② | ③ |
| --- | --- | --- | --- |
| 変換の割合・上限など（Mod の定数） | Modpack の `createaddition-common.toml` | — | 内蔵の初期値（下の表） |
| モーターの回転数（個体の設定値） | 設計図の nbt（`ScrollValue`。項目がなければ 0） | — | 生データがなければ内蔵の初期値（32 RPM） |
| 発電機の回転数 | 先に走った回転の計算の結果（Create の応力） | — | 0（回っていない） |
| 電線のつながり（構造） | 設計図の nbt（接続の `nodes`） | — | — |

`CA-CONFIG-SEARCH` 設定ファイルは **共通設定**（common）で、ワールドごとではない。探す順番：

1. `config/createaddition-common.toml`
2. なければ `defaultconfigs/createaddition-common.toml`
3. なければ内蔵の初期値を使い、仮定に載せる

`CA-PROFILE` **版の見分け。** 規則と初期値は版で違うものがある（下の「バージョンの違い」）。Modpack からは C&A の版が分からないので、設計図の Minecraft の版（DataVersion）で選ぶ。2975（1.18.2）以下なら Fabric 1.18.2 版、3700（1.20.4）以下なら 1.3.3（1.20.1）、それより新しければ 1.7.2 とみなし、どれを選んだかを仮定に載せる。手元の Modpack（Create Astral・Desolate Planet・ATM10）はこれで正しく分かれる。ほかの版（Forge の 1.18.2・1.19.2 など）は確かめていない。設定ファイルにある項目は、版によらずその値を使う（Fabric 版の項目名 `connector_max_input`・`wire_length` も読む）。

## 数値の表

設定ファイルの表 `[…]` と項目名。どの版も1つのファイルに入る。1.20.1（1.3.3）の初期値は 1.7.2 と同じ。

| 項目 | 表・項目名 | 1.7.2 | Fabric 1.18.2 |
| --- | --- | --- | --- |
| 256 RPM のときの電力 | `general.fe_at_max_rpm` | 480 | 480 |
| モーター・発電機の 256 RPM のときの応力 | `general.max_stress` | 16384 | 16384 |
| モーターの回転数の上限 | `electric_motor.motor_rpm_range` | 256 | 256 |
| モーターの最小の消費 | `electric_motor.motor_min_consumption` | 8 | 8 |
| モーターが受け取れる量 | `electric_motor.motor_max_input` | 5000 | 5000 |
| モーターの中の蓄え | `electric_motor.motor_capacity` | 5000 | 5000 |
| 発電機が出せる量 | `alternator.generator_max_output` | 5000 | 5000 |
| 発電機の効率 | `alternator.generator_efficiency` | 0.75 | 0.75 |
| 圧延機の応力（SU/RPM） | `rolling_mill.rolling_mill_stress` | 8 | 16 |
| 小さい接続の入出力の上限 | `wires.small_connector_max_input`・`_max_output`（Fabric は `connector_max_input`・`_max_output`） | 1000 | 5000 |
| 小さい接続の電線の長さの上限 | `wires.small_connector_wire_length`（Fabric は `wire_length`） | 16 | 12 |
| 大きい接続の入出力の上限 | `wires.large_connector_max_input`・`_max_output` | 5000 | （ない） |
| 大きい接続の電線の長さの上限 | `wires.large_connector_wire_length` | 32 | （ない） |
| 明かり付きの接続の消費 | `wires.small_light_connector_consumption` | 1 | （ない） |
| 蓄電池の1ブロックの容量（FE） | `accumulator.accumulator_capacity` | 2,000,000 | 2,000,000 |
| 蓄電池の組の幅の上限 | `accumulator.accumulator_max_width` | 3 | 3 |
| 蓄電池の組の高さの上限 | `accumulator.accumulator_max_height` | 5 | 5 |
| 蓄電池の入出力の上限 | `accumulator.accumulator_max_input`・`_max_output` | 5000 | 5000 |

## ブロック

計算で扱うブロック。プロパティは、ゲームが保存する全部（`createBlockStateDefinition`）。

| ブロック | ID | プロパティ | 役目 |
| --- | --- | --- | --- |
| 電気モーター | `electric_motor` | `facing`（6向き）・`powered` | 電気で回す動力源 |
| 発電機（オルタネーター） | `alternator` | `facing`（6向き） | 回転で電気を作る |
| 圧延機 | `rolling_mill` | `facing`（水平4向き） | 回転を使う機械（電気は使わない） |
| 接続（小さい） | `connector` | `facing`・`mode`（`none`・`push`・`pull`）・`rotation`・`variant`（`default`・`girder`）。Fabric は `facing`・`mode` だけで、`mode` に `passive` がある | 電線の端 |
| 大きい接続 | `large_connector` | 小さい接続と同じ（1.7.2 だけ） | 電線の端 |
| 明かり付きの接続 | `small_light_connector` | 小さい接続と同じに `powered`（1.7.2 だけ） | 電線の端。明かりに電気を使う |
| 蓄電池 | `modular_accumulator` | `top`・`bottom` | 電気を蓄える。積んでつなげられる |
| 蓄電池（古い形） | `accumulator` | `facing`（水平4向き） | 電気を蓄える（Fabric 版の古いブロック） |
| クリエイティブの電源 | `creative_energy` | なし | いくらでも電気を出す |

`rotation` は NodeRotation の名前の小文字（`none`・`y_clockwise_90` など）。仕掛け（コントラプション）で動かしたときに、電線の向きを直すのに使う。

上の表にない C&A のブロック（テスラコイル・携帯電力インターフェースなど）は、どれだけ電気を使うかが分からない（`CA-UNKNOWN-BLOCK`）。電気を受け取れる位置にあれば、受け取れる上限を使う量として数える（`CA-UNKNOWN-USE`）。

## Create の回転とのやりとり

モーター・発電機・圧延機は Create の回転のネットワークに入る。計算は Create の応力のプラグイン（docs/create-stress.md）が行い、C&A のブロックの形と値は、C&A のプラグインが「Create のアドオンの表」（design.md「Mod ごとのものを足す口」）で渡す。

| 規則 | ブロック | 回転軸 | 軸の口 | 値 |
| --- | --- | --- | --- | --- |
| `CA-KIN-MOTOR` | 電気モーター | `facing` の軸 | `facing` の面だけ | 動力源。生む回転数は下、容量は `max_stress / 256` = 64 SU/RPM |
| `CA-KIN-ALTERNATOR` | 発電機 | `facing` の軸 | 1.7.2 は軸の両側、Fabric と 1.20.1 は `facing` の面だけ | 消費 `max_stress / 256` = 64 SU/RPM |
| `CA-KIN-ROLLING-MILL` | 圧延機 | `facing` の軸 | 軸の両側 | 消費 `rolling_mill_stress`（1.7.2 は 8、Fabric は 16 SU/RPM） |

- `CA-MOTOR-SPEED` **モーターの回転数。** 生データの `ScrollValue`（−256〜256）。生データに `ScrollValue` がなければ 0（ゲームは項目がないと 0 と読む）。生データそのものがなければ、置いたときの初期値の 32。符号は Create のクリエイティブモーターと同じで、`facing` が軸の負の向き（`down`・`north`・`west`）なら逆にする（`GeneratingKineticBlockEntity.convertToDirection`）。
- `CA-MOTOR-ACTIVE` **モーターが回るか。** ゲームは、止まっているモーターに `2 × 消費` より多くの電気が溜まり、`powered` が false なら回し始める。回っている間は毎 tick 消費の分を使い、足りないか `powered` が true になると止まる（`ElectricMotorBlockEntity.tick`）。計算では：
  - 保存された状態（`saved`）：生データの `active` が true なら回っている。`active` がなければ回っているとみなし、仮定に載せる。
  - 動かしたとき（`running`）：`powered` が false なら回し始めるとみなす。そのあと、電気が足りないネットワークのモーターは止めて、回転を計算し直す（`CA-MOTOR-SETTLE`）。
  - どちらの見方でも、電気の来る道がないモーターは回さない（`CA-MOTOR-FEED`）。
- `CA-MOTOR-FEED` **電気の来る道。** モーターが回る（Create の動力源になる）のは、次の両方を満たすときだけ。道の向きに沿ってたどり、回転の計算の前に、設計図の形だけで調べる（「計算の手順」1）。満たさなければ回転数 0 の動力源にし、警告を出す（`CA-MOTOR-NO-POWER`）。
  1. 電気の入口がある：モーターに付いた `push`（Fabric 版は `passive` も）の接続か、隣の発電機・クリエイティブの電源（`CA-ADJ-OUTPUT`）か、上下の隣の蓄電池（`CA-ACC-OUTPUT`）。
  2. 電気の出どころから、道の向きに沿ってモーターまで届く。出どころは、発電機・クリエイティブの電源・電気を出せて蓄えのある蓄電池（`CA-STORED`）。発電機が回っているかは、ここでは見ない（`CA-MOTOR-SETTLE` で見る）。

  ゲームは中の蓄え（`energy`）が `2 × 消費` を超えないと回し始めないので、入口のないモーターは、保存した状態で `active` が true でも、蓄えを使い切ると止まる。計算では最初から止まっているとみなす。
- `CA-MOTOR-SETTLE` **足りないモーターを止める（動かしたとき）。** 回転の計算のあと、発電機の回転数で電力を数え、電気が足りないと決まったネットワーク（`CA-NET-SHORTAGE` のエラー）の足りないモーター（`CA-FLOW`）を全部止めて、回転を計算し直す。止めたモーターで回していた発電機も止まるので、ほかのネットワークも足りなくなれば、それも止める。止めるモーターがなくなるまで繰り返す（止めたモーターは回し直さないので、繰り返しは必ず終わる）。このアプリが決めた規則で、次を仮定に載せる。
  - ゲームでは、足りないネットワークでも一部のモーターは回ることがある（蓄えの分け方による）。計算では全部止める。足りないモーターが時々回って次の発電機を回すと、その先のモーターは回り続けることもある（画面なしのサーバーの `ca-3-network-short`。#376）。
  - 止めたあとに別の過負荷が解けて電気が足りるようになっても、回し直さない。
  - 保存された状態（`saved`）では止めない。保存した時点の `active` を使い、足りなければ問題に出すだけ。
- 発電機と圧延機は、Create の機械と同じく、ネットワークの回転数で応力を数える。

## 電力の規則

### 作る量と使う量

- `CA-ALT-OUTPUT` **発電機の作る量。** `floor(fe_at_max_rpm × |回転数| / 256 × generator_efficiency)` FE/t。回転数は整数に切り捨ててから使う（`AlternatorBlockEntity.getEnergyProductionRate`）。回っていない・過負荷で止まっているなら 0。初期値で 256 RPM なら 360 FE/t、32 RPM なら 45 FE/t。画面なしのサーバー（Fabric 版）で 30〜64 RPM の7通りを測り、隣のモーターに溜まる量が一致した（#376）。
- `CA-ALT-MIN-SPEED` **発電機が動く回転数。** Fabric 1.18.2 版と 1.20.1 の発電機は、Create の中速（`create-server.toml` の `kinetics.stats.mediumSpeed`。初期値 30 RPM）より遅いと電気を作らない（`AlternatorBlock.getMinimumRequiredSpeedLevel` が `MEDIUM`）。画面なしのサーバーで、29 RPM では 0、30 RPM では上の式どおりだった。1.7.2 版にはこの条件がなく、16 RPM でも作った（#376）。Create の応力のプラグインが `CalcRotation.tooSlow` で渡す。
- `CA-MOTOR-USE` **モーターの使う量。** `max(fe_at_max_rpm × |設定の回転数| / 256, motor_min_consumption)` を整数に切り捨てた FE/t（`ElectricMotorBlockEntity.getEnergyConsumptionRate`）。ネットワークの回転数ではなく、モーターの設定の回転数で決まる。初期値で 32 RPM なら 60 FE/t、256 RPM なら 480 FE/t、4 RPM なら 8 FE/t。設定が 0 RPM か、回っていなければ 0。
- `CA-LIGHT-USE` **明かり付きの接続。** `small_light_connector_consumption`（1 FE/t）。
- `CA-CREATIVE` **クリエイティブの電源。** いくらでも出す。1.20.1 の電源は、隣の電気の口を最初の tick に一度だけ覚える。隣に蓄電池を置いたあとで蓄電池が組を作ると、口が新しくなり、電源は出すのをやめる。隣のブロックが変わるか、電源を置き直すと、また出す（画面なしのサーバーで確かめた。#494）。計算では、いつも出すとする。

### 電気の通り道

- `CA-ADJ-OUTPUT` **隣へ出す。** 発電機とクリエイティブの電源は、6面の隣のブロックのうち電気を受け取れるものへ、毎 tick 出す（`AlternatorBlockEntity.tick`。発電機は1つの面あたり `generator_max_output` まで）。モーター・蓄電池は、どの面からでも受け取る。接続が受け取るかは `CA-CONNECTOR-SIDE`・`CA-CONNECTOR-MODE`。
- `CA-CONNECTOR-SIDE` **接続が付いているブロック。** 接続は `facing` の向きの隣のブロック（`pos + facing`）と電気をやりとりする（`AbstractConnectorBlockEntity.updateExternalEnergyStorage`）。1.7.2 の `pull` の接続は、付いていない面でも、隣の発電機・クリエイティブの電源・蓄電池が自分から出した電気を受け取る。Fabric 版と 1.20.1 は受け取らない。
- `CA-CONNECTOR-MODE` **接続の向き。** `mode` が `pull` なら付いているブロックから電線へ取り込み（1 tick に入力の上限まで）、`push` なら電線から付いているブロックへ出す（出力の上限まで）。`none` ならやりとりしない（`AbstractConnectorBlockEntity.networkTick`）。
  - `passive` は Fabric 版だけで働く。自分からは動かず、隣が出した電気だけを受け取る：発電機・クリエイティブの電源からは取り込み、蓄電池からは取り込まない。付いているブロックがモーター・蓄電池なら、`push` と同じに電線から出す。1.7.2 と 1.20.1 の `passive` の接続は電気を通さないので、`none` とみなす。
- `CA-CONNECTOR-PAIR` **接続から接続へ。** 接続が、別の接続に付いているとき（`facing` の隣が接続のとき）も電気が通る。
  - Fabric 版：互いに向かい合っていて、出す側が `push`・`passive`、受ける側が `pull`・`passive` のとき。
  - 1.7.2 と 1.20.1：`push` の接続が `pull` の接続に付いているか、`pull` の接続が `push` の接続に付いているとき。1.7.2 は相手の `facing` を問わない。1.20.1 は、互いに向かい合っているときだけ。`pull` のほうだけが付いているときは、使う量が相手の電線の網に伝わらず、網がためておける分（網の接続1つにつき 10 FE/t）までしか通らない。
- `CA-WIRE-NODES` **電線。** 接続の生データの `nodes` に、電線1本につき1つの項目がある：`id`（この接続の口の番号）・`other`（相手の口の番号）・`type`（電線の種類。0 銅・1 金・2 エレクトラム・3 飾り）・`x`・`y`・`z`（相手の接続の位置。**この接続からの相対位置**）。相手が設計図の範囲の外なら、その電線は計算に入れず、警告に出す。相手の位置に接続がないときも警告。
- `CA-WIRE-MUTUAL` **両端の電線。** ゲームは電線を張ると、両方の接続の `nodes` に書く。片方にしかない電線は、版で扱いが違う。Fabric 版と 1.20.1 は、片方にあれば電気が通る。1.7.2 は、相手の `nodes` に、こちらを指し、口の番号（`id` と `other`）も合う項目がなければ通らない。通らない電線は計算に入れず、警告に出す。
- `CA-WIRE-LENGTH` **電線の長さ。** 2つの接続の位置の距離の2乗が、2つの接続の長さの上限の小さいほうの2乗を超える電線は、ゲームでは張れない（`IWireNode.connect` の `LONG`）。設計図にあればエラーに出す。設計図を読み込んで置いたときは、長すぎる電線でも電気は通るので、電気の計算には入れる。
- `CA-WIRE-LARGE` **大きい接続どうし。** 大きい接続どうしを銅の電線でつなぐことはできない（`REQUIRES_HIGH_CURRENT`）。1.7.2 は、飾りの電線でもつなげない。設計図にあればエラーに出す。これも、置いてしまえば電気は通るので、電気の計算には入れる。
- `CA-ACC-FORM` **蓄電池の組。** 並んだ `modular_accumulator` は、ゲームが置いたときに1つの組にまとめる（`CAConnectivityHandler`）。底は正方形で幅 3 まで、高さ 5 まで。1つの角から、入る数が一番多い幅で作り、組に入らなかった蓄電池は別の組になる。組の中は、どのブロックからも電気を出し入れできる。計算では、生データの `Controller` を見ずに組を作り直し、仮定に載せる。
- `CA-ACC-OUTPUT` **蓄電池から隣へ出す。** 蓄電池は、組の一番上の段の上と、一番下の段の下の隣へ、自分から電気を出す（`accumulator_max_output` まで）。横へは出さない。`top`・`bottom` は、ゲームが組を作るときに書き直すので、設計図の値を使わない。
- `CA-NET-GROUP` **ネットワーク。** 電気の道（`CA-ADJ-OUTPUT`・`CA-CONNECTOR-…`・`CA-WIRE-…`・`CA-ACC-…`）でつながったブロックを1つの電力のネットワークにする。道には向きがあるので、同じネットワークでも電気が届くとは限らない（`CA-FLOW`）。

### ネットワークごとの釣り合い

- `CA-FLOW` **道の向きと上限を守って届く量。** 電気の道は、出す側・受ける側・上限（FE/t）を持つ。電気の出どころから、道の向きと上限を守って、使う量を全部届けられるかを調べる（最大流）。届かないモーターと、そのモーターと電気を分け合うモーターは「足りない」とする。どのモーターが先に受け取るかは、ゲームの動く順で変わるため。このアプリが決めた数え方。
- `CA-NET-SUPPLY` **入る量。** 発電機の作る量の合計。発電機から接続を通すものは、接続ごとに入力の上限で頭打ちにする。クリエイティブの電源があれば足りるとする。
- `CA-NET-DEMAND` **出る量。** 回るモーター（`CA-MOTOR-ACTIVE`・`CA-MOTOR-FEED` を満たすもの。`CA-MOTOR-SETTLE` で止めたものも、止める前の量で数える）と明かり付きの接続の使う量の合計。
- `CA-UNKNOWN-USE` **使う量の分からないブロック。** 計算で扱わない C&A のブロック（`CA-UNKNOWN-BLOCK`。圧延機は除く）が、電気を受け取れる位置にあれば、受け取れる上限まで使うとみなす：向いている `push` の接続ごとにその出力の上限、隣の発電機・クリエイティブの電源ごとに `generator_max_output`。足りないのに足りると出さないための、このアプリが決めた数え方。分かっている量とは分けて持ち、まとめに「ほかに最大 … FE/t」と出す。仮定にも載せる。
- `CA-CONNECTOR-LIMIT` **接続の上限。** 1つの接続を通る量が、その接続の上限（入力か出力）を超えるなら、上限までしか通らない。警告に出す。
  - Fabric 版は、取り込んだ電気を出力の上限までしか電線へ渡さないので、取り込める量は入力と出力の上限の小さいほう。
  - 1.7.2 は、隣の発電機・クリエイティブの電源と、上下の隣の蓄電池からは、接続が取り込む分と、隣が自分から出す分の両方が入る。合わせて入力の上限の2倍まで通る。
- `CA-STORED` **蓄電池の蓄え。** 電気を出せる蓄電池（`pull` の接続か、`CA-ACC-OUTPUT` で受け取る隣があるもの）の蓄えた量は、生データの `EnergyContent` の中の `energy` の合計（どちらの版も `EnergyContent: {energy: 数}` と保存する。画面なしのサーバーで確かめた。#376）。`EnergyContent` がない蓄電池は空とみなし、仮定に載せる（蓄えがあるとはみなさない）。
- `CA-NET-SHORTAGE` **足りない。** 使う量（分かっている量）を全部は届けられないとき（`CA-FLOW`）：
  - 電気を出せる蓄電池の蓄え（`CA-STORED`）があれば警告にして、今の蓄えで空になるまでの時間（`蓄え / 足りない量` tick を分にしたもの）を添える。
  - 蓄えがなければ（蓄電池がない・空）、エラー「電気が足りません」。ゲームのモーターは、作る量が 0 なら止まり、0 でなければ、溜まっては回り、使い切っては止まるのを繰り返す（画面なしのサーバーで、どちらの版でも確かめた。#376）。文もこの2つで分ける。作る量は足りていて、接続の上限か道の向きのために届かないときは、文を「接続の上限か、電気を出し入れする向きのために、電気が足りません」に変える。動かしたときは、足りないモーターを止める（`CA-MOTOR-SETTLE`）。
  - 分かっている量では足りるが、`CA-UNKNOWN-USE` の上限まで足すと足りないときは、警告「使う量の分からないブロックが上限まで使うと足りない」。モーターは止めない。
- `CA-NET-SURPLUS` **余る。** 入る量が出る量より多ければ、余りは蓄電池に溜まる。蓄電池がなければ、余りは使われない（発電機の中の蓄えが満ちる）。余りはまとめの行に出し、問題には出さない。
- `CA-MOTOR-NO-POWER` **電気が来ていないモーター。** `CA-MOTOR-FEED` を満たさないので回さないモーターは警告。入口がないときと、つながったネットワークに発電機・蓄えのある蓄電池・電源のどれもないときで文を分ける（足りないエラーにはしない。組み立て途中で出やすいため）。
- `CA-ALT-IDLE` **回っていない発電機。** 回転の計算の結果で回転数が 0 の発電機は警告。

## 計算の手順

電気 → 回転 → 電気の順に数える（#286）。

1. **電気の形（回転の前）。** Create の応力のプラグインがアドオンの表を作るとき、C&A の表は接続と電線から電力のネットワークを作り（`CA-NET-GROUP`）、モーターごとに `CA-MOTOR-ACTIVE` と `CA-MOTOR-FEED` で回すかを決める。回転数は使わない。
2. **回転。** Create の応力のプラグインが回転を計算する。モーター・発電機・圧延機は、アドオンの表から回転のネットワークに入る（`CA-KIN-*`）。
3. **止めて計算し直す（動かしたときだけ）。** Create のプラグインは回転の結果をアドオンの表に渡す（アドオンの表の `settle`。design.md「アドオンの表」）。C&A の表は発電機の回転数で電力を数え、止めるモーターが増えたら（`CA-MOTOR-SETTLE`）答える。Create のプラグインは、表が「増えた」と答えなくなるまで回転を計算し直す。
4. **電気。** C&A の電力のプラグインが走る。先に走ったプラグインの結果の回転（`CalcResult.rotations`）から、発電機の位置の回転数を引く（design.md「プラグインの順番と、前の結果」）。回転の結果がなければ（Create の計算が走らなかった・失敗した）、発電機は回っていないとみなし、仮定に載せる。ネットワークごとに入る量と出る量を数え、問題・まとめ・プローブを出す。手順 3 で止めたモーターは、そのネットワークが足りないので、プローブに「止まる（電気が足りない）」と出る。

保存された状態では手順 3 を行わないので、足りないネットワークのモーターも回したまま、問題に出す。

## 結果の形

- まとめ：電力のネットワークごとの行（「電力 1：発電 360 FE/t / 使用 60 FE/t」。ネットワークのタブに出す）と、全体の合計。
- プローブ：発電機（回転数・作る量）、モーター（設定の回転数・使う量・回っているか）、接続（ネットワーク・上限・電線の数）、蓄電池（容量・蓄えた量）。同じネットワークのブロックは同じ `network` の番号にする。
- 問題：上の `CA-` の規則のエラー・警告。

## 生データ（nbt）の項目

| ブロック | 項目 | 型 | 意味 |
| --- | --- | --- | --- |
| 電気モーター | `ScrollValue` | int | 設定の回転数（Create の `ScrollValueBehaviour`） |
| 電気モーター | `active` | byte（真偽） | 回っているか |
| モーター・発電機 | `energy` | int | 中の蓄え（`InternalEnergyStorage`） |
| 接続 | `nodes` | list（compound） | 電線（`CA-WIRE-NODES`） |
| 蓄電池 | `EnergyContent`・`Controller`・`Size`・`Height` | — | 蓄えた量と、積んだ形（計算では蓄えた量だけを見る） |

### 画面で変えられる項目

| ブロック | 項目 | 範囲 | 初期値 |
| --- | --- | --- | --- |
| 電気モーター | 回転数（`ScrollValue`） | −256〜256（`motor_rpm_range`） | 32 |

## 回転・反転

- `CA-TF-NODES` 範囲を回す・反転するときは、接続の `nodes` の相対位置（`x`・`z`）を同じように回す・反転する。相手が範囲の外に出る電線は、行き先が分からないので `unresolved` にする（design.md「範囲の編集」）。
- ブロック状態の `facing` はバニラの規則で回す。`rotation` は変えない（ゲームは `rotation` を、仕掛けで動かしたときに電線の向きを直すのに使う。アプリは生データの位置を直接直すので、`rotation` を足すと二重に回る）。

## バージョンの違い

| 項目 | 1.7.2 | Fabric 1.18.2 |
| --- | --- | --- |
| 接続の種類 | 小さい・大きい・明かり付き | `connector` だけ |
| 接続のプロパティ | `facing`・`mode`・`rotation`・`variant` | `facing`・`mode` |
| 接続の `passive` | なし | あり（`CA-CONNECTOR-MODE`） |
| 接続から接続へ | 片方が付いていればよい | 向かい合わせのときだけ（`CA-CONNECTOR-PAIR`） |
| 片方の `nodes` にだけある電線 | 通らない | 通る（`CA-WIRE-MUTUAL`） |
| 接続が取り込める量 | 入力の上限（隣が自分から出すなら2倍まで） | 入力と出力の上限の小さいほう（`CA-CONNECTOR-LIMIT`） |
| 発電機の軸の口 | 軸の両側 | `facing` の面だけ |
| 発電機が動く回転数 | 決まりなし | Create の中速（初期値 30 RPM）以上（`CA-ALT-MIN-SPEED`） |
| 圧延機の応力 | 8 SU/RPM | 16 SU/RPM |
| 電線の網の中の蓄え | ネットワークごとに 80,000 FE（`connector_network_internal_buffer`）。計算では、`CA-CONNECTOR-PAIR` の引き出す側にだけ使う | なし |
| 小さい接続の上限・電線の長さ | 1000 FE/t・16 | 5000 FE/t・12 |

1.20.1（1.3.3）は、次のほかは 1.7.2 と同じ。

- 接続は、付いている面だけで電気をやりとりする（`CA-CONNECTOR-SIDE`・`CA-CONNECTOR-PAIR`）
- 片方の `nodes` にだけある電線も通る（`CA-WIRE-MUTUAL`）
- 大きい接続どうしを、飾りの電線でつなげる（`CA-WIRE-LARGE`）
- 発電機の軸の口は `facing` の面だけで、中速より遅いと電気を作らない（`CA-ALT-MIN-SPEED`）
- サーボモーター（`servo_motor`）と電動ポンプ（`electric_pump`）がない

Forge 1.20.1 のサーバーで、電気の試験台 456 個と、上限を変えた設定の 36 個、電線の置き方 1,008 通りを比べ、違いは 0 個だった（#494）。

計算は `CA-PROFILE` で選んだ版の値を使う。

## まだ扱わないもの

- テスラコイル（充電）・携帯電力インターフェースなどの使う量：使い方で変わるので数えず、受け取れる上限で数える（`CA-UNKNOWN-USE`）。
- 圧延・充電・液体の燃料のレシピは、この書類では扱わない。Create の物・液体の計算で扱う（[create-addons.md](create-addons.md)「Crafts & Additions の機械」。#364）。1.21.1 の版ではまだ扱わない。
- 電線の描画、電線を張る道具（つなぐツール）。
- モーター・発電機の回る部品のモデル（部品のモデルの表）。
- 他の Mod の電気のブロック（FE を使うもの）。
- ソースとの照合（A）。
- 1.7.2 で、別々に保存した蓄電池（`Controller` も `Height` もないもの）を並べて置くと、組になるときに蓄えがなくなる。ゲームが保存した設計図では起きないので、計算では蓄えが残るとする。
- Fabric 版で、蓄電池のあるネットワーク。画面なしのサーバーでは、蓄電池の 100,000 FE が数秒でなくなり、そのあとは、作る量 45 FE/t に対して 120 FE/t を使うモーターが回り続けた（#376）。原因は調べていない。計算は、蓄えがなくなれば足りないとする。1.7.2 版では、足りない分（75 FE/t）だけ減り、計算と一致した。
- 接続が付いている先のブロックがなくなったとき（空気）に、ゲームで接続が外れるか（ソース未確認。今は外れないとみなす）。
