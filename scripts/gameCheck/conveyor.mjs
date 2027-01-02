// チェーンコンベアのつながりと、組み立てた仕掛けを、ゲームと比べる（docs/create-verification.md「チェーンコンベアと仕掛けをゲームと比べる」）。Create 6.0 だけ。
//
//   node scripts/gameCheck/conveyor.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>
//
// - 書き出しのフォルダ：tests/verification/conveyorExport.test.ts が書き出したもの。
// - コンベア3台をスライムブロックでベアリングに載せ、90°・180°・270° 回して降ろし、つながる先をアプリで回したものと比べる。
// - 回っている間に、載せた歯車を通していた回転が止まるかと、元の位置が空になるかも見る。
// - 片側だけのつながりは、置いたあとに動力源を置き直して、相手が回るかを見る。
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/conveyor.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>')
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
/** 1.21 からは位置を int の配列で、それより前は {X, Y, Z} で書く */
const modern = Number(setup.minecraft.split('.')[1]) >= 21
const data = JSON.parse(readFileSync(join(resolve(dataArg), 'conveyor.json'), 'utf8'))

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
/** ゲームの時間で n tick 待つ。Modpack 全体では 1 秒に 20 tick 進まないことがある */
async function ticks(n) {
  const now = async () => Number(/The time is (\d+)/.exec((await ask(['time query gametime'])).join('\n'))[1])
  const end = (await now()) + n
  for (let left = n; left > 0; left = end - (await now())) await sleep(Math.max(50, left * 40))
}
const VALUE = /has the following block data: (.*)$/
/** 生データの1項目。なければ null */
const read = async (pos, path) => VALUE.exec((await ask([`data get block ${pos.join(' ')} ${path}`])).find((l) => VALUE.test(l)) ?? '')?.[1] ?? null
const speed = async (pos) => Number.parseFloat((await read(pos, 'Speed')) ?? '0')
const isBlock = async (pos, id) => (await ask([`execute if block ${pos.join(' ')} ${id} run say minecircuit-yes-`])).some((l) => l.includes('minecircuit-yes-'))
const vectors = (text) =>
  (modern
    ? [...(text ?? '').matchAll(/\[I;([^\]]*)\]/g)].map((m) => m[1].replaceAll(' ', ''))
    : [...(text ?? '').matchAll(/\{([^{}]*)\}/g)].map((m) => ['X', 'Y', 'Z'].map((k) => new RegExp(`${k}: ?(-?\\d+)`).exec(m[1])?.[1]).join())
  ).sort()

/** 右回りに turn 回まわした位置の、コンベア3台のつながり。命令の答えが混ざらないよう、1つずつ読む */
async function connectionsAt(at, turn) {
  const out = []
  for (const c of data.turns[turn]) out.push(vectors(await read(add(at, c.pos), 'Connections')))
  return out
}

const add = (a, b) => a.map((v, i) => v + b[i])
const motorAt = (pos, facing, rpm) => `setblock ${pos.join(' ')} create:creative_motor[facing=${facing}]{ScrollValue:${rpm}}`
const conveyorAt = (pos, to) => `setblock ${pos.join(' ')} create:chain_conveyor{Connections:[${to.map((v) => (modern ? `[I;${v.join()}]` : `{X:${v[0]},Y:${v[1]},Z:${v[2]}}`)).join()}]}`
/** ベアリングの回転数。1 tick に 0.3° × 回転数 だけ回る */
const RPM = 4
const TICKS_PER_TURN = 90 / (RPM * 0.3)
const arms = [1, 2, 3].map((q) => ({ q, at: [q * 40, Y, 8] }))
/** スライムブロックの置き場所（軸から）。コンベアと歯車の下に通す */
const SLIME = [[0, 2, 0], [1, 2, 0], [2, 2, 0], [3, 2, 0], [4, 2, 0], [3, 2, 1], [3, 2, 2], [-1, 2, 0], [-2, 2, 0], [-2, 2, 1], [-2, 2, 2], [-2, 2, 3], [-2, 3, 3]]
/** 載せる歯車。両隣の歯車は載せない */
const [DRIVEN, CARRIED, FOLLOWER] = [[5, 3, 0], [4, 3, 0], [4, 3, 1]]
const cog = (pos) => `setblock ${pos.join(' ')} create:cogwheel[axis=y]`

