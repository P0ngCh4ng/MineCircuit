// run.mjs の、サーバーを使わない部分。ログの読み取りと、期待値との比べ方。

/** 試験台の間を、一番大きい試験台よりこれだけ多く空ける。隣と回転や水や電線がつながらないようにする */
const GAP = 16

/** i 番目の試験台を置く位置を返す関数を作る。間隔は、一番大きい試験台からチャンク（16）の倍数で決める */
export function rigGrid(rigs) {
  const largest = Math.max(1, ...rigs.map((r) => Math.max(r.size[0], r.size[2])))
  const spacing = Math.ceil((largest + GAP) / 16) * 16
  const perRow = Math.max(1, Math.ceil(Math.sqrt(rigs.length)))
  return (i) => [(i % perRow) * spacing, 100, Math.floor(i / perRow) * spacing]
}

/**
 * 確かめる状態（'create:belt[facing=east,…]'）が、ゲームに置いたあとも残っているか。残っていないものを返す。
 * ゲームが状態を変えると、違う状態を比べたことになる。held は、その状態のブロックがあった状態の集まり
 */
export function lostStates(states, held) {
  return states.filter((s) => !held.has(s))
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
 * 計算が2種類以上の物を挙げた入れ物に、その一部だけが届いたときは、違いと分けて partial に出す
 * （確率で決まるできる物は、数個落としただけでは全部は出ない。合ったとも違うとも言えない）。
 * 落とした物がどこにも入らなかった回は、「届かない」と計算が合ったように見えるので、比べずに分けて出す
 */
export function compareItems(expected, run, itemsAt) {
  const result = { id: expected.id, compared: 0, differ: [], partial: [], notInserted: [] }
  const missed = run.drops.filter((d) => itemsAt(d.pos).length === 0)
  result.notInserted = missed.map((d) => `${d.item}（${d.pos.join(', ')}）`)
  if (missed.length === run.drops.length && run.containers.every((c) => itemsAt(c.pos).length === 0)) return result
  for (const c of run.containers) {
    const got = [...itemsAt(c.pos)].sort()
    result.compared++
    // すぐ先へ出す入れ物（passes）は、読んだときに空のことがある。余分な物だけを違いとする
    if (c.passes ? got.some((id) => !c.items.includes(id)) : got.join() !== c.items.join()) {
      const partial = got.length > 0 && got.every((id) => c.items.includes(id))
      result[partial ? 'partial' : 'differ'].push(`${c.id}（${c.pos.join(', ')}）：ゲームで届いた物は ${got.join('、') || 'なし'}、計算は ${c.items.join('、') || 'なし'}`)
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
  const missing = [...new Set(rig.palette ?? rig.blocks.map((b) => b.id))].filter((id) => !id.startsWith('minecraft:') && !known.has(id))
  if (missing.length > 0) return `サーバーにないブロック：${missing.join('、')}`
  if (rig.orderDependent) return '動力源どうしがぶつかり、置く順で結果が変わる'
  if (rig.intermittent) return '電気が足りないモーターが、回ったり止まったりを繰り返すので、1回の読み取りでは比べられない'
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
