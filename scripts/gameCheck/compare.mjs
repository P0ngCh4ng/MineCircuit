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
 * ゲームが状態を変えると、違う状態を比べたことになる。held は、状態が残っていた場所の番号（states の何番目か）の集まり。
 * 同じ状態を何か所かに置く試験台があるので、名前ではなく番号で見る
 */
export function lostStates(states, held) {
  return states.filter((_, k) => !held.has(k))
}

/**
 * 水を送ったブロックを比べる。water は {pos, id, waterlogged, tanks, filled}。
 * waterlogged は、計算で水浸しになるか（水浸しにできないブロックは null）。filled は、tanks のどれかの中に水が入るか。
 * soaked はゲームで水浸しになったか、tags は tanks の生データの文（生データのないブロックは入らない）
 */
export function compareWater(water, soaked, tags) {
  const at = `${water.id}（${water.pos.join(', ')}）`
  const differ = []
  if (water.waterlogged !== null && soaked !== water.waterlogged) differ.push(`${at}：水浸しは、ゲーム ${soaked}、計算 ${water.waterlogged}`)
  const filled = tags.some((t) => t.includes('"minecraft:water"'))
  if (filled !== water.filled) differ.push(`${at}：中の水は、ゲーム ${filled ? 'あり' : 'なし'}、計算 ${water.filled ? 'あり' : 'なし'}`)
  return differ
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
    out.set(pos.join(), { speed: speed ? Number(speed[1]) : 0, ...networkOf(tag), ...(tag.includes('machineID: ') ? { recipe: machineRecipe(tag) } : {}) })
  }
  return out
}

/** Custom Machinery の機械が動かしているレシピの ID。動いていなければ null */
function machineRecipe(tag) {
  if (!/(?:^\{|, )status: "running"/.test(tag)) return null
  return /craftingManager: \{[^{}]*recipe: "([^"]+)"/.exec(tag)?.[1] ?? null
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

/** 生データの中の、key の並び（[ から対になる ] まで）。なければ空文字 */
function listOf(tag, key) {
  const start = tag.indexOf(`${key}: [`)
  if (start < 0) return ''
  let depth = 0
  for (let i = start + key.length + 2; i < tag.length; i++) {
    if (tag[i] === '[') depth++
    else if (tag[i] === ']' && --depth === 0) return tag.slice(start, i + 1)
  }
  return ''
}

/**
 * ベイスンの出口のタンクの液体（'液体 minecraft:lava'。薬は '液体 create:potion minecraft:awkward regular'）。
 * 物と同じ並びに入れて比べる。1.18.2 の Fabric は Variant に fluid と tag、1.20.1 の Forge は FluidName と Tag、1.21.1 は Fluid に id と components を書く
 */
export function madeFluidsIn(tag) {
  const tanks = listOf(tag, 'OutputTanks').split('TankContent: ').slice(1)
  const fluids = tanks.flatMap((t) => {
    const id = /(?:Variant: \{fluid|FluidName): "([^"]+)"/.exec(t)?.[1] ?? /[{ ]id: "([^"]+)"/.exec(t)?.[1]
    if (!id || id === 'minecraft:empty') return []
    const potion = /[Pp]otion: "([^"]+)"/.exec(t)?.[1]
    const bottle = /(?:Bottle|"create:potion_fluid_bottle_type"): "([^"]+)"/.exec(t)?.[1]
    return [['液体', id, potion, bottle?.toLowerCase()].filter(Boolean).join(' ')]
  })
  return [...new Set(fluids)].sort()
}

/** 生データの compound（`{…}`）を、一番内側でなく外側から順に、自分の項目（中の compound を除いた文字）と中の compound に分ける */
function compoundsOf(text) {
  const root = { own: '', children: [], key: '' }
  const stack = [root]
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const top = stack.at(-1)
    if (quote) {
      top.own += c
      if (c === '\\') top.own += text[++i] ?? ''
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") {
      quote = c
      top.own += c
    } else if (c === '{') {
      const child = { own: '', children: [], key: /(\w+): $/.exec(top.own)?.[1] ?? '' }
      top.children.push(child)
      stack.push(child)
    } else if (c === '}') {
      if (stack.length > 1) stack.pop()
    } else top.own += c
  }
  return root
}

