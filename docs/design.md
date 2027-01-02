# MineCircuit クラス設計

作成日: 2026-10-19 / 更新: 2026-10-22（デスクトップ版を追加） / 仕様: [spec.md](spec.md)

TypeScriptで書く。コード例は設計を示すためのもので、細部は実装時に決める。

## 基本方針

1. **設計図ファイル1つだけで動く。** Modpack、設定ファイル、計算プラグインは、あればできることが増えるだけで、なくても動く。どの型でも `Modpack | null` のように「ない場合」を扱う。
2. **ファイルにあるものは全部、失わずに持つ。** 解釈できない項目も捨てない。後で使えるようにするためと、将来ファイルに書き戻すときに壊さないため。
3. **読み込みと解釈を分ける。** `Blueprint` / `BlockVolume` は「ファイルに何が入っているか」だけを表す。Modごとの意味づけ（回転のつながりなど）は計算プラグインの中で作る。
4. **値には出どころを付ける。** 計算に使った値が、設計図・Modpack・内蔵の初期値・仮定・仮の入出力のどれから来たかを記録し、結果に表示する。
5. **分からないものは「分からない」と扱う。** 推測で埋めた値は仮定として記録する。
6. **設計図の変更は、編集の操作を通してだけ行う。** 画面や計算プラグインが `BlockVolume` を直接書き換えない。こうすると、すべての変更が元に戻せる。

## 層と依存の向き

依存は上から下への一方向だけ。下の層は上の層を知らない。

```mermaid
flowchart TB
    view["view<br/>Vue 3 + Three.js"]
    edit["edit<br/>編集の操作と履歴"]
    analysis["analysis<br/>集計・検索・計測"]
    calc["calc<br/>計算プラグイン"]
    io["io<br/>ファイルの読み込み・書き出し"]
    domain["domain<br/>データの型"]
    view --> edit
    view --> analysis
    view --> calc
    view --> io
    edit --> domain
    analysis --> domain
    calc --> domain
    io --> domain
```

## domain：データの型

### ResourceLocation / BlockState

```ts
// "create:shaft" を namespace と path に分けて持つ
class ResourceLocation {
  constructor(readonly namespace: string, readonly path: string) {}
  static parse(s: string): ResourceLocation
  toString(): string
}

class BlockState {
  constructor(
    readonly id: ResourceLocation,
    readonly properties: Readonly<Record<string, string>>, // axis=y, facing=north など
  ) {}
}
```

### Blueprint

設計図ファイル1つ分。ファイルの情報と中身を持つ。

```ts
class Blueprint {
  constructor(
    readonly name: string,                       // ファイル名
    readonly format: 'nbt' | 'schem' | 'litematic',
    readonly dataVersion: number,                // Minecraftのバージョン判定に使う。2975 = 1.18.2
    readonly regions: BlockVolume[],             // .nbt と .schem は1つ、.litematic は複数ありうる
    readonly meta: BlueprintMeta,                // 作者・説明など。ない形式は空
  ) {}

  get size(): Vec3                               // 全リージョンを合わせた大きさ
  get namespaces(): Set<string>                  // 足りないModの検出に使う
  get(pos: Vec3): BlockState | null              // 設計図全体の座標で引く
  blockEntityAt(pos: Vec3): RawNbt | null
  neighbor(pos: Vec3, dir: Direction): BlockState | null  // 範囲外は null
  forEachInLayer(y: number, fn: (pos: Vec3, state: BlockState) => void): void
}

interface BlueprintMeta {
  author?: string
  description?: string
  createdAt?: Date
}
```

- 座標は設計図全体のもので、y が上下（段）。Minecraftと同じ。
- リージョンは最初から配列にする。今は `.nbt` だけで常に1つだが、単数で作ると `.litematic` 対応時に利用箇所を全部直すことになる。

### BlockVolume

1つのリージョンのブロック配置。読み込んだものを全部持つ。

```ts
class BlockVolume {
  readonly name: string                          // リージョン名。.nbt なら "main"
  readonly offset: Vec3                          // 設計図全体の中での位置
  readonly size: Vec3
  readonly palette: BlockState[]
  private readonly cells: Int32Array             // 位置ごとのパレット番号。空気は -1
  private readonly blockEntities: Map<number, RawNbt>  // セル番号 → ブロックエンティティの生データ
  readonly entities: RawEntity[]                 // 額縁、防具立てなど。生データのまま
  readonly extra: RawNbt                         // 解釈していない一番上の階層の項目
  readonly alternatePalettes: RawNbt[][]         // palettes 形式の .nbt で、先頭より後ろのパレット（生データ）

  get(x: number, y: number, z: number): BlockState | null
  blockEntityAt(x: number, y: number, z: number): RawNbt | null

  // 編集用。呼ぶのは edit 層の操作だけ
  setCell(x: number, y: number, z: number, cell: CellValue): void
  cellAt(x: number, y: number, z: number): CellValue
  stateIndex(state: BlockState): number   // パレットになければ足す
}

// 1マス分の中身。空きは state = null
interface CellValue {
  state: BlockState | null
  blockEntity: RawNbt | null
}
```

- `cells` を型付き配列にするのは、数万ブロックの設計図でもメモリと速度を抑えるため。
- 編集でパレットに使われない状態が残っても、そのままにする。書き出し時に使っている状態だけでパレットを作り直す。
- ブロックエンティティとエンティティは生データ（`RawNbt`）のまま持つ。中身の解釈は、必要になったModごとにプラグインで行う。
- `extra` には `Railways_DataVersion` のような、Modが足した知らない項目をそのまま入れる。形式で決まった項目（.nbt なら `size`・`palette`・`palettes`・`blocks`・`entities`・`DataVersion`）は入れない。
- `palettes` 形式（パレットのリスト）の .nbt は先頭のパレットを使う。残りは `alternatePalettes` に生データのまま持ち、書き出しで戻す。並びは `palette` と同じ番号なので、編集で足した状態（末尾に足される）以外はそのまま対応する。

## io：読み込み

### FileSource

ファイルの読み方をここに閉じ込める。Tauriでデスクトップ版にするときは、ここだけ差し替える。

```ts
interface FileSource {
  list(dir: string): Promise<string[]>
  read(path: string): Promise<ArrayBuffer>
  stat?(path: string): Promise<{ size: number; lastModified: number } | null>   // 変わった jar だけ読み直すため。なくてもよい
  readRange?(path: string, start: number, end: number): Promise<ArrayBuffer>    // ファイルの一部だけ。jar の必要な部分だけを読むため。なくてもよい
}

// 保存先。ブラウザでは保存先を選ぶ画面、Tauri版ではファイルに直接書く
interface FileSink {
  save(suggestedName: string, data: Uint8Array): Promise<'saved' | 'cancelled'>
}

class BrowserFileSource implements FileSource { /* File System Access API */ }
class BrowserFileSink implements FileSink { /* showSaveFilePicker */ }
class TauriFileSource implements FileSource { /* @tauri-apps/plugin-fs。デスクトップ版。readRange は open + seek + read */ }
class TauriFileSink implements FileSink { /* @tauri-apps/plugin-dialog の save + plugin-fs の writeFile */ }
```

#### デスクトップ版（Tauri）

デスクトップ版は、ブラウザ版の画面をそのまま Tauri 2 で包む。違うのはファイルの読み書きだけで、`FileSource` / `FileSink` とその周り（Modpack の登録、設計図を開く・保存する）を差し替える。

| 部分 | ブラウザ版 | デスクトップ版 |
| --- | --- | --- |
| Modpack のフォルダ | `BrowserFileSource`（フォルダのハンドル） | `TauriFileSource`（フォルダのパス） |
| 登録の保存 | IndexedDB にハンドルを保存。許可が切れたら出し直す | IndexedDB にパスを保存。次回も許可なしで読む |
| 設計図を開く | `<input type="file">` とドラッグ&ドロップ | ファイルを選ぶ画面は Tauri のダイアログ（`pickTauriBlueprintFile`）。ドラッグ&ドロップは同じ |
| 保存 | `BrowserFileSink`（保存先を選ぶ画面。なければダウンロード） | `TauriFileSink`（保存先を選ぶ画面で選んだパスに書く） |
| 表示名の保存 | IndexedDB | 同じ（Windows は WebView2、macOS は WKWebView の IndexedDB） |

- **どちらで動いているかの判定は view の1か所だけ**（`view/platform/`）で行い、そこで実装を選んでストアに渡す。io・edit・analysis・calc は、どちらで動いているかを知らない。実装を選ぶ関数は `view/platform/fileAccess.ts`（`createBlueprintSink`、`loadDesktopModpackFolders`、`pickDesktopBlueprintFile`、画面の注意書きの `fileHandlingNotice`）。io/tauri/ はここから動的 import で読む。
- **`TauriFileSource` などは `src/io/tauri/` に置く。** Tauri の API（`@tauri-apps/*`）を import してよいのは、`src/io/tauri/` と `view/platform/` だけにする。ブラウザ版のビルドにも入るが、動的 import で読み、ブラウザでは呼ばない。Lint の決まりに足す。
- **Modpack の登録**は、今の `ModpackRegistry<H>` のハンドルの型 `H` をパス（`string`）にして使う（`io/tauri/tauriModpackRegistry.ts`）。`ModpackHandleOpener` の実装を Tauri 用に足すだけで、登録の一覧や画面は変えない。保存先は `IndexedDbModpackStore<H>`（`io/modpack/indexedDbModpackStore.ts`）で、ブラウザ版（`minecircuit-modpacks`）と名前を分けて `minecircuit-modpacks-desktop` に入れる。
  - 開くときは、まずフォルダの一覧を読んで確かめる。読む許可の範囲の外（persisted-scope の記録が消えた、など）なら `needs-permission` にし、「フォルダを読む許可を出す」で同じフォルダを選び直してもらう（選ぶと Tauri が範囲を足し直す）。別のフォルダを選んだら開かない。フォルダが消えていれば、そのパスを書いたエラーにする。
- **読む許可の範囲**：Tauri の fs プラグインは、許可した場所しか読めない。利用者がダイアログで選んだフォルダだけを許可し、`tauri-plugin-persisted-scope` で次回も同じ範囲を許可する。読み込みは選んだフォルダの中だけ、書き込みは保存の画面で選んだファイルだけにする。
- **jar の読み方**：`FileSource` の任意の `readRange?(path, start, end)` と `stat` の両方があれば、zip の末尾（ファイルの一覧）と必要な項目だけを読む（`io/modpack/partialZip.ts`。下の「Modpack / ModpackLoader」）。`TauriFileSource`（open + seek + read）、`BrowserFileSource` と `<input webkitdirectory>` のファイル（どちらも `File.slice`）が持つ。どちらでも結果は丸ごと読んだときと同じ。
- **Rust 側**（`src-tauri/`）には、Tauri の起動と、公式プラグイン（fs、dialog、persisted-scope）の登録と、許可（capabilities）の設定だけを書く。独自のコマンドは作らない。処理を Rust に書くと、ブラウザ版と動きがずれ、Vitest でテストできなくなるため。
- **許可しない操作**：ネットワーク、シェル、自動更新。CSP でも外部への通信を止める。
- **OS**：Windows と macOS の両方でビルドできる（#348）。バンドルの対象（`tauri.conf.json` の `bundle.targets`）は `"all"` にして、動かしている OS のものを作る（Windows は .msi と .exe、macOS は .app と .dmg）。Windows 用は CI（`desktop.yml`）で作り、macOS 用は CI では作らずに Mac の手元でビルドする。Rust 側と TypeScript 側に OS ごとの分岐はない（パスの区切りは `io/tauri/tauriFileSource.ts` の `joinPath` が元のパスから決める）。
- **キーの名前**：キー操作は Mac の ⌘ を Ctrl と同じに扱う（`view/tools/keymap.ts`）。画面の文言のキーの名前は、Mac（ブラウザ版も含む）では Mac の名前で出す（Ctrl → ⌘、Alt → ⌥）。どの OS かを調べるのは `view/platform/keyLabels.ts` だけにし、文言はそこの `keyLabel()`・`withMacKeys()` を通す。

許可の一覧（`src-tauri/capabilities/default.json`。メインウィンドウだけ）:

| 許可 | 使いみち |
| --- | --- |
| `core:default` | Tauri の基本（ウィンドウ・イベント・パスなどの読み取り）。通信やファイルの許可は含まない |
| `dialog:allow-open`・`dialog:allow-save` | ファイル・フォルダを選ぶ画面と、保存先を選ぶ画面。メッセージの画面は使わない（確認の画面は下の `dialog:allow-message`） |
| `fs:allow-read-file`・`fs:allow-read-dir`・`fs:allow-stat`・`fs:allow-exists` | 選んだフォルダ（Modpack）と選んだファイルを読む |
| `fs:allow-open`・`fs:allow-read`・`fs:allow-seek` | jar の一部だけを読む（開く・位置を移す・読む）。開くのは読むためだけ（`read: true`）。閉じるのは `core:default` に入っている |
| `fs:allow-write-file` | 保存の画面で選んだファイルに書く |
| `core:window:allow-destroy` | ウィンドウを閉じる前に書き出していない変更を確かめ、閉じてよければ自分で閉じる（#173）。閉じるのを一度止めると、Tauri はウィンドウを destroy で閉じるため |
| `dialog:allow-message` | 書き出していない変更をなくす前に、OS の確認の画面（OK・キャンセル）を出す（#225）。dialog プラグインの確認（`confirm`）はこのコマンドで出す。`dialog:allow-confirm` はこれの別名で、プラグインの次の版で消えるため使わない。プラグインが差し替える `window.confirm` は、なくなったコマンドを呼んで失敗するので使わない |

- fs の許可には固定の範囲（`$HOME` など）を付けない。範囲は、dialog プラグインが利用者の選んだパスを実行中に足すものだけになる。フォルダを選ぶときは `recursive: true` を渡して中まで読めるようにし、persisted-scope がその範囲を次回も残す。
- fs の範囲は読み書きで分かれていないので、選んだフォルダにも書けてしまう。書き込みは `TauriFileSink` が保存の画面で選んだパスにだけ行う、とコードで守る。
- CSP（`src-tauri/tauri.conf.json`）は、自分のファイル（`'self'`）と Tauri の内部の通信（`ipc:`・`http://ipc.localhost`）と `blob:`・`data:` だけを許す。外部の URL への通信・読み込みはすべて止まる。Vue の静的な部分が `style` 属性を使うため、`style-src` だけ `'unsafe-inline'` を許し、Tauri がそこに nonce を足さないようにしている（`dangerousDisableAssetCspModification`）。開発中（`devCsp`）は Vite の更新通知（`ws://localhost:5173`）も許す。
- ウィンドウのドラッグ&ドロップは Tauri ではなくページに渡す（`dragDropEnabled: false`）。ブラウザ版と同じ方法で設計図を開けるようにするため。

### BlueprintReader

設計図の形式ごとに1クラス。最初は `.nbt` だけ。

```ts
interface BlueprintReader {
  canRead(fileName: string): boolean
  read(name: string, data: ArrayBuffer | Uint8Array): Promise<Blueprint>   // gzip の展開が非同期のため
}

class NbtBlueprintReader implements BlueprintReader {}
// 後で: SchemBlueprintReader, LitematicBlueprintReader
```

.nbt の読み込みの規則:

- 空気（`minecraft:air`・`cave_air`・`void_air`）は置かれていないもの（-1）にする。パレットには残すので、パレット番号はファイルと同じになる。Create の設計図は空気を保存しない（`blocks` に入らない）ので、これで失うものはない。バニラの構造ブロックの .nbt は空気を明示して保存するが、その区別（空気で上書きするか、そのままにするか）は残らない
- `DataVersion` がないファイルは `dataVersion = 0`（`UNKNOWN_DATA_VERSION`）にする。書き出しでは 0 なら `DataVersion` を書かない
- 形式が違うときは、何が足りないか・どこが違うかを書いた `BlueprintReadError` を出す

### BlueprintWriter

読み込みの逆。形式ごとに1クラス。最初は `.nbt` だけ。

```ts
interface BlueprintWriter {
  readonly format: 'nbt' | 'schem' | 'litematic'
  write(bp: Blueprint): Promise<Uint8Array>   // gzip 済み
}

class NbtBlueprintWriter implements BlueprintWriter {}
```

書き出しの規則:

- 一番上の階層は、読み込んだときの生データ（`extra`）を元にする。`size`・`palette`・`blocks` だけを作り直し、`entities`・`DataVersion`・Modが足した項目はそのまま残す
- パレットは、使っている状態だけで作り直す
- 既存ブロックの生データ（nbt）はそのまま書く。新しく置いたブロックには書かない
- ゲームのスキーマティキャノンで置けないブロックは、ファイルの中だけで置けるブロックに替える（`replaceForExport`。何を替えるかは `CalcPlugin.exportState` が答える）。Create は `powered_shaft`（蒸気エンジンが回している軸）を `shaft` に替える。向きと水浸しは残し、生データは付けない。エンジンが置いたあとに元のブロックへ変え、生データも入れ直す。開いている設計図は変えず、替えた数を書き出しの結果に出す
- 書き出した直後に読み直し、ブロックの配置と状態が元と一致するか確かめる。一致しなければ保存しない
- 新規作成の設計図は `DataVersion` を持たないので、対象のModpackのバージョンから決める。Modpackがなければ利用者に選んでもらう
  - 新規作成の画面で Minecraft のバージョンを選び、その正式版の `DataVersion` を設計図に入れる（`domain/minecraftVersion.ts` の一覧）。書き出しではそれを書く
  - Modpack があれば、jar の名前と Mod のバージョンに一番多く出てくる Minecraft のバージョンを最初に選んでおく（`io/modpack/minecraftVersionGuess.ts`）。jar にはバージョンを確実に書いた場所がないため推定にとどめ、利用者が選び直せる
  - `DataVersion` のない .nbt はゲームが古い版のデータとして変換しようとするので、新規作成ではバージョンを選ぶまで作らない

### Modpack / ModpackLoader

