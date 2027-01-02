// Astral Generators の試験台を、画面なしの Minecraft サーバーに全部置き、値を計算と比べる（docs/astral-generators.md「ゲームと比べる」）。
//
//   node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>
//
// - 試験台のフォルダ：tests/verification/astralGeneratorsRigs.test.ts が書き出したもの（.nbt と expected.json）。
// - 全部を同じ tick に置き、決まった tick に生データを /data でコマンドの保管場所に写す。サーバーの設定とスクリプトは変えない。
//   足すのは、確認用のワールドとデータパックだけ。expected.json に reload があれば、KubeJS のスクリプト（reloadBlocks.js）も足す。
//   置いた直後と、ワールドを開き直したあとで動きが違う Mod（GregTech）で、開き直したあとと同じにするため。
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { blockKey, compareCheck, readValue, wanted } from './astralGeneratorsCompare.mjs'
import { rigGrid } from './compare.mjs'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, rigsArg, reportArg] = process.argv.slice(2)
if (!serverArg || !rigsArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/astralGenerators.mjs <サーバーのフォルダ> <試験台のフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
const rigsDir = resolve(rigsArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 900_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
// Hephaestus の試験台（tests/verification/hephaestusRigs.test.ts）も同じ形。worldPaths は、ワールドの座標が入っている項目
// commands は、始める前に打つ命令。y は置く高さ
// worldData は、始める前にワールドの data に置くファイル（名前 → base64）。tags は足すアイテムのタグ（タグ → ID の並び）、biome はワールドのバイオーム
const { rigs, recipe, snapshots, worldPaths = [], commands = [], worldData = {}, tags = {}, biome = 'minecraft:the_void', y: height, reload = false } = JSON.parse(readFileSync(join(rigsDir, 'expected.json'), 'utf8'))
const grid = rigGrid(rigs)
const origin = (i) => (height === undefined ? grid(i) : [grid(i)[0], height, grid(i)[2]])
const world = (i, pos) => pos.map((v, k) => v + origin(i)[k])

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD), biome)
const pack = join(server, WORLD, 'datapacks', 'rigs')
const data = join(pack, 'data', 'rigs')
for (const dir of ['structures', 'functions', 'recipes']) mkdirSync(join(data, dir), { recursive: true })
writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 9, description: 'MineCircuit' } }))
mkdirSync(join(server, WORLD, 'data'), { recursive: true })
for (const [name, bytes] of Object.entries(worldData)) writeFileSync(join(server, WORLD, 'data', name), Buffer.from(bytes, 'base64'))
// 足すレシピは、1 つか、その並び
for (const r of [recipe ?? []].flat()) writeFileSync(join(data, 'recipes', `${r.id.split(':')[1]}.json`), JSON.stringify(r.json))
for (const [tag, values] of Object.entries(tags)) {
  const [ns, path] = tag.split(':')
  const file = join(pack, 'data', ns, 'tags', 'items', `${path}.json`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ values }))
}
for (const r of rigs) copyFileSync(join(rigsDir, `${r.id}.nbt`), join(data, 'structures', `${r.id}.nbt`))

