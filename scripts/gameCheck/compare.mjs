// run.mjs の、サーバーを使わない部分。ログの読み取りと、期待値との比べ方。

const SPACING = 64
const PER_ROW = 8

/** i 番目の試験台を置く位置。隣の試験台と回転や水がつながらないように離す */
export function rigOrigin(i) {
  return [(i % PER_ROW) * SPACING, 100, Math.floor(i / PER_ROW) * SPACING]
}

/** `data get block` の出力から、試験台の中の位置 → ゲームの回転数を作る。ブロックが期待どおりの ID でなければ行が出ないので、入らない */
export function parseBlockData(lines, origin) {
  const out = new Map()
  for (const line of lines) {
    const m = /(-?\d+), (-?\d+), (-?\d+) has the following block data: (.*)$/.exec(line)
    if (!m) continue
    const pos = [m[1], m[2], m[3]].map((v, k) => Number(v) - origin[k])
    const tag = m[4]
    const speed = /(?:^\{|, )Speed: (-?[\d.]+(?:E-?\d+)?)f/.exec(tag)
    out.set(pos.join(), { speed: speed ? Number(speed[1]) : 0, overloaded: /(?:^\{|, )Network: \{/.test(tag) ? overloadedOf(tag) : false })
  }
  return out
}

/** `data get block` の出力から、ワールドの位置 'x,y,z' → 生データの文 を作る */
export function rawBlockData(lines) {
  const out = new Map()
  for (const line of lines) {
    const m = /(-?\d+), (-?\d+), (-?\d+) has the following block data: (.*)$/.exec(line)
    if (m) out.set(`${m[1]},${m[2]},${m[3]}`, m[4])
  }
  return out
}

/** 生データの中にある物の ID（個数が 1 以上のもの）。1.21 は count と書き、順も違う。ブロック自身の id は個数を持たないので入らない */
export function itemsIn(tag) {
  const ids = [...tag.matchAll(/id: "([^"]+)", (?:tag: \{.*?\}, )?[Cc]ount: (\d+)|[Cc]ount: (\d+)b?, (?:Slot: \d+b, )?id: "([^"]+)"/g)]
    .map((m) => ({ id: m[1] ?? m[4], count: Number(m[2] ?? m[3]) }))
    .filter((x) => x.count > 0 && x.id !== 'minecraft:air')
  return [...new Set(ids.map((x) => x.id))].sort()
}

/**
 * 物を落とした回を比べる。itemsAt(pos) は、その位置の入れ物に一度でも入った物。
 * 落とした物がどこにも入らなかった回は、「届かない」と計算が合ったように見えるので、比べずに分けて出す
 */
export function compareItems(expected, run, itemsAt) {
  const result = { id: expected.id, compared: 0, differ: [], notInserted: [] }
  const missed = run.drops.filter((d) => itemsAt(d.pos).length === 0)
  result.notInserted = missed.map((d) => `${d.item}（${d.pos.join(', ')}）`)
  if (missed.length === run.drops.length && run.containers.every((c) => itemsAt(c.pos).length === 0)) return result
  for (const c of run.containers) {
    const got = itemsAt(c.pos)
    result.compared++
    if (got.join() !== c.items.join()) {
      result.differ.push(`${c.id}（${c.pos.join(', ')}）：ゲームで届いた物は ${got.join('、') || 'なし'}、計算は ${c.items.join('、') || 'なし'}`)
    }
  }
  return result
}

/** ネットワークの応力が容量を超えているか（ゲームが止める条件） */
function overloadedOf(tag) {
  const net = /Network: \{([^}]*)\}/.exec(tag)?.[1] ?? ''
  const value = (key) => Number(new RegExp(`(?:^|, )${key}: (-?[\\d.]+(?:E-?\\d+)?)f`).exec(net)?.[1] ?? 0)
  return value('Stress') > value('Capacity')
}

/**
 * 人の操作が要るので、置いただけでは比べられない試験台。どちらも 0 RPM で「合った」と数えないように外す。
 * 操作（燃料・水・組み立て）をサーバーの命令で行えるようにしたら、ここから消す
 */
const NEEDS_ACTION = [
  [/^stress-6-|^power-[23]-/, 'ブレイズバーナーの燃料と、ボイラーの水が要る'],
  [/^power-5-/, '風車の組み立て（右クリック）が要る'],
]

/** 比べられない理由。比べられるなら null。known はサーバーに入れた Mod のブロックの ID */
export function skipReason(rig, known) {
  const missing = rig.palette.filter((id) => !id.startsWith('minecraft:') && !known.has(id))
  if (missing.length > 0) return `サーバーにないブロック：${missing.join('、')}`
  if (rig.orderDependent) return '動力源の向きがぶつかり、置く順で結果が変わる'
  return NEEDS_ACTION.find(([id]) => id.test(rig.id))?.[1] ?? null
}

/** 試験台1つを比べる。expected.blocks は {pos, id, rpm, overloaded}。breaks は、ゲームでブロックが壊れると計算が出したか */
export function compareRig(expected, measured) {
  if (expected.breaks) {
    // 壊れたあとの回転数は、どこから壊れたかで変わる。壊れたかだけを比べる
    const broken = expected.blocks.some((b) => !measured.has(b.pos.join()))
    const differ = broken ? [] : ['計算は「ゲームでブロックが壊れる」。ゲームでは壊れていない']
    return { id: expected.id, title: expected.title, compared: 1, differ }
  }
  const differ = []
  for (const b of expected.blocks) {
    const got = measured.get(b.pos.join())
    const at = `${b.id}（${b.pos.join(', ')}）`
    if (!got) differ.push(`${at}：ゲームでは残っていない。計算は ${b.rpm} RPM`)
    else if (Math.abs(got.speed - b.rpm) > 0.01) differ.push(`${at}：ゲーム ${got.speed} RPM、計算 ${b.rpm} RPM`)
    else if (got.overloaded !== b.overloaded) differ.push(`${at}：過負荷はゲーム ${got.overloaded}、計算 ${b.overloaded}`)
  }
  return { id: expected.id, title: expected.title, compared: expected.blocks.length, differ }
}
