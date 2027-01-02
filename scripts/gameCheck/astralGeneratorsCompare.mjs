// Astral Generators の試験台の、ゲームの値と計算の期待値を比べる（astralGenerators.mjs が使う）。

/** `data get` が返す 1 つの値。数の後ろの b・s・L・f・d と、文字列の引用符を外す */
export function readValue(text) {
  const n = /^(-?\d+(?:\.\d+)?)[bsLfd]?$/.exec(text)
  return n ? Number(n[1]) : text.replace(/^"(.*)"$/, '$1')
}

/** その位置のブロックが block かどうかを入れる、保管場所での名前 */
export const blockKey = (block) => `is_${block.replace(/[^a-z0-9]/g, '_')}`

/** 比べるのに要る値の一覧。[時点, 位置, 項目] */
export function wanted(check) {
  if (check.terms && !check.block) return [check.from, check.to].filter((t) => t !== undefined).flatMap((t) => check.terms.map(({ pos, path }) => [t, pos, path]))
  if (check.track) return [check.from, check.to].flatMap((t) => check.cells.map(([pos, path]) => [t, pos, path]))
  if (check.block) return [[check.at, check.pos, blockKey(check.block)]]
  if (check.total) return [check.at ?? [check.from, check.to]].flat().flatMap((t) => check.total.map((pos) => [t, pos, check.list ?? 'Items']))
  if (check.onlyOne) return check.onlyOne.map((pos) => [check.at, pos, check.path])
  return (check.at === undefined ? [check.from, check.to] : [check.at]).map((t) => [t, check.pos, check.path])
}

/** 違いがあれば、その説明。なければ null。get(時点, 位置, 項目) は、なければ null を返す */
export function compareCheck(check, get, snapshots) {
  if (check.terms && !check.block) {
    // いくつかの値に係数を掛けて足したもの。文字列の数（Mekanism の電気）も読む。ない値は 0。from がなければ、その時点の値
    const sumAt = (t) => check.terms.reduce((n, { k, pos, path }) => n + k * Number(get(t, pos, path) ?? 0), 0)
    const change = sumAt(check.to) - (check.from === undefined ? 0 : sumAt(check.from))
    return Math.abs(change - check.change) <= (check.within ?? 1e-3) ? null : `${check.name}は、ゲーム ${Number(change.toFixed(4))}、計算 ${Number(check.change.toFixed(4))}（誤差 ${check.within ?? 0} まで）`
  }
  if (check.track) {
    const read = (t) => check.cells.map(([pos, path]) => get(t, pos, path) ?? 0)
    const [first, last] = [read(check.from), read(check.to)]
    const ticks = snapshots[check.to] - snapshots[check.from]
    const starts = check.track.flatMap((row, i) => (row.join() === first.join() ? [i] : []))
    const expected = starts.map((i) => check.track[i + ticks]).filter(Boolean)
    if (expected.length === 0) return `始めの値 ${first.join('・')} が、計算の並びにない`
    return expected.some((row) => row.join() === last.join()) ? null : `${ticks} tick あとは、ゲーム ${last.join('・')}、計算 ${expected[0].join('・')}`
  }
  if (check.block) return get(check.at, check.pos, blockKey(check.block)) === 1 ? null : `（${check.pos.join(', ')}）は、計算 ${check.block}。ゲームは別のブロック`
  if (check.total) {
    // たくさんの入れ物の中の、1 種類の物の合計
    const sumAt = (t) => {
      const stacks = check.total.flatMap((pos) => String(get(t, pos, check.list ?? 'Items') ?? '').match(/\{[^{}]*\}/g) ?? [])
      return stacks.filter((s) => s.includes(`id: "${check.item}"`)).reduce((n, s) => n + Number(/Count: (\d+)b/.exec(s)?.[1] ?? 0), 0)
    }
    const sum = check.at === undefined ? sumAt(check.to) - sumAt(check.from) : sumAt(check.at)
    return sum >= check.min && sum <= check.max ? null : `${check.item} の${check.at === undefined ? '増えた数' : '合計'}は、ゲーム ${sum}、計算 ${check.min}〜${check.max}`
  }
  if (check.onlyOne) {
    const values = check.onlyOne.map((pos) => get(check.at, pos, check.path))
    return values.filter((v) => v !== null && v !== 0).length === 1 ? null : `${check.path} が 0 でないのは 1 か所だけのはずが、ゲーム ${values.join('・')}`
  }
  const at = `（${check.pos.join(', ')}）の ${check.path}`
  if (check.at !== undefined) {
    const value = get(check.at, check.pos, check.path)
    return value === check.value ? null : `${at} は、ゲーム ${value}、計算 ${check.value}`
  }
  const [first, last] = [get(check.from, check.pos, check.path), get(check.to, check.pos, check.path)]
  if (typeof first !== 'number' || typeof last !== 'number') return `${at} が読めない（${first}・${last}）`
  return Math.abs(last - first - check.change) <= (check.within ?? 0) ? null : `${at} の変化は、ゲーム ${last - first}、計算 ${check.change}`
}
