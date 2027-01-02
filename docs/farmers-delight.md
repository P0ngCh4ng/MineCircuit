# Farmer's Delight の計算の規則

作成日: 2026-12-31 / Issue: #460 / 状態: 1.2.5 は完了（2027-01-01。[verification.md](verification.md)「完了にした組」）。1.3.2（1.20.1 の Forge）は実装済み

Farmer's Delight（Fabric 版）1.18.2-1.2.5 の、調理鍋・コンロ・フライパン・まな板・かご・戸棚を計算する。ソース（MIT License）を読んで規則を書いた。コードは `src/calc/farmersdelight/`、レシピの読み取りは `src/io/modpack/recipes/farmersDelightRecipes.ts`。

## 版の違い

`FD-VERSION` 設計図の DataVersion で、規則の版を決める。1.20 より前は 1.2（Fabric 1.18.2 の 1.2.5）、1.20 からは 1.3（Forge 1.20.1 の 1.3.2）。下の規則は 1.2 のもの。1.3 では次が違う。

- コンロの中身は、生データの `Inventory` の中にある。1.2 は一番上の `Items`。1.3 も、`Inventory` がなければ一番上から読む。
- フライパンに `waterlogged` がある。水に浸かると、中の物を落とす。
- まな板は、同じ物を 64 個まで重ねて持つ。1 回に 1 個を切る。ホッパーやファンネルからも入る。まな板の下のホッパーは、まだ切っていない物を取り出す。切ってできた物は、まな板の上に落ちたままで、下のホッパーは拾わない。できた物は、`facing` の左の向きへ飛ぶ。
- ディスペンサーは、どの物でもまな板に使う。レシピの道具に合えば切れる。合わなければ、物は出ない。
- 調理鍋は、上のほかの全部の面から枠 8 を取り出せる。
- かごは `wooden_basket` と `bamboo_basket` の 2 種。戸棚に `mangrove`・`bamboo`・`cherry` がある。
- 設定は `config/farmersdelight-common.toml`。`overrides.enableCuttingBoardDispenserBehavior`、`overrides.stack_size.enableStackableSoupItems`、`overrides.stack_size.soupItemList`（重ねるスープの一覧）を読む。

## 熱

- `FD-HEAT` 調理鍋とフライパンは、真下のブロックが熱源のときだけ熱くなる。熱源は、ブロックのタグ `farmersdelight:heat_sources`。Modpack が読めなければ、内蔵の表（マグマブロック・溶岩入りの大釜・コンロ・溶岩・焚き火・魂の焚き火・炎・魂の炎）を使う。`lit` のあるブロックは、`lit=true` のときだけ熱い。
- `FD-CONDUCT` 真下がタグ `farmersdelight:heat_conductors`（ホッパーと Create のシュート）なら、もう 1 つ下の熱源を使う。見るのは 1 つ下まで。

## 調理鍋

- `FD-POT-SLOTS` 枠は 9 つ。0〜5 が材料、6 ができた料理、7 がよそう入れ物、8 が取り出し口。
- `FD-POT-RECIPE` 材料の入っている枠の数が、レシピの材料の数と同じで、余りなく 1 つずつ組にできれば作れる。順は関係しない。同じ物を 2 つの枠に分けて入れると、2 つの材料になる。NBT の条件のある材料（`TP-RECIPE-INGREDIENTS`）は、その NBT を持つ物だけが合う（Desolate Planet のホットココアは、水の入った瓶だけを受け付ける。#494）。
- `FD-POT-PICK` 合うレシピが 2 つ以上あれば、ゲームが探す順（create-throughput.md の `TP-RECIPE-ORDER`）で最初のもの。順が分からなければ、仮定に載せる。
- `FD-POT-TICK` 熱い間、1 tick に 1 進む。`cookingtime` に届くと、材料が各枠から 1 個ずつ減り、料理ができる。冷えると 1 tick に 2 戻る。
- `FD-POT-SERVE` 料理は、よそう入れ物が枠 7 にあれば、1 個につき 1 つ使って枠 8 に移る。なければ枠 6 にたまる。よそう入れ物は、レシピの `container`。書いていなければ、できる物を食べたあとに残る物（ボウルかガラス瓶）。どちらもない料理は、そのまま枠 8 に移る。
- `FD-POT-FULL` 枠 6 には 64 個までたまる。入らなくなるか、別の料理が残っていれば、次は作れない。枠 8 に重なるのは、ふつう 16 個まで。カボチャの詰め物（ブロック）は 1 個。
- `FD-POT-SIDES` 上の口は枠 0〜5、横の口は枠 7 に入る。下の口からは枠 8 だけを取り出せる。Lithium（0.10.3 で確認）が入っていると、下のホッパーは、あとからできた料理を取り出さない。初めから料理が入っていれば取り出す。計算は、鍋の下にホッパーがあり、Modpack に Lithium があるときに注意を出す。`config/lithium.properties` で `mixin.block.hopper` と `mixin.world.block_entity_ticking.sleeping.hopper` を両方 `false` にすると、取り出した。どちらが原因かは調べていない。