```ts
class ModpackLoader {
  constructor(private source: FileSource) {}
  load(): Promise<Modpack>   // mods/*.jar を開き、Mod情報と表示名を集める。resourcepacks/ と ModTranslations/ の翻訳も重ねる
}

class Modpack {
  readonly mods: ModInfo[]                                  // modId, 名前, バージョン, ローダー（mods.toml・neoforge.mods.toml・fabric.mod.json のどれで読んだか。#342）
  hasNamespace(ns: string): boolean                         // jar の assets/ 以下のフォルダ名で判定
  displayName(id: ResourceLocation, lang: 'ja_jp' | 'en_us'): string | null
  config(path: string): Promise<string | null>              // 設定ファイルの中身。なければ null
  blockStateDefinition(id: ResourceLocation): JsonValue | null   // blockstates/<path>.json。回転の候補に使う
  blockIds(): string[]                                      // blockstates のあるブロックの ID（名前順）。置くブロックの検索に使う
  assets(): AssetReader                                     // 見た目の資産（models・blockstates・textures）を読む。下の「見た目」
  readonly vanilla: VanillaStatus | null                    // Minecraft 本体の jar を見つけたか。下の「Minecraft 本体の資産」
}
```

- namespace と modId は一致しないModがあるため、`hasNamespace` は jar の `assets/<namespace>/` で判定する。KubeJS のスクリプトで登録したブロックの namespace も足す（下の「KubeJS が足すブロック」）。
- jar から読むのは翻訳ファイル・モデル・ブロック状態の定義・テクスチャだけ。Javaのコードは実行しない。
- 読み込んだ表示名の一覧はアプリ内（IndexedDB）に保存し、2回目以降を速くする。jar ごとに、ファイル名・大きさ・更新時刻を鍵にして IndexedDB に保存し、変わった jar だけ読み直す。
- jar を開く処理（zip の展開と JSON の解釈）は Web Worker で行う。`ModpackLoader` は開く関数を差し替えられるので、テストでは Worker なしで動く。
- jar の必要な部分だけを読む（`FileSource` に `readRange` と `stat` があるとき。`io/modpack/partialZip.ts`）：
  - 末尾の 64KB ほど（ファイルの一覧の場所を書いた目印と zip64 の目印）→ ファイルの一覧 → 欲しい項目（Mod の情報、翻訳、ブロック状態の定義、jar の中の jar）の順に、その範囲だけを読む。項目は並んで入っているので、項目の終わりは次の項目の始まりで決める。間が 64KB 以下の項目はまとめて1回で読み、読む回数を減らす。
  - ファイルを読むのは画面側（Tauri のファイルの読み書きは Worker から呼べない）。読んだものは圧縮されたまま（`ExtractedZip`：すべての項目の名前と、欲しい項目の圧縮されたバイト列）Worker へ移し（コピーしない）、Worker で展開と JSON の解釈を行う。Worker へ渡すものは `JarContent`（ファイル全体の `zip` か、取り出した `entries`）。
  - 結果は fflate の `unzipSync` で丸ごと読んだときと同じになるよう、fflate と同じ読み方をする（zip64、名前の文字コード、末尾のコメントを含む）。想定と違う形（zip でない、zip の前に余計なデータがある、読めたバイト数が足りない、など）なら、丸ごと読む方法に戻す。壊れた jar のお知らせは、丸ごと読んだときと同じ文になる。
  - 保存の鍵（大きさと更新時刻）と IndexedDB への保存は、丸ごと読むときと同じ。
- `minecraft` の namespace は jar になくても、常にあるとみなす。本体の翻訳・ブロック状態の定義・資産は、Minecraft 本体の jar を見つけたときだけ読む（下の「Minecraft 本体の資産」）。見つからなければ、リソースパックが足していない限り本体のブロックの表示名は出ない。

#### Minecraft 本体の資産

バニラ（`minecraft:`）のブロックは mods/ にないので、Minecraft 本体の jar（クライアントの jar）を読む（`io/modpack/vanillaAssets.ts`）。本体の jar はアプリにもリポジトリにも入れず、利用者の PC にあるものをその場で読む。

本体の jar は、ランチャーごとに置き場所が違い、多くは Modpack のフォルダの外にある。ここでは versions/・libraries/・assets/ のあるフォルダを「ゲームのフォルダ」と呼ぶ。

| ランチャー | Modpack のフォルダ | ゲームのフォルダ | 本体の jar | 資産の索引の id |
| --- | --- | --- | --- | --- |
| 公式ランチャー | `.minecraft`（起動の構成でゲームのフォルダを分けたときはそのフォルダ） | `.minecraft` | `versions/<版>/<版>.jar` | `versions/<版>/<版>.json` の `assetIndex.id` |
| CurseForge | `curseforge/minecraft/Instances/<名前>` | `curseforge/minecraft/Install`（すべてのプロファイルで共有） | 同上 | 同上 |
| Modrinth App | `ModrinthApp/profiles/<名前>` | `ModrinthApp/meta` | 同上。Mod ローダーを使う版は `versions/<版>-<ローダー>/<同じ名前>.jar` | 同上 |
| Prism Launcher / MultiMC | `instances/<名前>/.minecraft` | ランチャーのフォルダ | `libraries/com/mojang/minecraft/<版>/minecraft-<版>-client.jar` | `meta/net.minecraft/<版>.json` の `assetIndex.id` |

- **版を決める。** Modpack のフォルダのランチャーの情報（CurseForge の `minecraftinstance.json` の `gameVersion`、Modrinth App の古い `profile.json` の `metadata.game_version`）→ Mod の jar の名前とバージョンからの推定（`minecraftVersionGuess.ts`）の順。どちらでも分からなければ、ゲームのフォルダにある版が1つだけのときにそれを使う。
- **探す順。** Modpack のフォルダ（公式ランチャーで `.minecraft` を選んだとき）→ 利用者が選んだゲームのフォルダ（選んだ順）。各フォルダで、上の表の jar の場所と、フォルダの一番上の `<版>.jar`・`minecraft-<版>-client.jar`（版のフォルダそのものを選んだとき）を探す。FileSource は選んだフォルダの外を読めないので、Modpack のフォルダから `../../Install` のようにたどることはしない。
- **ゲームのフォルダを選んでもらう。** 見つからなければ、Modpack の画面に「Minecraft 本体のフォルダを選ぶ」を出す。選んだフォルダは Modpack の登録と同じ方法で保存する（ブラウザ版はフォルダのハンドルを IndexedDB の `minecircuit-game-folders`、デスクトップ版はパスを `minecircuit-game-folders-desktop`。`io/modpack/gameFolderRegistry.ts`）。1つのフォルダをすべての Modpack で使う。versions/・libraries/・assets/ も jar もないフォルダは足さない。ブラウザ版で許可が切れていたら「本体のフォルダを読む許可を出す」で出し直す。デスクトップ版は、選ぶ画面を、選んでいる Modpack のフォルダから割り出したゲームのフォルダで開く（`guessGameFolderPath`。上の表のとおり、CurseForge の `Instances/<名前>` なら `Install`、Modrinth App の `profiles/<名前>` なら `meta`、Prism Launcher・MultiMC の `instances/<名前>/.minecraft` ならランチャーのフォルダ）。初めの場所を変えるだけで、読む許可は利用者が選んだフォルダにしか足さない。ブラウザ版のフォルダを選ぶ画面は、初めの場所にパスを渡せないので変えない。デスクトップ版は選んだときに読む範囲が足され、persisted-scope が次回も残す（許可の設定は変えない）。
- **読み方。** 本体の jar は Mod の jar と同じ読み方（部分読み、Worker の `scanJar`、IndexedDB の保存。鍵は `minecraft|<jar のパス>` と大きさ・更新時刻）。見た目の資産を持たない jar（中身の違うもの）は使わず、次の場所を探す。読めない jar は `Modpack.problems` に書いて次の場所を探す。見つからなくてもエラーにはせず、本体のブロックを色付きの箱で描き、名前を出さない。
- **優先度。** 本体の翻訳・ブロック状態の定義・資産は、どの jar よりも優先度が低い（Mod やリソースパックが本体のテクスチャを差し替えていれば、そちらを使う）。Mod の一覧・namespace・jar の数には足さない。`hasNamespace('minecraft')` はこれまでどおり常に true。ブロック状態の定義を足すので、置くブロックの検索（`blockIds()`）にも本体のブロックが出る。
- **日本語の名前。** 本体の jar の翻訳は `en_us.json` だけで、ほかの言語はランチャーが資産としてダウンロードし、ハッシュの名前で置く。ゲームのフォルダの `assets/indexes/<id>.json`（id は上の表。版の情報がなければ `<版>.json`・`<1.xx>.json` を試す）の `objects["minecraft/lang/ja_jp.json"].hash` から、`assets/objects/<ハッシュの先頭2文字>/<ハッシュ>` を読む。中身はハッシュで決まるので、ハッシュを鍵にして名前だけを IndexedDB に保存する。ランチャーは索引にある資産（全言語の翻訳を含む）をまとめてダウンロードするので、日本語を選んだことがなくても多くはある。なければ英語の名前だけになり、画面にそう書く。1.12 以前の `.lang` 形式の翻訳は読まない。
- 画面（`view/VanillaAssetsStatus.vue`、`view/stores/gameFolders.ts`）は、見つけた版と場所、日本語の名前を読めたか、選んだフォルダの一覧を出す。選んだフォルダが変わると、Modpack を読み直す。

#### Mod ローダーの jar

共通のタグ（`c:ingots/iron`・`forge:ingots/iron`）に本体の物を入れているのは、NeoForge・Forge の jar。mods/ にはなく、ゲームのフォルダの `libraries/` にある（`io/modpack/loaderJar.ts`）。読まないと、このタグを材料にするレシピ（Create の鉄のインゴットのプレスなど）が、本体の物に当たらない（#376）。

- 場所：`libraries/net/neoforged/neoforge/<版>/neoforge-<版>-universal.jar`、`libraries/net/minecraftforge/forge/<Minecraft の版>-<版>/forge-<同じ>-universal.jar`。Minecraft 1.20.1 の NeoForge は `libraries/net/neoforged/forge/` の下で、名前は Forge と同じ（#494）。
- 探す順は本体の jar と同じ。版は `minecraftinstance.json` の `baseModLoader.name`、なければ、Minecraft の版に合う中でいちばん新しいもの。
- 使うのはレシピとタグだけ。優先度は本体の jar の次に低い。Mod の一覧・namespace・翻訳・資産には足さない。NeoForge の data map は内蔵の表を使う（docs/create-throughput.md「物のデータ」）。
- 見つからなくてもエラーにはしない。Fabric の共通のタグは Fabric API の jar（mods/）にあるので、探さない。

#### jar の外の翻訳

Modpack によっては、jar の外で Mod の翻訳を足している。`ModpackLoader` は jar のあとに次の場所も読み、`assets/<namespace>/lang/` の `ja_jp.json` と `en_us.json`（大文字小文字は問わない）から名前のキーだけを取り出す（`io/modpack/langPacks.ts`）。

| 場所 | 形 |
| --- | --- |
| `resourcepacks/*.zip` | zip のリソースパック |
| `resourcepacks/<フォルダ>/` | フォルダのリソースパック |
| `ModTranslations/` | `assets/<namespace>/lang/` を持つフォルダ（pack.mcmeta はない） |
| `kubejs/` | `kubejs/assets/<namespace>/` を持つフォルダ（KubeJS が足したブロックの翻訳と資産。下の「KubeJS が足すブロック」） |

- 同じキーがあれば、優先度の高いものを使う。低い順に、jar（名前順） < `kubejs/` < `ModTranslations/` < `resourcepacks/` のうち `options.txt` に書いていないもの（名前順） < `options.txt` の `resourcePacks` に書いてあるもの（書いてある順。後ろほど優先。ゲームと同じ）。
- `options.txt` で有効になっていないパックも読む。Modpack が別の Mod（Global Packs など）でパックを有効にしていることがあり、どれが有効かを確実には決められないため。表示名にだけ使うので、外れても困ることは少ない。
- 表示名の言語の順（日本語 → 英語）はこれまでどおり。リソースパックの英語名が jar の日本語名に勝つことはない。
- リソースパックは Mod ではないので、`hasNamespace`・ブロック状態の定義・Mod の一覧には足さない。
- zip のリソースパックは jar と同じ読み方（Worker の `scanJar`、IndexedDB の保存）を使う。保存の鍵はパス（`resourcepacks/foo.zip`）にして jar と分け、保存する前に翻訳以外を捨てる。フォルダは翻訳ファイルだけを直接読む（数が少ないので保存しない）。
- 読めないパックや翻訳ファイルは `Modpack.problems` に入れ、ほかは読み続ける。翻訳を読んだ場所の一覧は `Modpack.langPacks`。

#### KubeJS が足すブロック

Modpack によっては、jar ではなく KubeJS のスクリプトでブロックを登録している（Create Astral の `createastral:` など）。jar の `assets/` にない namespace なので、そのままでは足りない Mod と判定してしまう（`io/modpack/kubejs.ts`）。

- `kubejs/startup_scripts/` の `.js`（下のフォルダも含む）から、`.create("<namespace>:<path>")` の形の呼び出しを探し、その namespace を `hasNamespace` と `Modpack.namespaces` に足す。スクリプトは実行しない。namespace のない ID（`kubejs:` になる）は数えない（KubeJS の jar が `kubejs` を持つ）。
- 文字列で探すだけなので、変数で組み立てた ID は拾えない。また、スクリプトが既存の Mod の namespace（`create:` など）で登録していれば、その Mod の jar がなくても「ある」とみなす。
- `kubejs/assets/` は、フォルダのリソースパックと同じく翻訳と見た目の資産を読む（上の「jar の外の翻訳」）。
- **ブロックの形。** KubeJS はブロックの blockstates とモデルをゲームの中でスクリプトから組み立てるので、`kubejs/assets/` に `blockstates/` がないことが多い。同じものをこちらで組み立てる（`kubeJsBlockAssets`）。
  - ブロックの登録のイベント（1.18 の `onEvent('block.registry', …)`、1.19.2 からの `StartupEvents.registry('block', …)`）の中の `.create("<id>"[, "<種類>"])` を探し、次の `.create(` までを、そのブロックの設定とみなす。アイテムなど、ほかのイベントの `.create` は読まない。
  - 種類が `basic` か省略のもの（立方体）だけを組み立てる。slab・stairs・wall などは形が違うので組み立てず、これまでどおり箱で描く。`.box(…)` の形も読まない。
  - テクスチャは `<ns>:block/<path>` を既定にして、`.textureAll(…)` と `.texture("<面>", …)` を書いた順に当てる。`.model(…)` があれば blockstates はそのモデルを指し、モデルは組み立てない。
  - 6面が同じなら `block/cube_all`、違えば `block/cube` を親にしたモデルにする（どちらも内蔵のバニラの親で読める）。particle は北の面。blockstates は状態なし（`""`）。
  - 組み立てた資産は、jar より優先度が高く、`kubejs/` のフォルダより低い場所（`ModpackAssetReader` の `memory`）に置く。`kubejs/assets/` に本物のモデルがあれば、そちらを使う。組み立てた blockstates はブロック状態の定義にも入れるので、置くブロックの検索にも出る。
  - 文字列で探すだけなので、変数やループで組み立てた ID とテクスチャは拾えない。

#### レシピ（Mod ごとの読み方。#265）

計算に使うレシピ（処理の材料・時間・できる物）は、jar・`kubejs/data/`・KubeJS のスクリプトから集めて `RecipeBook` にする。レシピの JSON の形は Mod ごとに違うので、読み方を **io の中の、Mod ごとの表** に置く。

```ts
// io/modpack/recipes/recipeFormat.ts（共通。Mod の名前は出てこない）
interface RecipeFormat {
  readonly namespace: string                  // 'create'・'minecraft'
  readonly types: readonly string[]           // 読む種類（namespace を外した名前。'milling'）
  read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null
  readonly script?: RecipeScriptApi           // 作り物の KubeJS で、この Mod のレシピを作る関数（なければスクリプトからは集めない）
}
const RECIPE_FORMATS: readonly RecipeFormat[]   // recipes/index.ts。Mod を足すときはここに1行足す
function readRecipe(id: string, data: unknown): ProcessingRecipe | null   // type の ID から表を引いて読む
function readScriptJson(ctx: RecipeScriptContext, id: string, data: unknown): ProcessingRecipe | null   // スクリプトが JSON で足したレシピ（event.custom）。表の script.readJson があればそれで読む（KubeJS が書き足す値。#340）

interface ProcessingRecipe {
  readonly id: string        // 'create:milling/wheat'
  readonly type: string      // 種類の ID（'create:milling'、'minecraft:smelting'）
  items; tags; duration; results; fluids?; fluidTags?; grid?   // いまと同じ。Mod によらない形
  readonly energy?: number   // 1回に使う電気。Crafts & Additions の charging だけ（#364。アドオンの機械のレシピを足したので、jar の保存の版 JAR_SUMMARY_FORMAT を 21 にした）
  readonly otherwise?: ProcessingRecipe   // 条件に合わないときに代わりに登録するレシピ（forge:conditional の次の項目。#376。TP-RECIPE-CONDITIONS）
  readonly group?: string    // JSON の group（書いてあれば）。KubeJS の条件 group に使う（#342。ModInfo のローダーと合わせて、jar の保存の版 JAR_SUMMARY_FORMAT を 19 にした）
}
```

- **どの種類を読むかは、io の表が決める。** 表にある種類は、計算プラグインが使うかどうかによらず読む。プラグインは `RecipeBook.recipes` から、自分の使う種類の ID で選ぶ。
- **プラグインから種類の一覧を渡す形は取らない。** io は calc を import できないので、渡すには画面が「動くプラグインの種類の一覧」を読み込みに渡すことになる。すると jar ごとの保存（IndexedDB）の中身がプラグインの組み合わせで変わり、保存の鍵に入れる必要が出る。また JSON の形の読み方（1.18 と 1.21 の違い、液体の材料など）はファイルの読み方なので、どのみち io に置く。
- **置き場所。**

