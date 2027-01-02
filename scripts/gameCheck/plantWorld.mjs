// 全部を試せる1つの設計図のデータパックを入れた、シングルプレイ用のワールドを作る。人に渡すときに使う
// （docs/create-verification.md「1つの設計図で全部を試す」）。
//
//   node scripts/gameCheck/plantWorld.mjs <サーバーのフォルダ> <plantExport.test.ts が書き出したフォルダ> <ワールドを書くフォルダ> "<ワールドの名前>"
//
// サーバーにワールドを作らせて止め、level.dat の名前・クリエイティブ・コマンドの許可だけを書き換える。
// 書いたあとに、もう一度サーバーで開き、データパックの関数があることを見る。
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { gunzipSync, gzipSync } from 'node:zlib'

const [serverArg, plantArg, outArg, title] = process.argv.slice(2)
if (!serverArg || !plantArg || !outArg || !title) {
  console.error('使い方: node scripts/gameCheck/plantWorld.mjs <サーバーのフォルダ> <書き出したフォルダ> <ワールドを書くフォルダ> "<ワールドの名前>"')
  process.exit(2)
}
const server = resolve(serverArg)
const out = resolve(outArg)
const WORLD = 'minecircuit-world'
if (existsSync(out)) {
  console.error(`${out} がもうあります。別の名前にしてください。`)
  process.exit(2)
}
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))

/** サーバーを起動し、命令を送って止める。返すのは出力の行 */
async function boot(commands = []) {
  // 人が落ちないよう、地面のある平らなワールドにする
  const properties = [`level-name=${WORLD}`, 'level-type=flat', 'generate-structures=false', 'gamemode=creative', 'online-mode=false', 'server-ip=127.0.0.1', `server-port=${process.env.GAME_PORT ?? 25565}`, 'max-tick-time=-1', 'view-distance=4']
  writeFileSync(join(server, 'server.properties'), properties.join('\n') + '\n')
  const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
  const killer = setTimeout(() => child.kill('SIGKILL'), 600_000)
  const log = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    log.push(line)
    if (/Done \([\d.,]+s\)!/.test(line)) for (const c of [...commands, 'stop']) child.stdin.write(c + '\n')
  })
  const code = await new Promise((r) => child.on('exit', r))
  clearTimeout(killer)
  if (code !== 0) throw new Error(`サーバーが終わりました（終了コード ${code}）\n${log.slice(-40).join('\n')}`)
  return log
}

const name = (text) => {
  const bytes = Buffer.from(text)
  const length = Buffer.alloc(2)
  length.writeUInt16BE(bytes.length)
  return Buffer.concat([length, bytes])
}
/** NBT の中で、型と名前が1か所だけにある項目の、値の始まり */
function valueAt(data, type, key) {
  const head = Buffer.concat([Buffer.from([type]), name(key)])
  const at = data.indexOf(head)
  if (at < 0 || data.indexOf(head, at + 1) >= 0) throw new Error(`level.dat の ${key} が1か所に決まりません`)
  return at + head.length
}

const world = join(server, WORLD)
rmSync(world, { recursive: true, force: true })
mkdirSync(join(world, 'datapacks'), { recursive: true })
cpSync(join(resolve(plantArg), 'pack'), join(world, 'datapacks', 'minecircuit'), { recursive: true })
// Mod がワールドに保存する値（Mekanism の原子炉の中身）は、開く前に置く
if (existsSync(join(resolve(plantArg), 'world'))) cpSync(join(resolve(plantArg), 'world'), world, { recursive: true })
await boot()

let level = gunzipSync(readFileSync(join(world, 'level.dat')))
level[valueAt(level, 1, 'allowCommands')] = 1
const at = valueAt(level, 8, 'LevelName')
level = Buffer.concat([level.subarray(0, at), name(title), level.subarray(at + 2 + level.readUInt16BE(at))])
writeFileSync(join(world, 'level.dat'), gzipSync(level))
for (const file of ['level.dat_old', 'session.lock', 'playerdata', 'stats', 'advancements']) rmSync(join(world, file), { recursive: true, force: true })
cpSync(world, out, { recursive: true })

// 開いても何も変えない関数（start は呼ばない）で、データパックが読まれることを見る
const log = await boot(['function minecircuit:go/1'])
rmSync(world, { recursive: true, force: true })
const bad = log.filter((l) => /Unknown function|Failed to load function/.test(l))
if (bad.length > 0 || !log.some((l) => /Executed \d+ command|No entity was found/.test(l))) throw new Error(`データパックの関数を読めません\n${bad.join('\n')}`)
console.log(`${setup.title}：${out} にワールドを書いた（名前「${title}」）`)