/**
 * 生データの中にある物の ID（個数が 1 以上のもの）。1.21 は count と書き、順も違う。ブロック自身の id は個数を持たないので入らない。
 * 物の NBT の中（シュルカーボックスの中身など）の物は数えない
 */
export function itemsIn(tag) {
  const ids = new Set()
  const visit = (c) => {
    // ベイスンなどのフィルターに入れた物と、パッケージャーが隣の入れ物の中身を数えた写し（1.20.1 の形）は、中身ではない
    if (c.key === 'Filter' || c.key === 'LastSummary') return
    const id = /(?:^|, )id: "([^"]+)"/.exec(c.own)?.[1]
    const count = /(?:^|, )[Cc]ount: (\d+)/.exec(c.own)?.[1]
    if (id === undefined || count === undefined) return c.children.forEach(visit)
    if (Number(count) > 0 && id !== 'minecraft:air') ids.add(id)
  }
  // 同じ写しの、1.21.1 の形（並び）
  visit(compoundsOf(tag.replace(listOf(tag, 'LastSummary'), '')))
  return [...ids].sort()
}

/** 生データの中にある物の ID → 個数の合計。物の NBT の中の物は数えない */
export function countsIn(tag) {
  const counts = new Map()
  const visit = (c) => {
    if (c.key === 'Filter') return
    const id = /(?:^|, )id: "([^"]+)"/.exec(c.own)?.[1]
    const count = /(?:^|, )[Cc]ount: (\d+)/.exec(c.own)?.[1]
    if (id === undefined || count === undefined) return c.children.forEach(visit)
    if (Number(count) > 0 && id !== 'minecraft:air') counts.set(id, (counts.get(id) ?? 0) + Number(count))
  }
  visit(compoundsOf(tag))
  return counts
}

/** 1分あたりの個数で許す差（docs/verification.md「完了の基準」） */
const RATE_TOLERANCE = 0.05

/**
 * 物を流し続けた設計図の、出口の入れ物1つを比べる。output は {pos, rates: {物: 1分あたりの個数}}、before と after は countsIn の結果、minutes は間の時間。
 * none は、何も届かないことを確かめる入れ物。種類は、測り終えたときに入っている物で比べる。chance の物は確率で決まるので、個数のばらつき（標準偏差の3倍）も許す
 */
export function compareFlow(output, before, after, minutes) {
  const at = `(${output.pos.join(', ')})`
  const rows = []
  const differ = []
  for (const item of [...new Set([...Object.keys(output.rates), ...after.keys()])].sort()) {
    const calc = output.rates[item] ?? 0
    const made = (after.get(item) ?? 0) - (before.get(item) ?? 0)
    const game = made / minutes
    // 数えた間の端数（1回に届く山）の分も許す
    const slack = calc * RATE_TOLERANCE + (output.batch?.[item] ?? 1) / minutes + (output.chance?.includes(item) ? (3 * Math.sqrt(calc * minutes)) / minutes : 0)
    rows.push({ pos: output.pos, item, calc, game })
    if (!after.has(item)) differ.push(`${at} に ${item} が届かない。計算は ${calc.toFixed(1)} 個/分`)
    else if (!(item in output.rates)) differ.push(`${at} に、計算にない ${item} が届いた`)
    else if (Math.abs(game - calc) > slack) differ.push(`${at} の ${item}：ゲーム ${game.toFixed(1)} 個/分、計算 ${calc.toFixed(1)} 個/分`)
  }
  if (rows.length === 0 && !output.none) differ.push(`${at} に何も届かない。計算でも届かないので、設計図を直す`)
  return { rows, differ }
}

/**
 * 物を落とした回を比べる。itemsAt(pos) は、その位置の入れ物に一度でも入った物。
 * 計算が2種類以上の物を挙げた入れ物に、その一部だけが届いたときは、違いと分けて partial に出す
 * （確率で決まるできる物は、数個落としただけでは全部は出ない。合ったとも違うとも言えない）。
 * 落とした物がどこにも入らなかった回は、「届かない」と計算が合ったように見えるので、比べずに分けて出す
 */