| ファイル | 中身 |
| --- | --- |
| `io/modpack/recipes/recipeFormat.ts` | 共通の形（`ProcessingRecipe`・`RecipeBook`・`RecipeFormat`）、材料・できる物・作業台の並びを読む共通の関数、レシピのパス、ID でまとめる関数 |
| `io/modpack/recipes/index.ts` | 表 `RECIPE_FORMATS`、`readRecipe`、jar の中身を読む前の絞り込み（表の種類の ID から作る） |
| `io/modpack/dumpedRecipes.ts` | Mod が起動のときに作り、ゲームがフォルダに書き出したレシピ（表の `dumped`。GregTech の `gtceu/dumped/`）を読む。jar かデータパックに同じ ID があれば、そちらを使う。レシピの数が分からなくなるので、レシピを探す順は決めない |
| `io/modpack/recipes/minecraftRecipes.ts` | Minecraft の料理（smelting・blasting・smoking）と作業台（crafting_shaped・crafting_shapeless） |
| `io/modpack/recipes/createRecipes.ts` | Create の処理の種類（milling など11種）。処理時間・液体の材料・メカニカルクラフターの並び |

- **共通の口。** `Modpack.recipeBook()` と `CalcModpack.recipeBook?()` は `RecipeBook` を返す。型にも名前にも Mod は出てこない。
- **計算の側。** Create の計算は、自分の使う種類（Create の11種と、扇風機の料理3種、メカニカルクラフターの作業台2種）を `calc/create/createRecipeTypes.ts` にまとめ、種類の ID で `RecipeBook` から選ぶ。種類の短い名前（`milling`）は Create の計算の中だけで使う。
- **作り物の KubeJS。** `event.recipes.<namespace>.<種類>(…)` は、表からその namespace の `script` を引いて呼ぶ。`event.recipes.<namespace><種類>(…)`（1.18 の `createMilling` の形）も同じ表から引く。`event.smelting`・`event.shaped` など KubeJS が本体のために持つ関数は Minecraft の表から引く。条件の `type` に namespace がなければ `minecraft:` だけを補う（KubeJS と同じ。#340・#342）。作ったレシピ・`forEachRecipe` で渡したレシピの値の関数（`.heated()` など）は表の `script.recipeMethods` から引き、呼ぶ前に表の `script.methodError(レシピ, 関数の名前, ctx)` に、その版のそのレシピにその関数があるかを聞く（なければ文を返し、作り物はエラーを投げる。#344）。値の関数は null を返してよく、そのときレシピはゲームが読めないものとして外す（使えない段の組み立て工程など）。
- **2つ目の Mod を足すとき。** `io/modpack/recipes/<mod>Recipes.ts` を作って表に足し、計算プラグインの中で種類の ID で選ぶ。共通の層には手を入れない。共通の形で足りない値（電力など）が出たら、そのときに `ProcessingRecipe` に省略できる項目として足す。
- レシピの `type` を短い名前から種類の ID に変えたので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 9 にした。
- Custom Machinery の機械のレシピ（`ProcessingRecipe.machine`。条件を書いてあるまま持ち、意味は計算の側で決める。custom-machinery.md。#363）を足したので、20 にした。

## analysis：集計と検索

```ts
class BlueprintStats {
  constructor(private bp: Blueprint) {}
  countAll(): Map<string, number>              // ID ごとの数。properties は区別しない。多い順
  countLayer(y: number): Map<string, number>
  bounds(): { min: Vec3; max: Vec3 } | null    // ブロックのある範囲。1つもなければ null
  totals(): BlueprintTotals                    // ブロック数、種類、nbt 付き、エンティティ（上のバー）
}

class MissingModDetector {
  detect(bp: Blueprint, pack: Modpack): string[]   // 足りない namespace の一覧
}

class BlockSearch {
  find(bp: Blueprint, id: ResourceLocation): Vec3[]
}
```

建築チェックリスト（#274。docs/ui.md「建築チェックリスト」）の集計は `analysis/buildChecklist.ts` に置く。`BlueprintStats.countLayer` を段ごとに並べ、進み具合を数えるだけで、Mod ごとの意味づけはしない。

```ts
interface ChecklistLayer {
  y: number                                   // 段（0 始まり）
  total: number                               // その段のブロック数
  items: { id: string; count: number }[]      // ID ごとの数。countLayer と同じ並び
}

function buildChecklist(stats: BlueprintStats, height: number): ChecklistLayer[]   // 下の段から順。空の段も入れる
function checklistProgress(layers: ChecklistLayer[], done: ReadonlySet<number>): ChecklistProgress
// ブロックのある段の数・建て終えた段の数・それぞれのブロック数
```

## analysis：計測

```ts
interface Measurement {
  a: Vec3
  b: Vec3
  delta: Vec3                 // b - a
  euclidean: number           // 直線距離
  manhattan: number           // 軸に沿った距離。シャフトやベルトを引く長さの目安
  boundingSize: Vec3          // 2点を囲む範囲
}

function measure(a: Vec3, b: Vec3): Measurement
function floodSameState(bp: Blueprint, start: Vec3): Vec3[]   // 隣り合う同じ種類のブロック
```

`floodSameState` は「つながり」ツールで使う。回転や配管のつながりではないので、画面にもそう書く。本当のつながりは計算プラグインが作る（`KineticGraph` など）。

## edit：編集の操作と履歴

### 操作

すべての変更を操作（コマンド）として表す。操作は「どのマスが、何から何に変わったか」の一覧を持つので、元に戻すのもやり直すのも同じ形で扱える。

```ts
interface CellChange {
  pos: Vec3
  before: CellValue
  after: CellValue
}

interface EditCommand {
  readonly label: string              // 「shaft を置く」。元に戻すボタンのツールチップに出す
  readonly changes: CellChange[]
}

// 操作を作る関数。Blueprint は変えず、変更の一覧だけを返す
function placeBlock(bp: Blueprint, pos: Vec3, state: BlockState, replace: boolean): EditCommand | null
function eraseBlock(bp: Blueprint, pos: Vec3): EditCommand | null
function rotateBlock(bp: Blueprint, pos: Vec3, vertical: boolean): EditCommand | null
// ブロック状態の項目 name を value にする（右パネルで選んで直す。#165）。生データは引き継ぐ
function setBlockProperty(bp: Blueprint, pos: Vec3, name: string, value: string): EditCommand | null
// 生データの項目 key を tag にする。生データがなければ initial の写しから作る
function setBlockEntityTag(bp: Blueprint, pos: Vec3, key: string, tag: NbtTag, initial: RawNbt | null, label: string | null): EditCommand | null
// いくつかのマスを決めた中身（状態と生データ）に書き換える（ベルトをつなぐ。#248）。1回で全部戻る
function replaceCells(bp: Blueprint, cells: { pos: Vec3; after: CellValue }[], label: string): EditCommand | null
// 範囲の操作は下の「範囲の編集」
```

- 新しく置いたブロックは `blockEntity: null`。計算では値の出どころの仕組みで初期値を使う
- 回転では生データ（nbt）をそのまま引き継ぐ。ブロック状態の項目を直す操作（`setBlockProperty`）も同じ
- 右パネルでブロック状態の値を選ぶときの候補（`edit/propertyChoices.ts`）。Modpack があれば、ブロック状態の定義から読んだ取りうる値（`propertyValueOptionsFor`）。なければ、よく使う項目だけ一般の値（`axis`：x・y・z、`facing`：6方向、`horizontal_facing`：水平の4方向、`true`・`false` の項目：その2つ）。どちらでも分からない項目は、文字を打って直す。今の値は候補になくても必ず入れる
- 生データの項目を変える操作は、元の生データを書き換えず、写しを作って項目だけを差し替える。元に戻すと元の生データ（同じもの）を書き戻す。どのブロックのどの項目を変えられるか、生データがないときに何を入れるかは、Mod ごとの知識なので計算プラグインが答える（`CalcPlugin.blockSettings`。Create は `calc/create/createBlockSettings.ts`。形は `calc/blockSettings.ts`）。画面は計算プラグインの一覧（`PluginRegistry.blockSettings`）に聞いて表示するだけ
- ベルトをつなぐ（#248）：どのマスに何を置くか（つなげるか、区間のブロック状態と生データ）は Create の知識なので calc に置く（`calc/create/createBeltConnector.ts` の `planBeltConnection`。規則は docs/create-stress.md「ベルトをつなぐ」）。Create の計算プラグインが「つなぐツール」（`CalcPlugin.connectTools`。下の「Mod ごとのものを足す口」）として出し、画面の共通のツール（`view/tools/connectTool.ts`）がそれを `replaceCells` にして書き込む。`replaceCells` は before を今の中身から取り直し、どれかのマスが範囲の外なら何も変えない
- 置くツールで枠のすぐ外へ置くときは、そのマスが入るように広げる（`placeGrowing`、下の「設計図の大きさを変える（#191）」）。それより外は受け付けない

### 範囲の編集（#129）

画面の操作は [ui.md](ui.md)「範囲の選択と一括操作」。

**選択範囲は画面の状態。** 選択範囲（`SelectionBox`：最小と最大の角）は view のストアが持つ。edit の操作は箱を引数で受け取るだけで、選択を覚えない。

```ts
interface Box { min: Vec3; max: Vec3 }                // 両端を含む。domain/box.ts

// 変換（domain/blockTransform.ts）。pivot のまわりで先に反転し、次に回し、最後に translate だけ動かす。
// マス p の行き先は pivot + 回転(反転(p − pivot)) + translate。ゲームが設計図を置くときと同じ順（反転 → 回転）
interface BlockTransform {
  translate: Vec3
  quarterTurns: 0 | 1 | 2 | 3                         // 上から見て右回りに 90° ずつ（north → east）
  mirror: 'none' | 'x' | 'z'                          // 'x' は x を逆に（east ↔ west）、'z' は z を逆に（north ↔ south）
  pivot: Vec3                                         // 回転・反転の軸のマス
}

// 範囲の操作を作る関数。Blueprint は変えず、操作だけを返す
function eraseRegion(bp: Blueprint, box: Box): EditCommand | null
function fillRegion(bp: Blueprint, box: Box, state: BlockState, onlyEmpty: boolean): EditCommand | null
function replaceInRegion(bp: Blueprint, box: Box, from: BlockState, to: BlockState, keepOrientation: boolean): EditCommand | null
function transformRegion(bp: Blueprint, box: Box, t: BlockTransform, opts: TransformOptions): RegionEditResult
function pasteClip(bp: Blueprint, clip: BlueprintClip, at: Vec3, t: BlockTransform, opts: TransformOptions): RegionEditResult

interface TransformOptions {
  overwrite: boolean                                  // 行き先のブロックを上書きするか
  blockEntity?: BlockEntityTransformer                // 生データの中の座標を書き直す（下）。省略なら生データはそのまま
  states?: StateTransformer                           // ブロック状態の向きを回す・反転する（下）。省略ならバニラの規則
}

// 作れなかったときは理由。作れたときは操作と、動いた先の範囲
type RegionEditResult =
  | { ok: true; command: EditCommand; box: Box; warnings: string[] }
  | { ok: false; reason: string }

// 切り抜き。範囲の最小の角からの相対位置で持つ。空きマスは持たない
interface BlueprintClip {
  size: Vec3
  cells: { pos: Vec3; cell: CellValue }[]
  entities: RawEntity[]                               // 位置は切り抜きの中の相対位置に直したもの
  dataVersion: number
}
function copyRegion(bp: Blueprint, box: Box): BlueprintClip
```

**操作の形を広げる。** 今の `EditCommand` はマスの変更だけを持つ。範囲の操作のために、設計図の大きさとエンティティの変更も持てるようにする。

```ts
interface EditCommand {
  readonly label: string
  readonly changes: CellChange[]
  readonly cleared?: CellChange[]                     // 大きさを変える前に書くマス（縮めて消えるブロック）。pos は変える前の座標
  readonly resize?: RegionResize[]                    // 先に大きさを変えてから changes を書く。元に戻すときは逆
  readonly entities?: EntityChange[]
}

interface RegionResize {
  region: number                                      // Blueprint.regions の番号
  before: { offset: Vec3; size: Vec3 }
  after: { offset: Vec3; size: Vec3 }
}

interface EntityChange { region: number; before: RawEntity[]; after: RawEntity[] }  // リージョンのエンティティを丸ごと差し替える
```

- `RegionResize` は、設計図全体の座標のずれ `shift`（負の向きに広げたとき。どのリージョンでも同じ値）も持つ。リージョンの中身は、リージョンの中の座標で `before.offset + shift − after.offset` だけずれる。
- `BlockVolume` に `resize(offset, size, shift)` を足す。中身の配列を作り直し、中身を `shift` だけずらして写す。エンティティは変えない（`setEntities` で別に差し替える）。呼んでよいのは `setCell` と同じく edit の `EditHistory` だけ。
- `changes` の位置は、大きさを変えたあとの座標。
- 負の向きにはみ出すときは、全リージョンの `offset` をずらして最小を 0 にする（位置か大きさが変わるリージョンの分だけ `RegionResize` を持つ）。
- 大きさの上限は各辺 512。

**設計図の大きさを変える（#191）。** `edit/blueprintResize.ts`。画面の操作は [ui.md](ui.md)「設計図の大きさ」。

- `resizeRegion(bp, region, grow)`：`grow` は6方向（`min`・`max` の `Vec3`）に足すマス数。マイナスで縮める。広げるのは `planGrowth` と同じ形の `RegionResize` を作る。各辺 1〜512、ほかのリージョンに重なるなら断る理由を返す。
- 縮めて外に出るマスのブロックは `cleared`（変える前の座標で、ブロック → 空き）に入れる。外に出るエンティティは除き、残るものは中身のずれの分だけ動かす（`entities`）。
- `trimRegions(bp)`：各リージョンを、ブロックとエンティティが入る一番小さい箱に縮める（何もなければ 1×1×1）。消えるブロックはない。
- `placeGrowing(bp, region, pos, cells)`：置くツールで枠の外へ置くとき。`cells` が入るように `planGrowth` で広げ、広げたあとの座標で置く。
- 3つとも、最小の角が 0 からずれたら全体の座標をずらし（`shift`。縮めたときは負の値もある）、`relocation`（`source: null`、`keepSelection: true`）を持つ。画面は選択範囲と仮の入出力を `shift` だけずらす（貼り付けと違い、選択範囲は置き換えない）。縮めて消えたブロックに付けた仮の入出力は、消したブロックと同じく除く（`vacatedPositions` は `cleared` も見る。#167）。

**範囲を動かす・回す・反転する（#131・#132）。** `transformRegion(bp, box, t, opts)`（`edit/regionTransform.ts`）。動かすのは `moveRegion`（平行移動だけの `transformRegion`）。

- 回す：範囲の中心のマス（中心が2つのマスの間なら小さい側）を `pivot` にする（`rotationAbout`）。
- 反転：範囲の中で写す（`mirrorWithin`）。幅が偶数だと中心のマスでの反転は1マスずれるので、`translate` で範囲に戻す。

- 範囲は1つのリージョンの中にあること（またがるなら断る）。行き先がリージョンの外なら、そのリージョンを広げる。広げた所がほかのリージョンに重なるなら断る。
- 範囲の中の空きも写す（行き先は範囲の写しになる）。行き先にある範囲の外のブロックの数を数え、`overwrite` でなければ断る。
- エンティティは、ブロックの位置（`blockPos`、なければ `pos`）が範囲の中なら一緒に変換する。`pos` はマスの中心が行き先のマスの中心に移るように、`blockPos` はマスとして変換し、壁掛けの物（額縁・絵）の `nbt` の `TileX`・`TileY`・`TileZ` は `blockPos` の動いた分だけ直す。`nbt` の `Pos` はゲームが置くときに `pos` から作り直すのでそのまま。リージョンの中身がずれるときは、範囲の外のエンティティもその分だけ直す。
- 回転・反転では、エンティティの向きも変える。`nbt` の `Rotation` の yaw（0 が south、90 が west）は、x の反転で −yaw、z の反転で 180 − yaw、右回り 90° ごとに +90。額縁の `Facing`（上下を含む向きの番号、`Direction.get3DDataValue` の順）と、絵の `facing`・`Facing`（水平の向きの番号、`get2DDataValue` の順）も向きを変える。
- 生データの中の座標は、ブロックごとに `blockEntity`（下の `BlockEntityTransformer`）で書き直す。平行移動でも呼ぶ（範囲の外を指す位置を知らせるため）。

**選択範囲と仮の入出力を一緒に動かす。** 範囲を動かす操作は `relocation`（元の範囲・行き先の範囲・`translate`・`shift`）を持つ。画面の `DocumentSession` は、この操作を書いた・元に戻した・やり直したときに `onRelocate` で合図し、`view/edit/relocationSync.ts` が選択範囲と仮の入出力の位置を `relocatePos` で直す。どちらも履歴には入れない。

```ts
interface EditCommand {
  // …上のもの
  readonly relocation?: { source: Box; target: Box; transform: BlockTransform; shift: Vec3 }  // source は前の座標、target は後の座標
}
function relocatePos(r: Relocation, pos: Vec3, forward: boolean): Vec3
```

- 範囲の中の位置は `transform` と `shift`、外の位置は `shift` だけ動く。仮の入出力はブロックに付けるので、位置だけを動かす（#195）。

**矢印キーの向き。** 2D は画面の上が −Z、右が +X。3D は、カメラの水平の向きに一番近い x・z の向きを上にし、右はその右回り 90°（`view/edit/moveDirection.ts`）。

**操作の作り方。** 動かす・回す・貼り付けは、どれも「元のマスを空にし、行き先のマスに書く」変更の一覧にする。元と行き先が重なるときは、元を空にする変更を先に、行き先を書く変更を後に並べる（同じマスへの2回目の変更が勝つ）。元に戻すときは逆の順に書き戻すので、重なっても元に戻る。

**ブロック状態の回転・反転（`StateTransformer`）。** バニラの向きのプロパティは `transformVanillaState`（`edit/stateTransform.ts`）で変える。置くブロックを回す `rotateState`（R / Shift+R）とは別の関数にする（あちらは縦にする規則と、Modpack の取りうる値を持つため）。

| プロパティ | 回転（右回り 90° ごと） | 反転 |
| --- | --- | --- |
| `axis`（x・y・z） | x ↔ z | 変えない |
| `facing`・`horizontal_facing` | 水平の向きを回す（north → east → south → west）。up・down は変えない | x 反転なら east ↔ west、z 反転なら north ↔ south |
| `rotation`（0〜15。看板・旗・頭。0 が south、4 が west） | +4 | x 反転なら 16 − r、z 反転なら 8 − r（16 の剰余） |
| `north`・`east`・`south`・`west`（柵・壁・ガラス板・レッドストーンの接続、ツタ） | 値を回した向きの名前へ移す | 値を反転した向きの名前へ移す |
| `shape`（階段：`straight`・`inner_left` など） | 変えない（`facing` が回る） | left ↔ right |
| `shape`（レール：`north_south`・`south_east`・`ascending_north` など） | 向きの語を回す。2つの向きは north / south を先に並べる | 向きの語を反転する |
| `hinge`（扉）、`type` の `left`・`right`（チェスト） | 変えない | left ↔ right |
| `orientation`（ジグソー・クラフター：`up_east` など） | 向きの語を回す | 向きの語を反転する |

