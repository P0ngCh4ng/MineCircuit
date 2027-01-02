// ブロックを置くときの規則を、ゲームと比べる（docs/create-verification.md「置き方をゲームと比べる」）。
//
//   node scripts/gameCheck/place.mjs <サーバーのフォルダ> <書き出しの .json> <報告の .json>
//
// - 書き出しの .json：tests/verification/placementExport.test.ts が書き出したもの。
//   Crafts & Additions の電線は wirePlacementExport.test.ts。
// - デプロイヤーに歯車・ベルトコネクター・電線のスプールを持たせて使わせ、置けたかと、置いた結果の状態を調べる。
// - 歯車は、隣のブロックを見てゲームが別の軸を選ぶことがある。そのときは、その軸で置けるかを、アプリの答えと比べる。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/place.mjs <サーバーのフォルダ> <書き出しの .json> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 900_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
/** デプロイヤーが1回以上使い終わるまで待つ時間（ゲームの中の秒数） */
const WAIT_SECONDS = 15
const WORLD = 'minecircuit-check'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const modern = Number(setup.minecraft.split('.')[1]) >= 21
const cases = JSON.parse(readFileSync(resolve(dataArg), 'utf8'))

const Y = -40
/** 隣の試し方との間 */
const GAP = 3
const WIDTH = 480

// 1つずつの場所を決める。左から並べ、いっぱいになったら次の行へ
let cursor = [0, 0]
let depth = 0
const origins = cases.map((c) => {
  const all = [...c.cells, c.deployer, ...c.expected].map((b) => b.pos)
  const min = [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k])))
  const max = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])))
  const w = max[0] - min[0] + 1 + GAP
  if (cursor[0] + w > WIDTH) {
    cursor = [0, cursor[1] + depth]
    depth = 0
  }
  const o = [cursor[0] - min[0], Y, cursor[1] - min[2]]
  cursor[0] += w
  depth = Math.max(depth, max[2] - min[2] + 1 + GAP)
  return o
})
const DEPTH = cursor[1] + depth
const at = (i, pos) => pos.map((v, k) => v + origins[i][k])
const text = (i, pos) => at(i, pos).join(' ')

/** デプロイヤーの手の物。ベルトコネクターには1本目のシャフト、電線のスプールには1つ目の接続を選んだ記録を付ける */
function held(c, i) {
  if (c.wireFrom) {
    const [x, y, z] = at(i, c.wireFrom)
    const tag = `{x:${x},y:${y},z:${z},node:0}`
    return modern ? `{Slot:0b,id:"${c.item}",count:1,components:{"minecraft:custom_data":${tag}}}` : `{Slot:0b,id:"${c.item}",Count:1b,tag:${tag}}`
  }
  if (!c.first) return modern ? `{Slot:0b,id:"${c.item}",count:1}` : `{Slot:0b,id:"${c.item}",Count:1b}`
  const [x, y, z] = at(i, c.first)
  return modern
    ? `{Slot:0b,id:"${c.item}",count:1,components:{"create:belt_first_shaft":[I;${x},${y},${z}]}}`
    : `{Slot:0b,id:"${c.item}",Count:1b,tag:{FirstPulley:{X:${x},Y:${y},Z:${z}}}}`
}

/** ベルトの区間の生データ（PL-BELT-NBT）。Controller はワールドの位置 */
function beltTag(c, i, belt) {
  const [x, y, z] = at(i, c.first)
  const pos = modern ? `[I;${x},${y},${z}]` : `{X:${x},Y:${y},Z:${z}}`
  return `{Controller:${pos},IsController:${belt.index === 0 ? 1 : 0}b,Length:${belt.length},Index:${belt.index},Casing:"NONE",Covered:0b}`
}

