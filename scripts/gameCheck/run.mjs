// 試験台（.nbt）を、画面なしの Minecraft サーバーに全部置き、ゲームが計算した値を読んで、アプリの期待値と比べる。
//
//   node scripts/gameCheck/run.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>
//
// - サーバーのフォルダ：setup.mjs が用意したもの。リポジトリの外に置く。
//   eula.txt は利用者が自分で同意して置く。このスクリプトは書かない。
// - 試験台のフォルダ：tests/verification/createTestRigsExport.test.ts が書き出したもの（.nbt と expected.json）。
//   中に kubejs/ があれば、サーバーに写してから起動する（Custom Machinery の機械の定義とレシピ）。config/ も同じ（電気の上限を変えた組）。
// - 用意から比較まで続けて行うのは check.mjs。
// - 環境変数 SETTLE_SECONDS で置いてから読むまでの秒数を変えられる。ゲームの中の秒数（20 tick で1秒）で数える。
//   GAME_PORT でサーバーのポートを変えられる。2つのサーバーを同時に動かすときに要る。
import { spawn } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { compareFlow, compareItems, compareLoaded, compareMotors, compareRig, compareWater, countsIn, itemsIn, lostStates, madeFluidsIn, parseBlockData, rawBlockData, rigGrid, skipReason } from './compare.mjs'
import { prepareCommands } from './prepare.mjs'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, rigsArg, reportArg] = process.argv.slice(2)
if (!serverArg || !rigsArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/run.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
const rigsDir = resolve(rigsArg)
const settleSeconds = Number(process.env.SETTLE_SECONDS ?? 10)
const WORLD = 'minecircuit-check'

if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
/** 1.21 からは、ストラクチャーのフォルダの名前と、物の生データの形が違う */
const modern = Number(setup.minecraft.split('.')[1]) >= 21
const all = JSON.parse(readFileSync(join(rigsDir, 'expected.json'), 'utf8'))
const known = new Set(setup.blocks)
const skipped = all.map((r) => ({ id: r.id, reason: skipReason(r, known) })).filter((r) => r.reason !== null)
const rigs = all.filter((r) => skipReason(r, known) === null)
// 物を落とす回が2つ以上ある試験台は、回ごとに別の場所へ置く。回転は1つ目だけで比べる。
// 入れ物のない試験台は、物の行き先を比べられないので落とさない
const placements = rigs.flatMap((r) => {
  const runs = r.itemRuns.filter((x) => x.containers.length > 0)
  return runs.length === 0 ? [{ rig: r, run: null, first: true }] : runs.map((run, k) => ({ rig: r, run, first: k === 0 }))
})
const rigOrigin = rigGrid(placements.map((p) => p.rig))
/** 1か所に落とす数と、落としたあとに中身を読む回数（1秒ごと） */
const DROPS = 3
const INVENTORIES = new Set(['minecraft:chest', 'minecraft:barrel'])
const POLLS = 12
/** チャンクローダーのまわりの、読み込みを調べるチャンク（ローダーが変える範囲） */
const LOADED = [-2, -1, 0, 1, 2].flatMap((dx) => [-2, -1, 0, 1, 2].map((dz) => [dx, dz]))
/** 物を流し続ける設計図（factoryRigs.ts）で、数え始めるまでに流す秒数と、数える秒数 */
const FLOW_WARM_SECONDS = Number(process.env.FLOW_WARM_SECONDS ?? 240)
const FLOW_SECONDS = Number(process.env.FLOW_SECONDS ?? 240)
/** 物を流す間に、物と燃料を足して途中の値を読む間隔（秒）。速い流れは短くする（1回に足すのは、チェスト1つ分の 1,728 個） */
const FLOW_STEP = Number(process.env.FLOW_STEP ?? 60)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = (540_000 + (rigs.some((r) => r.flow) ? (FLOW_WARM_SECONDS + FLOW_SECONDS) * 2000 : 0)) * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
/** 電気モーターが回っているかを数える tick 数 */
const MOTOR_TICKS = 400

// ワールドは毎回作り直す（前の回の結果を残さない）。何もない平らなワールドで、生き物も天気も動かさない
rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
const pack = join(server, WORLD, 'datapacks', 'rigs')
// 試験台だけのレシピ（createTestRigsExport.test.ts が書き出す）
const rigPacks = join(rigsDir, 'saves', 'check', 'datapacks')
if (existsSync(rigPacks)) cpSync(rigPacks, join(server, WORLD, 'datapacks'), { recursive: true })
const structures = join(pack, 'data', 'rigs', modern ? 'structure' : 'structures')
mkdirSync(structures, { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
for (const r of rigs) copyFileSync(join(rigsDir, `${r.id}.nbt`), join(structures, `${r.id}.nbt`))
// 試験台が使う機械の定義・レシピ・スクリプト（machineRigsExport.test.ts が書き出す）。前の回のものは残さない
const scripts = join(server, 'kubejs')
// 実物の Modpack を写したサーバー（minecircuit-server.json の ownFiles）では、Modpack 自身のスクリプトと設定をそのまま使う
if (setup.ownFiles && ['kubejs', 'config', 'defaultconfigs'].some((dir) => existsSync(join(rigsDir, dir)))) {
  console.error('試験台のフォルダに kubejs・config・defaultconfigs があります。実物の Modpack のファイルを書き換えるので、動かしません。')
  process.exit(2)
}
if (!setup.ownFiles) rmSync(scripts, { recursive: true, force: true })
if (existsSync(join(rigsDir, 'kubejs'))) cpSync(join(rigsDir, 'kubejs'), scripts, { recursive: true })
// 試験台が使う設定。Mod は、足りない項目を初期値で補う。終わったら消して、次の回を初期値に戻す
const configs = existsSync(join(rigsDir, 'config')) ? readdirSync(join(rigsDir, 'config')) : []
for (const name of configs) copyFileSync(join(rigsDir, 'config', name), join(server, 'config', name))
// ワールドの設定ファイルと、新しいワールドに写される設定ファイル（createTestRigsExport.test.ts の MINECIRCUIT_RIG_CONFIG）
const worldConfigs = join(rigsDir, 'saves', 'check', 'serverconfig')
if (existsSync(worldConfigs)) cpSync(worldConfigs, join(server, WORLD, 'serverconfig'), { recursive: true })
const defaults = existsSync(join(rigsDir, 'defaultconfigs')) ? readdirSync(join(rigsDir, 'defaultconfigs')) : []
mkdirSync(join(server, 'defaultconfigs'), { recursive: true })
for (const name of defaults) copyFileSync(join(rigsDir, 'defaultconfigs', name), join(server, 'defaultconfigs', name))
// 電気モーターは、回ったり止まったりを繰り返すことがある。毎 tick 回っているかを数える関数を、データパックに置く
const motors = placements.flatMap((p, i) => (p.first ? (p.rig.motors ?? []).map((m) => ({ ...m, i, at: m.pos.map((v, k) => v + rigOrigin(i)[k]).join(' ') })) : []))
if (motors.length > 0) {
  const functions = join(pack, 'data', 'rigs', modern ? 'function' : 'functions')
  const tags = join(pack, 'data', 'minecraft', 'tags', modern ? 'function' : 'functions')
  mkdirSync(functions, { recursive: true })
  mkdirSync(tags, { recursive: true })
  writeFileSync(join(tags, 'tick.json'), JSON.stringify({ values: ['rigs:tick'] }))
  writeFileSync(join(functions, 'tick.mcfunction'), 'execute if score left motors matches 1.. run function rigs:count\n')
  writeFileSync(
    join(functions, 'count.mcfunction'),
    [
      'scoreboard players remove left motors 1',
      ...motors.flatMap((m, n) => [
        `execute store result score speed motors run data get block ${m.at} Speed`,
        `execute unless score speed motors matches 0 run scoreboard players add n${n} motors 1`,
      ]),
    ].join('\n') + '\n',
  )
}
writeFileSync(
  join(server, 'server.properties'),
  [
    `level-name=${WORLD}`,
    'level-type=flat',
    'generator-settings={"layers":[],"biome":"minecraft:the_void"}',
    'generate-structures=false',
    'spawn-monsters=false',
    'spawn-animals=false',
    'spawn-npcs=false',
    'online-mode=false',
    'server-ip=127.0.0.1',
    `server-port=${process.env.GAME_PORT ?? 25565}`,
    'max-tick-time=-1',
    'view-distance=2',
    'simulation-distance=2',
  ].join('\n') + '\n',
)

const started = Date.now()
const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
const waiters = new Set()
createInterface({ input: child.stdout }).on('line', (line) => {
  log.push(line)
  for (const w of waiters) if (w.test(line)) w.done(line)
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
/** ここまでに送った命令がすべて終わるまで待つ */
let marks = 0
async function flush() {
  const mark = `minecircuit-mark-${++marks}`
  const p = waitLine((l) => l.includes(mark))
  send(`say ${mark}`)
  await p
}
/** ワールドが始まってから進んだ tick 数 */
async function gameTime() {
  const from = log.length
  send('time query gametime')
  await flush()
  const time = /The time is (\d+)/.exec(log.slice(from).join('\n'))?.[1]
  if (!time) throw new Error('ゲームの時刻を読めませんでした')
  return Number(time)
}
/** ゲームの中で seconds 秒たつまで待つ。試験台が多いとサーバーが何十秒も遅れるので、実際の時間では数えない */
async function settle(seconds) {
  const until = (await gameTime()) + seconds * 20
  while ((await gameTime()) < until) await sleep(500)
}
/**
 * 試験台を置くチャンクが全部動き始めるまで待つ。命令で置けても、チャンクが動いていなければモーターも回らず 0 RPM と読める。
 * 砂は、チャンクが動いているときだけ落ちるので、落ちたかで見分ける
 */
async function waitForChunks() {
  let sand = [
    ...new Set(
      placements.flatMap(({ rig: r }, i) => {
        const [x, y, z] = rigOrigin(i)
        return [0, r.size[0] - 1].flatMap((dx) => [0, r.size[2] - 1].map((dz) => `${x + dx} ${y - 5} ${z + dz}`))
      }),
    ),
  ]
  for (const pos of sand) send(`setblock ${pos} minecraft:sand`)
  while (sand.length > 0) {
    await sleep(1000)
    const from = log.length
    sand.forEach((pos, k) => send(`execute if block ${pos} minecraft:sand run say minecircuit-sand-${k}-`))
    await flush()
    const left = new Set(log.slice(from).flatMap((l) => /minecircuit-sand-(\d+)-/.exec(l)?.[1] ?? []))
    sand = sand.filter((_, k) => left.has(String(k)))
  }
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  const ready = Date.now()
  for (const rule of ['doMobSpawning false', 'doDaylightCycle false', 'doWeatherCycle false', 'randomTickSpeed 0']) send(`gamerule ${rule}`)
  placements.forEach(({ rig: r }, i) => {
    const [x, , z] = rigOrigin(i)
    send(`forceload add ${x - 1} ${z - 1} ${x + r.size[0]} ${z + r.size[2]}`)
  })
  await flush()
  const waitStarted = Date.now()
  await waitForChunks()
  console.log(`チャンクが動き始めるまで ${Math.round((Date.now() - waitStarted) / 1000)} 秒`)
  placements.forEach(({ rig: r }, i) => {
    const [x, y, z] = rigOrigin(i)
    // ストラクチャーブロックで読み込む。試験台の2段下に置き、すぐ横の赤石で動かす
    send(`setblock ${x} ${y - 2} ${z} minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:${r.id}",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:1b}`)
    send(`setblock ${x + 1} ${y - 2} ${z} minecraft:redstone_block`)
  })
  await flush()
  await settle(1)
  for (const [i, { rig: r }] of placements.entries()) for (const command of prepareCommands(r.id, rigOrigin(i), modern, setup.loader)) send(command)
  await flush()
  await settle(settleSeconds)
  // 置いただけでは動かない試験台の操作（ハンドルを回す・風車を組み立てる）。何番目の操作かをそろえて、全部の試験台で同時に行う
  for (let n = 0; rigs.some((r) => r.actions?.[n]); n++) {
    let wait = 0
    placements.forEach(({ rig: r }, i) => {
      const a = r.actions?.[n]
      if (!a) return
      send(`setblock ${a.pos.map((v, k) => v + rigOrigin(i)[k]).join(' ')} ${a.block}`)
      wait = Math.max(wait, a.wait)
    })
    await flush()
    await settle(wait)
  }

  const readRig = async (i) => {
    const r = placements[i].rig
    const o = rigOrigin(i)
    const from = log.length
    for (const b of [...r.blocks, ...(r.machine ? [r.machine] : []), ...(r.gone ?? [])]) {
      const at = b.pos.map((v, k) => v + o[k]).join(' ')
      send(`execute if block ${at} ${b.id} run data get block ${at}`)
      // 蒸気エンジンにつながった軸は、別のブロックに変わる
      if (b.id === 'create:shaft') send(`execute if block ${at} create:powered_shaft run data get block ${at}`)
    }
    // 確かめる状態が決まっている試験台（tests/verification/stateCoverage.test.ts）は、状態が変わっていないかも見る
    for (const [k, state] of (r.states ?? []).entries()) {
      const p = r.statePositions[k]
      send(`execute if block ${p.map((v, n) => v + o[n]).join(' ')} ${state} run say minecircuit-state-${i}-${k}-`)
    }
    // 水を送ったブロック（tests/fixtures/create/inertStateRigs.ts）
    const world = (p) => p.map((v, n) => v + o[n])
    if (r.water) {
      for (const p of r.water.tanks) send(`data get block ${world(p).join(' ')}`)
      if (r.water.waterlogged !== null) send(`execute if block ${world(r.water.pos).join(' ')} ${r.water.id}[waterlogged=true] run say minecircuit-water-${i}-`)
    }
    await flush()
    const lines = log.slice(from)
    const compared = compareRig(r, parseBlockData(lines, o))
    if (r.water) {
      const data = rawBlockData(lines)
      compared.compared += r.water.waterlogged === null ? 1 : 2
      compared.differ.push(...compareWater(r.water, lines.some((l) => l.includes(`minecircuit-water-${i}-`)), r.water.tanks.flatMap((p) => data.get(world(p).join()) ?? [])))
    }
    if (r.loader) {
      const chunk = [0, 2].map((k) => Math.floor((r.loader.pos[k] + o[k]) / 16))
      const start = log.length
      for (const [dx, dz] of LOADED) send(`forceload query ${(chunk[0] + dx) * 16} ${(chunk[1] + dz) * 16}`)
      await flush()
      compared.compared++
      compared.differ.push(...compareLoaded(r.loader, chunk, log.slice(start)))
    }
    const held = new Set((r.states ?? []).flatMap((_, k) => (lines.some((l) => l.includes(`minecircuit-state-${i}-${k}-`)) ? [k] : [])))
    return { ...compared, states: r.states ?? [], lost: lostStates(r.states ?? [], held) }
  }
  const firsts = placements.flatMap((p, i) => (p.first ? [i] : []))
  const measured = new Map()
  for (const i of firsts) measured.set(i, await readRig(i))
  // 数が多いと、終わりの方に置いた試験台は動き始めるのが遅れる。違ったものだけ、待ってから読み直す（合わせて4回まで）
  for (let n = 0; n < 3; n++) {
    const late = firsts.filter((i) => measured.get(i).differ.length + measured.get(i).lost.length > 0)
    if (late.length === 0) break
    await sleep(5000)
    for (const i of late) measured.set(i, await readRig(i))
  }
  const results = firsts.map((i) => measured.get(i))

  // 電気モーターが、数えた間ずっと回っていたか・回ったり止まったりしたか・止まったままだったか
  if (motors.length > 0) {
    send('scoreboard objectives add motors dummy')
    motors.forEach((_, n) => send(`scoreboard players set n${n} motors 0`))
    send(`scoreboard players set left motors ${MOTOR_TICKS}`)
    await flush()
    await settle(MOTOR_TICKS / 20 + 1)
    const from = log.length
    motors.forEach((_, n) => send(`scoreboard players get n${n} motors`))
    await flush()
    const turned = new Map(log.slice(from).flatMap((l) => { const m = /n(\d+) has (\d+) \[motors\]/.exec(l); return m ? [[Number(m[1]), Number(m[2])]] : [] }))
    for (const i of firsts) {
      const own = motors.flatMap((m, n) => (m.i === i ? [{ ...m, turned: turned.get(n) ?? 0 }] : []))
      const r = measured.get(i)
      r.compared += own.length
      r.differ.push(...compareMotors(own, MOTOR_TICKS))
    }
  }

  // 入口のチェストをいっぱいにして流し続け、出口の入れ物に1分あたり何個届くかを比べる
  const flows = placements.flatMap(({ rig: r, first }, i) => (first && r.flow ? [{ i, id: r.id, ...r.flow }] : []))
  const flowReports = []
  if (flows.length > 0) {
    const world = (i, pos) => pos.map((v, k) => v + rigOrigin(i)[k])
    const refill = () => {
      for (const f of flows) {
        // 64 個重ならない物（バケツなど）は、64 個の命令が断られるので、16 個のまま残る
        for (const { pos, item } of f.inputs) for (let slot = 0; slot < 27; slot++) for (const n of [16, 64]) send(`item replace block ${world(f.i, pos).join(' ')} container.${slot} with ${item} ${n}`)
        for (const { pos, level } of f.burners) send(`data merge block ${world(f.i, pos).join(' ')} {fuelLevel:${level},burnTimeRemaining:10000}`)
      }
    }
    // 出口のチェストがいっぱいにならないように、読むたびに空にして足していく
    const totals = flows.map((f) => f.outputs.map(() => new Map()))
    const read = async () => {
      const time = await gameTime()
      const from = log.length
      for (const f of flows) for (const o of f.outputs) for (const cmd of ['get', 'merge']) send(`data ${cmd} block ${world(f.i, o.pos).join(' ')}${cmd === 'merge' ? ' {Items:[]}' : ''}`)
      await flush()
      const data = rawBlockData(log.slice(from))
      flows.forEach((f, n) =>
        f.outputs.forEach((o, k) => {
          for (const [item, count] of countsIn(data.get(world(f.i, o.pos).join()) ?? '')) totals[n][k].set(item, (totals[n][k].get(item) ?? 0) + count)
        }),
      )
      return { time, counts: totals.map((t) => t.map((m) => new Map(m))) }
    }
    const samples = []
    for (let t = 0; t < FLOW_WARM_SECONDS + FLOW_SECONDS; t += FLOW_STEP) {
      refill()
      samples.push(await read())
      await settle(FLOW_STEP)
    }
    samples.push(await read())
    const start = samples[Math.round(FLOW_WARM_SECONDS / FLOW_STEP)]
    const end = samples.at(-1)
    flows.forEach((f, n) => {
      const compared = f.outputs.map((o, k) => compareFlow(o, start.counts[n][k], end.counts[n][k], (end.time - start.time) / 1200))
      flowReports.push({
        id: f.id,
        rows: compared.flatMap((c) => c.rows),
        differ: compared.flatMap((c) => c.differ),
        samples: samples.map((s) => ({ time: s.time - samples[0].time, counts: s.counts[n].map((c) => Object.fromEntries(c)) })),
      })
    })
  }

  // 物を落とし、入れ物に届いたかを見る。途中の入れ物は空に戻ることがあるので、1秒ごとに読んで合わせる
  const at = (i, pos) => pos.map((v, k) => v + rigOrigin(i)[k]).join(' ')
  const drops = placements.flatMap(({ run }, i) => (run?.drops ?? []).map((d) => ({ ...d, i })))
  const seen = new Map()
  const readItems = async () => {
    const from = log.length
    for (const [i, { run }] of placements.entries()) {
      for (const pos of run ? [...run.drops.flatMap((d) => (d.through ? [d.pos, d.through] : [d.pos])), ...run.containers.map((c) => c.pos)] : []) send(`data get block ${at(i, pos)}`)
    }
    await flush()
    for (const [pos, tag] of rawBlockData(log.slice(from))) {
      if (!seen.has(pos)) seen.set(pos, new Set())
      for (const id of [...itemsIn(tag), ...madeFluidsIn(tag)]) seen.get(pos).add(id)
    }
    // デポは1種類の物しか持てない。2種類以上が届くはずのデポは、先に届いた物が後の物をふさがないように、読むたびに空にする
    for (const [i, { run }] of placements.entries()) {
      for (const c of run?.containers ?? []) {
        const at1 = at(i, c.pos)
        if (c.id !== 'create:depot' || c.items.length < 2 || run.drops.some((d) => d.pos.join() === c.pos.join())) continue
        if (seen.get(at1.replaceAll(' ', ','))?.size) send(`data remove block ${at1} HeldItem`)
      }
    }
  }
  const compareAll = () =>
    placements.flatMap(({ rig: r, run }, i) =>
      run ? [{ i, result: compareItems(r, run, (pos) => [...(seen.get(at(i, pos).replaceAll(' ', ',')) ?? [])]) }] : [],
    )
  // 落とした物の乗り方は毎回少し違い、まれに届かない。違った試験台だけ、もう2回まで落とし直す
  let active = drops
  for (let round = 0; round < 3; round++) {
    for (let n = 0; active.length > 0 && n < DROPS + POLLS; n++) {
      if (n < DROPS) {
        for (const d of active) {
          const [x, y, z] = d.pos.map((v, k) => v + rigOrigin(d.i)[k])
          const count = d.count ?? 1
          // 数を決めて落とす試験台は、1回だけ落とす。続けて落とすと、前の回の残りと混ざって別のレシピがそろう
          if (d.count && n > 0) continue
          if (INVENTORIES.has(d.id)) {
            // 落ちてきた物を拾わない入れ物には、中に直に入れる
            send(`item replace block ${x} ${y} ${z} container.${n} with ${d.item} ${count}`)
            continue
          }
          if (d.touch) {
            const [tx, ty, tz] = d.touch
            // デポとベルトは、落ちて触れた物だけを受け取る。ファンネルは口に触れた物を取り込むので、点に浮かせる
            const falls = d.id === 'create:depot' || d.id === 'create:belt'
            send(`summon minecraft:item ${x + tx} ${y + ty - (falls ? 0 : 0.125)} ${z + tz} {Item:{id:"${d.item}",${modern ? `count:${count}` : `Count:${count}b`}},NoGravity:${falls ? 0 : 1}b,Motion:[0.0,0.0,0.0]}`)
            continue
          }
          send(`summon minecraft:item ${x + 0.5} ${y + 1.2} ${z + 0.5} {Item:{id:"${d.item}",${modern ? `count:${count}` : `Count:${count}b`}},Motion:[0.0,0.0,0.0]}`)
        }
        await flush()
      }
      await sleep(500)
      await readItems()
      await sleep(500)
    }
    const compared = compareAll()
    const wrong = new Set(compared.flatMap((r) => (r.result.differ.length + r.result.partial.length > 0 ? [r.i] : [])))
    active = drops.filter((d) => wrong.has(d.i))
  }
  const items = compareAll().map((r) => r.result)
  const report = { startSeconds: (ready - started) / 1000, totalSeconds: (Date.now() - started) / 1000, rigs: results, items, flows: flowReports, skipped }
  writeFileSync(resolve(reportArg), JSON.stringify(report, null, 2))
  const blocks = results.reduce((n, r) => n + r.compared, 0)
  const diffs = results.flatMap((r) => r.differ.map((d) => `${r.id} ${d}`))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  console.log(`試験台 ${results.length} 個を比べた（値 ${blocks} 個）。違い ${diffs.length} 個。${report.totalSeconds.toFixed(0)} 秒`)
  for (const d of diffs) console.log(`- ${d}`)
  const lost = results.flatMap((r) => r.lost.map((s) => `${r.id} ${s}`))
  if (results.some((r) => r.states.length > 0)) console.log(`状態が変わったので、比べたことにならない試験台 ${lost.length} 個`)
  for (const s of lost) console.log(`- ${s}`)
  const itemDiffs = items.flatMap((r) => r.differ.map((d) => `${r.id} ${d}`))
  console.log(`物を落とした回 ${items.length} 回、入れ物 ${items.reduce((n, r) => n + r.compared, 0)} 個を比べた。違い ${itemDiffs.length} 個`)
  for (const d of itemDiffs) console.log(`- ${d}`)
  const partial = items.flatMap((r) => r.partial.map((d) => `${r.id} ${d}`))
  console.log(`計算が挙げた物の一部だけが届いた入れ物 ${partial.length} 個（確率で決まる物か、比べ方の都合。合ったとは数えない）`)
  for (const d of partial) console.log(`- ${d}`)
  for (const r of items) for (const d of r.notInserted) console.log(`- ${r.id} ${d}：物を入れられなかったので比べていない`)
  const flowDiffs = flowReports.flatMap((r) => r.differ.map((d) => `${r.id} ${d}`))
  if (flowReports.length > 0) {
    console.log(`物を流し続けた設計図 ${flowReports.length} 個、出口の物 ${flowReports.reduce((n, r) => n + r.rows.length, 0)} 種類を比べた。違い ${flowDiffs.length} 個`)
    for (const r of flowReports) for (const { pos, item, calc, game } of r.rows) console.log(`  ${r.id}（${pos.join(', ')}）${item}：ゲーム ${game.toFixed(1)}、計算 ${calc.toFixed(1)} 個/分`)
    for (const d of flowDiffs) console.log(`- ${d}`)
  }
  console.log(`比べていない試験台 ${skipped.length} 個`)
  for (const k of skipped) console.log(`- ${k.id}：${k.reason}`)
  if (diffs.length + itemDiffs.length + flowDiffs.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
  // 残すと、次に書き出すときに、計算がこのレシピを読む
  if (!setup.ownFiles) rmSync(scripts, { recursive: true, force: true })
  for (const name of configs) rmSync(join(server, 'config', name), { force: true })
  for (const name of defaults) rmSync(join(server, 'defaultconfigs', name), { force: true })
}