- 反転は「向きを写し、左右を入れ替える」で決める。ゲームの階段は、向きの軸と反転の軸が違うときに `shape` の左右を変えない（置いたあと周りに合わせて直る）が、写した形が正しくなる方にそろえた。
- Mod のブロックの独自のプロパティは、計算プラグインの `transformState` に任せる（Create は docs/create-stress.md「回転・反転」）。答えるプラグインがなければバニラの規則だけで変える。知らないプロパティは変えない。

**生データの中の座標（`BlockEntityTransformer`）。** 生データには位置を持つ項目がある（Create の機械アームの `InteractionPoints` はアームからの相対位置、ベルトの `Controller` などは位置そのもの）。動かす・回すときに書き直す。Mod ごとの知識なので calc に置き、置くときの向き（`orientForPlacement`）と同じく、画面が計算プラグインの一覧から関数を作って edit の操作に渡す。

```ts
interface CalcPlugin {
  // 生データの中の座標を、ブロックの変換に合わせて書き直す（任意）。知らないブロックなら null（そのまま）。
  // state は変換の前の状態、from・to は変換の前と後のマス、source は変換する範囲
  transformBlockEntity?(state: BlockState, nbt: RawNbt, t: BlockTransform, from: Vec3, to: Vec3, source: Box): BlockEntityTransform | null
  // ブロック状態を回す・反転する（任意）。バニラの向きのプロパティも含めて変えた状態を返す。知らないブロックなら null
  // near は一緒に動く隣のブロック（変換の前の向きと状態。動かす範囲の外は null）。隣で決まるプロパティを決め直すのに使う
  transformState?(state: BlockState, t: BlockTransform, near?: MovedNeighbor): BlockState | null
}
interface BlockEntityTransform { nbt: RawNbt; unresolved: boolean }  // unresolved：範囲の外を指す位置が残った
```

- 画面は `view/edit/placementRules.ts` の `transformBlockState`・`transformBlockEntity` で、計算プラグインの一覧に順に聞く。
- どの項目が位置か（相対か絶対か）は Mod ごとに調べ、規則の書類に書く（Create は create-stress.md「回転・反転」）。
- 相対位置は向きだけを変換する（`transformVector`）。相手が範囲の外なら、相手は一緒に動かないので `unresolved` にし、操作の警告に「生データの座標を直せないブロックがあります（n 個）」と出す。
- ワールド座標の項目（ベルトの `Controller` など）は、ゲームが置くときに作り直すので変えない。
- 切り抜きを別の設計図に貼るときも同じ関数で直す。

**コピー・切り取り・貼り付け（#133）。** `edit/regionClip.ts`。

- `copyRegion(bp, box)`：範囲の中のブロックがあるマス（生データごと）と、ブロックの位置が範囲の中のエンティティを、範囲の最小の角からの相対位置で写す。範囲はリージョンをまたいでよい（どのリージョンにもないマスは空きとして飛ばす）。`dataVersion` は元の設計図のもの。
- `cutRegion(bp, box)`：範囲の中のブロックとエンティティを消す操作。画面は `copyRegion` のあとに書く。
- `pasteClip(bp, clip, at, t, opts)`：`t` は切り抜きの中の座標での回転・反転（`translate` は使わない）。回した切り抜きの最小の角を `at` に合わせる。
  - 書くのは切り抜きのブロックがあるマスだけ（空きマスは写さないので、行き先のブロックは残る）。行き先にブロックがあれば数え、`overwrite` でなければ断る（「貼る先にブロックがあります（n 個）。Ctrl を押しながらクリックすると上書きします」）。
  - 貼るリージョンは、`at` が入っているリージョン。なければ切り抜きの行き先に重なる最初のリージョン、それもなければ最初のリージョン。行き先がはみ出すなら、動かすときと同じく広げる（上限・ほかのリージョンとの重なりも同じ）。
  - 向きは `opts.states`、生データの中の座標は `opts.blockEntity` で変える。`source` は切り抜きの中の箱、`from` は切り抜きの中の位置。相手が切り抜きの外なら `unresolved`。
  - 切り抜きの `dataVersion` が貼る設計図と違えば、警告に「切り抜きの元の設計図とデータの版が違います（元 n、今 m）」と出す。ブロックはそのまま貼る（足りない Mod の検出に出る）。
  - 操作の `relocation` は `source: null`（範囲の中で動くものはない）。画面は貼ったあと、`target`（貼った所）を選択範囲にし、元に戻すと選択を解除する。仮の入出力は `shift` だけ動く。

```ts
interface Relocation {
  source: Box | null                                  // 貼り付けは null。shift だけを当てる
  // …上のもの
}
```

**貼り付けの見本は画面の状態。** 切り抜きと見本（貼る位置・回した数・重なるか）は view のストア（`pasteStore`）が持つ。切り抜きは別の設計図を開いても残す。見本を出している間は、`ToolController` に貼り付けの一時的なツール（`setOverride`）を差し込み、マウスの移動とクリックを今のツールの代わりに受け取る。

**エンティティ。** 範囲の中にあるエンティティ（生データの `pos`・`blockPos`）は、ブロックと同じく動かす・回す・写す。向き（`Rotation` など）も回す（上の「範囲を動かす・回す・反転する」）。2マス以上の大きさの絵は、回すと基準のマスが変わることがあるが、直さない（ゲームで確かめていない）。

**仮の入出力。** 動かしたブロックに付けた仮の入出力は、位置を変換に合わせて変える（画面の `portStore` が、操作の `relocation` を見て直す）。履歴には入れない（仮の入出力は設計図の変更ではないため）。

**消したブロックの仮の入出力（#167）。** 操作でブロックがなくなったマス（`vacatedPositions`：前はブロック、後は空き）に付いていた仮の入出力は消す。`DocumentSession` はすべての操作の apply・undo・redo のあと（`onRelocate` のあと）に `onCommand` で合図し、`view/edit/relocationSync.ts` が `edit/attachmentLedger.ts` の `AttachmentLedger` で、操作ごとに消したものを覚える。元に戻すと、消したものを（範囲を動かした操作なら位置を戻して）一覧に戻し、やり直すとまた消す。edit は calc の `VirtualPort` を知らないので、`AttachmentLedger` は付けたものの型を引数に取る。操作（`EditCommand`）そのものは書き換えない。

**切り抜きの置き場所。** 切り抜きは画面のストアが持つ。OS のクリップボードには入れない（ほかのアプリとやりとりする形式がないため）。

### 履歴

```ts
class EditHistory {
  constructor(private bp: Blueprint) {}
  apply(cmd: EditCommand): void    // after を書き込み、undo に積む。redo は空にする
  undo(): EditCommand | null       // before を書き戻す
  redo(): EditCommand | null
  get canUndo(): boolean
  get canRedo(): boolean
  get count(): number              // 画面の「編集 n 回」
  readonly onChange: Signal<void>  // 画面・集計・計算の再実行の合図
}
```

- 範囲の操作（`resize`・`entities` を持つ操作）は、やり直すときは 消えるマス（`cleared`）→ 大きさ → エンティティ → マス の順に書き、元に戻すときは マス（逆の順）→ エンティティ → 大きさ → 消えるマス（逆の順）の順に書き戻す。

変更のたびに、集計（ブロック数）、3D表示、計算を更新する。計算は変更が続く間は待ち、止まってから Web Worker で走らせる。

### 置くブロック（ブラシ）

```ts
class BlockBrush {
  state: BlockState
  rotate(vertical: boolean): boolean   // R / Shift+R。回せる向きがなければ false
  static fromBlock(state: BlockState, modpack: Modpack | null): BlockBrush   // スポイト
}
```

回転の規則:

| プロパティ | R（水平） | Shift+R（縦） |
| --- | --- | --- |
| `axis` | x ↔ z | y にする（y なら x に戻す） |
| `facing` | north → east → south → west | up → down → north |
| `horizontal_facing` | north → east → south → west | 変えない |

Modpackがないと、そのブロックが取りうる値が分からない。Modpackがあれば、jar のブロック状態の定義（`assets/<namespace>/blockstates/<path>.json`）から取りうる値を読み、その範囲で回す（`edit/orientationOptions.ts`）。

- variants 形式：キー（`facing=north,powered=false`）に出てくる値を集める
- multipart 形式：`when` の条件（`OR` / `AND` の中、`a|b` の区切りを含む）に出てくる値を集める
- 定義に出てこない property は制限しない。multipart で否定の条件（`!north`）がある property も、値が足りないかもしれないので制限しない

Modpackがあれば、置くブロックを jar のブロックから名前で探せる（`analysis/blockCatalog.ts`）。

- 一覧は、ブロック状態の定義（blockstates）がある ID と、その日本語名・英語名。jar ごとの保存（IndexedDB）にブロック状態の定義が入っているので、jar を読み直さずに作れる。Modpack ごとに一度だけ作る
- 探す言葉は、全角を半角に、ひらがなをカタカナに、小文字にそろえて比べる。空白で区切った言葉がすべて、ID・日本語名・英語名のどれかに含まれれば合う。名前や ID がそのまま同じもの、言葉で始まるものを先に並べ、30件までを出す
- 一覧から選んだブロックの状態は、variants 形式なら最初のキーの値、multipart 形式などなら取りうる値のそれぞれ最初の値にする（`initialPropertiesFor`）。ゲームの初期値とは限らないので、画面で取りうる値から選び直せる
- Minecraft 本体のブロックは、本体の jar を見つけたときだけ一覧に出る（上の「Minecraft 本体の資産」）。見つからなければ ID の入力で選ぶ

足りないブロック状態を補う（#149）。ID だけで選んだブロック（`create:shaft`）は、回転軸を決めるプロパティがなく、計算から外れる（#148）。

- どのブロックに何が要るかは Mod ごとの知識なので、calc の組み込みの規則が出す。計算プラグインの `completeState`（Create は `calc/create/createDefaultStates.ts`）。画面は計算プラグインの一覧（`PluginRegistry.completeState`）に聞き、返った状態を受け取るだけにする（`view/edit/placementRules.ts`）。向きの合わせ方（`orientForPlacement`）と同じ向き
- 補うのは、棚と ID の入力から選んだとき（`BrushPicker`）。スポイトは設計図にある状態をそのまま取るので補わない
- 足りないものだけを足し、書いた値は変えない。Create の回るブロックは `axis=y`、向きで軸が決まるものは `facing=north`（水平にしか向かないブロックもあるため）。置いたあと、隣とつながる向きへの合わせ（`orientForPlacement`）で変わることがある
- 補えない（値が読めない）ときも置くブロックにはするが、置くツールが置いた時点でお知らせに理由を出す（`EditToolContext.stateProblem`）

基本の部品（#162）。Modpack がないと Mod ごとの棚が出せないので、計算プラグインが扱えるブロックのうち基本のものを、既定の状態つきで棚の「基本の部品」に出す。

- 一覧は計算プラグインの `basicBlocks`（Create は `calc/create/createBasicBlocks.ts`）。画面は `PluginRegistry.basicBlocks` に聞き（`view/edit/placementRules.ts`）、`view/edit/blockShelf.ts` が選択肢「基本の部品」（`BASIC_TAB`）にする。Modpack を読んでいれば Mod ごとの棚があるので出さない
- 状態は `completeState` と同じ規則で補ったもの（`create:shaft[axis=y]` など）。名前はアプリで書いた短い日本語で、Mod の翻訳ファイルは使わない

## 値の出どころ

計算に使う値はどのModでも3種類に分かれる。

| 種類 | 例 | 出どころ（優先順） |
| --- | --- | --- |
| 個体の設定値 | クリエイティブモーターの回転数、速度コントローラーの設定 | ① 設計図の nbt → ② Modpackの初期値設定 → ③ 内蔵の初期値 |
| Modの定数 | 各ブロックの応力の消費量・供給量、回転数の上限 | ① Modpackの設定ファイル → ② 内蔵の初期値 |
| 構造から分かるもの | ベルトのつながり、シャフトの向き | ① ブロック状態 → ② nbt で補う |

```ts
type Provenance =
  | 'blueprint'   // 設計図の nbt やブロック状態から読んだ
  | 'modpack'     // Modpackの設定ファイルから読んだ
  | 'builtin'     // アプリ内蔵の初期値
  | 'virtual'     // 利用者が置いた仮の入出力
  | 'assumed'     // 情報がなく、アプリが仮定した

interface Resolved<T> {
  value: T
  source: Provenance
  note?: string   // 「範囲外は空気とみなした」など
}
```

優先順に値を探す処理と出どころの記録は共通部分に置く。各プラグインは「自分の内蔵の初期値」と「どこから値を引くか」の規則だけを書く。

### ゲームで未確認の数値

ゲームの値とまだ比べていない規則で出した数値には、出どころとは別に印を付ける（verification.md「完了の基準」の条件 3）。出どころは値をどこから読んだかを表し、印は計算の規則を確かめたかを表す。

- 印は `CalcSummaryItem.unverified`。画面は「ゲームで未確認」と出す。物の動きの表示は `CalcResult.itemMovesUnverified`。
- どの規則が未確認かは、Mod の場所が一覧で持つ（Create は `calc/create/createUnverified.ts`、Custom Machinery は `customMachineryPlugin.ts` の `CUSTOM_MACHINERY_UNVERIFIED`）。印を付ける処理は共通の `calc/unverified.ts`。
- 値を作る所で、使った規則の ID を渡す。どれか1つでも未確認なら印が付く。物の通り道の個数は、途中のどの機械の数でも変わるので、未確認の数の規則が1つでもあれば付ける。
- 規則をゲームと比べたら、`tests/verification/` の規則の一覧に段階を足し、未確認の一覧から消す。片方だけを直すとテストが失敗する。
- 動くか止まるかを変える規則は、すべて比べるまで「完了」にしないので、印は付けない。

## 設計図に入っていない情報

設計図ファイルはブロックとブロックエンティティの写しなので、次の情報は原理的に入らない。

| 種類 | 例 |
| --- | --- |
| ワールド全体に保存されるデータ | AE2のネットワーク、Createの線路網と列車、周波数でつながる送信機 |
| 設計図の範囲の外 | 範囲外の動力源や接続先 |
| 実行中にしかない状態 | 計算途中の値、組み立て中の仕掛け、毎tick再計算されるもの |
| 周りの環境 | バイオーム、明るさ、高度、天候 |

扱い方は2つ。

- **仮定（`assumed`）**：アプリが自動で置く。範囲外は空気とみなす、など。計算結果の仮定一覧に必ず載せる。
- **仮の入出力（`virtual`）**：利用者が意図して置く。下の `VirtualPort`。

## 仮の入出力（VirtualPort）

設計図のブロックに、利用者が仮の動力源や負荷を付けられる。計算では本物のブロックと同じように扱う。

面には付けない（#195）。面の違いが計算に効くのは、軸の口かどうかと回転の向きだけで、回転数・応力の大きさには関係しない。面を選ばせると、軸の口でない面に置いて断られ、置き直す手間が出るため、ブロックに付け、つなぎ方はプラグインが決める。

```ts
interface VirtualPort {
  id: string
  pos: Vec3                       // 付けるブロックの位置
  pluginId: string                // 'create-stress' など
  kind: string                    // 'rotation-source' など。種類はプラグインが定義
  params: Record<string, number>  // { rpm: 256, capacity: 4096 }
  items?: Record<string, string>  // { item: 'minecraft:wheat' }。アイテムを選ぶ種類だけ（#127）
  label?: string                  // 「外の水車列」などのメモ
}
```

種類の定義（`PortKindDef`）は、数値の欄（`params`）のほかに、アイテムを選ぶ欄（`itemParams`：key と画面の名前）を持てる。画面はアイテムの欄に、Modpack の翻訳にあるアイテムとブロックの名前から選べる入力欄を出す。Modpack がなければ ID を打ち込む。

| プラグイン | 仮の入出力の例 |
| --- | --- |
| Createの応力 | 回転の供給（RPM、SU）、回転の消費（SU） |
| 電力系 | 電力の供給（FE/t）、電力の消費 |
| Createの応力と処理 | 物の入口（アイテム、個/秒）。#127 |
| 生産量計算（将来） | 流体の流入（mB/秒） |

画面（#70、#195）：ツールバーの「仮の入出力」でブロックをクリックして置く。3D でも 2D でも同じ。同じブロックに同じ種類の仮の入出力があれば、新しく置かずにそれを選ぶ（違う種類なら足す）。種類と数値の入力欄は、プラグインの `portKinds` から作る。置いた仮の入出力は右パネルの一覧で値・メモを変えたり消したりでき、3D・2D表示でブロックに印（動力源は緑、負荷は橙、物の入口は青）を出す。つなげないブロック（回転の入出力を回転しないブロックに付けたなど）に置いたときは、プラグインが計算の問題として知らせる。

仮の入出力は設計図の変更ではないので、編集の履歴（元に戻す）には入れない。

## calc：計算プラグイン

