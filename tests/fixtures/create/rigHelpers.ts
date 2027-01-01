// 試験台（testRigs.ts と conditionRigs/）が共通で使う型と道具。
import type { CalcContext, CalcResult } from '../../../src/calc/calcPlugin'
import { CREATE_STRESS_PLUGIN_ID, ITEM_INPUT_PORT_KIND } from '../../../src/calc/create/kineticGraph'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import type { Blueprint } from '../../../src/domain/blueprint'
import { nbt, type NbtList, type RawNbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

export interface RigWatch {
  readonly pos: Vec3
  /** ゲームで見るブロックの呼び方（「プレス」など） */
  readonly label: string
}

export interface TestRig {
  /** ファイル名（.nbt を除く） */
  readonly id: string
  readonly issue: number
  readonly title: string
  /** 確かめる規則 ID */
  readonly rules: readonly string[]
  /** dataVersion は比べるゲームの DataVersion（なければ 1.18.2）。版で保存の形が違う生データを書き分けるときだけ使う */
  readonly build: (dataVersion?: number) => BlueprintFixture
  /** 計算で使う仮の入出力（.nbt には入らない）。物の入口など */
  readonly ports?: readonly VirtualPort[]
  /** 画面なしのサーバーで、物の入口に一度に落とす数。なければ 1。2×2 のレシピのように、1個では足りない試験台だけ */
  readonly dropCount?: number
  /** 物が詰まる試験台で、詰まる前に届く物。計算は流し続けたときの結果（届かない）を出すので、問題の文に出る数から試験台に書く */
  readonly beforeJam?: readonly { readonly pos: Vec3; readonly item: string }[]
  /** ゲームですること */
  readonly steps: readonly string[]
  /** MineCircuit で開いたときに見ること（アプリの表示の確かめ）。なければ期待値の表だけ */
  readonly appChecks?: readonly string[]
  /** 期待値の表に、計算のプローブの値を出すブロック */
  readonly watch: readonly RigWatch[]
  /** 計算するプラグイン。なければ Create の応力計算 */
  readonly calc?: (bp: Blueprint, ctx: CalcContext) => Promise<CalcResult>
  /** Create 6 にだけあるブロックを使う試験台。test で、ブロックの一覧に 6.0.10 のものを使う */
  readonly onlyCreate6?: boolean
  /** 試験台の test で、ゲームで外れる置き方（設置の規則の問題）を許す。壊れた形をわざと作る試験台だけ */
  readonly allowPlacementIssues?: boolean
  /** Modpack なし（内蔵の初期値）で計算したときに成り立つこと。向きと流れの確かめ。成り立たないことの一覧を返す */
  readonly check: (r: CalcResult) => string[]
}

/** 試験台の DataVersion（1.18.2） */
export const RIG_DATA_VERSION = 2975

/** Create が 0.5.1 から 6.0 に変わる、1.20.1 の DataVersion */
export const DATA_VERSION_1_20_1 = 3465

/** 物の中身を `components` に書く版（1.20.5 から）か。それより前は `tag` */
export const usesComponents = (dataVersion: number): boolean => dataVersion >= 3837

export const W = { waterlogged: 'false' }

export function motor(rpm: number): RawNbt {
  return nbt.compound({ id: nbt.string('create:motor'), ScrollValue: nbt.int(rpm) })
}

export function controller(rpm: number): RawNbt {
  return nbt.compound({ id: nbt.string('create:rotation_speed_controller'), ScrollValue: nbt.int(rpm) })
}

export function rig(): BlueprintFixture {
  return blueprintFixture({ dataVersion: RIG_DATA_VERSION })
}

export function rpmAt(r: CalcResult, pos: Vec3): number | null {
  return r.rotations?.find((x) => x.pos.join() === pos.join())?.rpm ?? null
}

/** pos の回転数が want でなければ、そのことを返す */
export function expectRpm(r: CalcResult, pos: Vec3, want: number): string[] {
  const got = rpmAt(r, pos)
  return got === want ? [] : [`${pos.join(',')} の回転数が ${want} でなく ${got}`]
}

export function overloaded(r: CalcResult, pos: Vec3): boolean {
  return r.rotations?.find((x) => x.pos.join() === pos.join())?.overloaded ?? false
}

export function hasIssue(r: CalcResult, text: string): boolean {
  return r.issues.some((i) => i.message.includes(text))
}

/** 問題の文に text を含むものがなければ、そのことを返す */
export function expectIssue(r: CalcResult, text: string): string[] {
  return hasIssue(r, text) ? [] : [`問題「${text}」が出ない`]
}

/** 仮定の文に text を含むものがなければ、そのことを返す */
export function expectAssumption(r: CalcResult, text: string): string[] {
  return r.assumptions.some((a) => a.message.includes(text)) ? [] : [`仮定「${text}」が出ない`]
}

export function itemInput(pos: Vec3, item: string, rate: number): VirtualPort {
  return { id: `input-${item}`, pos, pluginId: CREATE_STRESS_PLUGIN_ID, kind: ITEM_INPUT_PORT_KIND, params: { rate }, items: { item } }
}

/** デプロイヤーの手に item を1個持たせる `Inventory`。サーバーは `HeldItem` でなく、この持ち物の1つ目から手の物を戻す（DeployerBlockEntity.initHandler） */
export function handInventory(item: string): NbtList {
  return nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(item), Count: nbt.byte(1) })])
}
