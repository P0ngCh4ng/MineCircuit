# 主要な工業系 Modpack に対応する計画

作成日: 2027-01-01

目的：主要な工業系 Modpack を、Forge・NeoForge・Fabric のどれでも読み込み、設計図を作って計算できるようにする（2027-01-01 の利用者の希望）。1 つの Modpack に対応する手順は [version-support.md](version-support.md)。この書類は、どの組み合わせを、どの順で使えるようにするかを決める。順番は案で、利用者はまだ決めていない。

## 考え方

Modpack ごとに作ると、終わらない。次の 3 つに分け、作ったものを使い回す。

1. **土台**：Minecraft の版とローダーの組み合わせごとに 1 回作る。jar・レシピ・設計図の読み方と、ゲームと比べるサーバー。
2. **Mod**：Mod と版ごとに 1 回作る。規則・計算・試験台。同じ Mod は、どの Modpack でも使う。
3. **Modpack**：設定とスクリプトの違いだけを見る（`/support-modpack`）。

## 組み合わせと、今の状態

| Minecraft・ローダー | 主な Modpack | サーバー | 試験台 |
| --- | --- | --- | --- |
| 1.18.2 Fabric | Create: Astral | ある | 全部の Mod |
| 1.21.1 NeoForge | All the Mods 10、FTB StoneBlock 4 | ある | Create だけ |
| 1.20.1 Forge | Monifactory、TerraFirmaGreg-Modern、Star Technology、All the Mods 9 | ある（Forge 47.4） | Create の試験台・全部の状態・規模の大きい設計図・1 枚にまとめた 171 区画と、Mekanism の電気と機械と、AE2 のチャンネルと電力と、Powah の電気とオーブと、Industrial Foregoing の機械と発電機と、GregTech の電気と 1 ブロックの機械と蒸気の機械と、液体と物のパイプ。違い 0。利用者のゲームではまだ |
| 1.18.2 Forge | CABIN | まだ作っていない | ない |
| 1.19.2 Forge | まだ調べていない | まだ作っていない | ない |
| 1.16.5 Forge | Create: Above and Beyond | Java 8 が要る | ない |
| 1.12.2 Forge | Nomifactory、Supersymmetry、Divine Journey 2 | 同上 | ない |
| 1.7.10 Forge | GT New Horizons | 同上 | ない |

