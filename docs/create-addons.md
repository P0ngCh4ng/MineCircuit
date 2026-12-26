# Create のアドオンの計算の仕様

作成日: 2026-12-26 / Issue: #362 / 設計: [design.md](design.md)「Mod ごとのものを足す口」「アドオンの表」

Create の上に作られた Mod（アドオン）のうち、Create Astral に入っているものの規則をまとめる。Crafts & Additions は [createaddition-power.md](createaddition-power.md)。コードは写さず、規則だけを書く。

## 対象のバージョンと出典

どれも、手元の Create Astral（Fabric 1.18.2）の jar のクラスファイルを `javap` で読んだ（2026-12-26）。ソースのリポジトリは取得していない。ほかの版（ATM10 など）は確かめていない。

| Mod | namespace | 版 | ライセンス |
| --- | --- | --- | --- |
| Copycats+ | `copycats` | 2.2.2 | All Rights Reserved |
| Create Ender Transmission | `createendertransmission` | 2.0.6 | MIT |
| Create: Estrogen | `estrogen` | 4.1.0 | LGPL-3.0 |
| Create Big Cannons | `createbigcannons` | 5.5.1 | MIT（コード）、CC BY-NC-SA（素材） |

Create Astral の Mod を全部調べた（Create の回転のクラスを継ぐブロックを探した）。回るブロックを足しているのは、この4つと Crafts & Additions・Custom Machinery Create だけ。Steam 'n' Rails・Create Deco・Create: Interiors・CC:C Bridge に回るブロックはない。

**規則 ID。** `AD-` で始まる ID を付ける。一覧は `tests/verification/createAddonRules.ts`。どの規則もソースとの照合（A）はなく、固定のテスト（B）だけ。

## 応力の値の出どころ

Create は、ブロックの応力を namespace ごとの窓口に聞く。窓口を登録していないアドオンは、コードの中の初期値をそのまま使う（`BlockStressValues.getImpact`）。

| Mod | 値 |
| --- | --- |
| Copycats+・Ender Transmission・Estrogen | 窓口がない。コードの初期値。設定ファイルでは変わらない |
| Big Cannons | 窓口がある。ワールドの `createbigcannons-server.toml` |

## 回らないアドオン

`AD-NONE` Create の表にない `create` で始まる namespace のブロックは、計算に入れていないことを仮定に載せる。ただし、回るブロックがないと確かめた `createdeco`（Create Deco）と `createastral`（Create Astral が KubeJS で足すブロック）は載せない。

## 離れたつながり

`AD-REMOTE` アドオンの表が同じ文字列（`remoteKey`）を答えた同じ namespace のブロックは、離れていても同じ回転数・同じ向きでつながる。設計図の中のものだけをつなぐ。

## 範囲だけの設計図

`AD-SUPPORTS` Create のブロックがなくても、上のアドオンのブロックがあれば、応力の計算をする。

## Copycats+

- `AD-CC-SHAFT` `copycat_shaft`：Create のシャフトと同じ。軸は `axis`、軸の口は両端。応力は 0。
- `AD-CC-COG` `copycat_cogwheel`・`copycat_large_cogwheel`：Create の歯車・大歯車と同じ。軸は `axis`、軸の口は両端。応力は 0。Create の歯車ともかみ合う。

## Create Ender Transmission

- `AD-ET-ENERGY` `energy_transmitter`：軸は `facing` の軸、軸の口は両側。応力は 8 SU/RPM。
- `AD-ET-CHANNEL` 同じワールドの、チャンネル（`channel`、0〜9）と合言葉（`password`）が両方とも同じ送信機は、どれも同じ回転数でつながる。値は生データの `ForgeData` の中にある。ないときは、チャンネル 0・合言葉なし。
- `AD-ET-OUTSIDE` 設計図の外の送信機は分からない。設計図の中だけでつながるとし、仮定に載せる。
- `AD-ET-LOADER` `chunk_loader`：軸は y、軸の口は下だけ。応力は 16 SU/RPM。中速（Create の設定の `mediumSpeed`）以上で動く。
- `item_transmitter`・`fluid_transmitter` は回らない。

## Estrogen

- `AD-ES-CENTRIFUGE` `centrifuge`：軸は y の小さい歯車。軸の口はない（シャフトは上下につながらない）。応力は 8 SU/RPM。
- `AD-ES-SPEED` 回転数がちょうど 256 RPM（向きはどちらでもよい）のときだけ動く。コードに書いてある値で、設定では変わらない。`estrogen-server.toml` の `centrifugeSpeedRequired` は、ゲームの画面に出す必要な速さの段階だけを変える。

## Create Big Cannons

- `AD-BC-STRESS` 応力の初期値（SU/RPM）は次の表。`createbigcannons-server.toml` の `kinetics.stressValues.v*.impact` にあれば、その値を使う（版の番号の一番大きい表）。ファイルの探し方は `create-server.toml` と同じ（create-stress.md「設定ファイルの場所」）。

  | ブロック | SU/RPM |
  | --- | --- |
  | `cannon_loader` | 4 |
  | `cannon_drill`・`cannon_builder` | 8 |
  | `bronze_sliding_breech` | 12 |
  | `cast_iron_sliding_breech`・`steel_screw_breech` | 16 |
  | `steel_sliding_breech` | 32 |
  | `nethersteel_screw_breech` | 40 |

- `AD-BC-AXIS` 装填機・ドリル・組み立て機・スライド式の砲尾（`*_sliding_breech`）：軸は `facing` と `axis_along_first` で決まる（Create のデプロイヤーと同じ）。軸の口は両側。
- `AD-BC-SCREW` ねじ式の砲尾（`*_screw_breech`）：軸は `facing` の軸。軸の口は `facing` の面だけ。
- `AD-BC-DRILL` ドリルは、穴を開けている間だけ、材料の分の応力が足される。生データの `AddedStress` を足す。
- `AD-BC-MOUNT` 砲台（`cannon_mount`）：軸は水平で、`facing` に垂直。軸の口は両側。大砲を組み立てていなければ、応力は 0。組み立てていれば（`Running`）大砲の重さで、生データの `Network` の `AddedStress` を使う。なければ 0 とみなし、仮定に載せる。
- `AD-BC-YAW` 旋回の台（`yaw_controller`）：軸は y、軸の口は下だけ。応力は、真上の砲台と同じ。
- `AD-BC-TRANSFORM` 範囲を 90° か 270° 回すと、`axis_along_first` が入れ替わる。反転と 180° では変わらない。`facing` は共通の規則で変わる。