```ts
interface CalcPlugin {
  readonly id: string                          // 'create-stress'
  readonly portKinds: PortKindDef[]            // 受け付ける仮の入出力の種類。画面の入力欄に使う
  supports(bp: Blueprint, pack: Modpack | null): boolean
  run(bp: Blueprint, ctx: CalcContext): Promise<CalcResult>
  // 置くときの向き（任意）。隣とつながる向きに合わせた状態を返す。変えないなら null。
  // from は優先する隣の向き（3D でクリックした面の側）。docs/ui.md「編集」
  orientForPlacement?(bp: Blueprint, pos: Vec3, state: BlockState, from: Direction | null): BlockState | null
  // その場所に置けるか（任意）。ゲームで置けない（置いても外れる）なら理由、置けるなら null。
  // 置く・回す前に画面が聞く。置く向きを自動で選ぶときは、置けない向きを候補から外す。計算では、規則に合わないブロックを issues に出す
  placementProblem?(bp: Blueprint, pos: Vec3, state: BlockState): string | null
  // 足りないブロック状態を補う（任意。#149）。補った状態と、補えなかったときの理由。知らないブロックなら null
  completeState?(state: BlockState): { state: BlockState; problem: string | null } | null
  // Modpack がないときの棚に出す基本の部品（任意。#162）。既定の状態と、アプリで書いた短い名前
  readonly basicBlocks?: readonly { state: BlockState; name: string }[]
  // 置き方の補助（任意。3D で面をクリックしたとき）。クリックしたブロックと当たった点から、置く位置と状態を返す。
  // 使わないなら null（ふつうに面の隣に置く）。Create は歯車の補助（CogwheelBlockItem の helper と同じ）
  placementHelper?(bp: Blueprint, hit: { pos: Vec3; face: Direction; point: Vec3 }, state: BlockState): { pos: Vec3; state: BlockState } | null
  // 画面から変えられる設定（任意。#266）。知らないブロックなら null。下の「Mod ごとのものを足す口」
  blockSettings?(state: BlockState): BlockSettings | null
  // つなぐツール（任意。#266）。ツールバーに足す。下の「Mod ごとのものを足す口」
  readonly connectTools?: readonly ConnectToolDef[]
}

interface CalcContext {
  pack: Modpack | null            // なければ内蔵の初期値で計算
  ports: VirtualPort[]            // このプラグイン宛ての仮の入出力
  mode?: 'saved' | 'running'      // 保存された状態か、動かしたときか（#243）。省略は saved（画面は初めに running を渡す）。プラグインは扱う範囲で使う。create-stress.md「動かしたとき」
  earlier?: { pluginId: string; result: CalcResult }[]   // 同じ計算で先に走ったプラグインの結果（#276）。下の「プラグインの順番と、前の結果」
}

interface CalcResult {
  summary: { label: string; value: Resolved<string>; pos?: Vec3; network?: boolean; unverified?: boolean }[]   // 「使用 2,048 SU / 供給 4,096 SU」。pos があれば、押すとその位置をプローブの対象にする（ネット一覧、#152）。network はネット一覧の行で、右パネルの「ネットワーク」のタブに出す（#157）。unverified は上の「ゲームで未確認の数値」
  issues: { pos: Vec3; message: string; severity?: IssueSeverity; positions?: Vec3[] }[]  // 問題。重さは下の表（#159）。positions はまとめた問題の全ブロック（#153）
  assumptions: { pos?: Vec3; message: string }[]          // 何を仮定して計算したか
  probes?: CalcProbe[]                                    // ブロックごとの値（プローブ）
  rotations?: CalcRotation[]                              // 回るブロックごとの回転（表示部分の色分け）
  speedLevelNote?: string                                 // 速さの段階の境目の説明。回転の凡例に出す（#267）。Create は「中速・高速の境目は Create の設定（中速 30・高速 100 RPM）」
}

type IssueSeverity = 'error' | 'warning' | 'info'   // 問題の重さ。省略はエラー
```

問題の重さ（#159）。右パネルの「問題」のタブは重さごとに分けて出し、下の状態表示に重さごとの件数を常に出す。

| 重さ | 意味 | 3D・2Dの強調 | Create の応力での例 |
| --- | --- | --- | --- |
| エラー（`error`） | ゲームで動かない、壊れる | する | 過負荷、回転の向きの衝突、回転数が足りない、つなげない仮の入出力 |
| 警告（`warning`） | 今は動くか、組み立て途中なら出てよいが、確かめたほうがよい | しない（組み立て途中で多く出るため） | 動力源につながらない・回転数が 0（#148）、応力の使用率が 90% を超える |
| 情報（`info`） | 知らせるだけ | しない | （今は使っていない） |

```ts
// 表示部分で「回転」を入れたときに使う。プラグインが回るものとして数えたブロックだけ
interface CalcRotation {
  pos: Vec3
  axis: 'x' | 'y' | 'z'
  rpm: number          // 符号付き。正は軸の正の向きから見て反時計回り（右手の法則）。過負荷なら止まる前の値。Mod の回転数の符号がこれと違えば、プラグインが直して入れる
  level: 'stopped' | 'slow' | 'medium' | 'fast'   // 速さの段階。境目はプラグインが決める（Create の決め方は create-stress.md「結果の形」）
  overloaded: boolean  // 過負荷で止まっている
  tooSlow?: true       // 回っているが、ブロックが動くのに要る回転数に足りない
}

class PluginRegistry {
  register(p: CalcPlugin): void
  available(bp: Blueprint, pack: Modpack | null): CalcPlugin[]
}
```

### Mod ごとのものを足す口（#266）

このアプリは工業Mod全般を扱う。Create は最初の対象であって前提ではない。Mod ごとの知識は、その Mod の場所（`calc/create/`、`io/assets/create/`、`calc/createaddition/` のような Mod の namespace の名前のフォルダ）に閉じ、共通の層（domain・io・edit・analysis・calc の共通部分・view・workers）からは直接 import しない。共通の層は「口」（決まった形の関数や表）だけを知り、Mod ごとの中身はその口から足す。2つ目の計算プラグイン（spec.md「開発の順番」7）を、共通の層に手を入れずに足せるようにするため。

Mod の場所を import してよいのは、Mod の場所の中と、次の登録の場所だけ。`npm run lint`（`eslint-rules/layer-dependency.js`）で調べる。テスト（`*.test.ts`、`tests/`）は調べない。

| 登録の場所 | 足すもの |
| --- | --- |
| `calc/builtinPlugins.ts` | 内蔵の計算プラグイン（`BUILTIN_PLUGINS`） |
| `io/assets/builtinPartialModels.ts` | 部品のモデルの表（`BUILTIN_PARTIAL_MODELS`）。io は calc を使えないので、計算プラグインとは別に io の中で登録する |

口の一覧。どれも任意で、持たないプラグインは何も足さない。複数のプラグインが答えるものは、登録した順に聞き、最初に答えたものを使う。

| 口 | 形 | 使う所 |
| --- | --- | --- |
| 置くときの向き・置けるか・置き方の補助・足りない状態・基本の部品・範囲の回転と反転 | `CalcPlugin` の `orientForPlacement` ほか（上） | `view/edit/placementRules.ts` が `PluginRegistry` に聞く |
| 画面から変えられる設定 | `CalcPlugin.blockSettings(state)` → `BlockSettings \| null` | 右パネルの設定（`BlockSettingsEditor`）。`PluginRegistry.blockSettings` に聞く |
| 書き出すときに替えるブロック | `CalcPlugin.exportState(state)` → `BlockState \| null` | 書き出し（`ExportButton`）。`PluginRegistry.exportState` に聞く |
| つなぐツール | `CalcPlugin.connectTools`（`ConnectToolDef[]`） | ツールバー。`view/tools/connectTool.ts` が共通の動きを持つ |
| 部品のモデルの表 | `PartialModelTable`（ブロックの ID → 選び方） | `io/assets/partialModels.ts` が登録した表を引く（下の「部品のモデルの表」） |
| 回転の色分け・力の流れ・物の流れ | `CalcResult` の `rotations`・`links`・`itemMoves` | 表示部分。Mod によらない形で渡す（`CalcRotation` の符号と段階は上） |
| 前の計算の結果 | `CalcContext.earlier`（先に走ったプラグインの `CalcResult`） | 別の Mod の計算の値を使うプラグイン（電力の計算が発電機の回転数を `rotations` から引く。#276） |
| アドオンの表 | Mod の場所が自分で決める形（Create は `calc/create/createAddons.ts` の `CreateKineticAddon`） | アドオンの Mod のブロックを、元の Mod の計算に入れる（Crafts & Additions のモーター・発電機を Create の回転のネットワークに入れる。#276） |

**つなぐツール。** 2つのブロックを順にクリックして、その間を埋めるツール（Create のベルト）。Mod の規則（どこから始められるか、つなげるか、何を置くか）と文言はプラグインが持ち、クリックの受け取り・見本・書き込み（`replaceCells`）は画面の共通のツールが持つ。

```ts
interface ConnectToolDef {
  readonly id: string                      // ツールの id。'belt'。内蔵のツールやほかのプラグインのものと重ねない
  readonly label: string                   // 「ベルト」
  readonly key: string | null              // 切り替えのキー（'L'）。内蔵のツールのキーと重なれば使わない
  readonly description: string             // ボタンの説明
  readonly icon: readonly string[]         // ボタンの絵（SVG の path。viewBox 0 0 20 20）
  // 状態表示の文言（選び方・やめた・1本目を選んだ・つないだ）と、編集の操作の名前（元に戻すボタンに出る）
  readonly messages: { pickStart: string; cancelled: string; first(pos: Vec3): string; done(count: number): string; command(count: number): string }
  canStart(state: BlockState | null): boolean          // 1本目・2本目に選べるか（シャフトか）
  // 1本目から2本目までに置くもの（並びは始めから終わり）。同じブロックなら null（やめる）、つなげなければ理由
  plan(bp: Blueprint, first: Vec3, second: Vec3, options: { speedAt(pos: Vec3): number | null }): { cells: { pos: Vec3; after: CellValue }[] } | string | null
}
```

- ツールバーには内蔵のツールのあとに、登録したプラグインのつなぐツールを足す。プラグインがなければ出ない。Modpack に Mod がないとき（`hasNamespace` が false）に隠すことは、まだしない（基本の部品の棚と同じく、Modpack がなくても Create のブロックを置けるため）。
- `speedAt` は最後の計算の回転数。画面が計算の結果（`rotations`）から引いて渡す。

**プラグインの順番と、前の結果（#276）。** プラグインは登録した順（`BUILTIN_PLUGINS` の並び）に1つずつ走り、後のプラグインには、それより前に走ったプラグインの結果が `CalcContext.earlier` で渡る。失敗したプラグインと、`supports` が false で走らなかったプラグインの結果は入らない。結果の読み方は共通の型（`CalcRotation` など）だけにし、どの Mod のプラグインの結果かは見ない（`pluginId` で選ばない）。たとえば電力の計算は、どのプラグインのものでも `rotations` の中の発電機の位置の回転数を使う。値の出どころは、前の結果を使ったことが分かるように仮定に載せる。前の結果を受け取ったプラグインが、前のプラグインに結果を返すこと（2つの計算を行き来して釣り合わせること）はしない。

**アドオンの表（#276）。** 別の Mod の上に作られた Mod（アドオン）のブロックを、元の Mod の計算に入れたいことがある（Crafts & Additions の電気モーターは Create の回転の動力源）。元の Mod の場所が、受け付ける表の形（Create は `CreateKineticAddon`：namespace と、ブロック状態・生データ・見方・位置から回転軸・軸の口・応力・動力源を返す関数。表は `settle` も持てる：回転の結果を受け取り、答えを変えたら true を返すと、Create は回転を計算し直す。Crafts & Additions は、電気が足りないモーターを止めるのに使う。#286。ほかに、歯車の大きさ・動くのに要る回転数・離れていてもつながる相手（`remoteKey`）を持てる。#362。物・液体の口がある面、管の液体をふさぐ面、そのブロックが液体なら種類、扱わないならその理由を、`contact` で答える。Create は、アドオンのブロックが入れ物や液体の行き先になるかを、ブロックエンティティの有無から推測せず、この答えで決める。答えのないブロックは、ほかの Mod のブロックと同じに扱う。#376）を決め、プラグインを作る関数の引数で受け取る（`createStressPlugin(addons)`）。アドオンの Mod の場所は同じ形の表を自分で書き（元の Mod の場所は import しない。TypeScript の型は形が同じなら合う）、登録の場所（`calc/builtinPlugins.ts`）が2つをつなぐ。範囲を回す・反転するときの規則が共通のものと違えば、`transformState` も持つ。今あるアドオンは、Crafts & Additions（createaddition-power.md）と、Copycats+・Create Ender Transmission・Estrogen・Create Big Cannons（create-addons.md）、Create: Connected（create-connected.md）、Create Mechanical Extruder（create-mechanical-extruder.md）、Custom Machinery（custom-machinery.md。レシピを読んで応力を決めるので、応力を使うレシピは `settle` で選ぶ。#363）。表は、物・液体のつながりも持てる（#364）：Create のどのブロックと同じに扱うか（`asCreate`。コピーの管）、離れていても中身を共有する入れ物の組（`sharedStorage`）、物を処理する機械（`itemMachine`）、液体を処理する機械（`fluidMachine`）、入れた物の行き先（`itemRoute`。Extended Drawers のドロワー。#453。`movesTo` を付けると、ためずに先の入れ物へ渡す。Yttr のシュート。#466）、Minecraft のチェストと同じに並んでつながるか（`pairsLikeChest`。Reinforced Chests。#456）、扇風機の処理の種類（`fan`）と、Minecraft のホッパーと同じに物を送るブロックの速さと送れない先（`hopper`。どちらも Astral Additions。#464）。Create: Connected（create-connected.md。#494）のために、次も持てる：面ごとの係数（`faceFactors`）、チェーンのつながり（`chain`）、切れている面（`cutFace`）、シャフトを先のブロックへ通すブロックの先の位置（`shaftNeighbor`）、シュートが 1 回に取り出す数（`chuteAmount`）、金庫と同じに組になる入れ物の長い向き（`vaultAxis`）、隣の入れ物の口になるブロック（`passThrough`）、横置きの流体タンク（`tank`）。`settle` は、応力が足りずに止まっている位置も受け取る。生データの中の向きは `transformBlockEntity` で変える。回るブロックを足さない Mod は `passive` を付け、そのブロックだけの設計図では Create の計算を動かさない。Create の計算は、これらを `AddonBlueprint`（`calc/create/addonView.ts`。`Blueprint` を継ぎ、`get` だけが読み替えたブロックを返す）に入れ、物の通り道・管・熱の計算に設計図として渡す。もとの設計図は変えない。こうすると、Mod の場所どうしは互いに import しない。設定ファイルの読み方のように Mod によらない部品（TOML の一部を読む `calc/tomlSubset.ts`、ワールドごとの設定ファイルを探す `calc/serverConfig.ts`）は共通の calc に置く。

**口の表と、計算しないブロック（#477）。** 回るブロックのない Mod は、物・液体の口があるブロックだけを表に書く（`calc/modContact.ts` の `portTable`）。残りのブロックは「口がない」と答える。動きがあるのに計算しないブロックは、Mod ごとの表（`UncalculatedTable`）に理由を書く。最後に走るプラグイン（`calc/uncalculated.ts`）が、設計図にあるものを仮定の一覧に出す。Mod を足すときは、両方の表を `builtinPlugins.ts` でつなぐ。`tests/verification/modBlocks.test.ts` が、ゲームに聞いた一覧と比べる。

**画面から変えられる設定。** 形（`BlockSettings`・`BlockSettingField`）と、入力の確かめ方・値の出どころ（`parseSettingInput`・`settingValue`）は共通（`calc/blockSettings.ts`）。どのブロックに何があるかだけを、プラグインが `blockSettings` で答える。

### 例：Createの応力プラグイン

```ts
class CreateStressPlugin implements CalcPlugin {
  async run(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
    const values = new CreateValueResolver(CREATE_DEFAULTS, await CreateConfig.load(ctx.pack))
    const graph = KineticGraph.build(bp, ctx.ports)   // ブロックと向きから回転のつながりを作る
    return graph.evaluate(values)                      // ネットワークごとに供給と消費を比べる
  }
}
```

`KineticGraph` はCreate用に解釈したデータで、プラグインの中だけで使う。回転のつながり、数値、計算の手順は [create-stress.md](create-stress.md) に書く。

### 輸送量と処理時間（#125）

同じプラグインが、回転数を求めたあとで、物を運ぶブロックの輸送量と機械の処理時間をプローブに足す（`createThroughput.ts`）。規則は [create-throughput.md](create-throughput.md)。

- レシピの処理時間を使う機械（石臼・粉砕ホイール・ソー・ミキサー）のために、`CalcModpack` に `recipeBook?(): Promise<RecipeBook>` を足す。持たない実装もあるので省略できる。
- レシピは jar の読み込みのときに `data/<namespace>/recipes/`（1.21 は `recipe/`）から、読み方の表（上の「レシピ（Mod ごとの読み方）」）にある種類だけを材料と処理時間に縮めて `JarSummary.recipes` に入れる。形を変えたので保存の版を 3 にした。
- Modpack の `kubejs/data/` のレシピは jar より優先する。`kubejs/server_scripts/` のスクリプトは動かして、レシピとタグの変更を集める（下の「KubeJS のスクリプトを動かす」）。
- **起動のときに作るレシピ（#376）。** Create 6 は、登録にある物の名前からレシピを作る。読み方の表の `runtime` が同じ規則で作り（`recipes/createRuntimeRecipes.ts`）、`VanillaLoadResult.runtime` に入れて、ローダーの jar の次に重ねる。Compressor の圧縮のレシピも、同じ口で作る（`recipes/compressorRecipes.ts`。読む種類は持たず、`runtime` だけを持つ）。規則は create-throughput.md の TP-RECIPE-RUNTIME。
- **レシピの条件（#376）。** `readRecipe` は、ローダーの条件（`fabric:load_conditions` など）を書いてあるまま `ProcessingRecipe.conditions` に残す。`Modpack` が jar を全部まとめたあとに、入っている Mod とタグで当てはめ、使わないレシピを除く（`recipes/recipeConditions.ts`）。規則は create-throughput.md の TP-RECIPE-CONDITIONS。
  - Mod の設定で決まる条件は、種類ごとの設定ファイルと項目の名前を `recipes/configConditions.ts` の表に持つ。`ModpackLoader` が、入っている Mod の設定ファイルだけを読み、文字のまま `VanillaLoadResult.configs`（パス → 中身）に入れる。`Modpack` が `ConditionContext.configs` に渡す。
