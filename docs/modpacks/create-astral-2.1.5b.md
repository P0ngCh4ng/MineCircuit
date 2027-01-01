# Create Astral 2.1.5b の対応

<!-- scripts/versionSupport/pack.mjs が書く。手で直さない -->

Minecraft 1.18.2、fabric。Mod 204 個。状態：完了（2027-01-01）。

## 計算しない（1 個）

| Mod | ID | 版 | 理由 |
| --- | --- | --- | --- |
| builtin-servers-2.0-BETA+1.18.jar | `builtin-servers-2.0-BETA+1.18.jar` |  | ブロックもレシピも足さない（jar の中身を見た）。マルチプレイの一覧にサーバーを足す、クライアントだけの Mod |

## 前の版と同じもの

「Create Astral 2.1.5a」と同じ jar の Mod 203 個は、その版の結果を使う。

## 前の版と違う設定とスクリプト

| ファイル | 違い | 計算への影響 |
| --- | --- | --- |
| `config/builtinservers.json` | 増えた | 影響なし。Builtin Servers が出すサーバーの一覧 |
| `kubejs/startup_scripts/misc/misc.js` | 変わった | 影響なし。変わったのは、ログに出す版の文字だけ |
| `configureddefaults/servers.dat` | 減った | 影響なし。マルチプレイのサーバーの一覧。Builtin Servers に置き換わった |