/** 1つの関数にまとめる試し方の数。関数の1行でも読めないと、その関数は全部動かない */
const PER_FUNCTION = 40
const parts = Math.ceil(cases.length / PER_FUNCTION)
rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
const pack = join(server, WORLD, 'datapacks', 'rigs')
const functions = join(pack, 'data', 'rigs', modern ? 'function' : 'functions')
mkdirSync(functions, { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
for (let n = 0; n < parts; n++) {
  const place = []
  const check = []
  cases.slice(n * PER_FUNCTION, (n + 1) * PER_FUNCTION).forEach((c, j) => {
    const i = n * PER_FUNCTION + j
    for (const b of c.cells) place.push(`setblock ${text(i, b.pos)} ${b.state}${b.rpm ? `{ScrollValue:${b.rpm}}` : ''}`)
    place.push(`setblock ${text(i, c.deployer.pos)} ${c.deployer.state}{Mode:"USE",Inventory:[${held(c, i)}]}`)
    // 置いたものが残っているか。支えが足りないと、すぐに壊れる
    for (const b of c.cells) place.push(`execute unless block ${text(i, b.pos)} ${b.state} run say minecircuit-lost-${i}-`)
    c.expected.forEach((e, m) => {
      check.push(`execute unless block ${text(i, e.pos)} ${e.state} run say minecircuit-miss-${i}-${m}-`)
      if (e.belt) check.push(`execute unless block ${text(i, e.pos)} create:belt${beltTag(c, i, e.belt)} run say minecircuit-tag-${i}-${m}-`)
    })
    // デプロイヤーが回っていなければ、使っていない
    check.push(`execute if block ${text(i, c.deployer.pos)} create:deployer{Speed:0.0f} run say minecircuit-dead-${i}-`)
    // 使い終わっていれば手は空。置けないときは持ったまま
    check.push(`execute if data block ${text(i, c.deployer.pos)} HeldItem{id:"${c.item}"} run say minecircuit-held-${i}-`)
    if (c.wireFrom) check.push(`execute if data block ${text(i, c.wireFrom)} nodes[0] run say minecircuit-wire-${i}-`)
    else if (c.first) check.push(`execute if block ${text(i, c.first)} create:belt run say minecircuit-belt-${i}-`)
    else for (const a of ['x', 'y', 'z']) check.push(`execute if block ${text(i, c.expected[0].pos)} ${c.item}[axis=${a}] run say minecircuit-axis-${i}-${a}-`)
  })
  writeFileSync(join(functions, `place${n}.mcfunction`), [...place, `say minecircuit-placed-${n}-`].join('\n'))
  writeFileSync(join(functions, `check${n}.mcfunction`), [...check, `say minecircuit-checked-${n}-`].join('\n'))
}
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
  return log.slice(from).join('\n')
}
const numbers = (out, name) => new Set([...out.matchAll(new RegExp(`minecircuit-${name}-(\\d+)-`, 'g'))].map((m) => Number(m[1])))
async function gameTime() {
  return Number(/The time is (\d+)/.exec(await ask(['time query gametime']))[1])
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  // 1回の命令で 256 チャンクまで
  const loads = []
  for (let x = 0; x < WIDTH; x += 240) for (let z = 0; z < DEPTH; z += 240) loads.push(`forceload add ${x} ${z} ${x + 239} ${Math.min(z + 239, DEPTH)}`)
  await ask(['gamerule randomTickSpeed 0', 'gamerule maxCommandChainLength 1000000', 'gamerule doMobSpawning false', 'gamerule doFireTick false', ...loads])
  // チャンクが動き始めるまで待つ。砂は、チャンクが動いているときだけ落ちる
  let sand = []
  for (let x = 8; x < WIDTH; x += 16) for (let z = 8; z < DEPTH; z += 16) sand.push(`${x} ${Y - 10} ${z}`)
  await ask(sand.map((p) => `setblock ${p} minecraft:sand`))
  while (sand.length > 0) {
    await sleep(1000)
    const left = numbers(await ask(sand.map((p, k) => `execute if block ${p} minecraft:sand run say minecircuit-sand-${k}-`)), 'sand')
    sand = sand.filter((_, k) => left.has(k))
  }
  const all = (name) => Array.from({ length: parts }, (_, n) => `function rigs:${name}${n}`)
  const placedOut = await ask(all('place'))
  if (numbers(placedOut, 'placed').size < parts) throw new Error('置く命令が動かなかった所があります')
  const until = (await gameTime()) + WAIT_SECONDS * 20
  while ((await gameTime()) < until) await sleep(500)
  const out = await ask(all('check'))
  if (numbers(out, 'checked').size < parts) throw new Error('調べる命令が動かなかった所があります')

  const lost = numbers(placedOut, 'lost')
  const [miss, tag, dead, heldBy, belt, wired] = ['miss', 'tag', 'dead', 'held', 'belt', 'wire'].map((n) => numbers(out, n))
  const axis = new Map([...out.matchAll(/minecircuit-axis-(\d+)-([xyz])-/g)].map((m) => [Number(m[1]), m[2]]))
  const ids = new Map(cases.map((c, i) => [c.id, i]))
  const results = cases.map((c, i) => {
    const actual = c.wireFrom ? (wired.has(i) ? '張れる' : '張れない') : c.first ? (belt.has(i) ? 'ベルト' : '置けない') : axis.has(i) ? `軸 ${axis.get(i)}` : '置けない'
    const r = { id: c.id, placed: c.placed, actual, held: heldBy.has(i) }
    if (lost.has(i) || dead.has(i)) return { ...r, result: 'skip', reason: lost.has(i) ? '置いた物が残らない' : 'デプロイヤーが回らない' }
    if (c.wireFrom) return { ...r, result: wired.has(i) === c.placed && heldBy.has(i) !== c.placed ? 'same' : 'differ' }
    // 大きい歯車が、クリックした面の先の小さい歯車と軸をそろえようとして、置けなくなったとき。
    // 同じ所に小さい歯車を置いた試し方が、どの軸になったかで分かる
    if (c.item === 'create:large_cogwheel' && c.placed && !axis.has(i) && heldBy.has(i)) {
      const twin = axis.get(ids.get(c.id.replace('cog large_cogwheel', 'cog cogwheel')))
      return { ...r, result: twin !== undefined && !c.allowedAxes.includes(twin) ? 'other' : 'differ' }
    }
    // ゲームが隣を見て別の軸で置いたとき。その軸で置けるとアプリも答えるかを見る
    if (axis.has(i) && miss.has(i) && !heldBy.has(i)) return { ...r, result: c.allowedAxes.includes(axis.get(i)) ? 'other' : 'differ' }
    return { ...r, result: miss.has(i) || tag.has(i) || heldBy.has(i) === (c.placed || c.consumed === true) ? 'differ' : 'same' }
  })
  writeFileSync(resolve(reportArg), JSON.stringify(results, null, 1))
  const count = (kind) => results.filter((r) => r.result === kind)
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  console.log(`置き方 ${results.length} 通り。同じ ${count('same').length}（置ける ${count('same').filter((r) => r.placed).length}）、ゲームが隣を見て軸を変え、その軸でアプリと同じ ${count('other').length}、違い ${count('differ').length}、比べられない ${count('skip').length}`)
  for (const r of count('differ').slice(0, 60)) console.log(`- ${r.id}：計算は${r.placed ? '置ける' : '置けない'}、ゲームは${r.actual}${r.held ? '（手に残る）' : ''}`)
  for (const r of count('skip')) console.log(`比べられない ${r.id}：${r.reason}`)
  if (count('differ').length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.filter((l) => !l.includes('minecircuit-')).slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