export function compareItems(expected, run, itemsAt) {
  const result = { id: expected.id, compared: 0, differ: [], partial: [], notInserted: [] }
  // refused は、受け取らないブロックの前のファンネルに落とした物。ファンネルにも入らないのが正しい。through は、入口のすぐ先のホッパー
  const missed = run.drops.filter((d) => !d.refused && itemsAt(d.pos).length === 0 && (!d.through || itemsAt(d.through).length === 0))
  const arrived = run.containers.some((c) => itemsAt(c.pos).length > 0)
  // 入口が1つだけなら、先の入れ物に届いていれば、読む前に通り過ぎただけ
  if (!arrived || run.drops.length > 1) result.notInserted = missed.map((d) => `${d.item}（${d.pos.join(', ')}）`)
  if (!arrived && missed.length === run.drops.length) return result
  for (const c of run.containers) {
    // その場で処理する入れ物は、入れた物を除いて、できた物だけを比べる。入れた物が乗らなかった回は notInserted に出ている
    const inside = itemsAt(c.pos)
    if (c.dropped && inside.length === 0) continue
    const got = inside.filter((id) => !c.dropped?.includes(id)).sort()
    result.compared++
    // すぐ先へ出す入れ物（passes）は、読んだときに空のことがある。余分な物だけを違いとする
    if (c.passes ? got.some((id) => !c.items.includes(id)) : got.join() !== c.items.join()) {
      const partial = got.length > 0 && got.every((id) => c.items.includes(id))
      result[partial ? 'partial' : 'differ'].push(`${c.id}（${c.pos.join(', ')}）：ゲームで届いた物は ${got.join('、') || 'なし'}、計算は ${c.items.join('、') || 'なし'}`)
    }
  }
  return result
}

/** ネットワーク全体の応力と容量、応力が容量を超えているか（ゲームが止める条件）。ネットワークに入っていなければ応力と容量は null */
function networkOf(tag) {
  const net = /(?:^\{|, )Network: \{([^}]*)\}/.exec(tag)?.[1]
  if (net === undefined) return { overloaded: false, stress: null, capacity: null }
  const value = (key) => Number(new RegExp(`(?:^|, )${key}: (-?[\\d.]+(?:E-?\\d+)?)f`).exec(net)?.[1] ?? 0)
  const [stress, capacity] = [value('Stress'), value('Capacity')]
  return { overloaded: stress > capacity, stress, capacity }
}

/** 比べられない理由。比べられるなら null。known はサーバーに入れた Mod のブロックの ID */
export function skipReason(rig, known) {
  const missing = [...new Set(rig.palette ?? rig.blocks.map((b) => b.id))].filter((id) => !id.startsWith('minecraft:') && !known.has(id))
  if (missing.length > 0) return `サーバーにないブロック：${missing.join('、')}`
  if (rig.orderDependent) return '動力源どうしがぶつかり、置く順で結果が変わる'
  if (rig.intermittent) return '電気が足りないモーターが、回ったり止まったりを繰り返すので、1回の読み取りでは比べられない'
  return null
}

/** 応力の値が同じか。計算は小数2桁に丸めて出し、ゲームは float で持つ */
const near = (game, calc) => Math.abs(game - calc) <= 0.01 + Math.abs(calc) * 1e-6

