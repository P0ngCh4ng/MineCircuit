// 設計図の Create の版（docs/create-throughput.md「バージョンの違い」の TP-VERSION）。
// 0.5.1（1.18.2・1.19.2）と 6.0（1.20.1・1.21.1）で規則が違う所に使う。設計図の DataVersion から決める。

import type { Blueprint } from '../../domain/blueprint'

/** Create の版。'0.5.1' は Create Astral（Fabric 1.18.2）など、'6.0' は ATM10（NeoForge 1.21.1）など */
export type CreateVersion = '0.5.1' | '6.0'

/** 1.20.1 の DataVersion。これより前（DataVersion のない設計図を含む）は 0.5.1、これ以降は 6.0 とみなす */
const DATA_VERSION_1_20_1 = 3465

/** 設計図の Create の版（TP-VERSION） */
export function createVersionOf(bp: Blueprint): CreateVersion {
  return bp.dataVersion < DATA_VERSION_1_20_1 ? '0.5.1' : '6.0'
}

/**
 * 大釜を管の先にしたときの決まり（TP-SPOUT-FLUID・TP-PUMP-OPEN-END）。
 * any：水は段によらず吸い、粉雪の大釜にも管がつながる（0.5.1-f まで）。full：水は満杯のときだけ吸い、粉雪の大釜にはつながらない（0.5.1-g から・6.0）
 */
export type CauldronRule = 'any' | 'full'

/** 版だけで決めるとき（Modpack がないとき）の大釜の決まり。0.5.1 は、Create Astral の 0.5.1-f とみなす */
export const CAULDRON_RULES: Readonly<Record<CreateVersion, CauldronRule>> = { '0.5.1': 'any', '6.0': 'full' }

/** 大釜の決まり。modVersion は Modpack の Create の版（`0.5.1-i-build.1629+mc1.18.2`・`0.5.1.i`）。分からなければ null（TP-VERSION） */
export function cauldronRuleOf(bp: Blueprint, modVersion: string | null): CauldronRule {
  const letter = /^0\.5\.1[-.]([a-z])(?![a-z])/.exec(modVersion ?? '')?.[1]
  return letter !== undefined && letter >= 'g' ? 'full' : CAULDRON_RULES[createVersionOf(bp)]
}

/** 1.21 の DataVersion */
const DATA_VERSION_1_21 = 3953

/**
 * 石臼が、できた物の枠がいっぱいでも止まらないか（TP-JAM-BYPRODUCT）。石臼は、枠の物の数が枠の上限と同じときだけ止まる。
 * NeoForge 1.21.1 では枠の上限が 99 で、物は 64 個までしか重ならないので、止まらない
 */
export function millstoneSpills(bp: Blueprint): boolean {
  return bp.dataVersion >= DATA_VERSION_1_21
}
