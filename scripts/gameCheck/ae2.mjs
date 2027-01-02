// AE2 の試験台を、画面なしの Minecraft サーバーに全部置き、ネットワークの節1つずつの値を計算と比べる（docs/ae2.md「ゲームと比べる」）。
//
//   node scripts/gameCheck/ae2.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>
//
// - 試験台のフォルダ：tests/verification/ae2RigsExport.test.ts が書き出したもの（.nbt と expected.json。設定を変えた組は common.json も）。
// - 節の値は、KubeJS のスクリプト（ae2Nodes.js）がログに書き出す。1.18.2 と 1.20.1。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { compareAe2 } from './ae2Compare.mjs'
import { rigGrid } from './compare.mjs'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, rigsArg, reportArg] = process.argv.slice(2)
if (!serverArg || !rigsArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/ae2.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
const rigsDir = resolve(rigsArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 400_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
// 実物の Modpack を写したサーバー（ownFiles）では、Modpack 自身のスクリプトと設定をそのまま使い、読み出すスクリプトを1つ足すだけにする
if (setup.ownFiles && existsSync(join(rigsDir, 'common.json'))) {
  console.error('試験台のフォルダに common.json があります。実物の Modpack の設定を書き換えるので、動かしません。')
  process.exit(2)
}
const rigs = JSON.parse(readFileSync(join(rigsDir, 'expected.json'), 'utf8'))
const origin = rigGrid(rigs)
const world = (i, pos) => pos.map((v, k) => v + origin(i)[k])

const scripts = join(server, 'kubejs')
rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
if (!setup.ownFiles) rmSync(scripts, { recursive: true, force: true })
// 試験台が使う設定。なければ、AE2 が初期値で作り直す
const config = join(server, 'config', setup.minecraft === '1.20.1' ? 'ae2' : 'appliedenergistics2')
if (!setup.ownFiles) rmSync(config, { recursive: true, force: true })
if (existsSync(join(rigsDir, 'common.json'))) {
  mkdirSync(config, { recursive: true })
  copyFileSync(join(rigsDir, 'common.json'), join(config, 'common.json'))
}
const pack = join(server, WORLD, 'datapacks', 'rigs')
const structures = join(pack, 'data', 'rigs', 'structures')
mkdirSync(structures, { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: setup.minecraft === '1.20.1' ? 15 : 9, description: 'MineCircuit' } }))
for (const r of rigs) copyFileSync(join(rigsDir, `${r.id}.nbt`), join(structures, `${r.id}.nbt`))
mkdirSync(join(scripts, 'server_scripts'), { recursive: true })
const blocks = rigs.flatMap((r, i) => [...new Map(r.nodes.map((n) => [n.pos.join(), n.pos])).values()].map((p) => world(i, p)))
const script = readFileSync(fileURLToPath(new URL('./ae2Nodes.js', import.meta.url)), 'utf8')
const reader = join(scripts, 'server_scripts', 'minecircuit_ae2_nodes.js')
writeFileSync(reader, script.replace('MINECIRCUIT_BLOCKS.', `${JSON.stringify(blocks)}.`))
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
  for (const c of commands) send(c)
  send(`say ${mark}`)
  await done
  return log.slice(from)
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  await ask(['gamerule randomTickSpeed 0', 'gamerule doMobSpawning false'])
  await ask(rigs.map((r, i) => {
    const [x, , z] = origin(i)
    return `forceload add ${x - 1} ${z - 1} ${x + r.size[0]} ${z + r.size[2]}`
  }))
  // チャンクが動いているときだけ砂が落ちる。全部落ちるまで待つ
  let sand = rigs.flatMap((r, i) => [[0, 0], [r.size[0] - 1, r.size[2] - 1]].map(([dx, dz]) => world(i, [dx, -5, dz]).join(' ')))
  await ask(sand.map((p) => `setblock ${p} minecraft:sand`))
  while (sand.length > 0) {
    await sleep(1000)
    const lines = await ask(sand.map((p, k) => `execute if block ${p} minecraft:sand run say minecircuit-sand-${k}-`))
    const left = new Set(lines.flatMap((l) => /minecircuit-sand-(\d+)-/.exec(l)?.[1] ?? []))
    sand = sand.filter((_, k) => left.has(String(k)))
    // チャンクが動く前に置いた砂は、落ちないまま残ることがある。置き直す
    await ask(sand.flatMap((p) => [`setblock ${p} minecraft:air`, `setblock ${p} minecraft:sand`]))
  }
  await ask(rigs.flatMap((r, i) => {
    const [x, y, z] = origin(i)
    return [
      `setblock ${x} ${y - 2} ${z} minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:${r.id}",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:1b}`,
      `setblock ${x + 1} ${y - 2} ${z} minecraft:redstone_block`,
    ]
  }))
  // 1.20.1 の振動チャンバーは、ためた電力で止まらずに動くまで、20 秒ほどかかる
  await sleep(Number(process.env.SETTLE_SECONDS ?? (setup.minecraft === '1.20.1' ? 45 : 12)) * 1000)
  const finished = waitLine((l) => l.includes('AE2-DONE'))
  const from = log.length
  send('setblock 0 90 0 minecraft:diamond_block')
  await finished
  const lines = log.slice(from)
  if (process.env.AE2_LOG) writeFileSync(process.env.AE2_LOG, lines.join('\n'))
  const report = compareAe2(rigs, lines, world)
  writeFileSync(resolve(reportArg), JSON.stringify(report, null, 1))
  console.log(`試験台 ${rigs.length} 個、節 ${report.nodes} 個の値 ${report.compared} 個を比べた。違い ${report.differ.length} 個。置いた順で変わるので比べなかった値 ${report.open} 個`)
  for (const d of report.differ.slice(0, 80)) console.log(`- ${d}`)
  if (report.differ.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
  rmSync(reader, { force: true })
  if (!setup.ownFiles) for (const dir of [scripts, config]) rmSync(dir, { recursive: true, force: true })
}