Modpack の版とローダーは、2027-01-01 に配布元のリポジトリ（Monifactory・Nomifactory・Supersymmetry・Divine Journey 2・CABIN・TerraFirmaGreg-Modern）か [ModDex の一覧](https://moddex.gg/modpacks/automation-processing)で見た。All the Mods 9 は、ほかの資料で確かめていない。

Forge 1.20.1 の Modpack は、47.4 の Forge を使っている（Monifactory は 47.4.28、TerraFirmaGreg-Modern は 47.4.13）。サーバーも 47.4 にした。Forge の配布元は、応答が遅いときと、ほかの配布元の部品に 404 を返すときがある。`setup.mjs` は、そのとき Maven Central から取る（ハッシュを確かめる）。

## 1.12.2 より前

土台の作りが大きく違う。ほかの組み合わせと同じ手順では進められない。

- 1.13 で、ブロックの ID と状態の決まりが変わった。今の読み込みは、1.18.2 と 1.21.1 の設計図でしか確かめていない。
- 1.7.10 には、ストラクチャーブロックの `.nbt` がない。ほかの形の設計図を読む機能が要る。
- Create は 1.12.2 と 1.7.10 にない。計算は GregTech などを新しく作る。

## 順番（案）

1. **1.20.1 Forge の土台**。工業系の Modpack が多い。Create の試験台の違いは 0 にした。
2. **多くの Modpack に入っている Mod**：Mekanism、Applied Energistics 2、GregTech CEu Modern、Immersive Engineering、Industrial Foregoing、Powah。1.20.1 Forge と 1.21.1 NeoForge の両方に版がある（Modrinth で見た）。Mekanism・Applied Energistics 2・GregTech・Industrial Foregoing・Powah は公開ライセンス。Immersive Engineering は、LICENSE の本文を見てから決める。
   - Applied Energistics 2：15.4.12（Forge 1.20.1）のチャンネルと電力は、計算を作ってゲームと比べた（[ae2.md](ae2.md)）。違い 0。利用者のゲームではまだ。1.21.1 NeoForge はまだ。
   - Mekanism：電気と、物・気体・液体を作る機械と、液体と気体の管と、物の輸送管と、熱と、誘導マトリクス・ダイナミックタンク・蒸発塔・ボイラー・蒸気タービン・核分裂炉・核融合炉・SPSと、仕分け機・レーザー・QIO は、計算を作ってゲームと比べた（[mekanism.md](mekanism.md)。2027-01-02）。残りは、mekanism.md の「まだ計算しないもの」に書いた。
   - Powah：発電機と原子炉と、ケーブルとエンダーセルと、ロッドとオーブは、計算を作ってゲームと比べた（[powah.md](powah.md)。2027-01-02）。
   - Industrial Foregoing：機械と発電機とレーザードリルは、計算を作ってゲームと比べた（[industrial-foregoing.md](industrial-foregoing.md)。2027-01-02）。コンベヤ・トランスポーター・ブラックホールの入れ物は、まだ。
   - GregTech CEu Modern：7.5.3 の電気と 1 ブロックの機械と蒸気の機械と、液体と物のパイプは、計算を作ってゲームと比べた（[gregtech.md](gregtech.md)。2027-01-02）。組み立てる形・カバーは、まだ。
3. **1.20.1 Forge の Modpack を 1 つ、最後まで通す**。
4. **1.21.1 NeoForge**：2 の Mod を使い回す。
5. **1.19.2・1.18.2・1.16.5 の Forge**。
6. **1.12.2 と 1.7.10**：別に設計する。

## Forge 1.20.1 で試した結果（2027-01-01）

Forge 47.4.32 と Create 6.0.8 のサーバーで、今ある試験台を置いて比べた（`servers.json` の `forge-1.20.1`）。

- 回転と応力：試験台 131 個、値 1,644 個。違い 0 個。
- 物：物を落とした回 90 回、入れ物 682 個。違い 0 個。
- KubeJS のスクリプトがレシピを変えるとき：レシピの試験台など 26 個。違い 0 個。

初めは回転 47 個と物 113 個が違った。原因は 2 種類あった。

アプリの誤り（直した）：

- 6.0 の 1.20.1 の属性フィルターの書き方（`attributeId`）を読めなかった（`TP-FILTER-ATTRIBUTE`）。
- 中の物のないリストフィルターと、付呪のある物を比べるリストフィルターを、0.5.1 の決まりで読んでいた（`TP-FILTER`）。
- 組み立て工程の繰り返しの初期値を 1 にしていた。1.20.1 は 5（`TP-SEQ-READ`）。
- レシピを探す順を調べていなかった（`TP-RECIPE-ORDER`）。
- NeoForged が配る 1.20.1 の版で、ローダーの jar のタグを読めなかった。

試験台の書き方の違い（直した）：液体、フィルター、チェーンコンベアの生データを、1.20.1 の Forge が保存する形にした。

そのあと、残りの比較も済ませた（同じ日。詳しくは [create-verification.md](create-verification.md)）。

| 比べたもの | 数 | 違い |
| --- | --- | --- |
| ブロックの一覧と、プロパティの値 | 643 個 | 1.21.1 と同じ |
| ブロックの全部の状態 | 試験台 14,115 個 | 1。1.21.1 と同じ、計算で扱わないパッケージャー |
| 規模の大きい設計図と、機械ごとの速さ | 55 個 | 0 |
| 置き方 | 1,212 通り | 0 |
| 回転・反転 | 222,310 回 | 0（分かっている違いを除く） |
| 回した生データ | 816 項目 | 0 |
| チェーンコンベアと仕掛け | 24 項目 | 0 |
| レシピの中身 | 2,571 個 | 0 |
| スクリプトとデータパックで変えたレシピの中身 | 2,745 個 | 0（分かっている違い 3 個を除く） |
| タグ | 685 個 | 4（確かめるためだけのタグ。KubeJS があると、ゲームが捨てるタグを残す） |

ここで見つけて直したアプリの誤り：

- 泥を作るミキサーのレシピで、材料の種類 `create:block_tag_ingredient` を読めず、材料がないとしていた（`TP-RECIPE-INGREDIENTS`）。
- OpenLoader のフォルダを読んでいなかった（`TP-RECIPE-DATAPACKS`）。
- KubeJS 2001 のスクリプトの読み方が、25 個のレシピで違った（`TP-KJS-FLUID-FIRST`・`TP-KJS-ITEMS`・`TP-KJS-SETTERS`・`TP-KJS-ERRORS`）。

## 実物の Modpack で試した結果（2027-01-02。途中）

Desolate Planet 1.8.6.0（Forge 47.4.20、Mod 151 個）を、`support.mjs` でサーバーに入れて比べた。進み具合は [modpacks/desolate-planet-1.8.6.0.md](modpacks/desolate-planet-1.8.6.0.md)。最初に通す Modpack は、まだ決まっていない。

| 比べたもの | 初めの違い | 直したあとの違い |
| --- | --- | --- |
| タグ | 261 個 | 18 個 |
| レシピの中身（22,274 個） | 6,640 個 | 92 個 |
| Create の規則の試験台（137 個。物の行き先 683 か所） | 14 か所 | 2 か所 |

直したアプリの誤り：

- NeoForge の設定も持つ Mod が 1 つでもあると、NeoForge の Modpack とみなしていた。今は、Mod の数が多いほうのローダーにする（`packLoader`）。
- スクリプトのタグの `add`・`remove` で、2 つ目からの値を読んでいなかった。正規表現と `@Mod` も読んでいなかった（`TP-KJS-TAGS`）。
- `.weakNBT()` の材料の `itemIds` を読めずにエラーになり、ほかのスクリプトの変更が全部消えていた（`TP-KJS-ITEMS`・`TP-KJS-ERRORS`）。
- Quark・Create: Connected・Thermal・CoFH Core・Mantle・PneumaticCraft の条件を読んでいなかった（`TP-RECIPE-CONDITIONS`）。
- 差の材料と、namespace のないレシピの種類を読んでいなかった（`TP-RECIPE-INGREDIENTS`）。
- Almost Unified（同じ素材の物を 1 つの Mod の物にまとめる Mod）の決まりを読んでいなかった。レシピ 1,000 個あまりと、タグ 20 個の違いの理由だった（[almost-unified.md](almost-unified.md)）。
- 中身のないファイル（`{}`）でレシピを消すデータパックを、読んでいなかった（`TP-RECIPE-SOURCES`）。
- スクリプトの `event.recipes.kubejs.shaped(…)`・`.shapeless(…)` を読んでいなかった（`TP-KJS-RECIPE-CALLS`）。
- PneumaticCraft の、液体の入った入れ物の材料を捨てて、残りの材料だけのレシピにしていた（`TP-RECIPE-INGREDIENTS`）。
- スクリプトの JSON で、Create のできる物を文字で書いたものを読んでいなかった（`TP-KJS-RECIPE-CALLS`）。
- Create Slice & Dice が、調理のレシピから作るミキサーのレシピ 43 個を作っていなかった（`TP-RECIPE-SLICE-DICE`）。この Mod があると、レシピを探す順も変わる（`TP-RECIPE-ORDER`）。プレス機の 5 か所の違いの理由だった。
- Mod が変える堆肥の決まり（`TP-COMPOSTER-MODS`）、水の清潔さ（`TP-WATER-PURITY`）、KubeJS が変える道具の耐久（`TP-ITEM-DURABILITY`）を見ていなかった。7 か所の違いの理由だった。

直した道具の誤り：

- Mod の名前を持たない jar（部品の jar）をサーバーに写していなかった。
- `stop` のあとに終わらないサーバーを待ち続けていた。今は 90 秒で終わらせる（`serverEnd.mjs`）。
- ID の中に「/」がある物を、2 つの物に分けていた。
- KubeJS と Mantle の作業台の種類の中身を、書き出していなかった。
- 種類を読むとエラーになるレシピ（Create Mechanical Extruder）で、書き出しが止まっていた。今は飛ばして、数を出す。

残りの違い（92 個）：

| レシピ | 数 | 理由 |
| --- | --- | --- |
| Immersive Weathering の葉の山 | 78 | Mod のコードが起動のときに作る |
| Ex Deorum の鉱石 | 7 | できる物をタグで書く独自の種類（`exdeorum:tag_result`） |
| Sophisticated Storage | 4 | 独自の材料 |
| PneumaticCraft の速度アップグレード | 2 | 液体の入った入れ物の材料で、液体をタグで書いたもの |
| Immersive Weathering の樹皮のタグを使うもの | 1 | Mod のコードがタグに物を足す |

試験台の残りの違い 2 か所（`recipe-1-basin-crafting`・`recipe-2-basin-water`）は、計算の決まりによる。ベイスンに足りない材料があっても、計算はあるとみなす（`TP-BASIN-SUPPLIED`）。この Modpack には、雪玉とバケツで粉雪入りバケツを作るレシピがあり、計算はそれを選ぶ。

タグの残りの違い 18 個は、Mod のコードと startup のスクリプトが足すもの（Cold Sweat、Tinkers' Construct の液体など）。

Tinkers' Construct 3（1.20.1）の溶かすレシピは、この比較に入れていない。アプリは 1.18.2 の Hephaestus の書き方だけを読む。

## まだしていないこと

- 利用者がゲームで見ること（[version-support.md](version-support.md) の終える基準 5）。「完了」とは呼べない。
- 1.20.1 の Create 0.5.1。アプリは 1.20.1 の設計図を 6.0 とみなす（`TP-VERSION`）。
- 1.20.1 の Fabric。
