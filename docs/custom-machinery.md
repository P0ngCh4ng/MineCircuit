# Custom Machinery の機械の計算の仕様

作成日: 2026-12-26 / Issue: #363 / 設計: [design.md](design.md)「Mod ごとのものを足す口」「アドオンの表」

Custom Machinery は、Modpack の作者が JSON とスクリプトで独自の機械を作るための Mod。Create Astral の独自の機械（蒸留塔・電解槽・蒸気タービンなど 17 種）はこれで作られている。機械の種類はアプリに持たず、利用者の Modpack の定義とレシピを読んで計算する。コードは写さず、規則だけを書く。

## 対象のバージョンと出典

手元の Create Astral（Fabric 1.18.2）の jar のクラスファイルを `javap` で読んだ（2026-12-26）。ソースのリポジトリは取得していない。ほかの版は確かめていない。

| Mod | namespace | 版 | ライセンス |
| --- | --- | --- | --- |
| Custom Machinery | `custommachinery` | 0.8.9 | LGPL-3.0 |
| Custom Machinery Create | `custommachinerycreate` | 1.0.2 | LGPL-3.0 |

周りの形の向きは、Create Astral に付いている見本の設計図4つでも確かめた（2026-12-26。電解槽・シマー精製機・石の成長室は形が合い、蒸留塔は形が合って、火の付いたバーナーが足りない）。設計図はリポジトリに入れない。

**規則 ID。** `CM-` で始まる ID を付ける。一覧は `tests/verification/customMachineryRules.ts`。どの規則もソースとの照合（A）はない。固定のテスト（B）に加え、動くか止まるかを変える 11 個は、画面なしのサーバー（Fabric 1.18.2。上の版）のゲームと比べて合わせた（D。2026-12-27。create-verification.md「Custom Machinery の機械をゲームと比べる」）。

## 計算するもの

- 機械ごとに、周りの形とブロックの条件に合うレシピ、1回の時間、毎秒の使う量とできる量を出す。合うレシピがなければ、一番近い形と違う所を問題に載せる。
- 応力を使う機械・作る機械（Custom Machinery Create）を、Create の回転のネットワークに入れる。
- 物・液体・電気が機械まで届くかは調べない。材料は足りているとみなす。

## 機械と定義

設計図の機械は、どれも同じブロック `custommachinery:custom_machine_block` で、どの機械かは生データの `machineID` で決まる。

- `CM-DEFINITION` 機械の定義は、データパックの `data/<namespace>/machines/<名前>.json`。アプリは `kubejs/data/` と、Modpack のフォルダの `datapacks/<パック>/data/` を読む。両方にあれば `datapacks/` のものを使う。jar の中とワールドの中の定義は読まない。定義がなければ、問題に「この Modpack では動きません」と載せる。
- `CM-FACING` 機械の向きは、ブロック状態の `facing`。

## レシピ

- `CM-RECIPE` レシピの種類は `custommachinery:custom_machine`。`machine`（機械の ID）、`time`（tick）、`priority`（省略は 0）、`requirements`（条件の並び）を読む。条件の種類に namespace がなければ `custommachinery:` を付ける。応力の条件の種類は `custommachinery:contraption`。種類を読めない条件と、負の数の応力の条件は、その条件だけを飛ばす。知らない種類の条件は、ゲームに登録されているか分からないので、`CM-OTHER` と同じに扱う。周りの形が読めないときは `CM-STRUCTURE`。
- `CM-KUBEJS` KubeJS の `event.recipes.custommachinery.custom_machine(機械, 時間)` と、続けて書く `requireItem`・`produceFluid`・`requireSU`・`requireStructure`・`requireBlock` などを、JSON と同じ条件に直す。`.chance(n)`・`.delay(n)` はすぐ前の条件に付く。`.jei()` のあとの条件は表示だけのもので、動きには使わない。引数を読めない条件（負の数の `requireSU`、読めない比べ方の `requireBlock` など）があるレシピは入れず、数えて仮定に載せる。ゲームは、そこでスクリプトのその処理を止める。そのレシピは、読めない条件より前の条件だけで残る。この残り方は計算しない。
- `CM-RECIPE-ORDER` 機械は、`priority` の大きいレシピから試す。応力を使わないレシピが先に動けば、応力を使うレシピは動かない。同じ `priority` の中の順は確かめていない。
- `CM-OTHER` 燃料・時刻・天気・空・レッドストーン・明るさ・バイオーム・ディメンション・エンティティ・コマンドなどの条件は確かめない。満たしているとみなし、仮定に載せる。

## 時間と量

