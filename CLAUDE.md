# MineCircuit 開発ガイド

工業Mod（Createなど）の設計図を、ゲームの外で確認・編集・計算するアプリ。サーバーは持たない。同じコードから、ブラウザで動く静的サイトと、Tauri で包んだデスクトップアプリ（Windows と macOS）の2つを作る。

実装を始める前に、関係する書類を読むこと。

| 書類 | 内容 |
| --- | --- |
| [docs/spec.md](docs/spec.md) | 仕様。目的、想定ユーザー、機能と優先度、最初の版の範囲 |
| [docs/design.md](docs/design.md) | クラス設計。層、各クラス、値の出どころ、編集、書き出し |
| [docs/ui.md](docs/ui.md) | 画面構成。配置、ツール、キー操作 |
| [docs/create-stress.md](docs/create-stress.md) | Createの応力計算の規則と数値。回転のつながり、速度比、初期値、計算の手順 |
| [docs/create-throughput.md](docs/create-throughput.md) | Createの輸送量と処理時間の規則。ベルト・アーム・ファンネル・機械、レシピの読み方 |
| [docs/almost-unified.md](docs/almost-unified.md) | Almost Unified（同じ素材の物を 1 つにまとめる Mod）が変えるタグとレシピの規則 |
| [docs/create-addons.md](docs/create-addons.md) | Create のアドオン（Copycats+・Ender Transmission・Estrogen・Big Cannons）の計算の規則と数値 |
| [docs/create-connected.md](docs/create-connected.md) | Create: Connected の計算の規則。ギアボックス、クラッチ、電池、回転の橋、真鍮のシュート、縦の保管庫、入れ物の接続口と橋、横置きのタンク、ゲームとの比べ方 |
| [docs/create-mechanical-extruder.md](docs/create-mechanical-extruder.md) | Create Mechanical Extruder の押し出し機の計算の規則。材料とレシピ、速さ、止まる条件、ゲームとの比べ方 |
| [docs/custom-machinery.md](docs/custom-machinery.md) | Custom Machinery の機械（Create Astral 独自の機械）の計算の規則。レシピ、周りの形、応力 |
| [docs/ae2.md](docs/ae2.md) | AE2 のネットワークの計算の規則。つながり、チャンネル、電力、ゲームとの比べ方 |
| [docs/techreborn.md](docs/techreborn.md) | TechReborn と GearReborn の電気と機械の計算の規則。発電機、電線、レシピ、組み立てる機械、ゲームとの比べ方 |
| [docs/astral-generators.md](docs/astral-generators.md) | Astral Generators の機械の計算の規則。組み立てる形、ボイラー、蒸気タービン、組立機、レゾリス |
| [docs/hephaestus.md](docs/hephaestus.md) | Hephaestus（Tinkers' Construct）の計算の規則。溶鉱炉と鋳造炉の形、溶かす時間と燃料、合金、蛇口と水路、鋳造台、ゲームとの比べ方 |
| [docs/extractinator.md](docs/extractinator.md) | Extractinator の計算の規則。動く間隔、確率、できた物の出方、ゲームとの比べ方 |
| [docs/extended-drawers.md](docs/extended-drawers.md) | Extended Drawers の計算の規則。枠に入る数、つながり、入る枠の順、Create とのつながり、ゲームとの比べ方 |
| [docs/containers.md](docs/containers.md) | 入れ物の Mod（Reinforced Chests・Packages・Project Table・Trash Cans・Lootr・CC: Restitched）の計算の規則。枠の数、入る物、設定、ゲームとの比べ方 |
| [docs/cobblegen.md](docs/cobblegen.md) | 溶岩が固まる所の計算の規則（Minecraft の決まりと CobbleGen）。固まる所、広がる順、できるブロックの割合、ゲームとの比べ方 |
| [docs/farmers-delight.md](docs/farmers-delight.md) | Farmer's Delight の計算の規則。熱源、調理鍋の枠とレシピ、コンロ、まな板とディスペンサー、かごと戸棚、ゲームとの比べ方 |
| [docs/astral-additions.md](docs/astral-additions.md) | Astral Additions の計算の規則。圧縮装置、ホッパー 2 種、扇風機の風での加工、ゲームとの比べ方 |
| [docs/yttr.md](docs/yttr.md) | Yttr の計算の規則。遠心分離機、充填機、シュート、ホッパー類、仕分け屋、入れ物、ゲームとの比べ方 |
| [docs/ad-astra.md](docs/ad-astra.md) | Ad Astra の計算の規則。発電機、電線、液体のパイプ、機械、酸素の広がり、ゲームとの比べ方 |
| [docs/cooking-for-blockheads.md](docs/cooking-for-blockheads.md) | Cooking for Blockheads の計算の規則。オーブンの枠・時間・燃料・電気、入れ物、牛乳、台所のつながり、ゲームとの比べ方 |
| [docs/vinery.md](docs/vinery.md) | Vinery の計算の規則。かまど・鍋・発酵の樽・圧搾機の枠と時間、材料の減り方、入れ物、ゲームとの比べ方 |
| [docs/mekanism.md](docs/mekanism.md) | Mekanism の計算の規則。発電機、ケーブル、エネルギーキューブ、機械と工場、液体と気体の管、物の輸送管、熱、組み立てる形、ゲームとの比べ方 |
| [docs/powah.md](docs/powah.md) | Powah の計算の規則。発電機、原子炉、ケーブル、エンダーセル、ロッドとオーブ、ゲームとの比べ方 |
| [docs/industrial-foregoing.md](docs/industrial-foregoing.md) | Industrial Foregoing の計算の規則。機械の時間とできる物、アドオン、範囲、発電機、レーザードリル、ゲームとの比べ方 |
| [docs/gregtech.md](docs/gregtech.md) | GregTech CEu Modern の計算の規則。電線、発電機、電池、変圧器、機械、蒸気のボイラーと機械、液体のパイプ、レシピの書き出し方、ゲームとの比べ方 |
| [docs/create-astral-mods.md](docs/create-astral-mods.md) | Create Astral の全部の Mod の一覧。対応したもの、これから、計算しないものと理由 |
| [docs/verification.md](docs/verification.md) | 機能を「完了」と呼ぶ基準と、計算の確かめ方（Mod によらない決まり）。網羅の意味、ブロック・状態・規則・分岐・数値の一覧、確かめる段階 |
| [docs/version-support.md](docs/version-support.md) | 版ごとの対応の手順。終える基準、繰り返す理由、版の名前を渡して動かすコマンド。Mod か Modpack の版を足すときに読む |
| [docs/modpack-coverage.md](docs/modpack-coverage.md) | 主要な工業系 Modpack と、Minecraft の版・ローダーの組み合わせに対応する計画。今できること、足りないもの、順番 |
| [docs/modpacks/](docs/modpacks/) | Modpack の版ごとの対応の進み具合（`scripts/versionSupport/pack.mjs` が書く） |
| [docs/create-verification.md](docs/create-verification.md) | Create の計算の確かめ方。対象の版、一覧の置き場所、試験台、今の状態 |
| [prototype/index.html](prototype/index.html) | UIプロトタイプ。1ファイルの参考実装 |

