# Astral Additions の計算の規則

作成日: 2026-12-31 / Issue: #464 / 状態: 完了（2027-01-01。[verification.md](verification.md)「完了にした組」）

Astral Additions 1.5.4（Fabric 1.18.2）の、圧縮装置・ホッパー 2 種・扇風機の風での加工を計算する。[ソース](https://github.com/ethanicusss/AstralAdditions)（`cdde321`、版 1.5.3。CC0-1.0）を読んで規則を書いた。Create Astral の jar は 1.5.4 で、読んだソースより 1 つ新しい。コードは `src/calc/astraladditions/`、レシピの読み取りは `src/io/modpack/recipes/astralAdditionsRecipes.ts`。

## 圧縮装置

正面の 3×3×3 のブロックを、物 1 個にする装置。制御装置（`desizer_controller`）と、周りの枠（`desizer_base`）8 個で組む。

- `AA-DESIZER-FRAME` 制御装置の周りの 8 マスに枠があり、枠の `type` が場所に合えば組み上がる（`topleft`・`middleright` など。左右は、装置の正面から見た向き）。1 つでも合わなければ動かない。
- `AA-DESIZER-CELL` 正面の 27 マスを、上の段から、奥から手前、左から右の順にレシピの材料と比べる。左右は装置の後ろから見た向きで、枠の `type` とは逆になる。空のマスは `minecraft:bedrock` として比べる。
- `AA-DESIZER-MATCH` 27 マスすべてが、材料の物かタグに合うレシピを使う。向きを変えた並びは合わない。
- `AA-DESIZER-RESULT` 正面以外の面から赤石の信号が来ると動く。27 マスを空にして、できた物を 1 個落とす。落ちる所は、正面へ 2 マス、上へ 1 マスの所。レシピに個数が書いてあっても 1 個。
- `AA-DESIZER-MISS` 合うレシピがなければ、正面のブロックは壊れて落ちる。タグ `astraladditions:desizer_ignore_blocks` のブロックは壊れない。計算は、正面にブロックがあるときに注意を出す。

## ホッパー

- `AA-HOPPER` 16 tick ごとに動く。`andesite_hopper` は 1 回に 1 個（1.25 個/秒）。`desh_hopper` は、送るとき 16 個まで（20 個/秒）、上の入れ物から吸い込むとき 1 個（1.25 個/秒）。
- `AA-HOPPER-INVENTORY` 相手にできるのは、Minecraft の入れ物の口（`Inventory`）を持つブロックだけ。Create の入れ物と Extended Drawers とは、物をやり取りできない。
- `AA-HOPPER-SIGNAL` 赤石の信号では止まらない。

## 扇風機の風での加工

- `AA-FAN` 扇風機の風が、きらめく液体（`kubejs:shimmer`。水源と流れ）を通ると、その先の物を `astraladditions:shimmer_transmute` のレシピで変える。Create のほかの風の種類より先に決まる。
- `AA-FAN-COUNT` 物の山の個数で、使えるかと、できる数が決まる。
  - ふつうのレシピ：山の個数が、レシピの個数とちょうど同じときだけ、1 回分できる。
  - `soft_ignore_count`：レシピの個数ごとに 1 回分できる。余りは消える。
  - `ignore_count`：山が何個でも、1 回分だけできる。
  - 山の個数が分からなければ、レシピの個数ずつ来るとして、仮定に載せる。

## レシピ

- `AA-RECIPE-READ` `astraladditions:desizer` は `ingredients`（27 個まで）と `output`。`astraladditions:shimmer_transmute` は `input`（物と個数）と `output`（物の一覧）。個数を書いていなければ 1 個。

## ゲームと比べる

```
MINECIRCUIT_ASTRAL_ADDITIONS_OUT=<フォルダ> npx vitest run tests/verification/astralAdditionsRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

実物の Create Astral の写し（画面なしの Fabric 1.18.2 サーバー）に試験台を置き、生データを比べた（2026-12-31）。

- 試験台は 69 個、比べた値は 126 個。違いは 0 個。
- 圧縮装置：4 つの向きで、合う並び・左右が逆の並び・余分なブロックのある並び・枠を 1 つずつ外した形・正面が空の形を比べた。信号は、後ろの面からだけ送った。
- ホッパー：吸い込み・送り・信号・Create のデポとのやり取り。Create のほかの入れ物と Extended Drawers は、ソースを読んだだけ。
- 扇風機：3 通りの個数の決まりを、9 個の山で比べた。レシピは、試すために足した 3 個。
- 期待が「空」か 0 だけの試験台が 40 個ある（枠を外した形、正面が空の形、デポとのやり取り）。ほかの理由で動かなくても合う。枠の分は、枠がそろった同じ作りの試験台が動いたので、信号は届いていると見ている。
- `desizer_ignore_blocks` のブロックが壊れないことは、比べていない。

## 対象外

- きらめく液体に落とした物の変化（扇風機を使わないとき）。
- 手で使う道具（`chromatic_vacuum` など）。
- `jar`（1 枠の入れ物）と `prismatic_geyser`。
