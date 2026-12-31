# AE2 のネットワークの計算の仕様

作成日: 2026-12-31 / Issue: #441（全体は #440） / 設計: [design.md](design.md)「calc：計算プラグイン」

Applied Energistics 2（AE2）のネットワークを調べて、チャンネルが足りずに止まる装置と、使う電力を出す。コードは `src/calc/ae2/`。元のコードは写さず、規則だけを書く。

## 対象のバージョンと出典

| Mod | namespace | 版 | ライセンス |
| --- | --- | --- | --- |
| Applied Energistics 2（Fabric 1.18.2。Create Astral） | `ae2` | 11.7.6（[リポジトリ](https://github.com/AppliedEnergistics/Applied-Energistics-2) の `fabric/v11.7.6`、commit `d47b936`） | LGPL-3.0（API は MIT） |

ほかの版は確かめていない。

**規則 ID。** `AE-` で始まる ID を付ける。一覧は `tests/verification/ae2Rules.ts`。ゲームとの比較は、下の「ゲームと比べる」。

## 計算するもの

- ネットワークごとに、使うチャンネルの数・止まる装置・待機の消費（AE/t）。
- コントローラーの置き方、クラフト用 CPU・空間パイロン・量子リングの形の誤り。
- 電力が来るか、足りるか。

## 計算の手順

1. ブロックとケーブルの部品を1つずつ「節」にし、つながる節を線で結ぶ。
2. 線でつながった節をネットワークに分ける。
3. ネットワークごとにチャンネルを割り当てる。
4. 動いている ME の P2P と量子リングをつなぎ、変わらなくなるまで 2 と 3 を繰り返す。
5. 電力を足し合わせる。

## ブロックと部品

チャンネルを1つ使うブロック：`drive`・`chest`・`io_port`・`security_station`・`wireless_access_point`・`spatial_io_port`・`spatial_anchor`・`interface`・`pattern_provider`。`crafting_unit`・`crafting_accelerator`・`crafting_monitor`・`*_crafting_storage`・`spatial_pylon` は、組み立てた1つ分で1つ使う。

チャンネルを使わないブロック：`controller`・`energy_acceptor`・`energy_cell`・`dense_energy_cell`・`creative_energy_cell`・`vibration_chamber`・`charger`・`inscriber`・`molecular_assembler`・`quartz_growth_accelerator`・`quantum_ring`・`quantum_link`。

チャンネルを1つ使う部品：`storage_bus`・`import_bus`・`export_bus`・`annihilation_plane`・`identity_annihilation_plane`・`formation_plane`・`cable_interface`・`cable_pattern_provider`・`terminal`・`crafting_terminal`・`pattern_encoding_terminal`・`pattern_access_terminal`・`conversion_monitor`・P2P トンネル6種。

チャンネルを使わない部品：`level_emitter`・`energy_level_emitter`・`storage_monitor`・`monitor`・`semi_dark_monitor`・`dark_monitor`・`cable_energy_acceptor`・`toggle_bus`・`inverted_toggle_bus`・`quartz_fiber`。`cable_anchor` はネットワークに入らない。

ここにない `ae2` のブロック（`cell_workbench`・`condenser`・`sky_stone_chest`・`light_detector` など）は、ネットワークに関わらないので計算しない。`debug_` で始まる開発用のブロックも計算しない。

## 生データ

- `cable_bus`：中心のケーブルは `cable`、部品は面の名前（`down`・`up`・`north`・`south`・`west`・`east`）の項目。どれも `id` に部品の ID を持つ。外装は `facadeNorth` など。
- ほかのブロック：向きは `forward` と `up`（`NORTH` など。ないときは北と上）。中の物は `inv` の `item0`・`item1` …。

## つながり

- `AE-NET-FACES` 隣り合う2つのブロックは、どちらも、向かい合う面がつなげられる面ならつながる。つなげられる面は次のとおり。書いていないブロックは6面すべて。
  - `charger`・`inscriber`：`forward` 以外。
  - `pattern_provider`：生データの `omniDirectional` が 1 なら6面すべて。それ以外は `forward` 以外。
  - `wireless_access_point`：`forward` の反対だけ。
  - `quartz_growth_accelerator`：`up` とその反対だけ。
  - `drive`：設計図から置いた直後と、ワールドを読み込んだ直後は6面すべて。手で置いたときだけ、`forward` の面が、次に読み込むまでつながらない。計算では6面すべてとする。
- `AE-NET-COLOR` 色の違うケーブルどうしはつながらない。`fluix` のケーブルは、どの色ともつながる。太さと種類は関係ない。
- `AE-NET-PART` ケーブルに付けた部品は、そのケーブルとつながる。部品（`cable_anchor` を含む）が付いた面では、ケーブルは隣とつながらない。中心にケーブルのない部品は、何ともつながらない。
- `AE-NET-TOGGLE` `toggle_bus` は、ケーブルのブロックに赤石の信号が届いているときだけ、付いた面の先とつながる。`inverted_toggle_bus` は逆。信号は、隣にレッドストーンブロックがあるか、生データの `hasRedstone` が 0（保存されたときに届いていた）なら、あるとみなす。どちらの場合も仮定に載せる。レベルエミッターの信号は、ネットワークの中身の数で変わるので計算しない。
- `AE-NET-FIBER` `quartz_fiber` は、付いた面の先と電力だけを分け合う。ネットワークとチャンネルは分かれたまま。

## チャンネル

- `AE-CONFIG` 設定は `config/appliedenergistics2/common.json`。`general.channels`（`default`・`x2`・`x3`・`x4`・`infinite`）が、上限の倍率（1・2・3・4・制限なし）を決める。
- `AE-CH-CAPACITY` 通せるチャンネルは、`dense` のケーブル・量子リング・ME の P2P の外側が 32、ほかのケーブルと装置が 8（どちらも倍率を掛ける）。節と節の間の線は 32。
- `AE-CH-NEAR` コントローラーから近い順に配る。装置には、最初に着いた道だけでチャンネルを渡す。その道のどこかがいっぱいなら、別の道に空きがあっても、その装置は止まる。
- `AE-CH-CABLE-FIRST` 同じ近さなら、ケーブルを先に進む。
- `AE-CH-MULTI` クラフト用 CPU と、1列になった空間パイロンは、全体で1チャンネル。
- `AE-CH-ORDER` 足りないときにどの装置が止まるかは、ブロックを置いた順で変わる。計算では並びを 8 通り試し、どれでも止まる装置と、並びによって止まる装置を分けて出す。

### コントローラーがないとき

- `AE-AH-LIMIT` 必要なチャンネルが 8（倍率を掛ける）までなら全部動く。1つでも超えたら、チャンネルの要る装置は全部止まる。
- `AE-AH-NESTED` ME の P2P の内側と外側が同じネットワークにあれば、チャンネルの要る装置は全部止まる。

### コントローラー

次のどれかに当たると、そのネットワークのチャンネルの要る装置は全部止まる。

- `AE-CT-JOINED` コントローラーが1つのかたまりになっていない。
- `AE-CT-SIZE` かたまりのどれかの辺が 7 を超える。
- `AE-CT-CROSS` 2つ以上の軸で、両隣ともコントローラーになっているコントローラーがある。

## 組み立てるブロック

- `AE-MB-CPU` クラフト用 CPU は、面でつながったかたまりが、すき間のない直方体で、1辺が 17 以下で、クラフトストレージを1つ以上含むときだけできる。できていないと、何ともつながらない。
- `AE-MB-PYLON` 空間パイロンは、2つ以上がまっすぐ1列に並んだときだけできる。できていなくても隣とはつながり、1つずつチャンネルを使う。
- `AE-QN-SHAPE` 量子リングは、中心に `quantum_link`、まわりに `quantum_ring` 8 個の、3×3 の平らな形のときだけできる。外とつながるのは、辺の中央の4つのブロックだけ。できていないと、何ともつながらない。
- `AE-QN-PAIR` 中心に入れた物の `tag.freq` が同じ2つの量子リングは、両方に電力があるとつながる。相手が設計図になければ、つながっていないとみなして仮定に載せる。

## ME の P2P

- `AE-P2P-LINK` 同じネットワークで `freq` が同じ入口（`output` が 0）と出口（`output` が 1）は、どちらもチャンネルと電力があるとき、外側どうしがつながる。`freq` が 0 のものはつながらない。
- `AE-P2P-CARRY` 内側は1チャンネルを使い、外側の線は 32 まで通す。ほかの ME の P2P の外側を通る道では、内側のチャンネルを取れない。

## 電力

単位は AE/t。設定の `PowerRatios.TechReborn` が、外の電気 1 E が何 AE かを決める（初期値 2）。`PowerRatios.UsageMultiplier` を、使う電力に掛ける。

- `AE-PW-IDLE` 待っている間の消費は次のとおり。書いていないものは 0。
  - `controller` 3、`drive` 2 とセルの分、`chest` 1 とセルの分、`security_station` 2、`quantum_ring`・`quantum_link` 22、`quartz_growth_accelerator` 8、`spatial_anchor` 80、`spatial_pylon` 0.5。
  - `wireless_access_point`：設定の `wirelessBaseCost`（8）＋ `wirelessCostMultiplier`（1）× n^(1 + n ÷ 64)。n はブースターの数。
  - `interface`・`pattern_provider`・`io_port`・`spatial_io_port`・クラフト用のブロック・バス・プレーン・レベルエミッター：1。
  - 端末と `conversion_monitor`：0.5。パネル3種と `storage_monitor`：1 ÷ 16。
  - P2P：物・液体・電気が 2、レッドストーンと明かりが 0.5、ME は内側 2 と外側 1。
- `AE-PW-CELL` セル1つの分：1k 0.5、4k 1、16k 1.5、64k 2、256k 2.5。持ち運びのセル・カラーアプリケーター・マターキャノンは 0.5。クリエイティブのセルは 0。ほかの Mod のセルは分からないので 0 とし、仮定に載せる。
- `AE-PW-CHANNEL` チャンネル1つごとに、コントローラーから装置までに通る節と線の数 ÷ 128 を足す。コントローラーがないときは、節の数 × チャンネルの数 ÷ 128。
- `AE-PW-CHAMBER` `vibration_chamber` は、燃料があれば最大 40 AE/t を作る。ほかに電力がなく、使う電力がこれを超えると、ネットワークは動かない。
- `AE-PW-STORE` `energy_cell`（200,000）・`dense_energy_cell`（1,600,000）・`controller`（8,000）にたまった分（`internalCurrentPower`）があれば、なくなるまで動く。
- `AE-PW-NONE` 電力の出どころが1つもなければ、装置は全部止まる。チャンネルの割り当ては変わらない。
- `AE-PW-INLET` `energy_acceptor`・`cable_energy_acceptor`・`controller` があれば、外から足りるだけの電気が来るとみなし、仮定に載せる。
- `AE-ANCHOR` Fabric 1.18.2 版の `spatial_anchor` は、チャンクを読み込まない。元のソースで、読み込む処理が無効になっている。知らせとして問題の一覧に載せる。

分子組立機の加工、物の出し入れなど、動いている間だけ増える消費は計算しない。

## 設計図の回転と反転

- `AE-NBT-TURN` `cable_bus` の部品と外装は、面の名前を移す。ほかのブロックは `forward` と `up` を回す。

## 置き方の注意

- `AE-CANNON` Create のスキーマティキャノンは、`create:safe_nbt` のタグにないブロックの生データを置かない。AE2 のブロックはこのタグにない。印刷すると、`cable_bus` は残らず、ほかのブロックは向きと中身が消える（Create 0.5.1-f のサーバーで印刷して確かめた）。ストラクチャーブロックでは全部置かれる。ケーブルか部品があれば、知らせとして問題の一覧に載せる。

## ゲームと比べる

試験台は `tests/fixtures/ae2/ae2Rigs.ts`。ブロックの面と向き、17 色と 5 種類のケーブル、すべての部品、チャンネルの上限、組み立てるブロック、P2P、量子リング、セル、でたらめに並べた 60 個のネットワーク、実際に使う規模の設計図 5 つを含む。

画面なしのサーバー（Create Astral と同じ版の AE2・KubeJS）に置き、節1つずつの、つながるネットワーク・通るチャンネル・動くか・待機の消費を比べる。

```
MINECIRCUIT_AE2_OUT=<試験台のフォルダ> npx vitest run tests/verification/ae2RigsExport.test.ts
node scripts/gameCheck/setup.mjs create-astral <サーバーのフォルダ> --accept-eula
node scripts/gameCheck/ae2.mjs <サーバーのフォルダ> <試験台のフォルダ>/default <報告の .json>
node scripts/gameCheck/ae2.mjs <サーバーのフォルダ> <試験台のフォルダ>/changed <報告の .json>
```

結果（2026-12-31）：

| 設定 | 試験台 | 節 | 比べた値 | 違い | 置いた順で変わるので比べなかった値 |
| --- | --- | --- | --- | --- | --- |
| 初期値 | 287 | 10,136 | 41,177 | 0 | 1,869 |
| 初期値（実物の Create Astral の写し。ほかの Mod と KubeJS のスクリプトもそのまま） | 287 | 10,136 | 41,177 | 0 | 1,869 |
| `channels=x2`、無線の消費を変えた組 | 282 | 9,746 | 39,991 | 0 | 1,481 |

設定を変えた組は、設定の項目名の誤りで初めは無線の消費が合わなかった。項目名を直し、保存したゲームの値と比べ直した。

- 実物の Create Astral の `common.json` は、`channels`・`PowerRatios`・`wireless` がどれも初期値だった。
- 実際に使う規模の設計図 5 つ（`tests/fixtures/ae2/ae2Plants.ts`。倉庫・自動クラフト・搬入の線・P2P・量子リング）は、初期値の組に入っている。
- 登録の一覧（`tests/verification/blocks/ae2-fabric-1.18.2.json`）にある、ブロックエンティティを持つブロックは、計算の表か、関わらないものの一覧のどちらかにある（`ae2Blocks.test.ts`）。

- 置いた順で変わる値は、並びを 60 通り試して見つけ、比べない。数だけは、試した範囲に入るかを見る。
- 比べて分かり、直したもの：`drive` の面、`pattern_provider` の向きの読み方、1列でない空間パイロン、P2P の待機の消費、空間アンカー。ソースを読んだだけでは、どれも間違えていた。
- 比べていないもの：外の電気を受け取る量と `TechReborn` の比、`UsageMultiplier`、ためた電力で動く秒数、赤石の信号のうち隣のレッドストーンブロック以外、手で置いた直後の `drive`。

## 対象外

- 自動クラフトの時間、パターン、物の行き先。
- 動いている間の追加の消費。
- 電気を送る側の Mod（TechReborn など）の計算。
- セキュリティ端末の権限、無線の届く範囲。