作業は GitHub の Issue 単位で進める。マイルストーン M0〜M6 が仕様書の「開発の順番」に対応する（M6 はデスクトップ版）。

## 技術構成

| 用途 | 使うもの | 備考 |
| --- | --- | --- |
| ビルド | Vite 8 系 | |
| 画面 | Vue 3.5 系（Composition API、`<script setup>`） | |
| 状態 | Pinia | 画面の状態だけを持つ。設計図のデータは持たせない（下の「設計のルール」） |
| 言語 | TypeScript 6.0 系、`strict: true` | TypeScript 7 は vue-tsc との組み合わせが未確認のため、確認できるまで使わない |
| 3D | Three.js | |
| jar（zip）の読み込み | fflate | 必要なファイルだけを取り出せる |
| KubeJS のスクリプトを動かす | sval | JS で書いた JS の処理系。`eval` を使わずに動かす（下の「データと権利のルール」） |
| NBT の読み書き | 自前実装（`src/io/nbt/`） | prismarine-nbt は Node の Buffer 前提のため使わない。プロトタイプの実装を元にする |
| テスト | Vitest | 画面の部品のテストは @vue/test-utils と happy-dom |
| 型チェック | vue-tsc | |
| Lint | ESLint | |
| デスクトップ版 | Tauri 2 系（`src-tauri/`） | Rust 側は起動と公式プラグイン（fs、dialog、persisted-scope）の設定だけ。独自のコマンドは作らない |

