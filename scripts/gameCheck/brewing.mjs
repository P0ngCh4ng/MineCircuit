// Mod が足した醸造の組み合わせを、ミキサーが使うかを見る（TP-BREWING-MODDED。docs/create-verification.md「Mod が足した醸造をゲームで見る」）。1.18.2 だけ。
//
//   node scripts/gameCheck/brewing.mjs <サーバーのフォルダ>
//
// - サーバーのフォルダ：setup.mjs が用意したものに、Naturalist と GeckoLib の jar を足したもの。
// - 熱したベイスンに奇妙なポーションの液体を入れ、材料を落とし、できた液体を読む。
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg] = process.argv.slice(2)
if (!serverArg) {
  console.error('使い方: node scripts/gameCheck/brewing.mjs <サーバーのフォルダ>')
  process.exit(2)
}
const server = resolve(serverArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 400_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
const Y = -50
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** test に合う行が出るまで待つ。サーバーが先に終わったら失敗にする */
function waitLine(test) {
  const w = { test }
  const line = new Promise((r) => (w.done = r))
  waiters.add(w)
  return Promise.race([line, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
}
let marks = 0
/** 命令をまとめて送り、それが出した行を返す */
async function ask(commands) {
  const from = log.length
  const mark = `minecircuit-mark-${++marks}-`
  const done = waitLine((l) => l.includes(mark))
  child.stdin.write([...commands, `say ${mark}`].join('\n') + '\n')
  await done
  return log.slice(from)
}

/** 材料と、できるはずの薬。null は、アプリもゲームも醸造しないもの */
const CASES = [
  { item: 'minecraft:sugar', potion: 'minecraft:swiftness', by: 'Minecraft の組み合わせ' },
  { item: 'naturalist:antler', potion: 'naturalist:forest_dasher', by: 'Naturalist が足した組み合わせ' },
  { item: 'naturalist:glow_goop', potion: 'naturalist:glowing', by: 'Naturalist が足した組み合わせ' },
  { item: 'minecraft:dirt', potion: null, by: 'どこにもない組み合わせ' },
]
const FLUID = 'TankContent:{Variant:{fluid:"create:potion",tag:{Potion:"minecraft:awkward",Bottle:"REGULAR"}},Amount:81000L}'
const at = (i, x, y) => `${8 + x} ${Y + y} ${4 + i * 5}`

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  await ask(['gamerule doMobSpawning false', 'forceload add 0 0 31 31'])
  await sleep(5000)
  await ask(
    CASES.flatMap((_, i) => [
      `setblock ${at(i, 0, 0)} create:blaze_burner[blaze=kindled]{fuelLevel:1,burnTimeRemaining:10000}`,
      `setblock ${at(i, 0, 1)} create:basin{InputTanks:[{${FLUID}},{TankContent:{}}]}`,
      `setblock ${at(i, 0, 3)} create:mechanical_mixer`,
      `setblock ${at(i, 1, 3)} create:cogwheel[axis=y]`,
      `setblock ${at(i, 1, 2)} create:creative_motor[facing=up]{ScrollValue:128}`,
    ]),
  )
  await sleep(2000)
  await ask(CASES.map(({ item }, i) => `summon minecraft:item ${8.5} ${Y + 1.8} ${4.5 + i * 5} {Item:{id:"${item}",Count:1b}}`))
  await sleep(15000)
  let wrong = 0
  for (const [i, { item, potion, by }] of CASES.entries()) {
    const text = (await ask([`data get block ${at(i, 0, 1)} OutputTanks`])).find((l) => l.includes('block data')) ?? ''
    const made = /Potion: "([^"]*)"/.exec(text)?.[1] ?? null
    if (made !== potion) wrong++
    console.log(`${made === potion ? '合った' : '違う'}：${item}（${by}）でできた薬は ${made ?? 'なし'}`)
  }
  if (wrong > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) child.stdin.write('stop\n')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
