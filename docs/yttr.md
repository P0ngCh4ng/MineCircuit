# Yttr の計算の規則

作成日: 2027-01-01 / Issue: #466 / 状態: 完了（2027-01-01。[verification.md](verification.md)「完了にした組」）

Yttr 7.626+1.18.2（Fabric 1.18.2）の、機械・物を運ぶブロック・入れ物を計算する。コードは `src/calc/yttr/`、レシピの読み取りは `src/io/modpack/recipes/yttrRecipes.ts`。

1.18.2 のソースは All Rights Reserved なので読んでいない。[1.19.2 のソース](https://git.sleeping.town/exa/Yttr)（`ecbf8c0`、版 8.19）のうち、MIT のコード（`src/main/java`）だけを読んだ。画像とデータは読んでいない。1.18.2 の動きは、ゲームで比べて確かめた。

## 遠心分離機（`centrifuge`）

- `YT-CENTRIFUGE` 材料が 1 回分そろうと、`yttr:centrifuging` のレシピで 1〜4 種の物を作る。
- `YT-CENTRIFUGE-TICK` 燃えている間、1 tick に 1 進む。レシピの `time` に届くと 1 回分できる。
- `YT-CENTRIFUGE-SIDES` 枠は 6 つ。上から入れた物は材料（枠 0）、横から入れた物は燃料（枠 5）になる。できた物（枠 1〜4）は下から取り出せる。
- `YT-CENTRIFUGE-FUEL` 燃料は、かまどの燃料。燃料がなければ動かない。生データの `FuelTime` が残っていれば、燃料の枠が空でも動く。計算は、燃料の枠に物があれば燃料とみなす。
- `YT-CENTRIFUGE-FULL` できる物は、決まった枠に 1 種ずつ入る。どれか 1 つでも、別の物があるか 64 個を超えるなら動かない。

## 充填機（`can_filler`）

- `YT-FILLER` 弾の材料（枠 0）・`yttr:glowing_gas`（枠 1）・缶（枠 2）がそろうと動く。1 回の時間は、空の缶が 161 tick、弾の入った缶が 81 tick。缶が 1 個だけなら、120 tick と 60 tick。次のときは動かない。
  - 缶に、別の種類の弾が入っている。
  - できた缶（枠 3）が残っている。
  - 空き瓶の枠（枠 4）に、空き瓶でない物がある。
- `YT-FILLER-SIDES` 上から缶、横から弾の材料と `yttr:glowing_gas` を入れる。できた缶と空き瓶は下から取り出せる。
- `YT-FILLER-SHOTS` 1 回に入る弾の数は、`redstone` 18、`glowstone_dust` 12、`chorus_fruit` 5、`blaze_powder` 3、`gunpowder` 2、`yttr:void_bucket` 2。上限は 1024。
- `YT-CONFIG` `config/yttr.css` の `#rifle` で、`allow-fire`・`allow-void`・`allow-explode` が `off` の弾は使えない。充填機は動かない。Create Astral では、火と虚無の弾が `off`。

## 虚無のろ過器と大釜

- `YT-VOID-FILTER` `void_filter` は、7.626+1.18.2 では動かない。置いて時間を進めても、物はできなかった。1.19.2 のソースでも、時間を進める処理が呼ばれていない。
- `YT-VOID-CAULDRON` `void_cauldron` に入れた物は消える。Create の物の通り道でも、消えるとして計算する。

## シュートと浮上室

- `YT-CHUTE-MODE` `chute` の `mode` で、運ぶ向きが決まる。`take`・`drop`・`pass` は下へ、`levitate` で始まるものは上へ運ぶ。`clogged` で終わるものは通さない。上へ運ぶシュートには、浮上室からしか入らない。
- `YT-CHUTE-PATH` 入れた物は、つながったシュートを通って、すぐに先の入れ物に入る。シュートの中にはたまらない。先が空気か、当たり判定のないブロックか、向きの合う階段なら、外へ出る。
- `YT-CHUTE-CREATE` Create のシュートから入れると、ゲームでは物が増える。1・2・3・8・16 個を入れると、どれも 5 倍になった。計算は増えないとして、注意を出す。Create のファンネルでは確かめていない。
- `YT-LEVITATE` `levitation_chamber` は 5 枠。5 tick に 1 個を、上のシュートか入れ物へ送る。

## ホッパーの仲間

どれも 8 tick に 1 個を送る。

- `YT-FLOPPER` `flopper` は、向いている側の入れ物から吸い込み、下へ送る。
- `YT-FLOPPER-ABOVE` 向いている側に入れ物がなければ、上の入れ物から吸い込む。
- `YT-DOPPER` `dopper` は、上から吸い込み、向いている側と反対側へ代わる代わる送る。
- `YT-DOPPER-DOWN` 下向きの `dopper` は、物を 1 回動かすと、次の動作でゲームが異常終了する（反対の上向きが、持てない状態のため）。1.18.2 のサーバーで確かめた。手で置くと必ず横向きになるので、設計図かコマンドで置いたときだけ起きる。注意を出す。
- `YT-DOPPER-STUCK` 片側に送れないと、中がいっぱいになった所で、もう片側へも送らなくなる。
- Lithium（0.10.3 で確認）が入っていると、初めの設定のままでは、`flopper` は入れ物から吸い込まず、`dopper` は反対側にだけ送る。注意を出す。
- `YT-DOPPER-SAVE` `dopper` は中身を保存しない。設計図を置くと、中身は空になる。
- `YT-AWARE` `aware_hopper` は、覚えた作業台のレシピ（生データの `Recipe`）で物を作り、向いている側の入れ物へ送る。次のときは止まる。
  - できた物か、空き瓶などの残り物が中にある。
  - 上のマスが、中の詰まったブロックでふさがっている。計算は、上のブロックの形を知らないので仮定に載せる。
- `YT-AWARE-TICK` 1 回作るのに 100 tick、そのあと 20 tick 休む。

## 仕分け屋（`skeletal_sorter`）

- `YT-SORTER` 前と左右の 3 か所に入れ物が要る。前の入れ物から取り、額縁と同じ物は利き手（`main_hand`）の側へ、違う物は反対側へ入れる。
- `YT-SORTER-FRAME` 仕分け屋の上のマスから、前へ 0〜2 マスの所に、物を入れた額縁が要る。
- `YT-SORTER-TICK` 1 回 46 tick で、8 個まで運ぶ。

## 入れ物

- `YT-SSD` `ssd` の枠は、生データの `Slots`（1〜8）。枠ごとの上限は、先頭から 4・4・8・16・32・64・64・64。
- `YT-SSD-CREATE` Create のシュートから入れると、枠ごとの上限を超えて入る。
- `YT-DSU` `dsu` は 2×2×2 で 1 つ。45 枠。中身は、`x`・`y`・`z` が 0 のブロックが持つ。ホッパーと Create のシュートからは入らない。ホッパーで取り出せる。
- `YT-TABLE` `project_table` は 27 枠。
- `YT-INVENTORY` シュート・意識のあるホッパー・仕分け屋が使えるのは、Minecraft の入れ物の口（`Inventory`）を持つブロックだけ。Create の入れ物と Extended Drawers は使えない。`flopper` と `dopper` は、Create のデポとも物をやり取りできる。ほかの Mod のブロックは、生データがあれば入れ物とみなし、仮定に載せる。

## Create の計算とのつながり

- `YT-PORTS` Create の物の通り道は、シュート・浮上室に入った物を、先の入れ物まで運ぶ。`ssd`・`project_table` は入れ物として扱う。遠心分離機・充填機・ホッパーの仲間・大釜に届いた物は、そこで止まるとして仮定に載せる。

## レシピ

- `YT-RECIPE-READ` `yttr:centrifuging` は `ingredient`（材料と `count`）・`results`（4 つまで）・`time`。個数は省くと 1、`time` は省くと 400 tick。

## ゲームと比べる

```
MINECIRCUIT_YTTR_OUT=<フォルダ> npx vitest run tests/verification/yttrRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

クラウドの Fabric 1.18.2 サーバー（Yttr 7.626+1.18.2、Create、KubeJS）に試験台を置き、生データを比べた（2027-01-01）。試験台は 73 個、比べた値は 115 個。違いは 0 個。

実物の Create Astral の写しでも比べた（2027-01-01）。73 個・115 個のうち、99 個が合い、16 個が違った。

- 12 個（`flopper` と `dopper` の 8 台）は、Lithium のホッパーの最適化のため。`mixin.block.hopper` と `mixin.world.block_entity_ticking.sleeping.hopper` を `false` にすると、全部合った。
- 4 個（充填機の 2 台）は、`config/yttr.css` で火と虚無の弾が `off` のため。計算が設定を読むように直した。2 つを `on` にすると、全部合った。`allow-explode` を `off` にした動きは、ソースを読んだだけ。


- 止まる側の試験台が多い。ほかの理由で止まっても合うので、同じ作りで動く試験台を 1 つは置いた。
- `YT-CHUTE-CREATE`・`YT-SSD-CREATE`・`YT-FLOPPER-ABOVE` は、比べて見つけた。1.19.2 のコードだけでは分からない。
- レシピは、試すために足した 4 個を使った。Yttr に入っているレシピは使っていない。

## 対象外

- InRed の信号（`inred_*`）とランプ、レーザー。計算は、設計図に保存された状態を使う。
- `magtank`・`magtube`。
- `replicator`・`suit_station`・`screeper_nest`・`void_geyser`。
- 手で使う道具と、世界に落とした物の変化。