バージョンは雛形を作るときに `package.json` で固定する。公開から2週間以内の版は避ける。

## コマンド

```
npm install        # 依存を入れる（バージョンは package.json で固定。.npmrc で save-exact）
npm run dev        # 開発サーバー（Vite）
npm run typecheck  # 型チェック（vue-tsc -b）
npm run build      # 本番ビルド（型チェックのあと vite build。出力は dist/）
npm run preview    # ビルド結果の確認
npm run test       # テスト（Vitest）。src/**/*.test.ts と tests/**/*.test.ts
npm run lint       # Lint（ESLint）。層と依存の向きも調べる（eslint-rules/layer-dependency.js）
npm run coverage   # テストと、計算（src/calc/create/）の分岐の網羅率。下限を割ると失敗する（CI はこれでテストする）
```

作業を終える前に `test`・`typecheck`・`lint` を通すこと。

計算の確かめ方は docs/verification.md（Create の分は docs/create-verification.md）。Create のブロックの一覧（`tests/verification/blocks/`）は、jar と Create のソースから作り直せる。Create の版を足すときや、計算で扱うブロックを変えたときに作り直す。

```
node scripts/extractBlockIds.mjs <Create の jar> create tests/verification/blocks/<名前>.json
node scripts/extractCreateSource.mjs <Create のソースの src/main/java> tests/verification/blocks/<名前>.json "<リポジトリ> <コミット>"
```

jar の blockstates には、見た目を変えないプロパティがない。そのあとに、ゲームに聞いた結果（`scripts/gameCheck/blockDump.mjs`）を `scripts/mergeBlockStates.mjs` で書き足す。手順は docs/create-verification.md。

計算に関わる変更を含むプルリクエストでは、CI（`.github/workflows/game-check.yml`）が、関係する試験台をゲームと自動で比べる。失敗したら、計算か試験台を直す。理由の分かっている違いだけを `scripts/gameCheck/knownDifferences.json` に書く（docs/create-verification.md「プルリクエストで自動で比べる」）。

Mod か Modpack の版に対応するときは、版の名前を渡して次を動かす。確かめた版との違い、見直す規則、ゲームとの比較の結果を「報告.md」に書く。続きの手順は docs/version-support.md。Modpack 全体に対応するときは、`/support-modpack <名前と版>` で始める。

```
node scripts/versionSupport/support.mjs "<Mod か Modpack の名前と版>" <作業用のフォルダ> --accept-eula
```

配布物に入るライブラリのライセンスの一覧（`src/view/licenses/thirdPartyLicenses.txt`。アプリの「ライセンス」で出す）は、npm か Rust の依存を変えたら作り直す。古いままだとテストが失敗する。Rust の `cargo` が要る。

```
node scripts/collectLicenses.mjs
```

デスクトップ版（Tauri）のコマンド。動かすには Rust（rustup。版は `src-tauri/rust-toolchain.toml` で固定）と、Windows では Visual Studio の C++ ビルドツール（「C++ によるデスクトップ開発」）、macOS では Xcode のコマンドラインツール（`xcode-select --install`）が要る。ブラウザ版の作業には要らない。

```
npm run tauri:dev    # デスクトップ版を開発モードで開く（Vite の開発サーバーを起動し、ウィンドウで表示）
npm run tauri:build  # 動かしている OS 用のインストーラーを作る（Windows は .msi と .exe、macOS は .app と .dmg。出力は src-tauri/target/release/bundle/）
```

