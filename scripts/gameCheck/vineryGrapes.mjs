// ぶどうの鉢（vinery:grapevine_pot）を、画面なしのサーバーで、Carpet の疑似プレイヤーと豚に触らせて調べる（VN-GRAPE。docs/vinery.md「ゲームと比べる」）。
//
//   node scripts/gameCheck/vineryGrapes.mjs <サーバーのフォルダ>
//
// サーバーの mods/ に、Vinery と Carpet（fabric-carpet-1.18.2-1.4.69+v220331.jar）が要る。足すのは、確認用のワールドだけ。
import { spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const server = resolve(process.argv[2] ?? '.')
const WORLD = 'minecircuit-grapes'
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
writeFileSync(
  join(server, 'server.properties'),
  [`level-name=${WORLD}`, 'level-type=flat', 'generator-settings={"layers":[],"biome":"minecraft:the_void"}', 'generate-structures=false', 'spawn-monsters=false', 'online-mode=false', 'server-ip=127.0.0.1', `server-port=${process.env.GAME_PORT ?? 25565}`, 'max-tick-time=-1', 'gamemode=survival'].join('\n') + '\n',
)
const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
createInterface({ input: child.stdout }).on('line', (l) => log.push(l))
const exited = new Promise((r) => child.on('exit', r))
const killer = setTimeout(() => child.kill('SIGKILL'), 600_000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const send = async (cmd, ms = 250) => {
  const from = log.length
  child.stdin.write(cmd + '\n')
  await sleep(ms)
  return log.slice(from).join('\n')
}
const BOT = 'GrapeBot'
/** 鉢の位置。床は下の石 */
const P = [0, 100, 0]
const at = P.join(' ')
/** 鉢の状態。stage と storage を 1 つずつ調べる */
async function pot() {
  const out = await send([...Array(7).keys()].flatMap((s) => [...Array(10).keys()].map((n) => `execute if block ${at} vinery:grapevine_pot[stage=${s},storage=${n}] run say POT stage=${s} storage=${n}`)).join('\n'), 400)
  return /POT (stage=\d storage=\d)/.exec(out)?.[1] ?? '？'
}
const count = async (item) => Number(/Found (\d+) matching/.exec(await send(`clear ${BOT} ${item} 0`))?.[1] ?? 0)
/** 鉢の横に立ち、鉢の上の面を見て右クリックする */
const use = async (item) => {
  await send(`item replace entity ${BOT} weapon.mainhand with ${item} 64`)
  await send(`player ${BOT} use once`, 400)
}
/** 豚を 1 匹落として踏ませる。疑似プレイヤーの着地は、ブロックの処理に届かない */
const jump = async () => {
  await send('summon minecraft:pig 0.5 102.5 0.5', 1200)
  await send('tp @e[type=minecraft:pig] 0 -200 0', 300)
}
const set = (stage, storage, type = 'red') => send(`setblock ${at} vinery:grapevine_pot[stage=${stage},storage=${storage},type=${type}]`)

let code = 0
try {
  while (!log.some((l) => /Done \([\d.,]+s\)!/.test(l))) {
    if (child.exitCode !== null) throw new Error('サーバーが終わりました')
    await sleep(500)
  }
  for (const c of ['forceload add -16 -16 15 15', 'gamerule doDaylightCycle false', 'fill -3 99 -3 3 99 3 minecraft:stone', `player ${BOT} spawn at 0.5 100 2.2 facing 180 25 in minecraft:overworld`]) await send(c, 1500)
  await send(`gamemode survival ${BOT}`)
  await send(`tp ${BOT} 0.5 100 2.2 180 25`)
  console.log('空の鉢に、ぶどうを 1 個ずつ 10 回')
  await set(0, 0)
  for (let i = 1; i <= 10; i++) {
    await use('vinery:red_grape')
    console.log(`  ${i} 回目：${await pot()}、手に残った数 ${await count('vinery:red_grape')}`)
    await send(`clear ${BOT}`)
  }
  console.log('踏む。始めの状態 → 1 回ごと')
  for (const [stage, storage] of [[2, 3], [2, 5], [3, 6], [3, 7], [3, 9]]) {
    await set(stage, storage)
    const seen = [await pot()]
    for (let i = 0; i < 4; i++) {
      await jump()
      seen.push(await pot())
    }
    console.log(`  ${seen.join(' → ')}`)
  }
  console.log('瓶で取る')
  for (let stage = 3; stage <= 6; stage++) {
    for (const storage of stage === 6 ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [6, 9]) {
      for (const type of ['red', 'white']) {
        await send(`clear ${BOT}`)
        await set(stage, storage, type)
        await use('vinery:wine_bottle')
        console.log(`  stage=${stage} storage=${storage} ${type} → ${await pot()}、果汁 ${await count(`vinery:${type}_grapejuice_wine_bottle`)} 本`)
      }
    }
  }
} catch (e) {
  console.error(String(e), log.slice(-20).join('\n'))
  code = 1
} finally {
  if (child.exitCode === null) child.stdin.write('stop\n')
  await serverEnd(child, exited)
  clearTimeout(killer)
  process.exitCode = code
}