- **登録にない物・代わりの物・作業台のほかの種類（#376）。** `Modpack` が、スクリプトを当てはめて条件を見たあとに、次の順で行う。規則は create-throughput.md の TP-RECIPE-UNKNOWN-ITEM・TP-RECIPE-CRAFTING-KINDS・TP-RECIPE-SUBSTITUTES。
  1. 入っていない Mod の物を書いたレシピを除く（`installedIds`）。条件のタグに物があるかも、同じ関数で見る。
  2. 作業台のレシピと同じに動くほかの Mod の種類を、本体の種類にする（`recipes/index.ts` の `asCrafting`）。スクリプトが元の種類で探せるように、それまでは `ProcessingRecipe.type` に元の種類を持つ。
  3. Yttr の代わりに使える物を、材料に足す（`withSubstitutes`）。`io/modpack/itemData.ts` が読み、`ItemDataFiles` の `substitutes`（元の物 → 代わりの物）と `replaceSubstitutes`（下のファイルの分を捨てる）に持つ。どちらも省略できる。重ねる順は、ほかの物のデータと同じ（`mergeItemData`）。
  - 読む種類と `ItemDataFiles` の形を変えたので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 27 にした。
- **データパック（#334）。** 利用者が画面で選んだワールドの `saves/<ワールド>/datapacks/` と、データパックを足す Mod（1.18.2・1.20.1・1.21.1 の OpenLoader）のフォルダを読む（`io/modpack/dataPacks.ts`）。読むのは選んだ Modpack のフォルダの中だけで、Tauri の許可も外部への通信も足さない。
  - ワールドは `ModpackLoader` の `world` で渡す（既定は null で、ワールドのデータパックは読まない）。画面の状態（選んだワールド）は `view/stores/modpackContent.ts` が持ち、変わると読み直す。Modpack を選び直すと null に戻す。
  - 並びは `level.dat` の `Data.DataPacks` で決める（NBT は `io/nbt/` で読む）。フォルダのパックの `data/` は `kubejs/data/` と同じ処理（`readDataFolder`）で読み、zip のパックは jar と同じく開いて保存する（保存の鍵は `datapack|<パス>`。zip の中に `pack.mcmeta`・`data/` があるかを `JarSummary.packFiles` に持つので、保存の版を 18 にした）。エンチャントと NeoForge の物の data map（#333）も、`kubejs/data/` と同じく読み、レシピと同じ順に重ねる。
  - レシピとタグは、jar → データパックと `kubejs/data/`（版で決まる順）の順に重ねる（`modpack.ts` の `recipeSourceOrder`）。スクリプトに渡すレシピとタグも同じ。レシピのファイルの ID は `RecipeOrderInfo.ids` に入れ、ゲームがレシピを探す順に使う。
  - 選んだワールドと読んだパック・読まなかったパックは `RecipeBook.dataPacks`（`DataPackSummary`）に持ち、計算プラグインが仮定に載せる（`calc/dataPackAssumptions.ts`）。規則は create-throughput.md の TP-RECIPE-DATAPACKS。
- タグはアイテム・ブロック・液体の3種類を同じ形（`ItemTagFiles`。`io/modpack/itemTags.ts`）で読み、`JarSummary`・kubejs/data・スクリプトの入出力（`ScriptRunInput`・`ScriptRunOutput`）に種類ごとに持つ。`RecipeBook` は入れ子をたどって平らにした `itemTags`・`fluidTags`・`blockTags` を持つ（#310。ブロックのタグを足したので保存の版を 13 にした）。集め方の規則は [create-throughput.md](create-throughput.md)「タグの集め方」。
- レシピとタグは、フォルダの名前（1.21 で変わった）ごとにも分けて持つ（`io/modpack/dataFolders.ts` の `DataFolders`。#376）。jar を読む時点では Minecraft の版が決まっていないので、`baseRecipeSources` で版に合う方を選ぶ。
- タグのファイルは、外す値（Forge・NeoForge の `remove`）を頭に `!` を付けて `values` に持ち、必ずなければならない入れ子のタグを `required` に持つ（#376。jar の保存の版 `JAR_SUMMARY_FORMAT` を 23 にした）。タグごと捨てるのは、タグのファイルがすべてそろっているときだけ（TP-TAG-SOURCES）。`LoadedDataPacks.belowMods` は、Mod の jar より優先度の低いデータパックの数（Fabric だけ。TP-RECIPE-DATAPACKS）。
- スクリプトのレシピで、版ごとの読み方が要るものは `RecipeScriptContext` の `loader`・`isFluid` を見る。ゲームが読まないレシピは、読み方の表の `readable` で、スクリプトを動かし終えてから外す（#376。TP-KJS-LIMITS）。ブロックのタグの材料は、`tags` に `block_tag/<ID>` の名前で入れ、`Modpack` が同じ名前のアイテムのタグにブロックのタグの物を入れる。`LoadedDataPacks.unread` は、読めていないデータパックがあるか。あれば、物のないタグを空と決めない。
- 計算の側は、規則に使うタグを Mod の場所に置く（Create は `calc/create/createBlockTags.ts`）。タグの名前は Mod ごとのものなので、共通の層には置かない。
- `RecipeBook.tagOwners` は、タグを読んだ jar の Mod の ID（本体の jar を読めたら `minecraft`）。計算の側は、タグの namespace の Mod がここにあれば Modpack のタグだけで決め、なければ内蔵の表で補う（create-throughput.md の `TP-TAG-BLOCK`。#316）。
- Worker の中のプラグインは、画面側の Modpack に `recipes` で問い合わせる（`config`・`list` と同じ形）。レシピとタグは大きい（Create Astral はブロックのタグだけで約 1.8 MB）ので、Worker は受け取った `RecipeBook` を Modpack ごとに覚え、同じ Modpack の計算では問い合わせない（#316）。画面側は Modpack のオブジェクトごとに番号（`PackInfo.packKey`）を振って `run` に付ける。Worker が覚えるのは最後の Modpack の1つだけで、番号が変われば捨てる。読めなかったとき（`error`）は覚えない。

#### 物と液体の ID のほかの区別（variant。#308）

計算の通り道の物と液体は ID で見るが、ゲームでは同じ ID でも中身（NBT・data component）で別の物になるものがある。組み立て工程の途中の物（何段目か）と、薬の液体（どの薬か）がそれにあたる。これを扱うため、ID のほかの区別を **任意で** 持たせる。区別のない物は今までどおり ID だけで扱い、結果も変わらない。

```ts
// calc/create/createItemPath.ts（Create の計算の中だけの形）
interface Flow {
  readonly item: string          // ID（いままでどおり）
  readonly variant?: string      // ID のほかの区別。なければ区別なし
  readonly rate: number
  readonly source: Provenance
}
// 結果の型にも同じ variant? を足す：ItemArrival・ItemOutput（届く物・できる物・溜まる物）、AppliedRecipe（inputVariant?）
```

- **文字列の形は、Mod ごとの計算プラグインが決める。** Create の計算は次の形を使う（`calc/create/itemVariant.ts`）。
  - 組み立て工程の途中の物：`seq:<レシピ ID>:<段>`（物の NBT の `SequencedAssembly` の `id`・`Step`。6.0 は data component の `create:sequenced_assembly`）。段は 0 始まりの、次に行う段の番号
  - 薬の物（`minecraft:potion`・`splash_potion`・`lingering_potion`）：`potion:<薬の ID>`（瓶の種類は物の ID で分かる）
  - 薬の液体（`create:potion`）：`potion:<薬の ID>:<瓶の種類>`（瓶の種類は `regular`・`splash`・`lingering`。0.5.1 は液体の NBT の `Potion`・`Bottle`、6.0 は `minecraft:potion_contents`・`create:potion_fluid_bottle_type`）
- **足し合わせる所の鍵に variant を入れる。** 届く物・できる物・溜まる物を足す鍵と、輪になった通り道を見る鍵（`TP-PATH-LOOP`）を、`位置|物` から `位置|物|variant` にする。組み立て工程の物は、同じ機械を段ごとに何度も通る（輪になったベルト）ので、段が違えば別の物としてたどる。物の動き（`CalcItemMove`）は見た目だけなので、共通の形は変えない（ID だけで足す）。
- **画面には variant をそのまま出さない。** プローブの文では、プラグインが名前を付ける（「create:incomplete_precision_mechanism（create:sequenced_assembly/precision_mechanism の組み立て 3 段まで済み）」「minecraft:potion（minecraft:swiftness）」）。
- **生データから variant を読むのは、計算プラグインの中だけ**（設計のルール 3）。ベイスン・スパウト・液体タンクの生データのタンクの液体の NBT は `calc/create/spoutDrain.ts` が読む。
- **液体の variant。** 液体の管をたどった結果（`SpoutFluid`）に、液体の ID ごとの variant の一覧（`variants`）と、タンクの液体の variant（`variant`）を足す。候補の液体（`candidates`）は ID のまま。区別のない液体は一覧に出ない。
- 処理時間のプローブ（`createThroughput.ts`）は、レシピを決めるのに通り道の物の ID（`itemsAt`）を使う。区別のある物（組み立て工程の途中の物）は `itemsAt` に入れず、通り道で使った工程の段のレシピを `stepRecipesAt` で渡す（`ThroughputEnv.pathSteps`。いまはソーの処理時間だけが使う）。
- 区別のある物が、区別を見ない機械（石臼など）に届いたときは、ゲームと同じく ID でレシピを探す（ゲームのレシピも NBT を見ない）。
- フィルター（`calc/create/itemFilter.ts`）には、ID だけでなく物（`FilterItem`：ID・区別・保存されたアイテムスタックの NBT）を渡せる。属性フィルターは、区別のある物を「属性に関わる NBT を持たない物」として照らし、デプロイヤーの手の物のように設計図に保存された物は、その NBT で照らす（create-throughput.md の `TP-FILTER-ATTRIBUTE`。#323）。ID だけを渡したときは、NBT が分からない物として扱う。
- 物の通り道（`createItemPath.ts`）は、フィルターを照らすどの所でも、流れる物から作った `FilterItem` を渡す（#328）。流れる物（`Flow`・`ItemArrival`・`ItemOutput`）は、区別のほかに、分かっている NBT（`nbt`：`calc/create/itemNbt.ts` の `KnownItemNbt`）を持てる。レシピの結果（`RecipeResult.nbt`：SNBT と、アイテムスタックの `tag`・`components` のどちらに入るか）を読み込みで持ち、計算はそれを NBT にして運ぶ。足し合わせる鍵と輪を見る鍵には、区別と同じく NBT の鍵も入れる。SNBT の読み書きは `io/nbt/snbt.ts`。`RecipeResult` の形を変えたので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 16 にした。
- 属性フィルターが使う物のデータ（#333）：エンチャントの最大のレベル（`data/<ns>/enchantment/`）と NeoForge の物の data map（`data/neoforge/data_maps/item/` の `furnace_fuels`・`compostables`）を、`io/modpack/itemData.ts` で読む。`JarSummary.itemData`・kubejs/data の結果に持ち、`Modpack` が本体の jar → jar → データパックと kubejs/data（TP-RECIPE-DATAPACKS の順。#334）の順にまとめて `RecipeBook.itemData`（`ItemDataFiles`：エンチャントの ID → 最大のレベル、data map の ID → ファイルの並び）にする。data map は物の ID とタグを書いたままの形で持ち、タグで照らすのは計算の側（`calc/create/itemDataMaps.ts`）。jar の要約の形が変わったので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 17 にした。規則は create-throughput.md の `TP-FILTER-ATTRIBUTE`「物のデータ」。

**レシピの読み込み（#308）。** `ProcessingRecipe` に、組み立て工程とデプロイヤーのための省略できる項目を足す。読む種類に `create:sequenced_assembly`・`create:deploying`・`create:item_application`・`create:sandpaper_polishing` を足したので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 14 にした。

```ts
interface ProcessingRecipe {
  // …いまの項目
  readonly transitionalItem?: string            // 組み立て工程の途中の物（1.18 は transitionalItem、1.21 は transitional_item）
  readonly sequence?: ProcessingRecipe[]        // 組み立て工程の段のレシピ（書いてあるまま）。種類は deploying・pressing・cutting・filling
  readonly loops?: number                       // 繰り返す回数。書いてあるときだけ（初期値は版で違うので、計算で決める）
  readonly keepHeldItem?: boolean               // デプロイヤーの手の物を減らさない（1.18 は keepHeldItem、1.21 は keep_held_item）
}
```

- 組み立て工程のできる物（`results`）の確率は、重み（ゲームは重みの合計で割って選ぶ。`rollResult`）を読み込みのときに合計で割り、確率にして持つ。KubeJS のスクリプトの `withChance` は、組み立て工程の重みのために 1 で抑えずに持ち、ほかのレシピのできる物にするときに 1 で抑える。
- 段のレシピは書いてあるまま持つ。ゲームが読み込みでする「段の1つ目の材料を途中の物（最初の段は途中の物か工程の材料）に置き換える」と「段の ID を `<工程の ID>_step_<番号>` にする」は、計算（`calc/create/sequencedAssembly.ts`）でする。KubeJS のスクリプトでは `.transitionalItem(…)` を工程を作ったあとに付けるので、読み込みでは置き換えられない。
- KubeJS のスクリプトで、ほかのレシピの中に書いたレシピ（組み立て工程の段の `event.recipes.create.deploying(…)`）は、作り物の KubeJS の `RecipeScriptContext.nested`（または `take`）で取り出し、それだけのレシピとしては足さない。`RecipeScriptContext.modVersion(modId)` は Modpack の jar に書いた Mod の版を返し、Mod の KubeJS の連携の版ごとの決まり（kubejs-create の組み立て工程の初期値・段の扱い・処理時間の初期値など）を選ぶのに使う（create-throughput.md の TP-KJS-CREATE-VERSION・TP-KJS-SEQ。#338）。`RecipeScriptContext.legacy` は 1.18.2 の書き方（`onEvent`）で足したかを表し、jar の版が分からないときに使う（#324）。
- **ゲームがレシピを探す順（#324）。** 同じ材料に合うレシピが複数あるとき、ゲームはレシピの表（Java の HashMap）の並びで最初のものを使う。並びはレシピの ID のハッシュと表の大きさ（レシピの数で決まる）で決まるので、`RecipeBook.order`（`RecipeOrderInfo`：Minecraft の版、KubeJS の有無、レシピのファイルの数）を読み込みで持つ。ファイルの数は jar の要約の `recipeFiles`（`recipes/` と `recipe/` の ID。版で使うフォルダが違う）と KubeJS のデータパックから数えるので、jar の保存の版（`JAR_SUMMARY_FORMAT`）を 15 にした。並べるのは Mod によらない `calc/recipeOrder.ts`（`gameRecipeOrder`）で、順が分からないときは名前順にして理由を返す。規則は create-throughput.md の TP-RECIPE-ORDER。
  - 同じ入れ物に入るレシピの順（#334）：`RecipeOrderInfo.ids`（すべてのレシピのファイルの ID）から、ゲームがファイルを読む順に Java の `HashMap` へ入れた並びを作り直す（`javaHashMapOrder`。表を大きくする・入れ物を木にする・木をやめる決まりから組む。並びは JDK と同じになるが、JDK のコードは写さない）。作った並びは `RecipeOrderInfo` ごとに覚える。KubeJS があるときは入れる順が分からないので、同じ入れ物なら理由を返す。
  - 起動ごとに変わりうる順（#376）：`RecipeOrder.varies` に、最初になりうる候補を入れる。順が決まっているがアプリには分からないだけなら空にして、2つを分ける。ベイスンの順は `calc/create/basinOrder.ts`（`basinOrder`）が決める。使うレシピと一緒に候補を渡し（`RecipeChoice.varies` など）、物の通り道が `RecipeVariesIssues` に足す。できる物が違うときだけ、同じ機械・同じ材料で1つの警告（`CalcIssue`）になる。規則は create-throughput.md の TP-RECIPE-VARIES。
- 醸造の組み合わせ（Minecraft の `PotionBrewing`）は、データのファイルにないので、Create の計算の中の表（`calc/create/potionBrewing.ts`）に事実として持つ。出典は README の「注記」。

#### KubeJS のスクリプトを動かす（#145）

KubeJS のスクリプトのレシピは、スクリプトを作り物の KubeJS の上で動かして集める。何を集め、どう当てはめるかは [create-throughput.md](create-throughput.md)「KubeJS のスクリプトのレシピ」。ここには動かし方と安全の決まりを書く。

**Modpack のコードを動かす。** スクリプトは Modpack の作者が書いたコードで、アプリの作者は中身を確かめていない。次の決まりで、スクリプトが利用者のファイルとネットワークに触れられないようにする。

- **JS で書いた JS の処理系で動かす。** `eval`・`new Function` は使わない（デスクトップ版の CSP は `script-src 'self'` で、これを緩めない）。処理系は sval 0.6.12（MIT License、acorn で構文を読む）を使う。
- **sval の sandBox は仕切りにならないので、大域を自分で削る**（`runScripts.ts`）。sval の sandBox は、ホストの大域（`fetch`・`process` など）を写した入れ物を作り、そのプロトタイプにホストの大域そのものを隠し持つ（2026-10-29 に Node で確かめた）。そこで次のようにする。
  - 写した大域から、JavaScript の組み込みの一部（`Object`・`Array`・`Math`・`JSON`・`Map` など）を除いて消す。`Function`・`eval`・`Proxy`・`Reflect` も消す。
  - プロトタイプを、知らない名前の受け皿（何もしない値を返す Proxy）に替える。ホストの機能の名前（`fetch`・`eval`・`Function`・`process` など）と sval が中で使う隠れた名前（`noctor…` など。`svalNames.ts`）には答えない。
  - そこへ作り物の KubeJS を置く。
- **関数から `Function` に届く道は、Worker の中で消す。** sval の中で作った関数は本物の関数なので、`(() => 1).constructor` が本物の `Function` になる。Worker は動かす前に、普通・async・generator・async generator の関数のプロトタイプの `constructor` を消す（`kubejsScriptsHarden.ts`）。sval は動くことを確かめた（クラス・generator を含む）。
- **ネットワークの関数を消した Web Worker の中で動かす。** それでも処理系から外に抜けられたときのために、Worker は動かす前に、自分の大域とそのプロトタイプから `fetch`・`XMLHttpRequest`・`WebSocket`・`WebTransport`・`EventSource`・`importScripts`・`indexedDB`・`caches`・`BroadcastChannel`・`Worker`・`SharedWorker`・`navigator`・`eval`・`Function`・`setTimeout`・`setInterval` を消す。結果を返す `postMessage` は、消す前に取っておく。
- **ファイルを渡さない。** Worker に渡すのは、画面側で読んだスクリプトの文字列と、当てはめる前のレシピ・タグ・Mod の一覧だけ。`FileSource` は渡さない。
- **止める。** 1回の読み込みにつき Worker を1つ作り、終わったら止める。時間の上限（20 秒）を超えたら画面側から `terminate` する。sval には命令を数える口がないので、止まらない輪も、この時間の上限で止める。
- **Worker の外では動かさない。** `ModpackLoader` は `ScriptRunner` を渡されたときだけ動かす。画面は Worker の実装だけを渡し、Worker が使えなければ動かさない。その場で動かす実装（`inlineScriptRunner`）はテストだけで使う。
- 動かすのは Modpack を読み込んだときだけ。設計図・プラグインの計算からは動かさない。