const nodes = (links) => `[${links.map(([X, Y, Z]) => `{X:${X},Y:${Y},Z:${Z}}`).join(',')}]`
const place = rigs.flatMap((r, i) => {
  const [x, y, z] = origin(i)
  return [
    `setblock ${x} ${y - 2} ${z} minecraft:structure_block[mode=load]{mode:"LOAD",name:"rigs:${r.id}",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:${r.entities ? 0 : 1}b}`,
    `setblock ${x + 1} ${y - 2} ${z} minecraft:redstone_block`,
    ...(r.links ?? []).map((l) => `setblock ${world(i, l.pos).join(' ')} ${l.block}{connectedNodes:${nodes(l.links.map((p) => world(i, p)))}${l.sends === undefined ? '' : `,isSendEnergy:${l.sends ? 1 : 0}b`}}`),
  ]
})
if (reload) {
  mkdirSync(join(server, 'kubejs', 'server_scripts'), { recursive: true })
  copyFileSync(join(import.meta.dirname, 'reloadBlocks.js'), join(server, 'kubejs', 'server_scripts', 'minecircuit_reload.js'))
  place.push(...rigs.map((r, i) => `minecircuit_reload ${world(i, [0, 0, 0]).join(' ')} ${world(i, r.size.map((n) => n - 1)).join(' ')}`))
}
/** 写したブロックの、保管場所での名前 */
const cells = new Map()
const cell = (i, pos) => {
  const key = world(i, pos).join(' ')
  if (!cells.has(key)) cells.set(key, `c${cells.size}`)
  return cells.get(key)
}
const reads = rigs.flatMap((r, i) => r.checks.flatMap(wanted).map(([t, pos, path]) => `s${t}.${cell(i, pos)}.${path}`))
const paths = [...new Set(reads)]
const blocks = rigs.flatMap((r, i) => r.checks.filter((c) => c.block).map((c) => ({ t: c.at, line: `execute if block ${world(i, c.pos).join(' ')} ${c.block} run data modify storage rigs:out s${c.at}.${cell(i, c.pos)}.${blockKey(c.block)} set value 1` })))
const write = (name, lines) => writeFileSync(join(data, 'functions', `${name}.mcfunction`), lines.join('\n') + '\n')
// 置いたあとに置き直すブロック（隣の更新で変わった状態を、元に戻す）。data があれば、生データだけを変える
const after = (f) => rigs.flatMap((r, i) => (r.after ?? []).flatMap((b) => f(b, world(i, b.pos).join(' ')))).concat('# end')
const merge = (b, at) => (b.data ? [`data merge block ${at} ${b.data}`] : [])
write('after', after((b, at) => (b.data ? merge(b, at) : [`setblock ${at} ${b.block}`])))
// 隣へ送る途中の熱は生データにない。次の tick にもう一度入れて、途中の熱をそろえる
write('again', after(merge))
write('start', [...place, 'schedule function rigs:after 5t', 'schedule function rigs:again 6t', ...snapshots.map((t, k) => `schedule function rigs:snap${k} ${t}t`)])
snapshots.forEach((_, k) => write(`snap${k}`, [...[...cells].map(([pos, name]) => `data modify storage rigs:out s${k}.${name} set from block ${pos}`), ...blocks.filter((b) => b.t === k).map((b) => b.line), ...(k === snapshots.length - 1 ? ['setblock 0 90 0 minecraft:diamond_block'] : [])]))
writeFileSync(
  join(server, 'server.properties'),
  [
    `level-name=${WORLD}`,
    'level-type=flat',
    `generator-settings={"layers":[],"biome":"${biome}"}`,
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
  const broken = log.filter((l) => /Failed to load function rigs:/.test(l))
  if (broken.length > 0) throw new Error(`データパックを読めません：${broken.join(' ')}`)
  await ask(['gamerule randomTickSpeed 0', 'gamerule doMobSpawning false', 'gamerule maxCommandChainLength 1000000', 'forceload add 0 0 0 0', ...commands])
  await ask(rigs.map((r, i) => {
    const [x, , z] = origin(i)
    return `forceload add ${x - 1} ${z - 1} ${x + r.size[0]} ${z + r.size[2]}`
  }))
  // 最後に読み込ませたチャンクは、次を読み込ませるまで動き始めないことがある
  await ask([`forceload add ${origin(rigs.length)[0] + 64} ${origin(rigs.length)[2] + 64}`])
  // チャンクが動いているときだけ砂が落ちる。全部落ちるまで待つ
  let sand = rigs.flatMap((r, i) => [[0, 0], [r.size[0] - 1, r.size[2] - 1]].map(([dx, dz]) => world(i, [dx, -5, dz]).join(' ')))
  await ask(sand.map((p) => `setblock ${p} minecraft:sand`))
  while (sand.length > 0) {
    await sleep(1000)
    const lines = await ask(sand.map((p, k) => `execute if block ${p} minecraft:sand run say minecircuit-sand-${k}-`))
    const left = new Set(lines.flatMap((l) => /minecircuit-sand-(\d+)-/.exec(l)?.[1] ?? []))
    sand = sand.filter((_, k) => left.has(String(k)))
    await ask(sand.flatMap((p) => [`setblock ${p} minecraft:air`, `setblock ${p} minecraft:sand`]))
  }
  await sleep(3000)
  await ask(['function rigs:start'])
  for (;;) {
    await sleep(2000)
    if ((await ask(['execute if block 0 90 0 minecraft:diamond_block run say minecircuit-finished'])).some((l) => l.includes('minecircuit-finished'))) break
  }
  const lines = await ask(paths.flatMap((p, k) => [`say minecircuit-read-${k}-`, `data get storage rigs:out ${p}`]))
  const values = new Map()
  let now = null
  for (const l of lines) {
    const mark = /minecircuit-read-(\d+)-/.exec(l)
    if (mark) now = paths[Number(mark[1])]
    const found = /Storage rigs:out has the following contents: (.*)$/.exec(l)
    if (found && now) values.set(now, readValue(found[1].trim()))
  }
  const read = (i, t, pos, path) => {
    const v = values.get(`s${t}.${cell(i, pos)}.${path}`) ?? null
    const axis = worldPaths.includes(path.split('.')[0]) ? ['x', 'y', 'z'].indexOf(path.split('.').at(-1)) : -1
    return axis >= 0 && v !== null ? v - origin(i)[axis] : v
  }
  const differ = []
  rigs.forEach((r, i) => {
    for (const c of r.checks) {
      const why = compareCheck(c, (t, pos, path) => read(i, t, pos, path), snapshots)
      if (why) differ.push({ rig: r.id, rules: r.rules, why })
    }
  })
  const compared = rigs.reduce((n, r) => n + r.checks.length, 0)
  writeFileSync(resolve(reportArg), JSON.stringify({ rigs: rigs.length, compared, differ, read: values.size, asked: paths.length }, null, 1))
  console.log(`試験台 ${rigs.length} 個、比べた数 ${compared}。違い ${differ.length} 個（読めた値 ${values.size} / ${paths.length}）`)
  for (const d of differ.slice(0, 80)) console.log(`- ${d.rig}：${d.why}`)
  if (differ.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