- Rust の依存は `src-tauri/Cargo.toml` で `=` で固定し、`src-tauri/Cargo.lock` をコミットする。
- 許可する操作は `src-tauri/capabilities/default.json`、CSP は `src-tauri/tauri.conf.json` に書く。許可を足すときは、先に確認を取ること（下の「データと権利のルール」）。
- CI（`.github/workflows/desktop.yml`）は、`src-tauri/` か package の変更を含むプルリクエストで Windows 用のビルドを確かめる。`v*` のタグを push すると、インストーラーを作って下書きのリリースに置く。macOS 用は CI では作らない。Mac の手元で `npm run tauri:build` を実行し、できた .dmg を同じリリースに手で置く（#348）。タグの前に `package.json` の `version` を上げる（アプリの版はここから取る）。

## フォルダ構成

設計書の層をそのままフォルダにする。依存は上から下への一方向だけ。下の層から上の層を import しない。

```
src/
  domain/      データの型。ResourceLocation, BlockState, Blueprint, BlockVolume。他の層に依存しない
  io/          読み込み・書き出し。nbt/, readers/, writers/, modpack/, tauri/, FileSource, FileSink
  edit/        編集の操作と履歴。EditCommand, EditHistory, BlockBrush
  analysis/    集計・検索・計測。BlueprintStats, BlockSearch, measure
  calc/        計算プラグイン。CalcPlugin, Provenance, 各Modのプラグイン
  view/        画面。Vue の部品、Three.js の描画、ツール、Pinia のストア
  workers/     Web Worker（Modpack の読み込み、計算）
src-tauri/     デスクトップ版の Rust 側（起動と設定だけ）
tests/
  fixtures/    テスト用の設計図を作るヘルパー
```

`view/` 以外は Vue と Three.js に依存させない。こうすると、読み込み・編集・計算を画面なしでテストできる。

各層が import してよいのは、自分と、この一覧で自分より上にある層だけ（domain ← io ← edit ← analysis ← calc）。view と workers はその5つを使える。view は workers も使える。Vue・Three.js・Pinia は view の中だけ。破ると `npm run lint` が失敗する。

Mod ごとのもの（`calc/create/`・`io/assets/create/` のような Mod の名前のフォルダ）は、その中に閉じる。共通の層から import してよいのは登録の場所（`calc/builtinPlugins.ts`・`io/assets/builtinPartialModels.ts`）だけで、ほかは計算プラグインや Mod ごとの表の口から使う（docs/design.md「Mod ごとのものを足す口」）。破ると `npm run lint` が失敗する。

Tauri の API（`@tauri-apps/*`）を import してよいのは `src/io/tauri/` と `src/view/platform/` だけ。ブラウザ版とデスクトップ版のどちらで動いているかを調べるのも `view/platform/` だけにして、ほかの層は知らないままにする。

## 設計のルール

設計書の「基本方針」の要約。迷ったら設計書を読むこと。

1. **設計図ファイル1つだけで動く。** Modpack、設定、計算プラグインは、なくても動くように作る。型は `Modpack | null` のように「ない場合」を必ず扱う。
2. **ファイルにあるものは捨てない。** 解釈できない項目、生データ（nbt）、エンティティ、Mod が足した一番上の項目をそのまま持ち、書き出しで元に戻す。
3. **読み込みと解釈を分ける。** `Blueprint` / `BlockVolume` は「ファイルに何が入っているか」だけを表す。Mod ごとの意味づけは計算プラグインの中で行う。
4. **値には出どころを付ける。** 計算に使う値は `Resolved<T>`（`blueprint` / `modpack` / `builtin` / `virtual` / `assumed`）で返す。
5. **分からないものは仮定として記録する。** 推測で埋めた値は、計算結果の仮定一覧に載せる。
6. **設計図の変更は編集の操作を通す。** `BlockVolume.setCell` を呼んでよいのは `edit/` だけ。画面やプラグインから直接書き換えない。
7. **重い処理は Web Worker で行う。** Modpack の読み込みと計算は画面を止めない。

## データと権利のルール

