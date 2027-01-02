// 全部を試せる1つの設計図のデータパックを、画面なしの Minecraft サーバー（1.18.2・1.20.1）で動かし、違った区画を出す。
// 人がゲームで打つのと同じ関数（/function minecircuit:start）を動かすので、渡す前の確かめになる
// （docs/create-verification.md「1つの設計図で全部を試す」）。
//
//   node scripts/gameCheck/plant.mjs <サーバーのフォルダ> <plantExport.test.ts が書き出したフォルダ> [人に渡すワールドのフォルダ]
//
// ワールドのフォルダ（plantWorld.mjs が作ったもの）を渡すと、その写しを開いて動かす。渡した物そのものは変えない。
// GAME_PORT でサーバーのポートを変えられる。eula.txt は利用者が自分で同意して置く。
import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, plantArg, worldArg] = process.argv.slice(2)
if (!serverArg || !plantArg) {
  console.error('使い方: node scripts/gameCheck/plant.mjs <サーバーのフォルダ> <書き出したフォルダ> [ワールドのフォルダ]')
  process.exit(2)
}
const server = resolve(serverArg)
const plant = resolve(plantArg)
const WORLD = 'minecircuit-check'
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 2_400_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const checks = JSON.parse(readFileSync(join(plant, 'plant.json'), 'utf8'))

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
if (worldArg) cpSync(resolve(worldArg), join(server, WORLD), { recursive: true })
// Mod がワールドに保存する値（Mekanism の原子炉の中身）は、開く前に置く
else if (existsSync(join(plant, 'world'))) cpSync(join(plant, 'world'), join(server, WORLD), { recursive: true })
const properties = [
  `level-name=${WORLD}`,
  'level-type=flat',
  'generator-settings={"layers":[],"biome":"minecraft:the_void"}',
  'generate-structures=false',
  'online-mode=false',
  'server-ip=127.0.0.1',
  `server-port=${process.env.GAME_PORT ?? 25565}`,
  'max-tick-time=-1',
]
writeFileSync(join(server, 'server.properties'), properties.join('\n') + '\n')

const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
const waiters = new Set()
createInterface({ input: child.stdout }).on('line', (line) => {
  log.push(line)
  for (const w of waiters) if (w.test(line)) w.done()
})
const exited = new Promise((r) => child.on('exit', r))
const killer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
const send = (cmd) => child.stdin.write(cmd + '\n')
function waitLine(test) {
  const w = { test }
  const seen = new Promise((r) => (w.done = r))
  waiters.add(w)
  return Promise.race([seen, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
}
let marks = 0
async function run(commands) {
  const from = log.length
  const mark = `minecircuit-mark-${++marks}-`
  const done = waitLine((l) => l.includes(mark))
  for (const c of commands) send(c)
  send(`say ${mark}`)
  await done
  return log.slice(from)
}
/** 点数を読む。まだない名前は入らない */
async function scores(names) {
  const lines = await run(names.map((n) => `scoreboard players get ${n} mc`))
  return new Map(lines.flatMap((l) => { const m = /: (\w+) has (-?\d+) \[mc\]/.exec(l); return m ? [[m[1], Number(m[2])]] : [] }))
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  // 人に渡す手順と同じく、ワールドを作ってからデータパックを入れて読み直す
  if (!worldArg) cpSync(join(plant, 'pack'), join(server, WORLD, 'datapacks', 'minecircuit'), { recursive: true })
  send('reload')
  // 読み直しが終わるまで、関数はない。1.18.2 は「commands」、1.20.1 は「command(s)」と出す
  while (!(await run(['function minecircuit:start'])).some((l) => /Executed \d+ command/.test(l))) await new Promise((r) => setTimeout(r, 2000))
  for (const l of log.filter((x) => /Failed to load function/.test(x))) throw new Error(l)
  while (!(await scores(['done'])).get('done')) await new Promise((r) => setTimeout(r, 5000))
  const got = await scores(['ok', 'ng', 'known', ...checks.flatMap((c) => ['r', 's', 'd', 'f'].map((k) => k + c.number))])
  console.log(`${setup.title}：合った区画 ${got.get('ok')} 個、違った区画 ${got.get('ng')} 個、分かっている違い ${got.get('known')} 個`)
  for (const c of checks) {
    if (got.get(`r${c.number}`) === 0) continue
    console.log(`- ${c.number} 番 ${c.id}：回転 ${got.get(`s${c.number}`)}、物 ${got.get(`d${c.number}`)}、個数 ${got.get(`f${c.number}`) ?? 0}`)
    const names = [
      ...(c.reasons ?? []),
      ...c.containers.flatMap((b, k) => [[`x${c.number}_${k}`, `${b.id}（${b.pos.join(', ')}）に計算にない物`], ...b.items.map((item, n) => [`i${c.number}_${k}_${n}`, `${b.id}（${b.pos.join(', ')}）に ${item}`])]),
      ...(c.flow?.outputs ?? []).flatMap((o, k) => [[`x${c.number}_${k}`, `出口（${o.pos.join(', ')}）に計算にない物`], ...Object.entries(o.rates).map(([item, rate], n) => [`t${c.number}_${k}_${n}`, `出口（${o.pos.join(', ')}）の ${item}、計算は1分 ${rate.toFixed(1)}`])]),
    ]
    const values = await scores(names.map(([n]) => n))
    // 生データを比べる区画（rigPack.ts）は、違ったものと、ゲームの値だけを出す
    if (c.reasons) {
      const wrong = names.filter(([n]) => values.get(n) === 1)
      const game = await scores(wrong.map(([n]) => `${n}v`))
      for (const [n, text] of wrong) console.log(`    ${text}：ゲーム ${game.get(`${n}v`) ?? '（数でない）'}`)
      continue
    }
    for (const [n, text] of names) console.log(`    ${text}：${values.get(n) ?? 'なし'}`)
  }
  if (got.get('ng') !== 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
