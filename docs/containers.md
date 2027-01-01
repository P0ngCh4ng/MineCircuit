# 入れ物の Mod の計算の仕様

作成日: 2026-12-31 / 更新: 2027-01-01 / Issue: #456・#470（全体は #440） / 設計: [design.md](design.md)「calc：計算プラグイン」

物の入れ物を足す小さい Mod を、1 つの計算プラグインにまとめる。枠の数、空き、中身を出し、ホッパーやファンネルで入れた物の行き先を決める。コードは `src/calc/containers/`。元のコードは写さず、規則だけを書く。

## 対象のバージョンと出典

| Mod | namespace | 版 | ライセンス |
| --- | --- | --- | --- |
| [Reinforced Chests](https://github.com/Aton-Kish/reinforced-chests) | `reinfchest` | 2.2.0+1.18（タグ `v2.2.0+1.18`） | MIT |
| [Packages](https://github.com/quat1024/packages) | `packages` | 3.4（`1.18.2` ブランチの `0d3e8c4`） | LGPL-3.0-or-later |
| [Project Table Refabricated](https://github.com/Erdragh/ProjectTableRefabricated) | `projecttable` | 1.0.3（タグ `1.0.3-build.100+mc1.18.2`） | MIT |
| [Trash Cans](https://github.com/SuperMartijn642/TrashCans) | `trashcans` | 1.0.18。読んだソースは 1.1.3.1（`fabric-1.18` の `69fbb49`） | All Rights Reserved |
| [Lootr](https://github.com/LootrMinecraft/Lootr) | `lootr` | 0.3.28.65（`fabric-1.18` の `cc70613`） | MIT |
| [CC: Restitched](https://github.com/cc-tweaked/cc-restitched) | `computercraft` | 1.100.8（`mc-1.18.x/stable` の `69a2c28`） | ComputerCraft Public License |

## Reinforced Chests

- `CT-CHEST-SLOTS` 枠の数は、銅 45、鉄 54、金 81、ダイヤモンド 108、ネザライト 108。
- `CT-CHEST-DOUBLE` 同じ種類のチェストが並ぶと、Minecraft のチェストと同じ決まりで、1 つの大きいチェストになる。枠は 2 倍。どちらの半分からも、全部の枠に出し入れできる。
- 絵は `textures/entity/reinforced_chest/<素材>/` の `single`・`left`・`right`。並びは Minecraft のチェストと同じ。

## Packages

### パッケージ（`package`）

- `CT-PACKAGE-SLOTS` 8 枠。1 枠に、その物の重なる数（最大 64）まで入る。物ごとの重なる数は分からないので 64 とみなし、仮定に載せる。
- `CT-PACKAGE-ONE` 1 種類の物だけが入る。同じ ID でも、名前などのデータが違えば別の物。空なら、最初に入った物で決まる。最初がどれかは計算しないので、仮定に載せる。
- `CT-PACKAGE-STICKY` スライムブロックかハチミツブロック（タグ `packages:sticky`）が隣にあると、空になっても物の種類を覚えていて、ほかの物を受け取らない。隣になければ、保存した `StickyStack` は使われない。
- `CT-PACKAGE-NEST` 物の入ったパッケージは、1 枠に 1 個だけ入る。空のパッケージは 64 個まで。
- `CT-PACKAGE-OVER` 生データの `realCount` が入る数より多いと、置いたときに超えた分が消える。エラーで知らせる。

### パッケージ製造台（`package_maker`）

- `CT-MAKER-SLOTS` 枠は 5 個。外側のブロック、内側のブロック、染料、銅インゴット（タグ `packages:things_you_need_for_package_crafting`）、できたパッケージ。生データの `packages$dataVersion` が 0 の古い形では、番号 3 ができたパッケージ。
- `CT-MAKER-SIDES` 上からは外側のブロック・染料・銅、横からは内側のブロック・染料・銅が入る。下からは、できたパッケージだけを取り出せる。
- `CT-MAKER-REDSTONE` 赤石の信号が入るたびに 1 個できる。4 つの材料が 1 個ずつ減る。信号が入ったままでは増えない。
- 物の通り道の計算では、入れた物はここで止まるとする。

## Project Table（`projecttable`）

- `CT-TABLE-SLOTS` 作業台の 9 枠と、入れ物の枠（9 枠の列が 2 列）。生データの番号 0〜8 が作業台の枠。作業台の枠の物は、ホッパーで取り出せない。
- `CT-TABLE-CONFIG` 設定は `config/projecttable-common.toml`。
  - `extraStorageRows`：入れ物の枠の列の数。0〜5。範囲の外なら 2。
  - `storageInteractions`：`false` なら、ホッパーなどで出し入れできない。
  - `insertIntoGrid`：`true` なら、上から入れた物は作業台の枠だけに入り、取り出せない。横と下からは入れ物の枠に入る。上から入れる場合は計算で扱わず、画面に出す。

## Trash Cans

- `CT-TRASH` ごみ箱は、入った物・液体・電気を消す。どの面からも入り、取り出せない。物だけ（`item_trash_can`）、液体だけ（`liquid_trash_can`）、電気だけ（`energy_trash_can`）、3 つとも（`ultimate_trash_can`）の 4 種類。
- `CT-TRASH-FILTER` 絞り込みは、生データ `data` の `itemFilter0`〜`8` と `liquidFilter0`〜`8`。`itemFilterWhitelist`・`liquidFilterWhitelist` が 1 なら、一覧のものだけを受け取る。0 なら、一覧のもの以外を受け取る。1 で一覧が空なら、何も受け取らないので、画面に出す。名前などのデータが付いた物は、データも同じ物にだけ当たる（1.0.18）。
- `CT-TRASH-LIMIT` `useEnergyLimit` が 1 なら、1 回に受け取る電気は `energyLimit`（初期値 10,000）まで。0 なら上限なし。

## Lootr

- `CT-LOOTR` チェスト・トラップチェスト・樽・シュルカーボックス・持ち物の箱は、どれも 27 枠。ホッパーなどで出し入れできる。隣に並べてもつながらない。
- `CT-LOOTR-FORGET` 樽とシュルカーボックスは、入った物を生データに書かない。ワールドを読み直すと、中の物が消える。
- `CT-LOOTR-LOOT` 戦利品（`LootTable`）は、プレイヤーが開いたときに、1 人ずつ別に出る。ホッパーでは取り出せない。
- `CT-LOOTR-CONVERT` Lootr が入っていると、戦利品表の付いた Minecraft のチェスト・トラップチェスト・樽・色のないシュルカーボックスは、置いたあとに Lootr のものに替わる。設計図に見つかれば知らせる。

## CC: Restitched

コンピューターとタートルのプログラムは、ワールドのフォルダにある。設計図には入らない。動き・赤石の信号・物の移動は計算せず、仮定に載せる。計算するのは物の枠だけ。

- `CT-CC-PRINTER` プリンターは 13 枠。番号 0 がインク（染料）、1〜6 が紙、7〜12 が印刷した紙。上から紙、横からインクが入り、下から印刷した紙を取り出す。
- `CT-CC-TURTLE` タートルは 16 枠。どの面からも、どの物も出し入れできる。
- `CT-CC-DRIVE` ディスクドライブは 1 枠。どの物も入り、どの面からも出し入れできる。生データでは `Items` ではなく `Item` に入る。

## ゲームと比べる

Packages・Project Table・Create・KubeJS を入れた、画面なしの Fabric 1.18.2 サーバーに試験台を置き、生データを比べた（2026-12-31）。

```
MINECIRCUIT_CONTAINERS_OUT=<フォルダ> MINECIRCUIT_MODPACK=<サーバーのフォルダ> npx vitest run tests/verification/containerRigs.test.ts
node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <フォルダ> <報告の .json>
```

- Packages と Project Table の試験台は 32 個、比べた値は 57 個。違いは 0 個。
- Project Table は、設定を変えて 2 回（`extraStorageRows` を 1 にして `insertIntoGrid` を `true`、さらに `storageInteractions` を `false`）比べた。4 個、9 件ずつで、違いは 0 個。
- 1 回目の比較で、隣に粘着するブロックがなくても `StickyStack` を使うとしていた誤りが見つかった。直した。
- Reinforced Chests は、1.18.2 の jar が CurseForge のほかの公開の置き場所に見つからない。実物の Create Astral の写しで比べた（2026-12-31）。試験台 30 個、65 件で、違いは 0 個。Packages と Project Table も一緒に動かし、合わせて 62 個、122 件で、違いは 0 個。
- Trash Cans・Lootr・CC: Restitched は、クラウドのサーバーで比べた（2027-01-01）。試験台 59 個、83 件で、違いは 0 個。電気のごみ箱の試験台は、Ad Astra の発電機を使う。1 回目の比較で、データ付きの絞り込みと、Lootr の樽とシュルカーボックスが物を書かないことが分かり、直した。
- 実物の Create Astral の写しでも、6 つの Mod をまとめて比べた（2027-01-01）。試験台 121 個、205 件で、違いは 0 個。このうち 20 個は、空になることだけを調べる。どれも、物や液体が残る試験台と同じ作りで、組にして見る。
- 入れていない Mod の試験台は、`MINECIRCUIT_CONTAINERS_ONLY`（ID の正規表現。例 `^(package|maker|table)`）で除ける。

## 対象外

- 手で物を入れる・取り出す動き。
- パッケージに入れられない物（中身のあるシュルカーボックス、4 段に重ねたパッケージ、タグ `packages:banned_from_package`）。どの物も入るとみなす。
- 製造台に入れられるブロックかどうか（透けないブロックだけが入る）。設定 `packageMakerAllowlistMode`。
- コンパレーターの信号。
- タグ `trashcans:blacklist` の物と液体（ごみ箱が受け取らない）。Mod には、このタグの中身がない。
- Lootr の設定（替えない入れ物・ディメンションの一覧）。いつも替わるとみなす。
- コンピューターのモデムと電線のつながり、モニターの大きさ。
