# Cooking for Blockheads の計算の規則

作成日: 2027-01-01 / Issue: #470（全体は #440） / 状態: 完了（2027-01-01。[verification.md](verification.md)「完了にした組」）

Cooking for Blockheads 12.2.0（Fabric 1.18.2）の、オーブン・トースター・入れ物・牛乳・台所のつながりを計算する。コードは `src/calc/cookingforblockheads/`。

[ソース](https://github.com/TwelveIterationMods/CookingForBlockheads)の `1.18.x`（`43ece2b`、版 12.2.2、All Rights Reserved）を読んだ。元のコードは写さず、規則だけを書く。12.2.0 の動きは、ゲームで比べて確かめた。

## 値の出どころ

- `CB-CONFIG` 設定は `config/cookingforblockheads.toml` を読む。なければ内蔵の初期値を使い、仮定に載せる。使うのは次の 7 つ。
  - `ovenCookTimeMultiplier`（1）、`ovenFuelTimeMultiplier`（0.33）、`ovenRequiresCookingOil`（false）
  - `largeCounters`（false）、`cowJarMilkPerTick`（1）、`compressedCowJarMilkMultiplier`（9）、`sinkRequiresWater`（false）
- `disallowOvenAutomation` という項目もある。読んだソースでは、どこからも使われていない。計算でも使わない。

## オーブン（`oven`）

- `CB-OVEN-PORTS` 枠は 20 個。番号 0〜2 が材料、3 が燃料、4〜6 ができた物、7〜15 が焼く所、16〜19 が道具。上から材料、横から燃料が入り、下からできた物を取り出せる。向きは関係ない。
- `CB-OVEN-RECIPE` 焼けるのは、かまどのレシピで食べ物ができる物。ほかに、できる物が砂糖とケーキのレシピも焼ける。焼けない物は、上から入らない。Mod の物が食べ物かは、ファイルからは分からない。焼けるとみなして仮定に載せる。
- `CB-OVEN-TICK` 9 個を同時に焼く。1 個は 200 tick × `ovenCookTimeMultiplier`。材料は 1 tick に 1 個ずつ、空いた焼く枠へ移る。焼き終わると、次の材料が入るまで 1 tick かかる。速さは、最大で（焼く時間 + 1）tick に 9 個。
- `CB-OVEN-FUEL` 燃料の燃える時間は、かまどの時間 × `ovenFuelTimeMultiplier`（小数は切り捨て）。焼く物があるときだけ燃料を使う。焼いている数が少なくても、燃料の減り方は同じ。`ovenRequiresCookingOil` が `true` なら、タグ `balm:cooking_oil` の物だけが燃料になり、もとの時間は 800 tick。燃える時間が分かるのは、石炭・木炭・石炭ブロック・溶岩入りバケツ・ブレイズロッド・乾燥した昆布ブロック・棒・竹・木材。ほかの物は燃料とみなし、残りの数には入れずに仮定に載せる。
- `CB-OVEN-POWER` 電気の改造（`HasPowerUpgrade`）が付いていると、焼いている間、1 tick に 1 E を使って燃える。ためられるのは 10,000 E。電気がなければ、燃料を使う。
- `CB-OVEN-FULL` できた物の 3 枠に入らないと、焼く枠に残る。

## ほかのブロック

- `CB-STORAGE` 枠の数は、カウンターと戸棚が 27（`largeCounters` が `true` なら 54）、冷蔵庫とかごが 27、香辛料の棚が 9、道具掛けが 2。どの面からも出し入れできる。冷蔵庫を 2 つ積むと、画面では 1 つになる。ホッパーは、つながっている 1 つだけに届く。
- `CB-TOASTER` トースターは 2 枠。1 回 1,200 tick。手で入れて手で動かす。できた物は上に飛び出す。物の口はない。
- `CB-MILK` 牛の瓶は、1 tick に `cowJarMilkPerTick` mB ずつ牛乳が増える。圧縮した牛（`CompressedCow`）なら `compressedCowJarMilkMultiplier` を掛ける（小数は切り捨て）。牛の瓶も牛乳の瓶も 32,000 mB まで。液体の口はない（12.2.0 の Fabric 版）。
- `CB-SINK` 流しの水は、`sinkRequiresWater` が `false` なら減らない。`true` なら 16,000 mB までためて使う。液体の口はない。
- `CB-KITCHEN` 調理台は、隣どうしでつながる台所のブロックを使う。上だけは、1 マス空けた 2 つ先ともつながる。
  - つながるもの：カウンター・戸棚・冷蔵庫・かご・香辛料の棚・道具掛け・オーブン・流し・牛乳の瓶・牛の瓶・まな板・角・調理台・台所の床。
  - 床からは、2 つ上とはつながらない。
  - トースターと、吊り戸棚の角（`hanging_corner`）は、つながらない。

## ゲームと比べる

```
MINECIRCUIT_COOKING_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/cookingForBlockheadsRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

クラウドの Fabric 1.18.2 サーバー（Cooking for Blockheads 12.2.0、Balm 3.2.6、KubeJS）に試験台を置き、生データを比べた（2027-01-01）。試験台は 59 個、比べた値は 86 個。違いは 0 個。

- 実物の Create Astral の写しでも比べた（2027-01-01）。試験台 59 個、86 件で、違いは 0 個。台所の 100 通りは、実物では比べていない。
- 設定を 5 か所変えて（焼く時間 0.5、燃料 0.77、大きいカウンター、牛乳 5、圧縮した牛 2.5）もう一度動かした。計算は合った。
- `CB-SINK` は、水 500・3,000・16,000 mB の流しから、水を 20 回まで取り出して比べた（2027-01-01。`scripts/gameCheck/cookingSink.js`）。`sinkRequiresWater` が `false` なら 20 回とも取れて、水は減らない。`true` なら 0・3・16 回。
- 台所のつながりは、ブロックをでたらめに並べた 256 通りで比べた。調理台と流しの全部の状態を、1 回以上置いた。`MINECIRCUIT_KITCHEN_OUT=<.js のパス>` を付けて同じテストを動かすと、KubeJS のスクリプトができる。つながった入れ物・流し・牛乳・まな板の数と、オーブンがあるかが、100 通りとも合った。
- 物と液体の口がある面は、ゲームに聞いた（`scripts/gameCheck/blockDump.mjs`）。

## 対象外

- 調理台の画面で作れる料理の一覧。
- オーブンの道具の枠と、冷蔵庫の改造（氷・保存）。
- Mod の設定ファイル（`cookingforblockheads/compat/*.json`）が足す、オーブンのレシピ・燃料・つながるブロック。
- ほかの Mod からオーブンへ電気を送ること。