**置き場所。** 層の決まりに合わせて分ける。

| 層 | ファイル | 中身 |
| --- | --- | --- |
| io | `io/modpack/kubejsScripts/scriptFiles.ts` | `server_scripts/` の `.js` と、`startup_scripts/` のうち `global` を使う `.js`（#363）を読み、先頭のコメントを読んで動かす順に並べる |
| io | `io/modpack/kubejsScripts/scriptTypes.ts` | Worker とやりとりする形。渡すもの（`ScriptRunInput`：スクリプト・レシピ・タグ・Mod の一覧と、jar に書いた Mod の版 `modVersions`、量を書かない液体の量 `fluidBucket`（Minecraft の版と、KubeJS の jar のローダーで決める。`kubejsFluidBucket`。#342）、タグの `getObjectIds` に使う登録の手がかり `registry`（`ScriptRegistry`：Modpack の namespace と、翻訳・アイテムのモデル・ブロックの状態の定義から分かるアイテム・ブロック・液体の ID。`modpackLoader.ts` の `scriptRegistryOf` が作り、読めない jar があれば null。#344））と結果（`ScriptRunOutput`：当てはめたあとのレシピ・タグと、まとめの `ScriptRunSummary`） |
| io | `io/modpack/kubejsScripts/fakeKubeJs.ts`・`scriptValues.ts`・`scriptTime.ts` | 作り物の KubeJS。呼ばれた操作を、その場でレシピとタグに当てはめる。物の書き方をレシピのデータに直す。処理時間の文字（`'10s'`）を版ごとの読み方で tick にする（#342） |
| io | `io/modpack/kubejsScripts/scriptFilters.ts`・`scriptRegex.ts` | レシピの条件を版ごとに読む（値の形・知らない項目・関数の条件・`customFilter` の値。関数の条件の返した値は Rhino と同じに真偽だけを受け付ける。#346）。`/…/旗` を版ごとに読み、Java の正規表現を同じ意味の JavaScript の正規表現に直す（直せなければ null。#344） |
| io | `io/modpack/kubejsScripts/runScripts.ts`・`svalNames.ts` | sval の大域を削り、ファイルを順に動かしてからイベントを呼ぶ |
| io | `io/modpack/modpackLoader.ts`・`modpack.ts` | jar・kubejs/data・Minecraft 本体を読んだあと、`ScriptRunner`（外から渡す関数）でスクリプトを動かし、失敗していなければその結果で `RecipeBook` を作る |
| workers | `workers/kubejsScripts.worker.ts`・`kubejsScriptsClient.ts`・`kubejsScriptsHarden.ts`・`kubejsScriptsProtocol.ts` | `ScriptRunner` の Worker の実装。大域を削り、時間の上限で止める |

- `RecipeBook` に、スクリプトを動かした結果のまとめ `scripts?: ScriptRunSummary`（集めた数・再現しなかった呼び出し・エラー・失敗）を足す。プラグイン（`createStressPlugin.ts` の `scriptAssumptions`）がそれを仮定に載せる。`scriptsChangeRecipes` は「レシピを変えるスクリプトがあるのに、動かしていない・動かせなかった」の意味にする。
- スクリプトの結果は IndexedDB に保存しない（jar・kubejs/data のレシピの全体を元にするので、jar の保存とは鍵が合わない）。毎回の読み込みで動かす。進み具合の表示に「KubeJS のスクリプトを動かしています」の段階を足す。
- 集めたレシピの出どころは、jar のレシピと同じく `modpack` にし、作り物で集めたことは仮定に載せる。

**テスト。** スクリプトはテストの中で文字列として作る（他人の Modpack のスクリプトはリポジトリに入れない）。

- 1.18 の書き方と 1.19 からの書き方で、足す・消す・置き換える・タグが集まる（`runScripts.test.ts`）。読み込みからプローブまで（`view/calc/modpackItemInput.test.ts`）。
- 知らない呼び出し・大域・Java のクラス、エラーを投げるファイル、構文の誤りがあっても、残りが動く。Worker が時間の上限を超えた・失敗したときは、スクリプトの結果を使わずに読み込みが終わる（`workers/kubejsScripts.test.ts`）。
- スクリプトから `fetch`・`process`・`eval`・`Function`・`self.fetch`・`globalThis.fetch`・大域のプロトタイプに触れても、何も見えない。Worker の大域を削る関数は、作り物の大域で確かめる（その場の `Function.prototype` を壊さないため）。
- 本物の Worker（ブラウザ）で、関数の `constructor` が消えていること、止まらない輪が時間の上限で止まることを確かめた（手作業。2026-10-29）。

## ゲームとの行き来

書き出した `.nbt` は、Modpackの `schematics` フォルダに置けばCreateで読み込めるはず（未確認）。ゲームに持ち込むと、次のものが欠ける可能性がある。

- アプリで置いたブロックの生データ（ゲーム側の初期値になる）
- スキーマティキャノンが復元しない生データ
- Modpackにない Mod のブロック

書き出しの画面で、生データのないブロックの数と、足りないModを書き出し前に知らせる。

## アプリ独自のファイル

仮の入出力やメモは `.nbt` に書き込めないので、設計図とは別のファイルに保存する。

```
distillery.nbt             ← 設計図（そのまま）
distillery.mcircuit.json   ← 仮の入出力、メモ、建築チェックリスト、表示の設定
```

```ts
interface ProjectFile {
  version: 1
  blueprint: string               // 設計図のファイル名
  ports: VirtualPort[]
  notes: { pos: Vec3; text: string }[]
  checklist: { layer: number; done: boolean }[]
}
```

最初の版で作るかは別として、置き場所だけ先に決めておく。

今の作り（#274）：建築チェックリストの建て終えた段は、localStorage（キー `minecircuit.buildChecklist`）に設計図ごとに持つ。設計図はファイル名と大きさ（`mill.nbt|9x12x7`）で見分け、新しく使った順に 30 個まで覚える。`.mcircuit.json` の読み書きを作るときに、`checklist` へ移す。

今の作り（#70）：仮の入出力は、開いている設計図1つ分をメモリ（`calcStore.ports`）に持つだけで、ファイルには保存しない。別の設計図を開くと消える。`.mcircuit.json` の読み書きを作るときに、ここへつなぐ。

## 見た目（モデルとテクスチャ）

色付きの箱の代わりに、利用者の jar にあるモデルとテクスチャで描く。テクスチャとモデルは各 Mod の権利物なので、アプリにもリポジトリにも入れず、その場で読むだけにする。表示名の保存と同じく、読んだ結果をこの PC の中（IndexedDB）に保存するのはよい。

読む側と描く側は、`src/domain/blockModel.ts` の型だけで約束する。画面は `AppearanceSet` だけを受け取って描くので、jar の読み込みができる前から、偽のデータ（`tests/fixtures/fakeAppearance.ts`）で作れる。

```mermaid
flowchart LR
    jar["jar・リソースパック"] --> reader["AssetReader<br/>資産のファイルを読む"]
    reader --> resolver["ModelResolver<br/>blockstates → モデル → 親の継承"]
    reader --> atlas["TextureAtlasBuilder<br/>PNG を読んで1枚にまとめる"]
    resolver --> set["AppearanceSet<br/>（domain/blockModel.ts）"]
    atlas --> set
    set --> view3d["3D：モデルを描く"]
    set --> view2d["2D：上の面を描く"]
```

| 部分 | 場所 | 中身 |
| --- | --- | --- |
| 型 | `domain/blockModel.ts` | `ResolvedModel`・`BlockAppearance`・`TextureAtlas`・`AppearanceSet` |
| 約束 | `io/assets/assetTypes.ts` | `AssetReader`（パスで資産を読む）、`AppearanceProvider`（状態の一覧 → `AppearanceSet`） |
| 資産を読む | `io/assets/modpackAssetReader.ts`（`Modpack.assets()`） | Modpack の jar とリソースパックから、`assets/<ns>/models/`・`blockstates/`・`textures/` を必要なときに読む。部分読み（`readRange`）を使う。同じパスは優先度の高いものを使う |
| モデルの解決 | `io/assets/`（モデル側） | blockstates の variants / multipart から使うモデルを選び、`parent` をたどって要素とテクスチャの変数（`#side`）を確定する |
| テクスチャ | `io/assets/`（テクスチャ側） | PNG を RGBA にし、`.png.mcmeta` のアニメーションは1枚目だけ使い、アトラスにまとめる |
| 3D の描画 | `view/viewport/` | `AppearanceSet` からモデルのメッシュを作り、モデルごとに InstancedMesh で描く。`cullface` で隣のブロックに隠れる面を省く。見た目が `null` のブロックは今の色付きの箱 |
| 2D の描画 | `view/viewport/` | 各ブロックの上の面のテクスチャを、マス目に描く |

資産の読み方（`ModpackAssetReader`）：

- どの jar・zip のリソースパックにどのファイルがあるかの索引（`JarSummary.assets`。`models/`・`blockstates/`・`textures/` の下のパス。`.png.mcmeta` も含む）を、jar の読み込みのときに作り、jar ごとの保存（IndexedDB）に入れる。形式を変えたので保存の版を 2 にした（前の版の結果は読み直し、保存のときに消す）。jar の中の jar の資産は索引に入れない。
- 中身は頼まれたときに読む。索引にない jar は開かない。zip のファイルの一覧は jar ごとに最初の1回だけ読んで覚え、項目だけを部分読みする。同じ時に頼まれた同じ jar の項目はまとめて読む。`readRange` か `stat` がない、または想定と違う形の zip は、ファイル全体を読んで持っておく。
- 同じパスは「jar の外の翻訳」と同じ順で選ぶ：Minecraft 本体の jar < jar（名前順。後ろが優先） < `ModTranslations/` < `resourcepacks/` のうち `options.txt` にないもの < `options.txt` にあるもの。翻訳を持たないリソースパックの資産も読む。フォルダのパックは索引を持たず、そのパスを読んでみる。
- 1つのファイルは小さいので、展開（inflate）はその場で行う。読めない jar やファイルは `ModpackAssetReader.problems` に書き、次に優先度の高い場所を探す。

決まり：

- 重い処理（PNG の展開、アトラス作り、モデルの解決）は Web Worker で行う。`AppearanceSet` は構造化複製できる素のデータにする。
- Modpack がない、または見た目が分からないブロックは、今の色付きの箱で描く。テクスチャだけ見つからないときは `missing`（紫と黒）で描く。
- 色付け（`tintIndex`。草や葉）は、最初は決まった色（草の緑）を掛ける。バイオームの色は扱わない。
- 面の色付けとは別の決まった色（水の青）は、テクスチャの ID に `#tint=rrggbb` を付けて表す（`tintedTextureId`）。アトラスでは、もとのテクスチャに色を掛けた別のテクスチャとして持つので、3D・2D の描き方は変えない。
- PNG は、インターレースなしと Adam7 のインターレースの両方を読む（Create のチョコレートの液体などはインターレース）。
- 表示は「テクスチャ／色」で切り替えられるようにし、Modpack がないときは色にする。
- バニラ（`minecraft:`）のモデルとテクスチャは mods/ にないので、Minecraft 本体の jar から読む（「Minecraft 本体の資産」）。見つからなければ、バニラのブロックは色付きの箱で描く。

### モデルの解決（`io/assets/modelResolver.ts`）

`ModelResolver` は `AssetReader` だけを使い、`BlockState` → `BlockAppearance | null` を返す。分からないときは null（色付きの箱）にし、理由を `problems` に書く。

| 段階 | 場所 | 決まり |
| --- | --- | --- |
| blockstates | `blockStateSelector.ts` | variants はキーの property がすべて同じなら合う（`""`・`normal` と、キーにない property は何でもよい）。複数合えば後に書いたもの（Minecraft と同じ）。重み付きの配列は先頭。合うキーがないときは、状態にない property を補って選ぶ（下の「足りない property」）。multipart は when が合う部分をすべて重ねる（`a|b`、先頭の `!` で否定、`OR`・`AND`）。ない property は値 `""` とみなす |
| モデルの JSON | `modelJson.ts` | namespace のない ID は `minecraft:`。uv のない面は要素の範囲を面に投影して決める（Minecraft と同じ）。読めない要素・面は飛ばして problems に書く |
| 親の継承 | `modelResolver.ts` | `textures` は根から順に子が上書きする。`elements` と `ambientocclusion` は一番子に近いものを使う。変数（`#a` → `#b` → ID）が決まらない面は `minecraft:missingno`（アトラスでは紫と黒）にする。親の循環は止めて null |
| OBJ のモデル | `objModel.ts` | 下の「OBJ のモデル」 |
| 液体 | `fluidModel.ts` | 下の「液体」 |
| 描けないもの | 同上 | `builtin/generated` まで親をたどったら null。`builtin/entity` まで親をたどったら、そこまでのテクスチャの変数で形のないモデルにする（ゲームでは描画のコードで描く。リソースパックがチェストをこれにすることがある。#217）。要素も OBJ の三角形も1つもない見た目（BlockEntityRenderer で描くブロック）は、液体なら液体の箱、particle のテクスチャが決まればそれを貼った箱（下の「形のないブロック」）、どちらでもなければ null にして色の箱で描く。空気は何もない見た目 |
| 覚えておく | 同上 | ブロック状態の key ごと、モデルの ID ごと、ファイルのパスごとに結果を1つ持つ。同じ問題は1回だけ書く |

**足りない property（#247）。** 古い版の Mod で保存した設計図は、今の版のブロックにある property を持たないことがある（Create のベルトの `waterlogged` など）。ゲームは設計図を読むとき、足りない property をブロックの初期値で埋めるので描かれるが、blockstates の variants は全部そろったキーで書かれているため、そのままでは合うキーがない。

- variants で合うキーが1つもないときだけ、キーに出てくる property のうち状態にないものは問わずに、残りが合うキーを候補にする。状態にある property の値が違うキーは候補にしない。
- 候補が複数あるときは、足りない property ごとに、キーに書かれた順に値を決めて候補を絞る：`false` の候補があれば `false`、なければ一番先に書かれた候補の値。Minecraft の初期値は Mod のコードにしかないので、多くの初期値（`waterlogged`・`powered` など）に合う `false` を優先し、ほかは blockstates の先頭に近いものにする。絞ったあとに残る候補からは、合うキーと同じく後に書いたものを選ぶ。
- 補ったときは、見た目の問題に「`<property>` がないので `<値>` とみなしました」と書く（どの値で描いたか分かるように）。
- 補うのは見た目を選ぶときだけ。設計図の `BlockState` は書き換えない。計算・書き出し・統計は、ファイルにある状態のまま扱う。
- multipart は今のまま、ない property を値 `""` とみなす。multipart の条件は多くが `true` の面を足す形（柵・板ガラス・壁の `north=true` など）で、ない property は足さない（初期値 `false`・`none` と同じ）ことになるため。

**OBJ のモデル。** Create などは、モデルの JSON に `"loader": "forge:obj"`（`neoforge:obj`・`porting_lib:obj` も同じ）と `"model": "<ns>:models/<パス>.obj"` を書き、形を Wavefront OBJ に置く（ブレイズバーナーの籠、粉砕ホイール、フライホイール、水車、バルブのハンドル、線路など）。`objModel.ts` で読み、`ResolvedModel.meshes`（テクスチャごとの三角形。`domain/blockModel.ts` の `ModelMesh`）にする。

- 読むのは `v`・`vt`・`vn`・`f`・`usemtl`・`mtllib` と、MTL の `newmtl`・`map_Kd` だけ。`o`・`g`・`s` などは読まない。4つ以上の頂点の面は扇形に三角形に分ける。負の番号は後ろから数える。法線がなければ三角形の向きから決める。
- 位置はブロック単位で、ブロックの角（西・下・北）が原点。要素と同じ 0〜16 に直す。テクスチャの v は、`flip-v`（NeoForge は `flip_v`）なら 1 - v にする（Forge の読み込みと同じ）。
- MTL は `.obj` と同じフォルダから読む。`map_Kd` の値（`#0` など）はモデルの `textures` で解決する。決まらない材質は `minecraft:missingno`（紫と黒）にする。
- 親をたどるとき、形は一番子に近い「elements か OBJ を持つモデル」のものを使う。blockstates の回転（x・y）は要素と同じく当てる。uvlock は当てない。
- 3D では三角形をそのまま描き、隣のブロックで隠さない（cullface がない）。2D の上の面は、置いたあとに上を向く三角形を、テクスチャごとに1つの面（真上から見た範囲とテクスチャの座標の範囲）にまとめた近似にする。
- `.obj`・`.mtl` は `models/` の下にあるので、資産の索引（`JarSummary.assets`）にもともと入っている。保存の版は変えない。
- ベルトやブレイズの頭のように、ゲームの描画のコードが部品のモデルを選ぶブロックは、OBJ を読んでも描けない（下の「部品のモデルの表」）。

**液体。** 水・溶岩・Mod の液体（Create の蜂蜜・チョコレートなど）のモデルは、形がなく `particle` に `…_still` のテクスチャがあるだけで、ゲームでは液体の描画のコードが描く。形も OBJ も部品もないモデルで、particle のテクスチャのパスが `_still` で終われば液体とみなし、その still のテクスチャを6面に貼った箱にする（`fluidModel.ts`）。

- 高さは `level` で決める（Minecraft と同じ）：0（湧き出る元）は 8/9、1〜7 は (8 − level)/9、8 以上（落ちる液体）は 1 ブロック。`level` がなければ元とみなす。隣の様子（上に同じ液体があれば 1 ブロック、流れる向きの傾き）は見ない。
- 横と下の面は、隣の不透明なブロックで隠す。上の面は、1 ブロックの高さのときだけ隠す。
- 横の面も still のテクスチャを使う（flow のテクスチャは使わない）。透けさせず、ほかのブロックと同じく描く。
- 水のテクスチャは灰色なので、決まった水の色（平原の `#3f76e4`）を掛ける。ほかの液体には掛けない（Mod の液体のテクスチャは色が付いている）。

