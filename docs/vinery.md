# Vinery の計算の規則

作成日: 2027-01-01 / Issue: #472（全体は #440） / 状態: 完了（2027-01-01。[verification.md](verification.md)「完了にした組」）

Vinery 1.1.4（Fabric 1.18.2）の、かまど・鍋・発酵の樽・圧搾機・入れ物を計算する。コードは `src/calc/vinery/`。

[ソース](https://github.com/Let-s-Do-Collection/Vinery)の履歴の `95be6f12`（版 1.1.4、Minecraft 1.19.2 用、All Rights Reserved）を読んだ。元のコードは写さず、規則だけを書く。Create Astral の jar は 1.18.2 用で、読んだソースとは別に作られている。1.18.2 での動きは、ゲームと比べて確かめる。

設定ファイルはない。

## レシピ

- `VN-RECIPE-READ` 読む種類は 3 つ。`wood_fired_oven_cooking`（材料 3 つまで）、`pot_cooking`（6 つまで。入れ物 `container` が要る）、`wine_fermentation`（4 つまで）。時間はレシピに書いてない。Mod が決めている。
- 合うレシピが 2 つ以上あるときは、ゲームが探す順で最初のものを使う。順が分からなければ、仮定に載せる。

## 物の口

- `VN-PORTS` かまど・鍋・樽・圧搾機は、どの面からも全部の枠に出し入れできる。ホッパーで入れると、番号の若い枠から入る。燃料も材料の枠に入る。ホッパーで取り出すと、番号の若い枠から出る。できた物より先に、材料が出る。

| 機械 | 枠 |
| --- | --- |
| かまど | 0〜2 材料、3 燃料、4 できた物 |
| 鍋 | 0〜5 材料、6 入れ物、7 できた物 |
| 発酵の樽 | 0 ワインの瓶、1 できた物、2〜5 材料 |
| 圧搾機 | 0 リンゴ、1 できた物 |

- `VN-FULL` かまどと鍋は、できた物の枠に別の物があるか、64 個以上あると止まる。63 個なら作る。1 回に 3 個できるレシピでは、64 を超える。樽は、できた物の枠が空のときだけ作る。

## かまど（`wood_fired_oven`）

- `VN-OVEN-RECIPE` 材料を、枠の若い方から 1 つずつ当てる。余りの物があってもよい。同じ材料が 2 つ要るレシピは、2 つの枠に分けて入れる。
- `VN-OVEN-TICK` 1 回 240 tick。この時間は、材料の枠に物を置いた時に決まり、生データの `CookTimeTotal` に残る。`CookTimeTotal` のない生データから置くと、材料を入れ直すまで焼き終わらない。
- `VN-OVEN-FUEL` 燃料の枠が空の間は焼けない。最後の 1 個は、燃やした時に枠が空になるので、焼けない。溶岩入りバケツは、空のバケツが残るので 1 個でも焼ける。燃える時間はかまど（Minecraft）と同じ。`cherry_fence`・`cherry_fence_gate`・`stackable_log`・`fermentation_barrel` は 300 tick。
- `VN-OVEN-USE` 材料の番号と同じ番号の枠が合えば、その枠から 1 個減る。合わなければ、合う枠の全部から 1 個ずつ減る。1 回に減るのは、1 つの枠から 1 個まで。バケツや瓶の残る物は、残った物に替わる。

## 鍋（`cooking_pot`）

- `VN-POT-HEAT` 真下に、ブロックのタグ `vinery:allows_cooking_on_pot` のブロックがあり、`lit=true` のときだけ作る。タグが読めなければ、燻製器・`vinery:stove`・`vinery:wood_fired_oven`・`farmersdelight:stove` とみなす。
- `VN-POT-RECIPE` 材料の当て方は、かまどと同じ。
- `VN-POT-TICK` 1 回 600 tick。熱がなくなると、進み具合はそのまま止まる。材料が合わなくなると 0 に戻る。
- `VN-POT-VESSEL` 6 番の枠に、レシピの入れ物が要る。1 回に 1 個減る。
- `VN-POT-USE` 材料の減り方は、かまどと同じ。バケツや瓶は残らない。
- `VN-POT-FD` Farmer's Delight の調理鍋のレシピは使わない。読んだソース（1.19.2 用）には、Vinery のレシピに合わないときに使う処理がある。1.18.2 用の jar にはその処理がなく、ゲームでも何も作らなかった。

## 発酵の樽（`fermentation_barrel`）

- `VN-BARREL-RECIPE` 材料と枠を、余りなく 1 対 1 に組にする。
- `VN-BARREL-VESSEL` 0 番の枠に `vinery:wine_bottle` が要る。1 回に 1 個減る。
- `VN-BARREL-TICK` 1 回 50 tick。
- `VN-BARREL-LOAD` 1 回の時間は、生データに残らない。設計図から置いたあとと、ワールドを開き直したあとは、瓶か材料の枠に物を置き直すまで動かない。
- `VN-BARREL-USE` レシピの材料 1 つごとに、合う枠の全部から 1 個ずつ減る。同じ材料を 2 枠使うレシピでは、1 回に 2 個ずつ減る。

## ほかのブロック

- `VN-PRESS` 圧搾機は、`minecraft:apple` 1 個を 72 tick で `vinery:apple_mash` 1 個にする。レシピは使わない。
- `VN-STORAGE` `wine_rack_3`・`wine_rack_5` は 18 枠、`barrel`・`storage_pot` は 27 枠。どの面からも出し入れできる。
- `VN-SHELF` `shelf`・`wine_rack_1` は 9 枠、`wine_rack_2` は 4 枠、`wine_box` は 1 枠。1 枠に 1 個。手でだけ出し入れする。
- `VN-GRAPE` `grapevine_pot` は、ぶどうが 9 個まで入る。6 個で踏めるようになる。上で跳んで `stage=6` になると、ぶどう 3 個につき瓶 1 本の果汁を、手で取り出せる。ぶどうが 3・6・9 個でないときは取り出せない。踏み始めると、ぶどうを足せない。

## ゲームと比べる

```
MINECIRCUIT_VINERY_OUT=<フォルダ> npx vitest run tests/verification/vineryRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

試験台のワールドに、ほかのレシピと重ならない材料のレシピを足して比べる。

実物の Create Astral の写しに試験台を置き、生データを比べた（2027-01-01）。試験台は 141 個、比べた値は 1,610 個。

- 違いは 16 個。全部、Farmer's Delight のレシピを鍋に入れた 2 台の違いだった。上の `VN-POT-FD` のとおりに直した。ほかの 139 台は、違い 0 個。
- このうち 60 台は、でたらめな材料を入れたかまど・鍋・樽。材料の減り方を比べた。
- `VN-GRAPE` は、小さいサーバーで調べた（2027-01-01。`scripts/gameCheck/vineryGrapes.mjs`）。ぶどうを入れるのと瓶で取るのは、Carpet の疑似プレイヤーで行った。踏むのは、豚を落として行った。疑似プレイヤーが着地しても、鉢は変わらなかった。人が跳んだときは確かめていない。
  - 10 個めのぶどうは入らない。`stage=3` からは、1 回踏むと 1 つ進み、6 で止まる。`stage=2` は変わらない。
  - 瓶 1 本が取れるのは、`stage=6` で 3・6・9 個のときだけ。ぶどうが 3 個減る。

## 対象外

- ぶどうの育ち方と、飲み物の効果。
- 鍋で作ると向きが北に戻ること（見た目だけ変わる）。
- できた飲み物に付く、作った年のデータ。
