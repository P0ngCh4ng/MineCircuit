// AE2 の節の値を、期待値（tests/verification/ae2Expected.ts）と比べる。ae2.mjs が使う。

const EPSILON = 1e-6

/** ログの行から、節（位置|面|外側か → 値）とネットワーク（番号 → 値）を読む */
export function parseAe2(lines) {
  const nodes = new Map()
  const grids = new Map()
  for (const line of lines) {
    const node = /\bNODE (\S+?)\|(\w+)\|(true|false)\|(.*)$/.exec(line)
    if (node) {
      const [, pos, place, outer, rest] = node
      const values = rest.trim().split('|')
      nodes.set(
        `${pos}|${place}|${outer}`,
        values.length < 4 ? { problem: rest.trim() } : { network: Number(values[0]), used: Number(values[1]), active: values[2] === 'true', idle: Number(values[3]) },
      )
    }
    const grid = /\bGRID (\d+)\|([\d.]+)\|([\d.E-]+)\|([\d.E-]+)\|(\w+)/.exec(line)
    if (grid) grids.set(Number(grid[1]), { channels: Number(grid[2]), channelPower: Number(grid[3]), idle: Number(grid[4]), state: grid[5] })
  }
  return { nodes, grids }
}

export function compareAe2(rigs, lines, world) {
  const game = parseAe2(lines)
  const differ = []
  let compared = 0
  let open = 0
  let count = 0
  rigs.forEach((r, i) => {
    /** 計算のネットワークの番号 → ゲームの番号。1対1に対応するかを見る */
    const forward = new Map()
    const back = new Map()
    for (const n of r.nodes) {
      count++
      const name = `${r.id} ${n.id}${n.place && n.place !== 'cable' ? `[${n.place}${n.outer ? ' 外' : ''}]` : ''}（${n.pos.join(', ')}）`
      const g = game.nodes.get(`${world(i, n.pos).join(',')}|${n.place ?? 'block'}|${n.outer}`)
      if (!g || g.problem) {
        differ.push(`${name}：ゲームの節を読めない（${g?.problem ?? '行がない'}）`)
        continue
      }
      compared++
      if ((forward.has(n.network) && forward.get(n.network) !== g.network) || (back.has(g.network) && back.get(g.network) !== n.network)) differ.push(`${name}：つながるネットワークが違う`)
      else {
        forward.set(n.network, g.network)
        back.set(g.network, n.network)
      }
      for (const [key, label] of [['used', 'チャンネル'], ['active', '動くか'], ['idle', '待機の消費']]) {
        if (n[key] === null) {
          open++
          continue
        }
        compared++
        if (typeof n[key] === 'number' ? Math.abs(n[key] - g[key]) > EPSILON : n[key] !== g[key]) differ.push(`${name}：${label}は、ゲーム ${g[key]}、計算 ${n[key]}`)
      }
    }
    r.networks.forEach((net, k) => {
      const g = game.grids.get(forward.get(k))
      if (!g) return
      for (const [key, label] of [['channels', 'チャンネルの合計'], ['channelPower', 'チャンネルの消費']]) {
        compared++
        const [low, high] = net[key]
        if (g[key] < low - EPSILON || g[key] > high + EPSILON) differ.push(`${r.id} ネットワーク${k + 1}：${label}は、ゲーム ${g[key]}、計算 ${low === high ? low : `${low}〜${high}`}`)
      }
    })
  })
  return { nodes: count, compared, open, differ }
}
