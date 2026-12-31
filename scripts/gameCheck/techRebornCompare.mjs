// TechReborn のブロックの値を、期待値（tests/verification/techRebornExpected.ts）と比べる。techReborn.mjs が使う。

/** 値を数えた tick の数。techRebornBlocks.js の WINDOW と同じ */
export const WINDOW = 200

const numbers = (text) => text.split(',').map(Number)

/** ログの行から、ブロック（位置 → 値）を読む */
export function parseTechReborn(lines) {
  const devices = new Map()
  const cables = new Map()
  for (const line of lines) {
    const device = /\bDEV (-?\d+,-?\d+,-?\d+)\|(.*)$/.exec(line)
    if (device) {
      const v = device[2].trim().split('|')
      devices.set(
        device[1],
        v.length < 11
          ? { problem: device[2].trim() }
          : { capacity: Number(v[0]), input: numbers(v[1]), output: numbers(v[2]), shape: v[3] === 'true', heat: v[4] === '' ? null : Number(v[4]), recipe: v[5] || null, ticks: Number(v[6]), power: Number(v[7]), start: Number(v[8]), end: Number(v[9]), ran: Number(v[10]), faces: numbers(v[11]) },
      )
    }
    const items = /\bITEMS (-?\d+,-?\d+,-?\d+)\|(.*)$/.exec(line)
    if (items) devices.get(items[1]).items = items[2]
    const cable = /\bCABLES (-?\d+,-?\d+,-?\d+)\|([\d.]+)\|([\d.]+)/.exec(line)
    if (cable) cables.set(cable[1], { start: Number(cable[2]), end: Number(cable[3]) })
  }
  return { devices, cables }
}

/** 計算が無限とした値（null）は、ゲームでは整数の最大の値 */
/** スクリプトで足したレシピは、ゲームでは中身から作った名前（`techreborn:kjs_…`）、アプリでは `kubejs:script/…` になる。名前では区別できないので、時間と電気で比べる */
const sameRecipe = (game, calc) => game === calc || (/:kjs_/.test(game ?? '') && /^kubejs:script\//.test(calc ?? ''))
const same = (game, calc) => (calc === null ? game >= 2147483647 : game === calc)

/** 1 tick の量を比べるときの幅。測る間の始めと終わりの端数と、水車の乱数 */
const close = (game, calc, step) => Math.abs(game - calc) <= Math.max(calc * 0.03, step)

export function compareTechReborn(rigs, lines, world) {
  const game = parseTechReborn(lines)
  const differ = []
  let compared = 0
  let open = 0
  let blocks = 0
  rigs.forEach((r, i) => {
    let used = 0
    let change = 0
    let sunk = 0
    let largest = 0
    let readable = true
    let full = false
    // 測る前に空になった蓄電機がある
    const drained = r.devices.some((d) => d.kind === 'storage' && game.devices.get(world(i, d.pos).join(','))?.end === 0)
    for (const d of r.devices) {
      blocks++
      const name = `${r.id} ${d.id}（${d.pos.join(', ')}）`
      const g = game.devices.get(world(i, d.pos).join(','))
      if (!g || g.problem) {
        differ.push(`${name}：ゲームの値を読めない（${g?.problem ?? '行がない'}）`)
        readable = false
        continue
      }
      const check = (label, ok, a, b) => {
        compared++
        if (!ok) differ.push(`${name}：${label}は、ゲーム ${a}、計算 ${b}`)
      }
      // 持ち主のいない interdimensional_su は口がなく、creative の太陽光はいつも足りる。どちらも、ゲームの値は使われない
      if (['interdimensional_su', 'creative_solar_panel'].includes(d.id)) open++
      else {
        check('ためられる量', same(g.capacity, d.capacity), g.capacity, d.capacity)
        for (const [key, label] of [['input', '入力の上限'], ['output', '出力の上限']]) check(label, d[key].every((v, f) => same(key === 'output' && !g.faces[f] ? 0 : g[key][f], v)), g[key], d[key])
      }
      if (d.shape !== null) check('形', g.shape === d.shape, g.shape, d.shape)
      if (d.heat !== null) check('熱', g.heat === d.heat, g.heat, d.heat)
      if (d.process) {
        if (d.job?.uncertain) open++
        else if (d.process === 'recipe') {
          // 選ぶたびに変わるものは null
          if (d.job?.recipe !== null) check('レシピ', sameRecipe(g.recipe, d.job?.recipe ?? null), g.recipe, d.job?.recipe ?? null)
          if (d.job && g.recipe) {
            check('要る tick', g.ticks === d.job.ticks, g.ticks, d.job.ticks)
            check('1 tick の電気', g.power === d.job.power, g.power, d.job.power)
          }
        } else if (d.process === 'smelting' && d.job) check('要る tick', g.ticks === d.job.ticks, g.ticks, d.job.ticks)
        // 電気が足りないとき、どの機械が動くかは、受け取る順とそのときの乱数で変わる
        if (!d.job) check('動いたか', g.ran === 0, g.ran > 0, false)
        else if (['noSource', 'unreachable'].includes(d.supply)) {
          if (d.starved) check('動いたか', g.ran === 0, g.ran > 0, false)
          else open++
        } else if (d.supply === 'battery' && drained) open++ // 測る前に、蓄電機が空になった
        else if (['short', 'tight'].includes(d.supply) || r.runsOut) open++
        else check('動いた tick', close(g.ran, (WINDOW * d.job.ticks) / (d.job.ticks + 1), 3), g.ran, Math.round((WINDOW * d.job.ticks) / (d.job.ticks + 1)))
        used += g.ran * (d.job?.power ?? 0)
        largest = Math.max(largest, d.job?.power ?? 0)
      } else used += d.kind === 'machine' && g.start > d.use ? d.use * WINDOW : 0
      if (d.id === 'adjustable_su' && g.start !== undefined) sunk += Math.max(g.end - g.start, 0)
      if (d.kind === 'generator' && g.end >= g.capacity - 40) full = true
      change += g.end - g.start
    }
    if (!readable) return
    for (const pos of r.cables) {
      const c = game.cables.get(world(i, pos).join(','))
      if (c) change += c.end - c.start
    }
    const rate = (label, a, b, step) => {
      compared++
      if (!close(a, b, step)) differ.push(`${r.id}：${label}は、ゲーム ${Math.round(a * 100) / 100} E/t、計算 ${Math.round(b * 100) / 100} E/t`)
    }
    // 作った量 = ためた量の増え方 + 使った量
    // 測る間にいっぱいになった発電機は、作るのをやめている
    if (r.made === null || r.runsOut || full || r.devices.some((d) => d.id === 'interdimensional_su')) open++
    else rate('作った量', (change + used) / WINDOW, r.made, 0.3)
    if (r.sunk !== null) rate('届いた量', sunk / WINDOW, r.sunk, 0.3)
    // 計算の量は、いちばんよく配れたとき。届く順が悪いと、ゲームではそれより少ない（TR-FLOW-ORDER）
    if (r.used !== null && r.devices.some((d) => ['short', 'tight'].includes(d.supply))) rate('使った量', Math.max(used / WINDOW, r.used), r.used, (largest * 2 * r.devices.length) / WINDOW + 0.01)
    else if (r.used !== null) rate('使った量', used / WINDOW, r.used, (largest * 2 * r.devices.length) / WINDOW + 0.01)
  })
  return { blocks, compared, open, differ }
}
