# Create: Connected の計算の規則

作成日: 2027-01-02 / Issue: #494 / 状態: 実装済み（サーバーでの比較は済み。利用者のゲームではまだ見ていない）

Create: Connected 1.2.2（Forge 1.20.1）のブロック 92 個を、Create の計算に入れる。コードは `src/calc/createconnected/`。Create に渡すアドオンの表と同じ形で書く（[design.md](design.md)「アドオンの表」）。

[ソース](https://github.com/hlysine/create_connected)（GNU Affero General Public License v3.0）のコミット `868374d` を読んだ。元のコードは写さず、規則だけを書く。規則の一覧は `tests/verification/createConnectedRules.ts`。

面の向きは、東・上・南を正、西・下・北を負とする。

## 設定

`AD-CN-STRESS` ワールドの `serverconfig/create_connected-server.toml` を読む。なければ内蔵の初期値を使い、仮定に載せる。

| 項目 | 初期値 |
| --- | --- |
| `stressValues.v1.impact.<ブロック>`（SU/RPM） | `kinetic_battery` は 64。ほかは 0 |
| `stressValues.v1.capacity.<ブロック>`（SU/RPM） | `kinetic_battery` は 32。`crank_wheel` と `large_crank_wheel` は 8 だが、ゲームは使わない（`AD-CN-CRANK`） |
| `stressValues.v1.brakeActiveStress`（SU/RPM） | 16384 |
| `batteryDischargeRPM` | 64 |
| `batteryCapacity`（SU×時間） | 512 |
| `vesselHeatMultiplier` | 0.5 |
| `vesselBoilerStressMultiplier` | 0.8125 |
| `vesselMaxLevel` | 18 |

`AD-CN-SCROLL` ブロックの目盛りは、生データの `ScrollValue`。生データがなければ、そのブロックの初期値を使う。生データがあって項目がなければ 0。

## 回転

- `AD-CN-PARALLEL` 平行ギアボックス（`parallel_gearbox`）は、軸に沿わない 4 つの面を同じ速さで回す。符号が同じ面は同じ向き、違う面は逆の向き。
- `AD-CN-SIXWAY` 6 方向ギアボックス（`six_way_gearbox`）は、6 つの面を回す。軸に沿わない面は、軸の面の 2 倍の速さ。同じ組の中の向きは、平行ギアボックスと同じ。軸の面とほかの面の間では、逆になる。応力は、回転が入ってきた面の回転数で決まる。
- `AD-CN-BRASS` 真鍮のギアボックス（`brass_gearbox`）は、平行ギアボックスと同じ。`face_1_flipped`〜`face_4_flipped` が `true` の面だけ逆に回る。番号は、軸に沿わない面を、下・上・北・南・西・東の順に数えたもの。
- `AD-CN-INVERTED` 逆クラッチ（`inverted_clutch`）は、信号がないと切れ、信号があるとつながる。逆ギアシフト（`inverted_gearshift`）は、信号がないと逆に回し、信号があるとそのまま回す。
- `AD-CN-CENTRIFUGAL` 遠心クラッチ（`centrifugal_clutch`）は、回転数が目盛り以上でつながる。初期値は 64。目盛りが負なら、その絶対値以下でつながる。止まっているときはつながらない。
- `AD-CN-FREEWHEEL` フリーホイールクラッチ（`freewheel_clutch`）は、目盛りの向きに回るときだけつながる。0 は負、1 は正の回転数。
- 遠心クラッチとフリーホイールクラッチは、切れているときは、`facing` の反対の面だけがつながる。`facing` の側から回しても、自分は回らない。
- `AD-CN-OVERSTRESS` 過負荷クラッチ（`overstress_clutch`）は、応力が足りないと切れる。切れるまでの tick は目盛りで、初期値は 1。2 つ以上あれば、短いものが先に切れる。切れた状態（`state=uncoupled`）は残る。信号があると切れず、切れていたものも戻る。
- `AD-CN-SHEAR` シアピン（`shear_pin`）は、応力が足りないと壊れる。5 tick で壊れるとして、過負荷クラッチとの順を決める。同じつながりに 2 つ以上あると、どれが先に壊れるかは決まらない。計算は 1 つだけを壊し、仮定に載せる。
- `AD-CN-BRAKE` ブレーキ（`brake`）は、信号があると `brakeActiveStress` の応力をかける。信号がなければシャフトと同じ。
- `AD-CN-CHAIN-COG` チェーンの歯車（`encased_chain_cogwheel`）は、小さい歯車とチェーンドライブを兼ねる。Create のチェーンドライブともつながる。
- `AD-CN-CRANK` クランクの車輪（`crank_wheel`・`large_crank_wheel`）は、ハンドルと歯車を兼ねる。回しているとみなして、仮定に載せる。32 RPM。生データの `Backwards` が真なら逆。容量は、この Mod の設定でなく、Create の設定の `copper_valve_handle` の値（初期値は 8 SU/RPM）。
- `AD-CN-BRIDGE` 回転の橋は、入る側（`kinetic_bridge`）と出る側（`kinetic_bridge_destination`）が別のつながりになる。入る側は 2 の（目盛りの絶対値 ÷ 10）乗の応力（SU/RPM）をかける。目盛りの絶対値が 40 からは小数を切り捨てる。初期値は 40（16 SU/RPM）。出る側は、入る側と同じ回転数で回し、同じ値の容量を出す。
- `AD-CN-BATTERY` 電池（`kinetic_battery`）は、信号がないとためる。ためている間は、`facing` の面だけがつながり、応力をかける。信号があると、`batteryDischargeRPM` で `facing` の面を回す。向きは目盛り（0 か 1）で決まる。満タンでためるときと、空で出すときは、両側をシャフトとして通す。残量は時間で変わるので、保存した残量のままとして、仮定に載せる。
- `AD-CN-CROSS` クロスコネクター（`cross_connector` と、ケースの付いた 2 種）は、自分では回らない。軸に沿わない 2 方向のシャフトを、それぞれまっすぐ先へ通す。並べると、続けて通す。
- `AD-PASS` シャフトを先へ通すブロックがあれば、両側のブロックは、隣にあるときと同じ規則でつながる。歯車のかみ合いは通さない。

## 物

- `AD-CN-CHUTE` 真鍮のシュート（`brass_chute`）は、Create のシュートと同じに動く。違いは、上の入れ物から 1 回に 64 個まで取り出すこと。シュートは 16 個。
- `AD-VAULT` 縦の保管庫（`item_silo`）は、Create の金庫と同じに組になる。長い向きが縦になる。枠の数と、幅・長さの上限は金庫と同じ。金庫とは組にならない。
- `AD-PASSTHROUGH` 入れ物の接続口（`inventory_access_port`）と入れ物の橋（`inventory_bridge`）は、自分では物を持たない。付けた入れ物の口になる。
  - 接続口は、`target` と `facing` の向きの入れ物 1 つにつながる。橋は、`axis` の両側の入れ物につながる。
  - 橋に入れた物は、負の側（西・下・北）から先に入る。いっぱいになると、もう片方に入る。計算は先の方だけに入れて、仮定に載せる。
  - 橋の面には、それぞれフィルター（生データの `Filters`）がある。合わない側には入らない。片方のフィルターに合えば、フィルターが空の側には入らない。
  - 取り出すときは、つながっている入れ物の物が出る。
  - 信号があると、出し入れできない。
  - 先が別の接続口か橋なら、つながらない。
  - ブロック状態の `attached`・`attached_negative`・`attached_positive` は見ない。隣の入れ物から知らせが来たときだけ決め直される。設計図を置いただけでは `false` のままで、それでも物は通った。

## 液体

- `AD-TANK` 横置きのタンク（`fluid_vessel`・`creative_fluid_vessel`）は、`axis` の向きに長い組になる。断面は 3×3 まで、長さは Create の流体タンクの高さの上限まで。`axis` の違うものとは組にならない。Create の流体タンクとも組にならない。
  - ボイラーにすると、熱は真下の全部のブロックの合計に `vesselHeatMultiplier` をかけて、小数を切り捨てる。上限は 18。
  - 切り捨てたあとが 0 で、弱い熱の源があれば、弱い熱になる。
  - 段階は、熱・水・大きさ（タンクの数 ÷ 4）・`vesselMaxLevel` の一番小さいもの。
  - エンジンの効率に `vesselBoilerStressMultiplier` をかける。弱い熱でもかける。
  - クリエイティブの横置きのタンクに付けたエンジンは回らない。

## ほかのブロック

- `AD-CN-PLAIN` コピーのブロック（`copycat_…`）、ダッシュボード、扇風機の触媒、信号のブロックなどは回らず、物と液体の口もない。水浸しのブロックが管の液体をふさぐかは、覆っている面で決まる。
- 扇風機の触媒は、Create のタグに入っている。Modpack を読めば、タグで風の種類が決まる。Modpack がないときは扱わない。
- 信号を出すブロック（連続パルス発生器など）の信号は計算しない。

## 回転と反転

`AD-CN-TRANSFORM` 範囲を回す・反転するとき、次を面と一緒に移す。

- 真鍮のギアボックスの、逆にした面。軸に沿って反転すると、逆にした面が全部入れ替わる。
- チェーンの歯車の、チェーンの向きと端。
- 横置きのタンクの、負と正の端。コピーのハーフブロックの `type`。コピーの縦の段の角。
- 入れ物の橋の軸と、フィルターの面。ゲームは、橋を回しても軸を変えない。アプリは、両側の入れ物から外れないように軸も回す。

## ゲームと比べる

Forge 47.4 の画面なしのサーバーに、Create 6.0.8 と Create: Connected 1.2.2 を入れて比べた（2027-01-02）。

| 組 | 試験台 | 何を見るか |
| --- | --- | --- |
| 規則 | 417 | 規則ごとの形。回転数・応力・物の行き先・1 分あたりの数（`tests/fixtures/createconnected/`） |
| 回るブロックの全部の状態 | 295 | 回転数・応力・真鍮のシュートの物の行き先 |
| 回らないブロックの全部の状態 | 1,394 | 出し入れの口と、状態が残るか |
| 回転と反転 | 2,427 | 11 通りに回した結果 |

違いは 0 個。次は比べていない。

- 置いてもその状態のまま残らないもの（回転と反転の 397 個）と、試験台のない状態。理由は [create-verification.md](create-verification.md) の表に書いた。
- 回転と反転のうち、入れ物の橋の 36 個。上に書いたとおり、ゲームと違う結果にしている。

設定の応力・容量・電池・横置きのタンクの値を変えた組も、417 個で比べた。違いは 0 個。このとき、6 方向ギアボックスの応力と、クランクの車輪の容量の読み方の誤りを見つけて直した。

真鍮のシュートの 1 分あたりの数は、計算 2,749・2,411・10,997・9,645 個に対して、ゲームは 2,743・2,400・10,971・9,600 個だった。

規則の組の書き出し方。

```
MINECIRCUIT_CONNECTED_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/createConnectedRigs.test.ts
```

4 つの組は、`support.mjs` がまとめて動かす（[version-support.md](version-support.md)）。物の流れを比べるときは、補充の間隔を短くする（`FLOW_STEP=5`）。60 秒ごとの補充では、真鍮のシュートが先に入れ物を空にする。
