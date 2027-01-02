# Almost Unified の規則

[Almost Unified](https://github.com/AlmostReliable/almostunified) は、同じ素材の物（ちがう Mod の鉄の粉など）を、1 つの Mod の物にまとめる Mod。起動のときに、タグとレシピを変える。入っている Modpack では、jar のレシピをそのまま読むと、ゲームと違うレシピになる（#494）。

コードは `src/io/modpack/almostUnified.ts`。計算プラグインではなく、Modpack の読み込みの一部。

- 対象：Forge 1.20.1 の 0.x（0.11.0 のソースで調べた。LGPL-3.0）。ほかの版（1.21.1 の 1.x など）は決まりを調べていない。まとめずに読み、理由を「読めなかったもの」に出す。
- 読む設定：`config/almostunified/unify.json` と `duplicates.json`。`unify.json` がなければ、まとめずに理由を出す。`duplicates.json` がなければ初期値を使う。Mod を入れて 1 回起動すると、設定ファイルができる。

## 当てはめる順

1. jar・データパック・`kubejs/data/` のタグとレシピを読む。
2. KubeJS のタグのイベント。
3. タグの段階（`AU-TAGS`〜`AU-STRATA`）。
4. レシピの段階（`AU-FIELDS`〜`AU-DUPLICATE`）。条件に合わないレシピも、まだある。
5. KubeJS のレシピのイベント。スクリプトが足すレシピは、まとめない。

## タグの段階

- `AU-TAGS` まとめるタグは、`tags` の `{material}` に `materials` の名前を 1 つずつ入れた名前のうち、`ignoredTags` になく、ゲームに実際にあるもの。`ignoredItems` の正規表現に合う物は、まとめない。
- `AU-CUSTOM` はじめに、`customTags` の物をタグに足す。登録にない物は足さない。
- `AU-OWNER` `tagOwnerships` は、持ち主のタグ → 参照のタグの並び。参照のタグの物を、持ち主のタグに足す。持ち主がまとめるタグでないか、参照がまとめるタグなら、使わない。足した物は、そのタグを入れ子にしているほかのタグには広がらない。
- `AU-INHERIT` 2 つ以上の Mod の物があるタグでは、優先の物に、ほかの物のタグを足す。足すタグは `itemTagInheritanceMode`・`itemTagInheritance`（タグ → まとめるタグの正規表現）で決まる。`ALLOW` は書いたものだけ、`DENY` は書いたもの以外。ブロックのタグは `blockTagInheritanceMode`・`blockTagInheritance` で決まる。優先の物がどのブロックのタグにも入っていなければ、ブロックのタグは足さない。
- `AU-PREFER` 優先の物は、`priorityOverrides` のそのタグの Mod、`modPriorities` の Mod の順に見て、初めに見つかった物。1 つの Mod に 2 つ以上あれば、ID の短いもの。どの Mod の物もなければ、置き換えない。
- `AU-STRATA` 鉱石のタグ（`forge:ores/…`）の物は、同じ石の種類の中だけで置き換える。石の種類は、`forge:ores_in_ground/<石>` のタグ、次に ID の中の `<石>_`（`stoneStrata` の長い名前から見る）で決める。どれにも合わなければ、ふつうの石とする。

## レシピの段階

- `AU-RECIPES` `ignoredRecipes`（ID）と `ignoredRecipeTypes`（種類）の正規表現に合うレシピは、置き換えず、重なりも比べない。`forge:conditional` の中のレシピは、置き換えるだけで、重なりは比べない。
- `AU-FIELDS` 置き換えは、レシピの JSON の決まった名前の項目だけ。材料（`input`・`inputs`・`ingredient`・`ingredients`・`inputItems`、作業台の `key`、鍛冶台の `base`・`addition`）の物は、まとめるタグにする。参照のタグは、持ち主のタグにする。できる物（`output`・`outputs`・`result`・`results`・`outputItems`）は、優先の物にする。タグで書いたできる物も、優先の物にする。Ad Astra・AE2・Mekanism には、ほかの名前の項目もある。
- `AU-DUPLICATE` 同じ種類で、`ignoredFields` を除いた中身が同じレシピは、1 つだけ残す。
  - 置き換えたレシピが 1 つもない組は、そのまま残す。`strictMode` なら、そういう組も 1 つにする。
  - 残すのは、ID の順で初めの、置き換えたレシピ。ほかに、`rules` の項目（時間・経験値など）がはっきり良いものがあれば、それを残す。`HigherRule` は大きいほう、`LowerRule` は小さいほうが良い。
  - 作業台のレシピは、字の違いを見ず、マスごとの材料で比べる。
  - `shouldSanitize` なら、個数 1 を書いたものと書かないものを、同じとみなす。

## まだ扱わないこと

- Immersive Engineering・Ender IO・GregTech の、Mod ごとのほかの項目。この Mod のレシピは、上の共通の項目だけを置き換える。
- まとめる設定のスクリプト（`AlmostUnified` の大域の関数）。
- Almost Unified が足すレシピ（`almostunified:…`。画面のための 1 種類）は、レシピを探す順（`TP-RECIPE-ORDER`）の数に入れない。スクリプトのレシピのイベントがあれば、種類ごとに数えるので、変わらない。イベントがないときの順は、ゲームと比べていない。

## ゲームとの比べ方

`scripts/gameCheck/packData.mjs`（タグ）と `recipeContents.mjs`（レシピの中身）で、Modpack のサーバーと比べる。

2027-01-02 に Desolate Planet 1.8.6.0（Almost Unified 0.11.0）で、レシピ 22,274 個とタグ 3,878 個を比べた。入れる前に違ったレシピは 1,277 個。今は 143 個で、タグは 18 個。この Mod が理由の違いはない（[modpack-coverage.md](modpack-coverage.md)「実物の Modpack で試した結果」）。

この Modpack が使っていない設定も、値を変えて同じように比べた。新しい違いは 0 個。変えた設定は、`itemTagInheritanceMode`（`DENY`）・`blockTagInheritance`・`priorityOverrides`・`ignoredItems`・`ignoredTags`・`strictMode`・`shouldSanitize`・`LowerRule`。