const results = []
const check = (what, game, app) => results.push({ what, game, app, same: JSON.stringify(game) === JSON.stringify(app) })

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  await ask(['gamerule doMobSpawning false', 'gamerule randomTickSpeed 0', ...arms.map(({ at }) => `forceload add ${at[0] - 16} -8 ${at[0] + 16} 24`), 'forceload add 0 60 31 75'])
  await ticks(100)
  for (const { at } of arms) {
    await ask([
      ...SLIME.map((p) => `setblock ${add(at, p).join(' ')} minecraft:slime_block`),
      ...data.conveyors.map((c) => conveyorAt(add(at, c.pos), c.to)),
      ...[DRIVEN, CARRIED, FOLLOWER].map((p) => cog(add(at, p))),
      motorAt(add(at, add(DRIVEN, [0, 1, 0])), 'down', 16),
      `setblock ${add(at, [0, 1, 0]).join(' ')} create:mechanical_bearing[facing=up]`,
    ])
  }
  await ticks(60)
  for (const { q, at } of arms) {
    check(`${q * 90}°：載せる前のつながり`, await connectionsAt(at, 0), data.turns[0].map((c) => c.connections))
    check(`${q * 90}°：組み立てる前、歯車の先は回る`, Math.abs(await speed(add(at, FOLLOWER))), 16)
    await ask([motorAt(at, 'up', RPM)])
    await ticks(TICKS_PER_TURN * q - 6)
    check(`${q * 90}°：回っている間、元の位置は空`, await isBlock(add(at, CARRIED), 'minecraft:air'), true)
    check(`${q * 90}°：回っている間、歯車の先は止まる`, await speed(add(at, FOLLOWER)), 0)
    await ask([`setblock ${at.join(' ')} minecraft:air`])
    await ticks(40)
    const found = []
    for (const t of [0, 1, 2, 3]) {
      let all = true
      for (const c of data.turns[t]) all &&= await isBlock(add(at, c.pos), 'create:chain_conveyor')
      if (all) found.push(t)
    }
    // ベアリングの正の回転は、上から見て左回り
    const turn = found[0]
    check(`${q * 90}°：降りた向き（右回りの数）`, found, [4 - q])
    if (turn === undefined) continue
    check(`${q * 90}°：降りたあとのつながり（右回り ${turn} 回）`, await connectionsAt(at, turn), data.turns[turn].map((c) => c.connections))
  }
  // 片側だけのつながり
  for (const [name, z, back, app] of [['両側', 64, true, data.mutual], ['片側だけ', 70, false, data.oneSided]]) {
    const [m, a, b] = [[8, Y, z], [8, Y + 1, z], [13, Y + 1, z]]
    await ask([motorAt(m, 'up', 16), conveyorAt(a, [[5, 0, 0]]), conveyorAt(b, back ? [[-5, 0, 0]] : [])])
    await ticks(40)
    check(`${name}：つながりが残る`, vectors(await read(a, 'Connections')).length > 0, app.linked)
    await ask([`setblock ${m.join(' ')} minecraft:air`])
    await ticks(20)
    await ask([motorAt(m, 'up', 16)])
    await ticks(40)
    check(`${name}：動力源を置き直すと、回す側は回る`, Math.abs(await speed(a)), 16)
    check(`${name}：動力源を置き直すと、相手も回る`, (await speed(b)) !== 0, app.linked)
  }
  const differ = results.filter((r) => !r.same)
  writeFileSync(resolve(reportArg), JSON.stringify(results, null, 1))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）：${results.length} 項目を比べた。違い ${differ.length} 個`)
  for (const r of differ) console.log(`- ${r.what}：ゲーム ${JSON.stringify(r.game)}、アプリ ${JSON.stringify(r.app)}`)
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
