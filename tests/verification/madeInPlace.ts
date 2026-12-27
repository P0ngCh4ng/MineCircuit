// 物を入れて、その場で処理する入れ物（デポ・ベイスン）の期待値。scripts/gameCheck/compare.mjs がゲームの値と比べる。
import type { CalcResult } from '../../src/calc/calcPlugin'
import type { Vec3 } from '../../src/domain/vec3'

/** その場で処理してできる物の ID。プローブの「溜まる物」から、入れた物を除いたもの */
export function madeInPlace(result: CalcResult, pos: Vec3, dropped: readonly string[]): string[] {
  const left = result.probes?.find((p) => p.pos.join() === pos.join())?.values.find((v) => v.label === '溜まる物')
  // 薬の種類（minecraft:potion（minecraft:swiftness））は、別の物ではない
  const ids = String(left?.value.value ?? '').replace(/（[^）]*）/g, '').match(/[a-z0-9_.-]+:[a-z0-9_./-]+/g) ?? []
  return [...new Set([...ids, ...madeFluids(result, pos)])].filter((id) => !dropped.includes(id)).sort()
}

const BOTTLES: Readonly<Record<string, string>> = { 飲む瓶: 'regular', スプラッシュ: 'splash', 残留: 'lingering' }

/** ベイスンの出口のタンクに入ると計算した液体。scripts/gameCheck/compare.mjs の madeFluidsIn と同じ書き方にする */
export function madeFluids(result: CalcResult, pos: Vec3): string[] {
  const path = result.probes?.find((p) => p.pos.join() === pos.join())?.values.filter((v) => v.label === '物の通り道') ?? []
  const lists = path.flatMap((v) => [...String(v.value.value).matchAll(/ は液体（(.*?)）を作り、/g)].map((m) => m[1]!))
  return lists.flatMap((list) =>
    [...list.matchAll(/([a-z0-9_.-]+:[a-z0-9_./-]+)(?:（([^・）]+)・([^）]+)）)?/g)].map(([, id, potion, bottle]) =>
      potion ? `液体 ${id} ${potion} ${BOTTLES[bottle!]}` : `液体 ${id}`,
    ),
  )
}
