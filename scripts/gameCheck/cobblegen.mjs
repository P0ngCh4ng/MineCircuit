// 溶岩が固まる所の試験台を、画面なしの Minecraft サーバーに全部置き、ブロックを計算と比べる（docs/cobblegen.md「ゲームと比べる」）。
//
//   node scripts/gameCheck/cobblegen.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json> [壊す回数]
//
// - 試験台のフォルダ：tests/verification/cobblegenRigs.test.ts が書き出したもの（.nbt と expected.json）。
// - 置いて落ち着いたあとの全部のマスを比べる。割合の試験台は、固まったブロックを何度も壊して、できたブロックを数える。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, rigsArg, reportArg, roundsArg = '10'] = process.argv.slice(2)
if (!serverArg || !rigsArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/cobblegen.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json> [壊す回数]')
  process.exit(2)
}
const server = resolve(serverArg)
const rigsDir = resolve(rigsArg)
const WORLD = 'minecircuit-check'
/** 置いてから比べるまで。溶岩はオーバーワールドで 30 tick に 1 マス進む */
const SETTLE_MS = 60_000
/** 壊してから数えるまで */
const AGAIN_MS = 4_000
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const { rigs } = JSON.parse(readFileSync(join(rigsDir, 'expected.json'), 'utf8'))
const placed = rigs.flatMap((r) => Array.from({ length: r.copies }, () => r)).map((r, i) => ({ ...r, origin: [(i % 20) * 16 + 2, r.y, Math.floor(i / 20) * 16 + 2] }))
const at = (r, pos) => pos.map((v, k) => v + r.origin[k]).join(' ')
const run = (r, cmd) => `execute in ${r.dimension} run ${cmd}`

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
const pack = join(server, WORLD, 'datapacks', 'rigs')
mkdirSync(join(pack, 'data', 'rigs', 'structures'), { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 9, description: 'MineCircuit' } }))
for (const r of rigs) copyFileSync(join(rigsDir, `${r.id}.nbt`), join(pack, 'data', 'rigs', 'structures', `${r.id}.nbt`))
writeFileSync(
  join(server, 'server.properties'),
  [`level-name=${WORLD}`, 'level-type=flat', 'generator-settings={"layers":[],"biome":"minecraft:the_void"}', 'generate-structures=false', 'spawn-monsters=false', 'online-mode=false', 'server-ip=127.0.0.1', `server-port=${process.env.GAME_PORT ?? 25565}`, 'max-tick-time=-1', 'view-distance=2', 'simulation-distance=2'].join('\n') + '\n',
)

const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
const waiters = new Set()
createInterface({ input: child.stdout }).on('line', (line) => {
  log.push(line)
  for (const w of waiters) if (w.test(line)) w.done()
})
const exited = new Promise((r) => child.on('exit', (code) => r(code)))
const killer = setTimeout(() => child.kill('SIGKILL'), 900_000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function waitLine(test) {
  const w = { test }
  const line = new Promise((r) => (w.done = r))
  waiters.add(w)
  return Promise.race([line, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
}
let marks = 0
async function ask(commands) {
  const from = log.length
  const mark = `minecircuit-mark-${++marks}-`
  const done = waitLine((l) => l.includes(mark))
  for (const c of [...commands, `say ${mark}`]) child.stdin.write(c + '\n')
  await done
  return log.slice(from)
}
/** マスごとに、候補のうちどのブロックがあるかを聞く。どれでもなければ null */
async function blocksAt(asks) {
  const lines = await ask(asks.flatMap(({ r, pos, ids }, i) => ids.map((id, k) => `execute in ${r.dimension} if block ${at(r, pos)} ${id} run say minecircuit-at-${i}-${k}-`)))
  const found = asks.map(() => null)
  for (const l of lines) {
    const m = /minecircuit-at-(\d+)-(\d+)-/.exec(l)
    if (m) found[Number(m[1])] = asks[Number(m[1])].ids[Number(m[2])]
  }
  return found
}
const known = ['minecraft:air', 'minecraft:water', 'minecraft:lava', 'minecraft:obsidian', ...new Set(rigs.flatMap((r) => [...r.cells, ...r.again].flatMap((c) => c.results.map((o) => o.id))))]

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  await ask(['gamerule randomTickSpeed 0', 'gamerule doMobSpawning false', 'gamerule doFireTick false'])
  await ask(placed.map((r) => run(r, `forceload add ${r.origin[0]} ${r.origin[2]}`)))
  await sleep(5000)
  // ネザーとエンドは地形があるので、置く所の周りを先に空にする
  await ask(placed.map((r) => run(r, `fill ${at(r, [-1, -2, -1])} ${at(r, r.size)} minecraft:air`)))
  await ask(placed.map((r) => run(r, `setblock ${at(r, [0, -2, 0])} minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:${r.id}",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:1b}`)))
  await ask(placed.map((r) => run(r, `setblock ${at(r, [1, -2, 0])} minecraft:redstone_block`)))
  await sleep(SETTLE_MS)
  const cells = placed.flatMap((r) => r.cells.map((c) => ({ r, pos: c.pos, ids: c.results.map((o) => o.id) })))
  const got = await blocksAt(cells)
  const wrong = cells.filter((_, i) => got[i] === null)
  const really = await blocksAt(wrong.map((c) => ({ ...c, ids: known })))
  const differ = wrong.map((c, i) => ({ rig: c.r.id, rules: c.r.rules, pos: c.pos, expected: c.ids, game: really[i] }))
  const again = placed.flatMap((r) => r.again.map((c) => ({ r, pos: c.pos, ids: [...new Set([...c.results.map((o) => o.id), ...known])], results: c.results })))
  const counts = {}
  for (let k = 0; k < Number(roundsArg); k++) {
    await ask(again.map((c) => run(c.r, `setblock ${at(c.r, c.pos)} minecraft:air`)))
    await sleep(AGAIN_MS)
    const now = await blocksAt(again)
    again.forEach((c, i) => {
      const t = ((counts[`${c.r.id} ${c.pos.join(',')}`] ??= { expected: c.results, total: 0, game: {} }))
      t.total++
      t.game[now[i]] = (t.game[now[i]] ?? 0) + 1
    })
  }
  // 割合は、偶然のばらつき（標準偏差の 4 倍）を超えたら違いとする
  for (const [rig, t] of Object.entries(counts)) {
    for (const id of new Set([...t.expected.map((o) => o.id), ...Object.keys(t.game)])) {
      const p = t.expected.find((o) => o.id === id)?.chance ?? 0
      const n = t.game[id] ?? 0
      if (Math.abs(n - t.total * p) > 4 * Math.sqrt(t.total * p * (1 - p))) differ.push({ rig, id, expected: p, game: n / t.total })
    }
  }
  writeFileSync(resolve(reportArg), JSON.stringify({ rigs: rigs.length, compared: cells.length, differ, counts }, null, 1))
  console.log(`試験台 ${rigs.length} 種類（置いた数 ${placed.length}）、比べたマス ${cells.length}、違い ${differ.length} 個（試験台 ${new Set(differ.map((d) => d.rig)).size} 種類）`)
  for (const d of differ.slice(0, 40)) console.log(JSON.stringify(d))
  console.log(JSON.stringify(counts))
  if (differ.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) child.stdin.write('stop\n')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
