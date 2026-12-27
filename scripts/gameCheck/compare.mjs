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

/** ネットワークの応力が容量を超えているか（ゲームが止める条件） */
function overloadedOf(tag) {
  const net = /Network: \{([^}]*)\}/.exec(tag)?.[1] ?? ''
  const value = (key) => Number(new RegExp(`(?:^|, )${key}: (-?[\\d.]+(?:E-?\\d+)?)f`).exec(net)?.[1] ?? 0)
  return value('Stress') > value('Capacity')
}

/** 試験台1つを比べる。expected.blocks は {pos, id, rpm, overloaded} */
export function compareRig(expected, measured) {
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