- `CM-TIME` `time` が T のレシピは、1回にちょうど T tick かかり、終わるとすぐに次を始める。毎秒の量は「1回の量 × 確率 × 20 ÷ T」。毎 tick の条件（`fluid_per_tick`・`energy_per_tick`）は、T を掛けて1回の量にする。
- `CM-FLUID-UNIT` 液体の量は、ローダーの単位で書かれている。Fabric（`config/fabric/` がある Modpack）は 81 で 1 mB、ほかは 1 で 1 mB。画面には mB で出す。

## 周りの形

- `CM-STRUCTURE` `custommachinery:structure` の `pattern` は、外側から順に、段（下から上）・z・x の並び。`m` が機械、空白はどのブロックでもよい。ほかの文字は `keys` の書き方のブロックが要る。`pattern` は機械が南を向いているときの形で、機械の向きに合わせて上から見て時計回りに回す（西 90°、北 180°、東 270°）。`m` のない形と、`keys` に書き方のない文字がある形は、レシピごと読まない。
- `CM-INGREDIENT` ブロックの書き方は `ID`・`ID[名前=値]`・`ID{生データ}`・`#タグ`。`#` のない名前も、その ID のブロックがなければタグとして読む（アプリはブロックの一覧を持たないので、設計図にも、どのタグの中にもない ID をタグとみなす）。書いてあるプロパティだけを比べる。生データも、書いてある項目だけを比べる。形の中の `facing` は、水平の4向きだけのブロック（かまどなど）なら形と一緒に回す。上下にも向くブロック（樽・クリエイティブモーターなど）と、機械のブロックの `facing` は回さない。`axis` も回さない。上下にも向くかは、Modpack のブロック状態の定義に `up`・`down` があるかで決める。定義を読めなければ回すとする。`#` 付きのタグは、1.18.2 では読めない。形に使うとレシピごと読まず、`CM-BLOCK` の `filter` に使うとその項目だけを飛ばす。ほかの版は確かめていないので、読めるとする。
- 形は毎 tick 調べられる。途中で壊れると機械は止まる。

## ブロックの条件

- `CM-BLOCK` `custommachinery:block` の `action: check` は、`pos` の範囲（6つの数。3つなら1マス）にあって `filter` に合うブロックを数え、`comparator` で `amount`（省略は 1）と比べる。`whitelist` が false なら、`filter` に合わないブロックを数える。`comparator` は `>>`・`>=`・`==`・`<=`・`<<`（`GREATER` などの名前でもよい）で、省略と、読めない書き方は `>=`。範囲は機械の向きに合わせて回す。`filter` の中の `facing` は回さない。

## 応力

- `CM-STRESS-SIDES` Custom Machinery Create が入っていれば、どの機械も Create の回転とつながる。軸は y。設定は、定義の `components` の `custommachinery:contraption`（namespace は省ける）で決まる。なければ、どの面もつながり、応力は 0。軸の口は `config` の `top`・`bottom`・`front`・`back`・`left`・`right` で決まり、`none` はつながらない。書いていない面は `default`、それもなければつながる。`left` は機械の正面から時計回りの面、`right` は反時計回りの面。止まっているときの応力は `stress_impact`（省略は 0）。
- `CM-STRESS-IN` `requireSU(回転数, 応力)`：回転数の絶対値が、小数を切り捨てた値以上で、過負荷でないときに始まる。進むには、切り捨てない値以上が要る。64.9 と書いて 64 RPM で回すと、始まるが進まず、ほかのレシピにも移らない。始まってからの応力は「応力」SU/RPM。応力の条件がないレシピの間は、止まっているときの応力のまま。
- `CM-STRESS-OUT` `produceSU(回転数, 応力)`：動いている間、その回転数で回り、「応力」SU/RPM を供給する。使う応力は 0 になる。使う条件と作る条件が両方あるレシピは、後に書いたものだけが回転に効く（使う条件の回転数は、どちらの順でも要る）。
- `CM-SAVED` 見方が「動いているとき」なら、材料があるとみなして、条件に合う最初のレシピで動かす。「保存した状態」なら、生データの `status` が `running` の機械だけを動かす。
- 1回の計算の中で、動かすと決めたレシピは変えない。応力を使うレシピは、回転を計算したあとに届いた回転数で決め、回転を計算し直す。

## 対象外

- `CM-PORTS` 機械は、どの面からも物・液体を受け取るとみなし、そこで止める。設計図に機械があれば、使い道を計算しないことを仮定に載せる。ゲームの口は、機械の定義で変わる。
- 機械へ物・液体を入れる向き（面ごとの出し入れの設定）と、機械の中の枠の数・タンクの容量。
- 機械から機械への液体の流れ。
