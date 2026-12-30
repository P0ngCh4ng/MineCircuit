// 1回の処理で2種類以上の物ができる機械で、片方の物の先が追いつかないときに、できる数・出てくる数がどれだけ減るか
// （docs/create-throughput.md の TP-JAM-BYPRODUCT。#376）。物の通り道の計算（createItemPath.ts）が、通った場所ごとの数を記録する。

/** 数の差がこれより小さければ同じとみなす（個/秒） */
const EPSILON = 1e-9

/** できた物が通った場所1つ分。数はどれも、減らさずにできたときの、できた物の個/秒 */
export interface MadePass {
  /** 来るはずの数 */
  want: number
  /** 追いつかずに残る数 */
  left: number
  /** その場所が受け取れる数の全部 */
  readonly capacity: number
}

/** できた物1つの記録 */
export interface MadeRecord {
  /** 減らす前の、できる数（個/秒） */
  rate: number
  /** 通った場所 → 数 */
  passes: Map<string, MadePass>
  /** 機械から取り出したもの（ファンネル・シュートなど）。同じもので取り出す物どうしは、同じ名前を持つ */
  takers: Set<string>
}

/** 1つの処理でできた物の記録。レシピに書いてある順 */
export interface MadeGroup {
  /** 中があふれても止まらず、先の枠の物から取り出す（1.21.1 の石臼） */
  readonly spills: boolean
  readonly items: Map<string, MadeRecord>
}

/** できた物の、減らさないときに対する割合 */
export type Slowdowns = ReadonlyMap<string, number>

/**
 * 機械が止まるとき：一緒にできた物が残れば、機械全体が遅くなる。other の、先へ進めた割合。
 * own も通る場所で残った分は、own もそこで減るので数えない
 */
function stalledShare(own: MadeRecord, other: MadeRecord): number {
  let all = 0
  let shared = 0
  for (const [pos, { left }] of other.passes) {
    all += left
    if (own.passes.has(pos)) shared += left
  }
  const reached = other.rate - shared
  return reached > EPSILON ? (other.rate - all) / reached : 1
}

/** あふれても止まらないとき：同じものが取り出す、先の枠の物（before）が残れば、own は出てこない。残らなければ、取り出せる数の余りだけ出てくる */
function spilledShare(own: MadeRecord, before: readonly MadeRecord[]): number {
  if (before.length === 0 || [...own.takers].some((t) => !before.some((b) => b.takers.has(t)))) return 1
  if (before.some((b) => [...b.passes].some(([pos, { left }]) => left > EPSILON && !own.passes.has(pos)))) return 0
  const shares = [...own.passes].map(([pos, { want, capacity }]) => {
    const ahead = before.reduce((sum, b) => sum + (b.passes.get(pos)?.want ?? 0), 0)
    return ahead > 0 ? Math.max(0, (capacity - ahead) / want) : 1
  })
  return Math.min(1, ...shares)
}

/** できた物ごとの、減らす割合 */
export function madeShares({ spills, items }: MadeGroup): Slowdowns {
  const records = [...items.values()]
  return new Map(
    [...items].map(([name, own], i) => [
      name,
      spills ? spilledShare(own, records.slice(0, i)) : Math.min(1, ...records.filter((o) => o !== own).map((o) => stalledShare(own, o))),
    ]),
  )
}