リポジトリは公開している。次を守ること。

- Minecraft 本体と各 Mod のテクスチャ・モデル・翻訳ファイル・jar を、リポジトリにもアプリにも入れない。アプリは利用者の PC にあるファイルを、その場で読むだけにする。
- 利用者のファイルは利用者の PC の中（ブラウザ版はブラウザ内）だけで処理し、外部に送信しない。外部への通信を足すときは、先に確認を取ること。デスクトップ版の自動更新も外部への通信にあたる。
- Modpack のコード（KubeJS のスクリプト）を動かすのは、レシピとタグを集めるときだけにする。sval で、ネットワークの関数を消した Web Worker の中で動かし、ファイルは渡さない。`eval`・`new Function` は使わず、CSP は緩めない（docs/design.md「KubeJS のスクリプトを動かす」）。ほかの用途で動かすときは、先に確認を取ること。
- デスクトップ版で許可する操作（Tauri の capabilities）は最小にする。ファイルは利用者が選んだ場所だけを読み書きする。ネットワーク・シェルの許可を足すときは、先に確認を取ること。
- 他人が作った設計図（Modpack 付属の例を含む）をリポジトリに入れない。テスト用の設計図はコードで生成する（`tests/fixtures/`）。
- Mod の数値（応力の初期値など）をアプリに入れるときは、出典とライセンスを README の「注記」に書く。
- 規則を読むために Mod や Minecraft のソースを新しく取り寄せるときは、先に確認を取ること。取り寄せたものはリポジトリの外に置き、読むだけにする（ビルド・実行しない）。これまで使ったソースと版は docs/verification.md「規則を読み取るソース」。
- 画面と README に、非公式ツールであることを書いておく。Minecraft のロゴは使わない。

## テスト

次は必ずテストを書く。壊れると設計図のデータが失われる部分だから。

- NBT：全タグ型の読み書き。書き出して読み直すと元と一致すること
- 設計図の読み込み：`palette` / `palettes` の両方、知らない項目が残ること、生データが残ること
- 書き出し：読み込み → 書き出し → 読み込みで、配置・状態・生データ・知らない項目が一致すること
- 編集：操作のあとに元に戻すと、完全に元の状態になること。やり直しも同じ
- 回転：`axis` / `facing` / `horizontal_facing` の各規則

テスト用の設計図は `tests/fixtures/` のヘルパーで作る。必要ならテスト中に NBT へ書き出して使う。

### コードで設計図を作るときの注意

画面で見る設計図や、利用者に渡す設計図（.nbt）をコードで作るときは、次を守る。テストの中だけで使うものは、計算に要るプロパティだけでよい。

- **ブロック状態のプロパティは全部書く。** ゲームが保存するのと同じにする（`waterlogged=false`、ベルトの `casing=false` など）。Modpack の blockstates の `variants` は全部そろった組み合わせで書かれているので、1つでも足りないと見た目が見つからず、色の箱で描かれる（#213）。
- **正しい組み合わせは、利用者の jar で確かめる。** `assets/<namespace>/blockstates/<ID>.json` を見る。jar やその中身はリポジトリに入れない。
- **向きは計算で確かめる。** 作った設計図を `runCreateStress` に通し、回転数と物の通り道（届く物・溜まる物・`links`）が考えたとおりか見てから渡す。ベルトの進む向きは回転数の符号と軸で決まり（docs/create-throughput.md「物の通り道」）、取り違えやすい。
- **仮の入出力は .nbt に入らない。** 物の入口や仮の動力源を使う設計図を渡すときは、どのブロックに何を付けるかを書き添える。
- **ゲームが描画のコードで描くブロックは、Modpack を読んでも箱になる。** チェストなどがそれにあたる。形を描けるのは、部品のモデルの表（Mod ごとの表。Create は `io/assets/create/createPartialModels.ts`）にあるものだけ。
- **作った設計図はリポジトリに入れない。** 作業用のフォルダに書き出す。リポジトリに残すのは、作るコード（`tests/fixtures/` やテスト）だけ。

## コードの書き方