材料の空の入れ物（牛乳瓶のあとのガラス瓶など）は、横に飛び出す。計算では行き先を出さない。

## コンロ・フライパン

- `FD-STOVE` コンロは 6 個まで置いて焼く。`lit=true` で、上が空いているときだけ焼ける。上に、コンロの上面にかかる形のブロックがあると、置いた物は飛び出す。計算では、空気・水・溶岩のほかはすべてふさぐとみなし、置いた物があれば仮定に載せる。
- `FD-SKILLET` フライパンは、下が熱いときだけ焼ける。1 個の時間は、生データの `CookTimeTotal`。

どちらも、物を置けるのは手だけ。ホッパーなどからは入らない。

## まな板

- `FD-BOARD-CUT` 置ける物は 1 個。レシピの材料と道具が合うと切れて、できる物が飛び出す。`chance` は、できる物の 1 個ずつの確率。合うレシピが 2 つ以上あると、ゲームは、できる物の翻訳キーの順で選ぶ。計算では順が分からないので、仮定に載せる。
- `FD-BOARD-DISPENSER` ディスペンサーがまな板を向いていれば、中の道具で切れる。使えるのは、Minecraft のつるはし・斧・シャベル・ハサミと、この Mod のナイフ 5 種。設定 `dispenserToolsCuttingBoard` が `false` なら切れない。

## かご・戸棚

- `FD-STORAGE-SLOTS` どちらも 27 枠。どの面からも出し入れできる。
- `FD-BASKET` かごは、向いている側の 1 マスに落ちている物を拾う。赤石の信号があると止まる。

## レシピ

- `FD-RECIPE-READ` 種類は `farmersdelight:cooking` と `farmersdelight:cutting`。
  - `cooking`：`ingredients`（6 個まで）・`cookingtime`（書いていなければ 200）・`result`・`container`。
  - `cutting`：`ingredients`（1 個）・`tool`・`result`（4 つまで。`item`・`count`・`chance`）。

## 設定

`config/farmersdelight.json` の 2 つを読む。書いていなければ `true`。

- `dispenserToolsCuttingBoard`：ディスペンサーの道具でまな板の物を切れるか。
- `enableStackableSoupSize`：Minecraft のスープ 3 種が 16 個まで重なるか。`false` なら 1 個。

## ゲームと比べる

Farmer's Delight・Create・KubeJS を入れた、画面なしの Fabric 1.18.2 サーバーに試験台を置き、生データを比べた（2026-12-31）。

```
MINECIRCUIT_FARMERS_DELIGHT_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/farmersDelightRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

- 試験台は 188 個、比べた値は 554 個。違いは 0 個。
- 調理鍋のレシピ 31 個（27 個は Mod のもの、4 個は同じ材料で足したもの）と、まな板のレシピ 99 個を、全部 1 回以上動かした。
- 熱源は、18 通りの置き方で比べた。
- 確率のある `cutting` は、できる数が 0 個から上限までに入るかだけを見た。割合は数えていない。
- 設定を変えたときの動きは比べていない。初期の設定だけで比べた。
- 比べて分かったこと：カボチャの詰め物（ブロック）は 1 個しか重ならない。まな板は、レシピを翻訳キーの順に並べ直す。どちらも直した。
- 実物の Create Astral の写しでも比べた（2026-12-31）。試験台は 199 個、比べた値は 584 個。567 個が合い、17 個が違った。
  - 1 個は、Lithium のホッパーの動き（`FD-POT-SIDES`）。注意を出すようにした。
  - 12 個は、試験台が選んだ道具が Hephaestus の `tconstruct:kama` だったため。材料の生データがない道具では切れない。6 個のレシピを `minecraft:shears` で動かし直し、全部合った。
  - 4 個は、比べる間に終わる回数を、試験台が端数で期待していたため。終わる回数は、ゲームが整数の 2 回で、計算の速さと合う。
  - 試験台を直し、199 個を全部動かし直した。違いは、Lithium の 1 個だけ。

1.3.2（Forge 47.4、1.20.1）は、画面なしのサーバーで比べた（2027-01-02）。

- 初期の設定で、試験台は 202 個、比べた値は 630 個。違いは 0 個。
- 設定を変えた組も比べた。ディスペンサーで切る動きとスープの重なりを止めたもの（468 個）と、重ねるスープをキノコシチューだけにしたもの（630 個）。どちらも違いは 0 個。
- 利用者のゲームではまだ見ていない。

## 対象外

- 手での操作（コンロ・フライパン・まな板に物を置く、料理をよそう）。
- コンロとフライパンで焼いた物が何になるか（焚き火のレシピ）。
- 幸運の付いた道具で切ったときの、できる確率の増え方。
- 作物・土・堆肥の育ち方。
- Create の線から、調理鍋に物がどれだけ届くか。計算を試していないことを、そのブロックに知らせる。
