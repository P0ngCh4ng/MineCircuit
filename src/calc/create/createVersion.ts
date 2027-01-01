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

/** 0.5.1 の途中で変わった決まり（TP-VERSION） */
export interface CreateRules {
  readonly cauldrons: CauldronRule
  /** リストフィルターの「NBT も比べる」（1.18.2 の `RespectNBT`）を見るか（TP-FILTER・TP-SMART-FLUID-PIPE）。0.5.1-g から */
  readonly listFilterNbt: boolean
  /** 生データが `tag` のフィルターを、6.0（1.20.1）の決まりで読むか（TP-FILTER・TP-FILTER-ATTRIBUTE）。中の物のない一覧・属性の書き方・付呪のある物の比べ方が違う */
  readonly sixTagFilters: boolean
  /** デプロイヤーと、扇風機の焼く・燻すが、`_manual_only` のレシピを使わないか（TP-RECIPE-MANUAL-ONLY）。0.5.1-g から */
  readonly skipsManualOnly: boolean
  /** 扇風機の焼くで、溶鉱炉のレシピ（`minecraft:blasting`）も `_manual_only` なら使わないか（TP-RECIPE-MANUAL-ONLY）。6.0 だけ。0.5.1 は、ほかを調べる版でも調べない */
  readonly skipsManualBlasting: boolean
  /** 縦・横向きのベルトを機械アームの点にしないか（TP-ARM-POINT）。0.5.1-h から */
  readonly flatArmBelts: boolean
  /** ベイスンの出口から出す物を、受け取るベイスン・ソーのレシピのフィルターで照らさないか（TP-BASIN-SPOUT-FILTER）。0.5.1-h から */
  readonly ignoresRecipeFilter: boolean
}

const OLD_RULES: CreateRules = { cauldrons: 'any', listFilterNbt: false, sixTagFilters: false, skipsManualOnly: false, skipsManualBlasting: false, flatArmBelts: false, ignoresRecipeFilter: false }
const NEW_RULES: CreateRules = { cauldrons: 'full', listFilterNbt: true, sixTagFilters: true, skipsManualOnly: true, skipsManualBlasting: true, flatArmBelts: true, ignoresRecipeFilter: true }

/** 版だけで決めるとき（Modpack がないとき）の決まり。0.5.1 は、Create Astral の 0.5.1-f とみなす */
export const CREATE_RULES: Readonly<Record<CreateVersion, CreateRules>> = { '0.5.1': OLD_RULES, '6.0': NEW_RULES }

/** Create の決まり。modVersion は Modpack の Create の版（`0.5.1-i-build.1629+mc1.18.2`・`0.5.1.i`）。分からなければ null（TP-VERSION） */
export function createRulesOf(bp: Blueprint, modVersion: string | null = null): CreateRules {
  const letter = /^0\.5\.1[-.]([a-z])(?![a-z])/.exec(modVersion ?? '')?.[1]
  if (letter === undefined || letter < 'g') return CREATE_RULES[createVersionOf(bp)]
  const rules = { ...NEW_RULES, sixTagFilters: false, skipsManualBlasting: false }
  return letter === 'g' ? { ...rules, flatArmBelts: false, ignoresRecipeFilter: false } : rules
}

/** 1.21 の DataVersion */
const DATA_VERSION_1_21 = 3953

/**
 * 組み立て工程の繰り返し（`loops`）を書いていないときの数（TP-SEQ-READ）。1.20.1 までは、Create の版によらず 5（コンストラクタの初期値）、
 * 1.21.1 は 1（`optionalFieldOf("loops", 1)`）
 */
export function defaultLoopsOf(bp: Blueprint): number {
  return bp.dataVersion < DATA_VERSION_1_21 ? 5 : 1
}

/**
 * 石臼が、できた物の枠がいっぱいでも止まらないか（TP-JAM-BYPRODUCT）。石臼は、枠の物の数が枠の上限と同じときだけ止まる。
 * NeoForge 1.21.1 では枠の上限が 99 で、物は 64 個までしか重ならないので、止まらない
 */
export function millstoneSpills(bp: Blueprint): boolean {
  return bp.dataVersion >= DATA_VERSION_1_21
}