**形のないブロック（#215）。** チェスト・ベッド・看板・シュルカーボックスや、Mod の多くの機械は、モデルに形がなく particle（壊したときの粒の絵）のテクスチャだけがあり、ゲームでは描画のコード（BlockEntityRenderer）が形を描く。形はアプリに持たせない（書き写さず、こちらで考えた形も作らない）。代わりに、その particle のテクスチャを6面に貼った1ブロックの箱で描く（`particleBoxModel.ts`）。何のブロックかが見て分かれば足りる。

- 液体（particle が `_still`）は液体の箱を先に選ぶ。複数のモデルを重ねる（multipart）ときは、最初に particle が決まったものを使う。
- 各面は、その向きの隣の不透明なブロックで隠す。色付けはしない。
- テクスチャは利用者の jar から読むだけで、アプリにもリポジトリにも入れない。particle も決まらなければ、これまでどおり色の箱で描き、理由を problems に書く。

**チェストの絵（#219）。** チェスト・トラップチェスト・エンダーチェストは、形のないブロックの中でも、チェスト本来の絵（`textures/entity/chest/<名前>.png`。大きいチェストは `_left`・`_right`）を面ごとに切り出して貼る（`chestModel.ts`）。形は1ブロックの箱のままで、こちらで形は作らない。アプリに持たせるのは、絵の中のどの範囲を、どの面に貼るかの表だけにする（部品のモデルの表と同じ扱い）。

- 絵の中で、ふた（上の段）と本体（下の段）の横の面は別の帯なので、箱を上下2つの要素に分けて貼る（高さの比は帯の高さの比、5:10）。上の面はふたの上、下の面は本体の底を貼る。錠前は貼らない（前の面の帯にある錠前の影で前と分かる）。
- 絵は上下が逆さまに描かれているので、横の面は上下を返して貼る。
- 前の面を `facing` に向ける。大きいチェストの半分（`type=left`・`right`）は、もう半分とつながる面を、隣があれば隠す。
- 絵は利用者の jar とリソースパックから読むだけで、アプリにもリポジトリにも入れない。絵が見つからなければ、particle の箱（上の「形のないブロック」）にする。表の出典は README の「注記」。
- Mod のチェスト（#221）：形のないブロックで、`assets/<namespace>/textures/entity/chest/<ブロック名>.png` があり 64 × 64 なら、本体のチェストと同じ並びとして描く（大きいチェストは `_left`・`_right`）。Mod ごとの表は書かない。絵の置き場所が違う Mod だけは、パスを返す表（`ChestTextureTable`）を Mod の場所に置き、`builtinPartialModels.ts` で登録する（Reinforced Chests。#456）。

**シュルカーボックスの絵（#221）。** シュルカーボックス（色なしと16色）も、本来の絵（`textures/entity/shulker/shulker.png`・`shulker_<色>.png`。64 × 64）を面ごとに貼った箱で描く（`shulkerModel.ts`）。

- 絵の中のふた（12 段）と本体（8 段）の帯を、上下2つの要素に貼る。ふたの下の 4 段と本体の上の 4 段は、絵の中で抜けた所が互い違いになっているので、2つの要素をその分だけ重ね（本体 0〜8、ふた 4〜16）、抜けた所から他方が見えるようにする。チェストと違い、絵は上下が逆さまではない。
- 上の面はふたの上、下の面は本体の底。ふたを `facing` に向ける（上向きが元。下は x=180、横は x=90 と y）。
- ベッド・旗・頭は、形が箱から遠く、絵を貼っても実物に近づかないので扱わない（particle の箱のまま）。看板は下の「アイテムの絵の板」で描く。

**アイテムの絵の板（#223）。** 形のないブロックのうち、アイテムの絵が平らな1枚絵（アイテムのモデルの親をたどると `builtin/generated`。絵は `layer0`）のもの（看板など）は、その絵を1枚の板にしてブロックの真ん中に立てる（`itemSpriteModel.ts`）。地面に落ちたアイテムの見え方と同じで、形は書き写さない。

- アイテムのモデルは `<namespace>:item/<ブロック名>`。なければ `wall_` を除いた名前（`oak_wall_sign` → `oak_sign`）。
- 板は `facing`（横向き）か `rotation`（0〜15。立てた看板。0 が南で上から見て時計回りに 22.5 度ずつ）の向きに回す。表と裏の両方に絵を貼る。
- 形のないブロックの見た目は、液体の箱 → チェスト・シュルカーボックスの絵 → アイテムの絵の板 → particle の箱の順に選ぶ。
- ベッド・旗・頭は、アイテムの絵もゲームの描画のコードで描く（親が `builtin/entity`）ので、板にできず particle の箱のまま。

**部品のモデルの表。** Create のベルトやブレイズバーナーの頭は、blockstates のモデルが空（`belt/particle`）か籠だけで、ゲームでは描画のコード（BlockEntityRenderer）が状態に合わせて部品のモデル（partial model）を選んで描く。jar のファイルからは分からないので、選び方を表に書き写す。Mod 固有の知識をアプリに持たせる例外なので、入れるものを絞る。

- 表は Mod ごとに分ける（`PartialModelTable`：ブロックの ID → 状態から部品の一覧を返す関数）。Create の表は `io/assets/create/createPartialModels.ts`。表の一覧は `io/assets/builtinPartialModels.ts` に登録し、`io/assets/partialModels.ts`（`partialModelsFor`）が引く。同じ ID が2つの表にあれば、先に登録したものを使う。上の「Mod ごとのものを足す口」

- 表に書くのは「どの状態で、どの部品のモデルを、どの向きで重ねるか」だけ。モデルとテクスチャは利用者の jar から読む（アプリに入れない）。出典は README の「注記」。
- `ModelResolver` は blockstates で選んだモデルのあとに、表の部品を重ねる。読めない部品は problems に書いて飛ばし、ほかの部分は描く。全部で描くものがなければ、これまでどおり null（箱）。
- 向きは描画のコードと同じ順に回転を重ねた行列（`domain/rotation3.ts` の `Rotation3`、90 度単位）で持ち、`PlacedModel.matrix` に入れる。blockstates の x・y では表せない向き（横向きのベルトの z の回転）があるため。3D・2D・cullface の向きは、x・y のあとに matrix を当てる。
- 動き（回転、頭の上下の揺れ、流れるベルトの絵）は描かない。世界の様子で変わるもの（上にブロックがあるときのブレイズの顔）は、ないときのものを選ぶ。部品の位置のずらし（ブレイズの棒の上下）は持たず、モデルの位置のまま描く。
- 今入れているもの：
  - `create:belt`：`slope`・`part`・`facing` から `belt/start`・`middle`・`end`（と `_bottom`）、坂は `belt/diagonal_*`。端（start・end・pulley）には `belt_pulley` を重ねる。下り坂と、南・東向きの縦のベルトは始まりと終わりを入れ替える。`casing=true` でも、ケースのモデルにベルトを重ねる。
  - `create:blaze_burner`：`blaze`（熱の段階）から頭を選ぶ。`smouldering` は `blaze/inert`、`fading`・`kindled` は `blaze/idle` と棒（`rods_small`・`rods_large`）、`seething` は `blaze/super` と `superheated_rods_*`。`none` は籠だけ。頭は `facing` に向ける。

**バニラの親モデル。** Mod のモデルの多くは `block/cube_all` などのバニラの親を使うが、これは Mod の jar にない。バニラのモデルファイルはアプリに入れないので、よく使う親だけを、コードで同じ形に組み立てる（`builtinParentModels.ts`）。組み立てるのは「0〜16 の立方体の各面が `#down`・`#up`… を指す」という一般的な形と、変数名の対応（`all`、`end`/`side`、`top`/`bottom`/`side`、`front`）だけで、ファイルの写しではない。対象は `block/block`・`block/cube`・`block/cube_all`・`block/cube_column`・`block/cube_bottom_top`・`block/orientable`・`block/orientable_with_bottom`。利用者の資産（リソースパックや本体の jar）に同じ ID のモデルがあれば、そちらを先に使う。これ以外のバニラの親（階段、ハーフブロック、柵など）は見つからないとして扱い、色付きの箱で描く。

### つなぎ込み（Modpack → Worker → 画面）

| 部分 | 場所 | 中身 |
| --- | --- | --- |
| 本物の provider | `io/assets/assetAppearanceProvider.ts` | `AssetAppearanceProvider`：`ModelResolver` で状態を解決し、出てきたテクスチャで `TextureAtlasBuilder` がアトラスを作る。problems はモデル・テクスチャ・reader の分を重なりなくまとめる。読んだファイルは `CachingAssetReader` で覚え、作り直しでも2度読まない |
| 覚えておく | 同上 `CachedAppearanceProvider` | Modpack ごとに1つ。頼まれた状態をすべて覚え、知らない状態が来たときだけ全部の状態で作り直す。知っている状態だけなら前の結果を返す（開き直し、状態の少ない設計図） |
| Worker | `workers/appearance.worker.ts`・`appearanceWorkerHost.ts`・`appearanceProtocol.ts` | モデルの解決・PNG の展開・アトラス作りを Worker で行う。ファイルは Worker から読まず、`read` で画面側に頼む（デスクトップ版の Tauri のファイルの API は Worker から呼べないため）。同じ時に頼むものは1つのメッセージにまとめ、画面側の jar の部分読みがまとまるようにする。読んだバイト列とアトラスの画素は移す（transfer） |
| 画面側 | `workers/appearanceWorkerClient.ts` | `createAppearanceProvider(pack.assets())`。Worker が使えなければ同じスレッドで用意する（`InlineAppearanceProvider`）。jar の項目の展開は画面側で行うが、1つのファイルは小さい |
| つなぎ込み | `view/stores/appearanceSync.ts`（App.vue で1回呼ぶ） | Modpack（`modpackContent.pack`）が変わったら provider を作り直し（前のものは Worker ごと止める）、なければ null（色）。設計図を開いたらすぐ、編集でパレットの状態が増えたら少し待ってから、全リージョンのパレットの状態で `refresh` する。頼んだことのある状態だけなら何もしない |

読み込み中と problems の件数は「描き方」の切り替え（`AppearanceModeSwitch`）に出す。

### ブロックのアイコン（置くブロックの棚）

置くブロックの棚（docs/ui.md「編集」）は、ブロックの見た目を小さな画像（アイコン）にして並べる（`view/edit/blockIcons.ts`）。

- 見た目は、3D 表示と同じ `AppearanceProvider` で用意する。ただし 3D 表示の provider（設計図のパレットの状態だけ）とは別に、棚のための provider を Modpack ごとに1つ作る（Worker も別）。棚で Mod を選んだときに、その Mod のブロックの状態をまとめて頼む。3D 表示のアトラスは大きくしない。
- 描き方は 3D 表示と同じ頂点データ（`buildModelGeometry`）を、斜め上から見た平行投影で、画面に出さない WebGL の canvas に描き、画像（data URL）にする。1つの WebGL の文脈を使い回す。描くのは少しずつ（画面を止めない）、結果はブロック状態の key ごとに覚える。Modpack が変わったら捨てる。
- 見た目が null のブロックと、WebGL が使えない環境（テストの happy-dom を含む）では画像を作らず、棚は色と略称で描く。

### 生データで見た目が変わるブロック

見た目は、ふつうはブロック状態だけで決まる（`AppearanceSet.appearances` の鍵は `BlockState.key`）。ただし、生データ（ブロックエンティティ）で見た目が変わるブロックがある。Custom Machinery の機械は、ブロック状態がどれも `custommachinery:custom_machine_block[facing=…]` で、どの機械かは生データの `machineID` に入っており、見た目は機械の定義が指す別のブロックのものになる。こういうブロックのために、見た目の鍵をブロック状態と生データから決める（`io/assets/blockEntityAppearance.ts`）。

- **見た目の鍵。** `appearanceKey(state, blockEntity)` は、ふつうのブロックなら `state.key`、生データで見た目が変わるブロックなら `state.key` に生データから決めた印を足したもの（`…|machine=createastral:distillery`）。Modpack がなくても、生データだけで決まる。3D（`blockInstances.ts`）と 2D（`textureCellPainter2D.ts`）は、マスごとにこの鍵で見た目を引く。生データを調べるのは、そうしたブロックの ID のときだけ。
- **見た目を借りる。** `appearanceAlias(state, blockEntity, pack)` は、その鍵の見た目を「どのブロック状態の見た目を、どう回して使うか」として返す。つなぎ込み（`appearanceSync.ts`）は、設計図のパレットの状態に、借りる先の状態を足して provider に頼み、できた `AppearanceSet` に、借りた見た目を回したもの（`PlacedModel.matrix` に向きの回転を重ねる）を鍵で足す。Worker と provider は変えない（頼むのは今までどおりブロック状態だけ）。
- 借りる先が分からない（Modpack がない、機械の定義がない、見た目のブロックが描けない）ときは、見た目は null（色付きの箱）。
- Mod 固有の知識なので、入れるものを絞る。今入れているのは Custom Machinery だけ。
  - 機械の定義は、`kubejs/data/<ns>/machines/` と `datapacks/<パック>/data/<ns>/machines/`（フォルダのデータパック）の `.json`（下のフォルダも含む）から読む（`io/modpack/customMachinery.ts`）。機械の ID は `<ns>:<machines/ からのパス>`。zip のデータパックと、Mod の jar の `data/` は読まない。
  - `appearance.block`（`<id>` か `<id>[<property>=<値>,…]`）のブロックの見た目を借りる。`appearance.model` や、動いているとき（`running`）の見た目は使わない。
  - 向きは、機械の `facing` に合わせて y に回す（北が回さない向き。Minecraft の blockstates の y と同じく、東は 90 度）。

## view：画面

- `ViewState`（Piniaのストア）：今の段、段の表示方法（上を消す・半透明・この段だけ）、段ごとの表示・非表示、3D/2D の切り替え、強調するブロック、今のツール
- `BlueprintMeshBuilder`：パレットの種類ごとに Three.js の InstancedMesh を1つ作る。ブロック数が多くても描画が軽い
- `BuildChecklistStore`（Pinia。#274）：開いている設計図の建て終えた段（y の集合）。保存は localStorage（上の「アプリ独自のファイル」）。読み書きの形と設計図の見分け方は画面に依存しない関数（`view/layers/buildChecklistModel.ts`）にする。設計図のデータは持たない
- `LayerView2D`：選んだ段を canvas にマス目で描く。1つ下の段を薄く出す
- `Picker`：マウス位置から対象を求める。3D は当たったブロックと面の向き、何もなければ今の段の床。2D はマス目
- ツール：ツールごとにクラスを分け、同じ形でクリックと移動を受け取る
- クイックバー（#197）：`QuickBarStore`（Pinia）が最近のブロックと固定、操作の並びを持つ。並びの計算は画面に依存しない関数（`view/edit/quickBarModel.ts`）にする。置くブロック（`BrushStore.state`）の変化を見て最近のブロックを足す。保存は localStorage（キー `minecircuit.quickBar`）で、ブロック状態は `create:shaft[axis=y]` の形の文字で持つ。設計図には書かない

```ts
interface Tool {
  readonly id: string   // 内蔵のツール（'select' | 'measure' | 'network' | 'sameBlock' | 'probe' | 'port' | 'place' | 'erase' | 'pick'）か、計算プラグインのつなぐツールの id（'belt'）
  onHover(target: PickTarget | null): void
  onClick(target: PickTarget, mods: { shift: boolean }): void
}

interface PickTarget {
  pos: Vec3                 // 当たったブロック、または空きマス
  face?: Direction          // 3D で当たった面
  empty: boolean
}
```

プロトタイプでは、段を切り替えるたびにメッシュを作り直している。約9千ブロックで問題なく動いた。本実装では段の切り替えを描画側のクリッピングにする予定は変えない。

## 実物の .nbt で確認したこと

Create Astral（1.18.2）の設計図 `_.nbt`（8×1×4、23ブロック）と `[AstralExamples] Distillery.nbt` で確認した。

- 一番上の階層: `DataVersion`（2975）、`size`、`palette`、`blocks`、`entities`、`Railways_DataVersion`
- `palette` の各要素: `Name` と `Properties`（例: `create:cogwheel`、`axis: y`）
- `blocks` の各要素: `pos`、`state`（パレット番号）、`nbt`（ブロックエンティティの生データ。23個中16個が持つ）
- 歯車の `nbt`: `Speed`、`Source`（ワールド座標）、`Network`（`Size`、`Capacity`、`Stress` など）
- ベルトの `nbt`: `Controller`、`Length`、`Index`、載っているアイテム
- `Network` は保存時のワールドの状態で、設計図の外のブロックを含む（`Size: 26` に対して設計図内は23個）。計算結果には使わず、参考値として表示する程度にとどめる
- Distillery には `techreborn:`、`dbe:`、`custommachinery:` のブロックが含まれていた

## 未確認事項

- [x] ベルトのブロック状態だけで、つながりを組み立てられるか → 組み立てられる（[create-stress.md](create-stress.md)）
- [x] クリエイティブモーターなど、個体の設定値の初期値 → 16 RPM（[create-stress.md](create-stress.md)）
- [x] Createの応力の数値が、ワールドごとの `serverconfig/create-server.toml` に入っているか → 入っている（[create-stress.md](create-stress.md)）
- [x] Createのバージョンで、nbt の項目名が変わっていないか → 名前は同じ。位置の書き方だけ違う（[create-stress.md](create-stress.md)）
- [ ] 書き出した .nbt をCreateで読み込めるか。生データのないブロックがどう置かれるか
- [ ] ブロック状態の定義（blockstates の JSON）から、取りうる値の一覧を確実に作れるか。multipart 形式のブロックの扱い → 上の「置くブロック」の規則で作った。multipart は条件に出てくる値しか分からないため、本物の Create の jar で確かめる
- [x] 新規作成の設計図の `DataVersion` をどう決めるか → 利用者が選ぶ。Modpack があれば推定した値を最初に選んでおく（上の「BlueprintWriter」）
