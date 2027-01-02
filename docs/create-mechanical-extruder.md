# Create Mechanical Extruder の計算の規則

作成日: 2027-01-02 / Issue: #494 / 状態: 実装済み（サーバーでの比較は済み。利用者のゲームではまだ見ていない）

Create Mechanical Extruder 1.6.11（Forge 1.20.1、Create 6.0.6 以降）の押し出し機（`mechanical_extruder`）を計算する。この Mod のブロックはこの 1 つだけ。コードは `src/calc/createextruder/`。回転と応力は、Create に渡すアドオンの表で計算する（[design.md](design.md)「アドオンの表」）。

[ソース](https://github.com/oierbravo/create-mechanical-extruder)（GNU LGPL v3.0）の枝 `mc1.20.1/dev` のコミット `073408c` を読んだ。元のコードは写さず、規則だけを書く。規則の一覧は `tests/verification/extruderRules.ts`。

## 設定

`CX-CONFIG` `config/create_mechanical_extruder-common.toml` を読む。なければ内蔵の初期値を使う。

| 項目 | 初期値 | 意味 |
| --- | --- | --- |
| `mechanical_extruder.stressImpact` | 4 | 応力（SU/RPM） |
| `mechanical_extruder.cycle` | 200 | 1 回の動きの長さ |

`minimumSpeed` もあるが、ゲームは使わない。回転数の下限は、レシピの `min_speed` だけで決まる。

## 回転と材料

- `CX-SHAFT` 軸は正面（`facing`）の向きと同じ。シャフトの口は、正面の反対の 1 面だけ。
- `CX-SIDES` 材料は、正面から見て左右の 2 ブロック。左右は入れ替えてもよい。上と正面は見ない。材料は減らない。
- `CX-MATCH` 左右の 2 つが、レシピの材料 2 つと合うときだけ動く。ブロックは、namespace を除いた名前で比べる。液体は、液体の ID で比べる。片側が空なら、材料が 1 つのレシピがあっても動かない。
- `CX-PICK` レシピが真下のブロック（`catalyst`）を決めていれば、そのブロックがあるときだけ使う。下のブロックを決めているレシピは、決めていないレシピより先に使う。同じ材料のレシピがほかにもあれば、ゲームの順で選ぶ。順が分からなければ、仮定に載せる。
- `CX-FILTER` フィルターの物を付けると、その物を作るレシピだけを使う。Create のフィルター（`create:filter` など）の中身は読まず、どれも通すとみなす。仮定に載せる。
- `CX-CONDITION` 回転数の絶対値が `min_speed` より小さいと止まる。`min_height`・`max_height`・`biome` は、設計図からは分からない。満たしているとみなし、仮定に載せる。

## 速さ

`CX-CYCLE` 1 tick に進む量は、1 + 59 × 回転数 ÷ 512 の小数を切り捨てた数。半分は、`cycle` ÷ 2 の小数を切り捨てた数。1 回の tick は、次の合計になる。

- 始めと終わりと、次を始めるまでの 3 tick
- 半分 ÷ 進む量（小数を切り上げる）
- 残り ÷ 進む量（小数を切り捨てる）

| 回転数 | 16 | 64 | 128 | 256 |
| --- | --- | --- | --- | --- |
| 1 回の tick（`cycle` が 200） | 103 | 28 | 16 | 10 |

- `CX-RATE` 1 回で、結果の数だけできる。`chance` があれば、その確率でできる。アプリは平均を出す。
- `CX-BONKS` `requiredBonks` があるレシピは、その回数で 1 つできる。
- `CX-FULL` できた物は中の 1 枠にたまる。ちょうど 64 個のときと、別の物が入っているときに止まる。3 個ずつ増えるなど、64 個ちょうどにならないレシピは止まらず、64 個を越えてたまる。
- `CX-PORT` 中の枠からは、どの面からも取り出せる。入れることはできない。

取り出したあとの物の流れは、計算しない。作る速さだけを出す。

## レシピ

`CX-RECIPE-READ` 種類は `create_mechanical_extruder:extruding`。`ingredients`（物・タグ・液体）・`result`・`catalyst`・`requiredBonks`（なければ 1）・`min_speed`・`min_height`・`max_height`・`biome` を読む。

KubeJS は、`event.custom(...)` の JSON だけを読む。`event.recipes.create_mechanical_extruder.extruding(...)` の形は読まず、読めないレシピとして出す。

## ゲームと比べる

Forge 47.4 の画面なしのサーバーに、Create 6.0.8 と Create Mechanical Extruder 1.6.11 を入れて比べた（2027-01-02）。試験台は `tests/fixtures/createextruder/`。

| 設定 | 試験台 | 比べた値 | 違い |
| --- | --- | --- | --- |
| 初期値 | 38 | 81 | 0 |
| `stressImpact` 7.5、`cycle` 97 | 35 | 75 | 0 |

4 つの向きの全部、回転数ごとの 1 回の長さ、液体との組み合わせ、フィルター、止まる条件、ホッパーでの取り出しを見る。試験台の数は、`cycle` で割り切れる回転数の数で変わる。

書き出し方。

```
MINECIRCUIT_EXTRUDER_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/extruderRigs.test.ts
```

比べるのは `scripts/gameCheck/astralGenerators.mjs`（試験台の形が同じ）。`support.mjs` がまとめて動かす（[version-support.md](version-support.md)）。
