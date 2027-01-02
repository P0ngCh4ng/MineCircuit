# Create のアドオンの計算の仕様

作成日: 2026-12-26 / Issue: #362・#364 / 設計: [design.md](design.md)「Mod ごとのものを足す口」「アドオンの表」

Create の上に作られた Mod（アドオン）のうち、Create Astral に入っているものの規則をまとめる。Crafts & Additions の電気と回転は [createaddition-power.md](createaddition-power.md)、物・液体・熱はこの書類の「Crafts & Additions の機械」。コードは写さず、規則だけを書く。

## 対象のバージョンと出典

どれも、手元の Create Astral（Fabric 1.18.2）の jar のクラスファイルを `javap` で読んだ（2026-12-26）。ソースのリポジトリは取得していない。Crafts & Additions は、Forge 1.20.1 の 1.3.3 の公式のソース（[mrh0/createaddition](https://github.com/mrh0/createaddition) の `42b6f2d`。MIT）も読んだ（#494）。ほかの Mod のほかの版は確かめていない。

| Mod | namespace | 版 | ライセンス |
| --- | --- | --- | --- |
| Copycats+ | `copycats` | 2.2.2 | All Rights Reserved |
| Create Ender Transmission | `createendertransmission` | 2.0.6 | MIT |
| Create: Estrogen | `estrogen` | 4.1.0 | LGPL-3.0 |
| Create Big Cannons | `createbigcannons` | 5.5.1 | MIT（コード）、CC BY-NC-SA（素材） |
| Create Crafts & Additions | `createaddition` | 20230704a、1.3.3（Forge 1.20.1） | MIT |

Create Astral の Mod を全部調べた（Create の回転のクラスを継ぐブロックを探した）。回るブロックを足しているのは、この4つと Crafts & Additions・Custom Machinery Create だけ。Steam 'n' Rails・Create Deco・Create: Interiors・CC:C Bridge に回るブロックはない。Create Deco 1.3.3 には、液体の管や物を運ぶブロックもない。

**規則 ID。** `AD-` で始まる ID を付ける。一覧は `tests/verification/createAddonRules.ts`。どの規則もソースとの照合（A）はない。固定のテスト（B）があり、動くか止まるかを変える規則は、どれもゲームの値とも比べた（D。create-verification.md「アドオンの規則をゲームと比べる」）。

## 応力の値の出どころ

Create は、ブロックの応力を namespace ごとの窓口に聞く。窓口を登録していないアドオンは、コードの中の初期値をそのまま使う（`BlockStressValues.getImpact`）。

| Mod | 値 |
| --- | --- |
| Copycats+・Ender Transmission・Estrogen | 窓口がない。コードの初期値。設定ファイルでは変わらない |
| Big Cannons | 窓口がある。ワールドの `createbigcannons-server.toml` |

## 回らないアドオン

`AD-NONE` Create の表にない `create` で始まる namespace のブロックは、計算に入れていないことを仮定に載せる。ただし、回るブロックがないと確かめた `createdeco`（Create Deco）と `createastral`（Create Astral が KubeJS で足すブロック）は載せない。

## 物・液体の口

`AD-CONTACT` 上の表のアドオンと、Create Astral のほかの Mod（AE2・TechReborn・Hephaestus など。一覧は `src/calc/builtinPlugins.ts` の `CREATE_TABLES`）のブロックが、物・液体を出し入れするか、管の開いた口（create-throughput.md の `TP-PUMP-OPEN-END`）になるかは、アドオンごとの表で決める。

- 物の口がないブロックは、生データがあっても、物を受け取らない。
- 液体の口がない面に管を向けたときは、Create のブロックと同じに決める。水浸しにでき、その面が固くなければ、開いた口。液体のブロックも開いた口。
- 口はあるが、計算が使い道を扱わないブロックは、設計図にあれば、理由を仮定に載せる。
- 口のある面・固い面・液体のブロックかは、全部のブロックの全部の状態を、サーバーに置いて読んだ（`scripts/gameCheck/blockDump.mjs`。2026-12-31）。一覧は `tests/verification/blocks/addons/`。ほかの Mod の一覧は `tests/verification/blocks/mods/`（2027-01-01。`modBlocks.test.ts` が比べる）。
- 枠が 0 個の入れ物（太陽光パネル、AE2 の制御装置など）は、口があっても物が入らない。口がないのと同じに扱う。
- 草など、置き換えられるブロックに管を向けると、開いた口になる。

扱わない動き（画面に理由を出す）：

| ブロック | 扱わない動き |
| --- | --- |
| 液体の砲弾（`fluid_shell`） | 中に入れた液体。物は、ほかの砲弾と同じに扱う |
| `autocannon_ammo_container`・`creative_autocannon_ammo_container` | 弾を入れる |
| `cannon_cast` | 溶けた金属を入れて固める |
| `cannon_drill` | 穴を開ける動きと、水。回転と応力は扱う |
| `custom_machine_block` | 機械に入る物・液体と、できた物の行き先。回転と応力は扱う |
| 1.21.1 の `rolling_mill`・`tesla_coil`・`liquid_blaze_burner`・`electric_pump` | 物・液体・熱（`AD-CA-VERSION`）。電気は扱う |

## 離れたつながり

`AD-REMOTE` アドオンの表が同じ文字列（`remoteKey`）を答えた同じ namespace のブロックは、離れていても同じ回転数・同じ向きでつながる。設計図の中のものだけをつなぐ。

## 範囲だけの設計図

`AD-SUPPORTS` Create のブロックがなくても、上のアドオンのブロックがあれば、応力の計算をする。

## Copycats+

- `AD-CC-SHAFT` `copycat_shaft`：Create のシャフトと同じ。軸は `axis`、軸の口は両端。応力は 0。
- `AD-CC-COG` `copycat_cogwheel`・`copycat_large_cogwheel`：Create の歯車・大歯車と同じ。軸は `axis`、軸の口は両端。応力は 0。Create の歯車ともかみ合う。
- `AD-CC-PIPE` `copycat_fluid_pipe` は Create の液体の管（`fluid_pipe`）、`copycat_glass_fluid_pipe` はガラスの管（`glass_fluid_pipe`）と同じに液体を通す。つながる面のプロパティも同じ。

- `AD-CC-PLAIN` どのブロックにも、物・液体の口はない（管は `AD-CC-PIPE`）。
- `AD-CC-SOLID` 水浸しにできるブロックの固い面は、形で決まる。段（`layers`）が 8 のものは全部の面。板（`copycat_board`）は、板のある面。`copycat_byte` は、4つの角がそろった面。階段・トラップドア・はしごは、本体の同じ形と同じ。表は `copycatsContact.ts`。
- `AD-CC-TRANSFORM` 範囲を回す・反転すると、次のブロックは共通の規則のほかに、下のとおり変わる。先に反転し、次に回す。ほかのブロックは共通の規則だけで変わる。
  - `copycat_byte`：8 つの角の値を、角の行き先へ移す。
  - `copycat_byte_panel`：`facing=down` は `top` が北、`facing=up` は `top` が南で、`left` が西。値を角の行き先へ移す。横向きは、反転したときだけ `left` と `right` が入れ替わる。
  - `copycat_corner_slice`・`copycat_vertical_slice`・`copycat_vertical_slope`・`copycat_vertical_step`：`facing` は角を指す。`north` は北西、`east` は北東、`south` は南東、`west` は南西。
  - `copycat_half_layer`：軸の正の側（東か南）が負の側へ移るとき、`negative_layers` と `positive_layers` が入れ替わる。`copycat_slab` の `axis=x`・`axis=z` は、同じときに `type` の `bottom` と `top` が入れ替わる。
  - `copycat_vertical_half_layer` は反転で `negative_layers` と `positive_layers` が、`copycat_vertical_stairs` は反転で `side` の `left` と `right`、`vertical_stair_shape` の `top` と `bottom` が入れ替わる。
  - `copycat_half_panel`：`offset` は向きに合わせて変わる。横向きで `offset` の軸が `facing` の軸と同じなら、上下を表すので同じ側のまま。`south` と `east`、`north` と `west` がそれぞれ同じ側。

## Create Ender Transmission

- `AD-ET-ENERGY` `energy_transmitter`：軸は `facing` の軸、軸の口は両側。応力は 8 SU/RPM。
- `AD-ET-CHANNEL` 同じワールドの、チャンネル（`channel`、0〜9）と合言葉（`password`）が両方とも同じ送信機は、どれも同じ回転数でつながる。値は生データの `ForgeData` の中にある。ないときは、チャンネル 0・合言葉なし。
- `AD-ET-OUTSIDE` 設計図の外の送信機は分からない。設計図の中だけでつながるとし、仮定に載せる。
- `AD-ET-LOADER` `chunk_loader`：軸は y、軸の口は下だけ。応力は 16 SU/RPM。要る速さの段階はない。読み込むチャンクの範囲は回転数で変わる（アプリは出さない）。ゲームで測った範囲は、127 RPM まで自分のチャンクだけ、128 と 255 RPM で 3×3、256 RPM で 5×5。
- `item_transmitter`・`fluid_transmitter` は回らない。物・液体の入れ物で、`AD-ET-CHANNEL` と同じ組（チャンネルと合言葉）のものは、離れていても中身を共有する。物と液体は別の組。どの面からも出し入れできる。
- `AD-ET-ITEM` 物の送信機に入った物は、同じ組のどの送信機に付いたファンネルなどからも取り出せる。取り出す所が2つ以上あれば、ほかの入れ物と同じく等しく分ける。中身はブロックの生データになく、ワールドに保存されるので、始めの中身は分からない。
- `AD-ET-FLUID` 液体の送信機から吸える液体は、同じ組の送信機にポンプが送る液体。量は、入る量の合計までに抑える（同じ組から吸う口が2つ以上あるときの分け方は計算しない）。2種類以上を送るなら、名前順で最初のものとする（1つの入れ物は1種類しか持てない）。送る側から見ると、送信機は、同じ組の送信機から吸われる分だけ受け取る。設計図の中で誰も吸わなければ、設計図の外で受け取るとして、受け取り続けるとみなす。
- `AD-ET-PORTS` `item_transmitter` は全部の面に物の口、`fluid_transmitter` は全部の面に液体の口がある。ほかのブロックに口はない。

## Estrogen

- `AD-ES-CENTRIFUGE` `centrifuge`：軸は y の小さい歯車。軸の口はない（シャフトは上下につながらない）。応力は 8 SU/RPM。
- `AD-ES-SPEED` 回転数がちょうど 256 RPM（向きはどちらでもよい）のときだけ動く。コードに書いてある値で、設定では変わらない。`estrogen-server.toml` の `centrifugeSpeedRequired` は、ゲームの画面に出す必要な速さの段階だけを変える。
- `AD-ES-FLUID` 動いている間、毎 tick、真下の液体タンクの液体をレシピ（`estrogen:centrifuging`）1回分ずつ、真上の液体タンクの液体に変える。上と下のどちらかに液体タンクがなければ動かない。真下はクリエイティブ流体タンクでもよい。タンクのほかの液体の入れ物は扱わない。ゲームは、使う量とできる量が違うレシピでは動かないので、計算でも動かないとする。使う液体は、真下のタンク（つながったタンクを含む）の生データの液体か、ポンプが管で送る液体。入る量が使う量より少なければ、できる量も同じ割合で減る。真上のタンクから吸うポンプには、できた液体が、できる量まで届く。プローブに、1秒に使う量とできる量を出す。合うレシピが2つ以上あれば、ゲームはどれも動かすが、計算では最初の1つだけを使う。
- `AD-ES-PORTS` 遠心分離機に、物・液体の口はない（上下のタンクを自分で読み書きする）。`*_block` は液体のブロックで、液体の ID は `_block` を除いた名前。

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
- `AD-BC-DRILL` ドリルは、穴を開けている間だけ、材料の分の応力が足される。生データの `Network` の `AddedStress`（足したあとの値）が初期値より大きければ、それを使う。ゲームで足されるのは、穴を開けている途中で、ドリルが別のネットワークにつなぎ直されたときだけ。足されるのは、開けているブロックの重さ（鋳鉄は 3、青銅は 2）で、応力は 11 と 10 になる。つなぎ直さなければ 8 のまま。2026-12-30 に Create Astral のサーバーで比べた（create-verification.md「アドオンの規則をゲームと比べる」）。
- `AD-BC-MOUNT` 砲台（`cannon_mount`）：軸は水平で、`facing` に垂直。軸の口は両側。大砲を組み立てていなければ、応力は 0。組み立てていれば（`Running`）大砲の重さで、生データの `Network` の `AddedStress` を使う。なければ 0 とみなし、仮定に載せる。ゲームでも、組み立てただけでは 0 のままで、ネットワークを作り直したときに重さが入る（動力源を置き直すなど）。
- `AD-BC-YAW` 旋回の台（`yaw_controller`）：軸は y、軸の口は下だけ。応力は、真上の砲台と同じ。
- `AD-BC-TRANSFORM` 範囲を 90° か 270° 回すと、`axis_along_first` が入れ替わる。反転と 180° では変わらない。`facing` は共通の規則で変わる。
- `AD-BC-MELTING` 溶かすふた（`basin_foundry_lid`）は、真下のベイスンの物を、溶かすレシピ（`createbigcannons:melting`）で液体に変える。回転は要らない。1回の時間はレシピの `processingTime`（なければ 20 tick）。熱・液体・フィルターの条件はベイスンと同じ（create-throughput.md の `TP-BASIN-HEAT`・`TP-BASIN-FLUID`・`TP-BASIN-FILTER`）。ふたがあれば、2段上のミキサー・プレスは見ない。できた液体は、ほかのベイスンのレシピと同じく、先をたどらない（`TP-BASIN-FLUID-RESULT`）。物が空のところに届いてから始めるまでの待ち（20 tick まで）は数えない。
- `AD-BC-PORTS` 物の口は、砲弾（`*_shell`・`*_shot`・`traffic_cone`）と弾薬箱の全部の面。砲弾は、信管でない物も1つか2つ受け取って持ち、どの面からも取り出せるので、ふつうの入れ物として扱う。液体の口は、`cannon_cast` の上、`fluid_shell` の `facing` の面、`cannon_drill` の、`facing` の軸でも回転軸でもない軸の両側。`molten_*` は液体のブロック。水浸しにできるもので固い面があるのは、`cannon_builder_head` の `facing` の面だけ。ほかのブロックに口はない。

## Crafts & Additions の機械

電気と回転の規則は [createaddition-power.md](createaddition-power.md)。ここには、物・液体・熱の規則を書く。

- `AD-CA-VERSION` ここの規則は Fabric 1.18.2 版と Forge 1.20.1 の 1.3.3 で確かめた。1.21.1 の版（`CA-PROFILE` が 1.7.2）では、これらの機械を物・液体の計算に入れない。
- `AD-CA-ROLLING` 圧延機（`rolling_mill`）は、入った物を圧延のレシピ（`createaddition:rolling`）で1個ずつ変える。1回の時間は、設定の `rolling_mill.rolling_mill_processing_duration`（初期値は Fabric 版が 100 tick、1.20.1 が 120 tick）÷ `|回転数| ÷ 16`（切り捨て。1〜512）を切り上げた tick に、次の物が入るまでの 1 tick を足す。どの面からも入り、ベルト・シュートなどから直接入れられ、落ちた物も拾う。できた物は、ベルトから入れられるブロックが次の向きにあれば、そこへ出す。なければ中に残り、ファンネルなどで取り出す。

  | 向き（`facing`）の軸 | 回転数が 0 以上 | 回転数が負 |
  | --- | --- | --- |
  | x | 南 | 北 |
  | z | 西 | 東 |

- `AD-CA-CHARGING` テスラコイル（`tesla_coil`）は、2段下のベルト・デポの物を、充電のレシピ（`createaddition:charging`）で1個ずつ変える。時間は、レシピの `energy` ÷ 設定の `tesla_coil.tesla_coil_recipe_charge_rate`（初期値 2000 E/t）を切り上げた tick。1.20.1 は、レシピに `maxChargeRate` があれば、小さいほうで割る。ベルトの上では、次の物が着くまでの時間も足す（create-throughput.md の `TP-BELT-MACHINE-GAP`）。レシピのない物は通す。動くのは `facing=up` のときだけで、ほかの向きでは物は変わらずに通る。要る電気は足りているとして、仮定に載せる。
- `AD-CA-BURNER` 液体のバーナー（`liquid_blaze_burner`）の熱の強さは、保存した `blaze` と、生データの `fuelLevel`・`burnTimeRemaining`・`isCreative` で決まる。タンクに燃やせる液体があるか、管で入るときは、`AD-CA-BURNING` の熱を使う。決め方は、Create のブレイズバーナーと同じ（create-throughput.md の `TP-BURNER-HEAT`）。ベイスンとボイラーの両方を熱する。扇風機の触媒になるかは確かめていないので、ならないとする。
- `AD-CA-BURNING` 液体のバーナーは、残りの時間が少なくなると、タンクの液体を 100 mB 使い、レシピ（`createaddition:liquid_burning`）の `burnTime` ÷ 10 の tick だけ燃える時間を足す。レシピの `superheated` が true なら強く熱する。プローブに、1秒に使う量を出す。燃やせる液体があるか、管で届くなら、保存した熱によらず、その液体の熱になる。ベイスンもボイラーも同じ。液体は入り続けるとみなし、仮定に載せる。燃やせない液体は、Fabric 版はタンクに入って止まり、1.20.1 は入らない。どちらも動かないので、計算は同じ。
- `AD-CA-PORTS` 物の口は圧延機（`rolling_mill`）の全部の面、液体の口は液体のバーナー（`liquid_blaze_burner`）の全部の面。`bioethanol`・`seed_oil` は液体のブロック。電動ポンプ（`electric_pump`。1.21.1）は両端が管とつながるが、先へは送らないとして、行き止まりにする。
- `AD-CA-TRANSFORM` 範囲を回す・反転すると、サーボモーター（`servo_motor`。1.21.1 の版だけ）の `roll`（0〜3）も変わる。`facing` が上下なら、90° ごとに 1 つ増える。横向きなら、南北の向きから 90° 回すたびに逆の値（4 − `roll`）になり、東西の向きからは変わらない。反転は、上下向きなら x の反転で 2 − `roll`、z の反転で 4 − `roll`。横向きなら、向きの軸と違う軸の反転だけ 4 − `roll` になる。どれも 4 で割った余り。反転してから回す。ほかのブロックは共通の規則で変わる。

Forge 1.20.1 の 1.3.3 は、試験台 `CRAFTS_RULE_RIGS`（`tests/fixtures/create/addonRuleRigs.ts`。書き出しは `craftsRuleRigs.test.ts`）で比べる。圧延機 13 個・テスラコイル 8 個と、液体のバーナーで熱するボイラー 8 個で、違いは 0 個だった（#494）。燃料のないバーナーは、計算が「燃料を入れた」とみなすので、1.20.1 の組には入れていない。
- 設定の `connector_ignore_face_check` は、接続を置くときに付ける面を確かめるかどうかだけを変える。計算には関係しない。

## レシピ

`createaddition:rolling`・`createaddition:charging`・`createaddition:liquid_burning`・`estrogen:centrifuging`・`createbigcannons:melting` を読む。KubeJS のスクリプトからは `event.custom(JSON)` で足したものを読む。合うレシピが2つ以上あれば、ゲームがレシピを探す順（create-throughput.md の `TP-RECIPE-ORDER`）で最初のものを使い、仮定に載せる。圧延を組み立て工程の段に使うレシピは読まない（Create Astral では使っていない）。
