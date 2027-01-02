// 回転・反転したあとの生データの中の位置を、ゲームと比べる（docs/create-verification.md「回した生データをゲームと比べる」）。
//
//   node scripts/gameCheck/cannon.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>
//
// - 書き出しのフォルダ：tests/verification/cannonExport.test.ts が書き出したもの（版ごと）。
// - スキーマティキャノンで、同じ設計図を2通りに印刷する。
//   A：元の設計図を、ゲームに回転・反転させる。B：アプリで回転・反転した設計図を、そのまま印刷する。
// - 印刷したあとのブロック状態と、生データの中の位置を、A と B で比べる。ワールド座標の項目は、置いた所からの位置に直して比べる。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/cannon.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
const data = resolve(dataArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 900_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
const OWNER = 'minecircuit'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const modern = Number(setup.minecraft.split('.')[1]) >= 21
/** 1.18.2（Create 0.5.1）か。1.20.1 は、ファイルの形は 1.18.2 に近く、Create は 6.0 */
const old = Number(setup.minecraft.split('.')[1]) < 20
const cases = JSON.parse(readFileSync(join(data, 'cases.json'), 'utf8'))

/** ゲームと違うと分かっていて、そのままにするもの（0.5.1 だけ） */
const NOT_TURNED = '0.5.1 のゲームは直さない（6.0 では直す）。アプリは、写した形が正しくなるように直す'
const KNOWN = { 'create:mechanical_crafter': NOT_TURNED, 'create:display_link': NOT_TURNED }

const uploaded = join(server, 'schematics', 'uploaded', OWNER)
mkdirSync(uploaded, { recursive: true })
for (const f of ['source.nbt', ...cases.map((c) => c.file)]) copyFileSync(join(data, f), join(uploaded, f))

const Y = -50
const SPACING = 48
/** 印刷するもの。origin は、cases の座標の (0,0,0) が置かれる位置 */
const prints = cases.flatMap((c, k) => {
  const at = (n) => [(2 * k + n) * SPACING, Y, 8]
  const a = at(0)
  return [
    // ゲームは、置く基準のマスのまわりに回す。アプリが角を (0,0,0) に合わせるためにずらした分を足す
    { c, k, side: 'A', origin: a, anchor: a.map((v, i) => v + c.shift[i]), file: 'source.nbt', rotation: c.rotation, mirror: c.mirror },
    { c, k, side: 'B', origin: at(1), anchor: at(1), file: c.file, rotation: 'NONE', mirror: 'NONE' },
  ]
})
/** 6.0 の部品に書くときの、回転の名前 */
const ROTATION_NAMES = { NONE: 'none', CLOCKWISE_90: 'clockwise_90', CLOCKWISE_180: '180', COUNTERCLOCKWISE_90: 'counterclockwise_90' }
const at = (p, pos) => pos.map((v, i) => v + p.origin[i]).join(' ')
const cannon = (p) => `${p.origin[0]} ${Y} 0`

function schematic(p) {
  const [x, y, z] = p.anchor
  if (modern) {
    const c = `"create:schematic_file":"${p.file}","create:schematic_owner":"${OWNER}","create:schematic_deployed":true,"create:schematic_anchor":[I;${x},${y},${z}],"create:schematic_rotation":"${ROTATION_NAMES[p.rotation]}","create:schematic_mirror":"${p.mirror.toLowerCase()}","create:schematic_bounds":[I;${p.c.size.join()}]`
    return `{Slot:0,id:"create:schematic",count:1,components:{${c}}}`
  }
  return `{Slot:0,id:"create:schematic",Count:1b,tag:{File:"${p.file}",Owner:"${OWNER}",Deployed:1b,Anchor:{X:${x},Y:${y},Z:${z}},Rotation:"${p.rotation}",Mirror:"${p.mirror}"}}`
}

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
const pack = join(server, WORLD, 'datapacks', 'rigs')
const functions = join(pack, 'data', 'rigs', modern ? 'function' : 'functions')
mkdirSync(functions, { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
writeFileSync(
  join(functions, 'cannons.mcfunction'),
  prints
    .flatMap((p) => [
      `setblock ${p.origin[0] + 1} ${Y} 0 create:creative_crate`,
      `setblock ${cannon(p)} create:schematicannon{State:"RUNNING",Inventory:{Size:5,Items:[${schematic(p)}]}}`,
    ])
    .join('\n'),
)
prints.forEach((p, n) => {
  const lines = p.c.cells.map((b, i) => `execute unless block ${at(p, b.pos)} ${b.state} run say minecircuit-miss-${n}-${i}-`)
  writeFileSync(join(functions, `check${n}.mcfunction`), [...lines, `say minecircuit-checked-${n}-`].join('\n'))
})
writeFileSync(
  join(server, 'server.properties'),
  [
    `level-name=${WORLD}`,
    'level-type=flat',
    'generator-settings={"layers":[],"biome":"minecraft:the_void"}',
    'generate-structures=false',
    'spawn-monsters=false',
    'online-mode=false',
    'server-ip=127.0.0.1',
    `server-port=${process.env.GAME_PORT ?? 25565}`,
    'max-tick-time=-1',
    'view-distance=2',
    'simulation-distance=2',
  ].join('\n') + '\n',
)

const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
const waiters = new Set()
createInterface({ input: child.stdout }).on('line', (line) => {
  log.push(line)
  for (const w of waiters) if (w.test(line)) w.done()
})
const exited = new Promise((r) => child.on('exit', (code) => r(code)))
const killer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
const send = (cmd) => child.stdin.write(cmd + '\n')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** test に合う行が出るまで待つ。サーバーが先に終わったら失敗にする */
function waitLine(test) {
  const w = { test }
  const line = new Promise((r) => (w.done = r))
  waiters.add(w)
  return Promise.race([line, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
}
let marks = 0
/** 命令を送り、それが出した行を返す */
async function ask(commands) {
  const from = log.length
  const mark = `minecircuit-mark-${++marks}-`
  const done = waitLine((l) => l.includes(mark))
  for (const c of commands) send(c)
  send(`say ${mark}`)
  await done
  return log.slice(from)
}

/** ゲームの時間で n tick 待つ。Modpack 全体では 1 秒に 20 tick 進まないことがある */
async function ticks(n) {
  const now = async () => Number(/The time is (\d+)/.exec((await ask(['time query gametime'])).join('\n'))[1])
  const end = (await now()) + n
  do await sleep(500)
  while ((await now()) < end)
}

/** 生データの1項目を読む。なければ null */
const VALUE = /has the following block data: (.*)$/
async function read(p, w, f) {
  const line = (await ask([`data get block ${at(p, w.pos)} ${f.path}`])).find((l) => VALUE.test(l) || l.includes('Found no elements') || l.includes('is not a block entity'))
  const text = VALUE.exec(line ?? '')?.[1] ?? null
  if (text === null) return null
  // 並び順に意味のない集まりは、並べ直す
  if (f.path === 'Connections') return (text.match(/\[I;[^\]]*\]/g) ?? [text]).sort().join()
  if (!f.world) return text
  // ワールド座標は、置いた所からの位置に直す
  const pos = /X: (-?\d+)/.test(text) ? ['X', 'Y', 'Z'].map((k) => Number(new RegExp(`${k}: (-?\\d+)`).exec(text)[1])) : text.match(/-?\d+/g).map(Number)
  return pos.map((v, i) => v - p.origin[i]).join()
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  await ask([
    'gamerule randomTickSpeed 0',
    'gamerule maxCommandChainLength 1000000',
    'gamerule doMobSpawning false',
    ...prints.map((p) => `forceload add ${p.origin[0] - 1} -1 ${p.origin[0] + SPACING - 2} 40`),
  ])
  await ticks(100)
  await ask(['function rigs:cannons'])
  // 全部のキャノンが印刷し終わるまで待つ
  let left = prints.map((_, n) => n)
  while (left.length > 0) {
    await sleep(3000)
    const lines = await ask(left.map((n) => `execute if block ${cannon(prints[n])} create:schematicannon{Status:"finished"} run say minecircuit-done-${n}-`))
    const done = new Set(lines.flatMap((l) => /minecircuit-done-(\d+)-/.exec(l)?.[1] ?? []).map(Number))
    left = left.filter((n) => !done.has(n))
  }
  // 最後に打った物が着くまで待つ
  await ticks(100)
  const out = (await ask(prints.map((_, n) => `function rigs:check${n}`))).join('\n')
  const checked = new Set([...out.matchAll(/minecircuit-checked-(\d+)-/g)].map((m) => Number(m[1])))
  if (checked.size < prints.length) throw new Error('調べる命令が動かなかった所があります')
  // 印刷すると状態が変わるブロックがある（タンクの窓・蒸気エンジンの軸など）。どのプロパティが変わったかを調べ、A と B で比べる
  const missed = [...out.matchAll(/minecircuit-miss-(\d+)-(\d+)-/g)].map((m) => [Number(m[1]), Number(m[2])])
  const parts = missed.map(([n, i]) => {
    const [id, props] = prints[n].c.cells[i].state.replace(']', '').split('[')
    return [id, ...(props ? props.split(',').map((x) => `${id}[${x}]`) : [])]
  })
  const wrong = await ask(missed.flatMap(([n, i], j) => parts[j].map((s, q) => `execute unless block ${at(prints[n], prints[n].c.cells[i].pos)} ${s} run say minecircuit-part-${j}-${q}-`)))
  const changed = new Map(missed.map(([n, i]) => [`${n} ${i}`, []]))
  for (const [, j, q] of wrong.join('\n').matchAll(/minecircuit-part-(\d+)-(\d+)-/g)) changed.get(missed[Number(j)].join(' ')).push(parts[Number(j)][Number(q)])
  const states = []
  const alike = new Map()
  for (const key of new Set(missed.map(([n, i]) => `${n - (n % 2)} ${i}`))) {
    const [n, i] = key.split(' ').map(Number)
    const [a, b] = [n, n + 1].map((x) => (changed.get(`${x} ${i}`) ?? []).join('・'))
    const c = prints[n].c
    if (a === b) alike.set(a, (alike.get(a) ?? 0) + 1)
    else states.push({ rotation: c.rotation, mirror: c.mirror, pos: c.cells[i].pos, expected: c.cells[i].state, game: a, app: b })
  }
  const differ = []
  const known = []
  const values = []
  const absent = []
  let compared = 0
  for (const [k, c] of cases.entries()) {
    const [a, b] = prints.filter((p) => p.k === k)
    for (const w of c.watched) {
      for (const f of w.fields) {
        const [x, y] = [await read(a, w, f), await read(b, w, f)]
        const row = { rotation: c.rotation, mirror: c.mirror, id: w.id, pos: w.from, path: f.path, game: x, app: y }
        if (x === null && y === null) absent.push(row)
        else {
          values.push(row)
          compared++
          if (x !== y) (old && KNOWN[w.id] ? known : differ).push(row)
        }
      }
    }
  }
  writeFileSync(resolve(reportArg), JSON.stringify({ compared, states, alike: [...alike], differ, known, absent, values }, null, 1))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  console.log(`回し方 ${cases.length} 通り。生データの項目 ${compared} 個を比べた。違い ${differ.length} 個、分かっている違い ${known.length} 個。どちらにもない項目 ${absent.length} 個。ゲームと違う状態 ${states.length} 個`)
  for (const d of differ.slice(0, 40)) console.log(`- ${d.mirror}・${d.rotation} ${d.id} (${d.pos.join()}) ${d.path}：ゲーム ${d.game}、アプリ ${d.app}`)
  for (const s of states.slice(0, 40)) console.log(`- 状態 ${s.mirror}・${s.rotation} (${s.pos.join()})：計算は ${s.expected}。違う項目 ゲーム「${s.game}」アプリ「${s.app}」`)
  for (const [what, n] of alike) console.log(`印刷すると、A でも B でも変わる項目 ${n} 個：${what}`)
  if (differ.length + states.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.filter((l) => !l.includes('minecircuit-')).slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
