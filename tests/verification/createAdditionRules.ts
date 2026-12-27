// Crafts & Additions の電力の規則の一覧（docs/createaddition-power.md。#286）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// Mod ごとのものは Mod ごとに分けるので、Create の一覧（rules.ts）とは別のファイルにする。
// C&A のソースはまだ読んでいないので、ソースとの照合（A）はない。jar のクラスファイル（javap）から読んだものは、そのクラス名を出典に書く。
// クラス名は 1.7.2 の名前（Fabric 版は …TileEntity）。書類（docs/createaddition-power.md）に書いたものだけを書く。

import type { Rule, Stage } from './rules'

const DOC = 'createaddition-power.md'

/** 画面なしのサーバーで、ゲームの値と計算が合った（docs/create-verification.md「画面なしのサーバーで比べる」） */
const BD: readonly Stage[] = ['B', 'D']

/** jar のクラスファイルから読んだ規則。省略は固定のテスト（B）だけ */
function jar(source: string, stages: readonly Stage[] = ['B']): Rule {
  return { doc: DOC, source: `jar のクラスファイル（ソース未確認）：${source}`, stages }
}

/** C&A にない、このアプリが決めた規則 */
function app(source: string): Rule {
  return { doc: DOC, source: `このアプリの決めごと（${source}）`, stages: ['B'] }
}

const MOTOR = 'ElectricMotorBlockEntity'
const ALTERNATOR = 'AlternatorBlockEntity'
const CONNECTOR = 'AbstractConnectorBlockEntity'

export const CA_RULES: Readonly<Record<string, Rule>> = {
  'CA-CONFIG-SEARCH': app('設定ファイル createaddition-common.toml を探す順'),
  'CA-PROFILE': app('設計図の DataVersion で版を選ぶ'),
  'CA-KIN-MOTOR': jar('電気モーターのブロックの回転軸・軸の口と、設定の max_stress', BD),
  'CA-KIN-ALTERNATOR': jar('発電機のブロックの回転軸・軸の口と、設定の max_stress', BD),
  'CA-KIN-ROLLING-MILL': jar('圧延機のブロックの回転軸・軸の口と、設定の rolling_mill_stress', BD),
  'CA-MOTOR-SPEED': jar(`${MOTOR}.addBehaviours（ScrollValue の初期値）、Create の GeneratingKineticBlockEntity.convertToDirection`, BD),
  'CA-MOTOR-ACTIVE': jar(`${MOTOR}.tick（active・powered）`, BD),
  'CA-MOTOR-FEED': app(`${MOTOR}.tick（2 × 消費を超えないと回し始めない）から、電気の入口と出どころのないモーターを回さないとした`),
  'CA-MOTOR-SETTLE': app('動かしたとき、足りないネットワークのモーターを止めて回転を計算し直す'),
  'CA-ALT-OUTPUT': jar(`${ALTERNATOR}.getEnergyProductionRate`, BD),
  'CA-ALT-MIN-SPEED': jar('Fabric 版の AlternatorBlock.getMinimumRequiredSpeedLevel（MEDIUM）と AlternatorTileEntity.tick（isSpeedRequirementFulfilled）', BD),
  'CA-MOTOR-USE': jar(`${MOTOR}.getEnergyConsumptionRate`, BD),
  'CA-LIGHT-USE': jar('設定の small_light_connector_consumption', BD),
  'CA-CREATIVE': jar('クリエイティブの電源のブロック', BD),
  'CA-ADJ-OUTPUT': jar(`${ALTERNATOR}.tick`, BD),
  'CA-CONNECTOR-SIDE': jar(`${CONNECTOR}.updateExternalEnergyStorage`, BD),
  'CA-CONNECTOR-MODE': jar(`${CONNECTOR}.networkTick`, BD),
  'CA-WIRE-NODES': jar('接続の生データの nodes', BD),
  'CA-CONNECTOR-PAIR': jar(`${CONNECTOR}.networkTick（付いている先が接続のとき）`, BD),
  'CA-ACC-FORM': jar('CAConnectivityHandler（組の作り方）', BD),
  'CA-ACC-OUTPUT': jar('ModularAccumulatorBlockEntity.tick（上下の隣へ出す）', BD),
  'CA-FLOW': app('道の向きと上限を守って、使う量を全部届けられるかを調べる'),
  'CA-WIRE-MUTUAL': jar('energy.network.WireGraph（1.7.2 は両端の口の番号を見る）', BD),
  'CA-WIRE-LENGTH': jar('IWireNode.connect（LONG）', BD),
  'CA-WIRE-LARGE': jar('IWireNode.connect（REQUIRES_HIGH_CURRENT）', BD),
  'CA-NET-GROUP': app('電線・接続・隣でつながったブロックを1つのネットワークにする'),
  'CA-NET-SUPPLY': app('発電機の作る量を、接続の入力の上限で頭打ちにして足す'),
  'CA-NET-DEMAND': app('回るモーターと明かり付きの接続の使う量を足す'),
  'CA-UNKNOWN-BLOCK': app('計算で扱わない C&A のブロック'),
  'CA-UNKNOWN-USE': app('使う量の分からないブロックは、受け取れる上限まで使うとみなす'),
  'CA-CONNECTOR-LIMIT': jar(`${CONNECTOR}.networkTick（入出力の上限）`, BD),
  'CA-STORED': app('蓄電池の EnergyContent。ないときは空とみなす'),
  'CA-NET-SHORTAGE': app('足りないときの問題の出し方'),
  'CA-NET-SURPLUS': app('余りはまとめにだけ出す'),
  'CA-MOTOR-NO-POWER': app('電気の来ないモーターの警告'),
  'CA-ALT-IDLE': app('回っていない発電機の警告'),
  'CA-TF-NODES': app('範囲を回す・反転するときに、電線の相対位置を直す'),
}