- 識別子（クラス名、関数名、変数名）は英語。コメント、画面の文言、書類は日本語。
- `any` を使わない。NBT の生データは `RawNbt` 型で扱う。
- 座標は `Vec3`（`[x, y, z]`）。y が上下（段）。Minecraft と同じ向き。
- 画面の文言は短い文で、具体的に書く。ボタンは操作をそのまま書く（「書き出し（.nbt）」「元に戻す」）。エラーは何が起きたかと、どうすればよいかを書く。

## 用語の対応

画面・書類の言葉と、コードの名前をそろえる。

| 画面・書類 | コード | 意味 |
| --- | --- | --- |
| 設計図 | `Blueprint` | 設計図ファイル1つ分 |
| リージョン | `BlockVolume` | 1つの領域のブロック配置。.nbt は常に1つ |
| 段 | `layer`（値は y） | 高さ1ブロック分の水平な面。画面では1始まり、コードでは y（0始まり） |
| ブロック状態 | `BlockState` | ID と properties（`axis=y` など） |
| 生データ | `blockEntity`（型は `RawNbt`） | ブロックエンティティの NBT |
| パレット | `palette` | 設計図に出てくるブロック状態の一覧 |
| 置くブロック | `BlockBrush` | 置くツールで使うブロック状態 |
| 編集の操作 | `EditCommand` | 元に戻せる変更1つ |
| 仮の入出力 | `VirtualPort` | 利用者が設計図の端に置く、仮の動力源や負荷 |
| 出どころ | `Provenance` | 値がどこから来たか |
| 足りないMod | `missingNamespaces` | Modpack にない namespace |

## 作業の進め方

- 1つの Issue につき1つのブランチ。名前は `issue-<番号>-<短い英語>`（例: `issue-4-nbt-reader`）。
- コミットメッセージは英語で、何をしたかを1行目に書く。Issue 番号を入れる（`Add NBT reader (#4)`）。
- プルリクエストを作り、本文に `Closes #<番号>` と、確かめたことを書く。
- 仕様や設計と違う作り方をしたくなったら、先に書類を直す提案をする。黙って変えない。
- プロトタイプは参考にしてよいが、まとめて写さない。この書類の層に分けて作り直す。

### 気をつけること

- **PR の題名は英語にし、最後に `(#<Issue 番号>)` を付ける。** squash でマージすると、題名がそのまま main のコミットの1行目になる。
- **`gh pr merge` が「main is already used by worktree」と出しても、マージは済んでいることがある。** worktree の中で動かすと、手元の main に切り替えられずにこのエラーになる。`gh pr view <番号> --json state` で確かめる。
- **PR に CI が走らないことがある。** push からしばらく待っても `gh run list --branch <ブランチ>` に何もなければ、PR を閉じて開き直す（`gh pr close` → `gh pr reopen`）。
- **網羅率（`npm run coverage`）は、ほかのビルドやテストと同時に動かすと時間切れで落ちることがある。** 単独で動かし直して確かめる。worktree で `@vitest/coverage-v8` が見つからないときは、その worktree で `npm ci` を実行する。

### 作業が終わったら

次の3つまでやって、作業の終わりとする。

これは Issue の作業の終わりで、機能の「完了」とは別。機能を「完了」と呼んでよいのは、docs/verification.md「完了の基準」を満たしたときだけ。それまでは「実装済み」と書く。

1. **PR をマージする。** `test`・`typecheck`・`lint`・`build` と CI がすべて通っていることを確かめてから、main に squash でマージする。main と衝突していたら、最新の main に揃え直してからマージする。
2. **Issue を閉じる。** PR の `Closes #<番号>` で閉じたことを確かめる。完了の条件のうち手作業の確認（ゲームや実物の Modpack で試すなど）が残る Issue は閉じずに、何が残っているかを Issue にコメントで書く。そのときの PR は `Closes` ではなく `Refs #<番号>` にする。
3. **サブセッションを閉じる。** 作業のために起動した別のセッションやエージェントは、結果を確かめてから閉じる（アーカイブする）。作業用に作った worktree も消す。
