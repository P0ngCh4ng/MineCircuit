// 試験台（.nbt）を、画面なしの Minecraft サーバーに全部置き、ゲームが計算した値を読んで、アプリの期待値と比べる。
//
//   node scripts/gameCheck/run.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>
//
// - サーバーのフォルダ：setup.mjs が用意したもの。リポジトリの外に置く。
//   eula.txt は利用者が自分で同意して置く。このスクリプトは書かない。
// - 試験台のフォルダ：tests/verification/createTestRigsExport.test.ts が書き出したもの（.nbt と expected.json）。
// - 用意から比較まで続けて行うのは check.mjs。
// - 環境変数 SETTLE_SECONDS で置いてから読むまでの秒数を変えられる。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { compareItems, compareRig, itemsIn, parseBlockData, rawBlockData, rigOrigin, skipReason } from './compare.mjs'

const [serverArg, rigsArg, reportArg] = process.argv.slice(2)
if (!serverArg || !rigsArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/run.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
const rigsDir = resolve(rigsArg)
const settleMs = Number(process.env.SETTLE_SECONDS ?? 10) * 1000
const TIMEOUT_MS = 300_000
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
/** 1か所に落とす数と、落としたあとに中身を読む回数（1秒ごと） */
const DROPS = 3
const POLLS = 12

// ワールドは毎回作り直す（前の回の結果を残さない）。何もない平らなワールドで、生き物も天気も動かさない
rmSync(join(server, WORLD), { recursive: true, force: true })
const pack = join(server, WORLD, 'datapacks', 'rigs')
const structures = join(pack, 'data', 'rigs', modern ? 'structure' : 'structures')
mkdirSync(structures, { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
for (const r of rigs) copyFileSync(join(rigsDir, `${r.id}.nbt`), join(structures, `${r.id}.nbt`))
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
    'max-tick-time=-1',
    'view-distance=2',
    'simulation-distance=2',
  ].join('\n') + '\n',
)

const started = Date.now()
const child = spawn(setup.java, ['-Xmx3G', ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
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

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  const ready = Date.now()
  for (const rule of ['doMobSpawning false', 'doDaylightCycle false', 'doWeatherCycle false', 'randomTickSpeed 0']) send(`gamerule ${rule}`)
  placements.forEach(({ rig: r }, i) => {
    const [x, , z] = rigOrigin(i)
    send(`forceload add ${x - 1} ${z - 1} ${x + r.size[0]} ${z + r.size[2]}`)
  })
  await flush()
  await sleep(1000)
  placements.forEach(({ rig: r }, i) => {
    const [x, y, z] = rigOrigin(i)
    // ストラクチャーブロックで読み込む。試験台の2段下に置き、すぐ横の赤石で動かす
    send(`setblock ${x} ${y - 2} ${z} minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:${r.id}",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:1b}`)
    send(`setblock ${x + 1} ${y - 2} ${z} minecraft:redstone_block`)
  })
  await flush()
  await sleep(settleMs)

  const results = []
  for (const [i, { rig: r, first }] of placements.entries()) {
    if (!first) continue
    const o = rigOrigin(i)
    const from = log.length
    for (const b of r.blocks) {
      const at = b.pos.map((v, k) => v + o[k]).join(' ')
      send(`execute if block ${at} ${b.id} run data get block ${at}`)
    }
    await flush()
    results.push(compareRig(r, parseBlockData(log.slice(from), o)))
  }

  // 物を落とし、入れ物に届いたかを見る。途中の入れ物は空に戻ることがあるので、1秒ごとに読んで合わせる
  const at = (i, pos) => pos.map((v, k) => v + rigOrigin(i)[k]).join(' ')
  const drops = placements.flatMap(({ run }, i) => (run?.drops ?? []).map((d) => ({ ...d, i })))
  const seen = new Map()
  const readItems = async () => {
    const from = log.length
    for (const [i, { run }] of placements.entries()) {
      for (const pos of run ? [...run.drops, ...run.containers].map((x) => x.pos) : []) send(`data get block ${at(i, pos)}`)
    }
    await flush()
    for (const [pos, tag] of rawBlockData(log.slice(from))) {
      if (!seen.has(pos)) seen.set(pos, new Set())
      for (const id of itemsIn(tag)) seen.get(pos).add(id)
    }
  }
  for (let n = 0; n < DROPS + POLLS; n++) {
    if (n < DROPS) {
      for (const d of drops) {
        const [x, y, z] = d.pos.map((v, k) => v + rigOrigin(d.i)[k])
        send(`summon minecraft:item ${x + 0.5} ${y + 1.2} ${z + 0.5} {Item:{id:"${d.item}",${modern ? 'count:1' : 'Count:1b'}},Motion:[0.0,0.0,0.0]}`)
      }
      await flush()
    }
    await sleep(500)
    await readItems()
    await sleep(500)
  }
  const items = placements.flatMap(({ rig: r, run }, i) =>
    run ? [compareItems(r, run, (pos) => [...(seen.get(at(i, pos).replaceAll(' ', ',')) ?? [])])] : [],
  )
  const report = { startSeconds: (ready - started) / 1000, totalSeconds: (Date.now() - started) / 1000, rigs: results, items, skipped }
  writeFileSync(resolve(reportArg), JSON.stringify(report, null, 2))
  const blocks = results.reduce((n, r) => n + r.compared, 0)
  const diffs = results.flatMap((r) => r.differ.map((d) => `${r.id} ${d}`))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  console.log(`試験台 ${results.length} 個を比べた（値 ${blocks} 個）。違い ${diffs.length} 個。${report.totalSeconds.toFixed(0)} 秒`)
  for (const d of diffs) console.log(`- ${d}`)
  const itemDiffs = items.flatMap((r) => r.differ.map((d) => `${r.id} ${d}`))
  console.log(`物を落とした回 ${items.length} 回、入れ物 ${items.reduce((n, r) => n + r.compared, 0)} 個を比べた。違い ${itemDiffs.length} 個`)
  for (const d of itemDiffs) console.log(`- ${d}`)
  for (const r of items) for (const d of r.notInserted) console.log(`- ${r.id} ${d}：物を入れられなかったので比べていない`)
  console.log(`比べていない試験台 ${skipped.length} 個`)
  for (const k of skipped) console.log(`- ${k.id}：${k.reason}`)
  if (diffs.length + itemDiffs.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await exited
  clearTimeout(killer)
}