/** 試験台1つを比べる。expected.blocks は {pos, id, rpm, overloaded, stress, capacity}、expected.machine は {pos, id, recipe}（ないこともある）。gone は、壊れて残らないと計算が出したブロックの {pos, id}（ないこともある）。breaks は、ゲームでブロックが壊れると計算が出したか */
export function compareRig(expected, measured) {
  if (expected.breaks) {
    // 壊れたあとの回転数は、どこから壊れたかで変わる。壊れたかだけを比べる
    const broken = expected.blocks.some((b) => !measured.has(b.pos.join()))
    const differ = broken ? [] : ['計算は「ゲームでブロックが壊れる」。ゲームでは壊れていない']
    return { id: expected.id, title: expected.title, compared: 1, differ }
  }
  const differ = []
  const networks = new Set()
  let compared = expected.blocks.length
  for (const b of expected.blocks) {
    const got = measured.get(b.pos.join())
    const at = `${b.id}（${b.pos.join(', ')}）`
    if (!got) differ.push(`${at}：ゲームでは残っていない。計算は ${b.rpm} RPM`)
    else if (Math.abs(got.speed - b.rpm) > 0.01) differ.push(`${at}：ゲーム ${got.speed} RPM、計算 ${b.rpm} RPM`)
    else if (got.overloaded !== b.overloaded) differ.push(`${at}：過負荷はゲーム ${got.overloaded}、計算 ${b.overloaded}`)
    // 応力と容量はネットワークで1つなので、同じ組は1回だけ数える
    if (!got || got.stress === null || b.stress === undefined) continue
    const pair = [got.stress, got.capacity, b.stress, b.capacity]
    if (networks.has(pair.join())) continue
    networks.add(pair.join())
    compared += 2
    if (!near(got.stress, b.stress)) differ.push(`${at}：応力はゲーム ${got.stress} SU、計算 ${b.stress} SU`)
    if (!near(got.capacity, b.capacity)) differ.push(`${at}：供給はゲーム ${got.capacity} SU、計算 ${b.capacity} SU`)
  }
  for (const { pos, id } of expected.gone ?? []) {
    compared++
    if (measured.has(pos.join())) differ.push(`${id}（${pos.join(', ')}）：計算は「壊れて残らない」。ゲームでは残っている`)
  }
  // Custom Machinery の機械は、動かしているレシピを比べる
  if (expected.machine) {
    const { pos, recipe } = expected.machine
    const got = measured.get(pos.join())
    compared++
    if (!got) differ.push(`機械（${pos.join(', ')}）がゲームでは残っていない`)
    else if (got.recipe !== recipe) differ.push(`機械（${pos.join(', ')}）のレシピは、ゲーム ${got.recipe ?? 'なし'}、計算 ${recipe ?? 'なし'}`)
  }
  return { id: expected.id, title: expected.title, compared, differ }
}

const MOTOR_TEXT = { on: '回り続ける', off: '止まったまま', cycle: '回ったり止まったり' }

/**
 * 試験台1つの電気モーターを、ticks のうち turned だけ回っていた数から比べる。違いの文の一覧を返す。
 * want が short のモーターは、電気を分け合って足りないもの。どれが先に受け取るかは決まっていないので、
 * 同じ group の中に、回り続けないものが1つはあることを見る
 */
export function compareMotors(motors, ticks) {
  const got = (m) => (m.turned === 0 ? 'off' : m.turned >= ticks ? 'on' : 'cycle')
  const at = (m) => `電気モーター（${m.pos.join(', ')}）`
  const differ = motors.flatMap((m) =>
    m.want === 'short' || got(m) === m.want ? [] : [`${at(m)}：ゲームは${MOTOR_TEXT[got(m)]}（${ticks} tick のうち ${m.turned}）、計算は${MOTOR_TEXT[m.want]}`],
  )
  const groups = new Map()
  for (const m of motors) if (m.want === 'short') groups.set(m.group, [...(groups.get(m.group) ?? []), m])
  for (const group of groups.values()) {
    if (group.every((m) => got(m) === 'on')) differ.push(`${group.map(at).join('・')}：ゲームは全部が回り続ける、計算は電気が足りない`)
  }
  return differ
}

/** チャンクローダーが読み込んだままにするチャンクを比べる。lines は forceload query の出力、chunk はローダーのチャンク */
export function compareLoaded(loader, [cx, cz], lines) {
  const loaded = lines.flatMap((l) => { const m = /Chunk at \[(-?\d+), (-?\d+)\] in \S+ is marked/.exec(l); return m ? [[Number(m[1]) - cx, Number(m[2]) - cz].join()] : [] })
  const wanted = [-2, -1, 0, 1, 2].flatMap((x) => [-2, -1, 0, 1, 2].flatMap((z) => (Math.max(Math.abs(x), Math.abs(z)) <= loader.radius ? [[x, z].join()] : [])))
  return loaded.sort().join(' ') === wanted.sort().join(' ') ? [] : [`チャンクローダー（${loader.pos.join(', ')}）：ゲームが読み込むチャンクは ${loaded.length} 個、計算は ${wanted.length} 個`]
}
