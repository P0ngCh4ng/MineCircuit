// ゲームの登録にあるブロックの一覧（ID・プロパティ・ブロックエンティティ・物や液体の口・当たり判定が覆う面）を書き出す（docs/verification.md「1. ブロックの一覧」）。
// jar の blockstates には、見た目に関わらないプロパティが出てこない。アドオンの一覧は、ゲームに聞いて作る。
//
//   node scripts/gameCheck/blockDump.mjs <サーバーのフォルダ> <出力のフォルダ> <名前の終わり> <namespace>...
//   例：node scripts/gameCheck/blockDump.mjs /opt/check/astral-k/server tests/verification/blocks/addons 1.18.2 copycats estrogen
//
// - <出力のフォルダ>/<namespace>-<名前の終わり>.json に書く。
// - ports（口のある面）と solid（当たり判定が覆う面）は、どの状態でも同じなら1つ、違えば状態の順に「,」で並べる。
//   状態の順は、プロパティを名前順に並べ、後ろのものから値を変えた組み合わせ（値も名前順）。水の有無（waterlogged）は false だけを書く。
// - slots は、Minecraft の入れ物の枠の数。0 なら、口（ports）があっても物は入らない。
// - サーバーには KubeJS が要る。サーバーの kubejs/ を消すので、実物の Modpack のサーバー（ownFiles）では動かさない。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, outArg, suffix, ...namespaces] = process.argv.slice(2)
if (!serverArg || !outArg || !suffix || namespaces.length === 0) {
  console.error('使い方: node scripts/gameCheck/blockDump.mjs <サーバーのフォルダ> <出力のフォルダ> <名前の終わり> <namespace>...')
  process.exit(2)
}
const server = resolve(serverArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 300_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
if (setup.ownFiles) {
  console.error('実物の Modpack のファイルを消すので、動かしません。')
  process.exit(2)
}

/** namespace → その Mod の jar の名前。blockstates のフォルダで見分ける */
function jarsOf() {
  const found = {}
  for (const jar of readdirSync(join(server, 'mods')).filter((f) => f.endsWith('.jar'))) {
    const names = Object.keys(unzipSync(readFileSync(join(server, 'mods', jar)), { filter: (f) => /^(?:fabric\.mod\.json|META-INF\/(?:neoforge\.)?mods\.toml)$/.test(f.name) }))
    if (names.length === 0) continue
    const text = strFromU8(Object.values(unzipSync(readFileSync(join(server, 'mods', jar)), { filter: (f) => f.name === names[0] }))[0])
    const id = names[0].endsWith('.json') ? /"id"\s*:\s*"([^"]+)"/.exec(text)?.[1] : /modId\s*=\s*"([^"]+)"/.exec(text)?.[1]
    if (id) found[id] = jar.replace(/^[A-Za-z0-9]{8}-/, '')
  }
  return found
}
const jars = jarsOf()

const clean = () => {
  rmSync(join(server, 'kubejs'), { recursive: true, force: true })
  rmSync(join(server, WORLD), { recursive: true, force: true })
}
clean()
mkdirSync(join(server, 'kubejs', 'server_scripts'), { recursive: true })
const script = readFileSync(fileURLToPath(new URL('./blockDump.js', import.meta.url)), 'utf8')
writeFileSync(join(server, 'kubejs', 'server_scripts', 'block_dump.js'), script.replaceAll('MINECIRCUIT_NAMESPACES.', `${JSON.stringify(namespaces)}.`))
writeVoidWorld(join(server, WORLD))
writeFileSync(
  join(server, 'server.properties'),
  [
    `level-name=${WORLD}`,
    'level-type=flat',
    'generator-settings={"layers":[],"biome":"minecraft:the_void"}',
    'generate-structures=false',
    'online-mode=false',
    'server-ip=127.0.0.1',
    `server-port=${Number(process.env.GAME_PORT ?? 25565)}`,
    'max-tick-time=-1',
    'view-distance=2',
  ].join('\n') + '\n',
)

const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
const lines = []
/** ID → 「プロパティ=値」の並び → 面 */
const states = new Map()
/** ID → 入れ物の枠の数 */
const slots = new Map()
let done = false
for await (const line of createInterface({ input: child.stdout })) {
  const block = /\bBLOCK (\S+\|.*)$/.exec(line)
  if (block) lines.push(block[1])
  const size = /\bSLOTS (\S+?)\|(\d+)/.exec(line)
  if (size) slots.set(size[1], Number(size[2]))
  const state = /\bSTATE (\S+?)\|(\S*?)\|(\S+)/.exec(line)
  if (state) {
    const [, id, props, faces] = state
    if (!states.has(id)) states.set(id, new Map())
    states.get(id).set(props.split(',').sort().join(','), Object.fromEntries(faces.split(';').map((f) => f.split('='))))
  }
  if (/\bBLOCKS \d+/.test(line)) done = true
  if (/Done \(/.test(line)) setTimeout(() => child.stdin.write('stop\n'), 3000)
}
clearTimeout(timer)
clean()
if (!done) {
  console.error('一覧を最後まで書き出せませんでした。サーバーの logs/kubejs/server.txt（または logs/kubejs/server.log）を見てください。')
  process.exit(1)
}

/** 状態の順に並べた面。どの状態でも同じなら1つだけ */
function facesOf(id, properties, name) {
  let keys = ['']
  for (const [p, values] of Object.entries(properties)) keys = keys.flatMap((k) => (p === 'waterlogged' ? ['false'] : values).map((v) => `${k}${k && ','}${p}=${v}`))
  const faces = keys.map((k) => states.get(id).get(k)[name])
  return new Set(faces).size === 1 ? faces[0] : faces.join(',')
}

mkdirSync(resolve(outArg), { recursive: true })
for (const namespace of namespaces) {
  const blocks = {}
  for (const line of lines.filter((l) => l.startsWith(`${namespace}:`)).sort()) {
    const [id, props, blockEntity, replaceable] = line.split('|')
    const properties = Object.fromEntries(props.split(';').filter(Boolean).map((p) => p.split('=')).map(([k, v]) => [k, v.split('/').sort()]).sort(([a], [b]) => (a < b ? -1 : 1)))
    const ports = Object.fromEntries(['item', 'fluid', 'energy'].flatMap((name) => (states.get(id).values().next().value[name] === undefined ? [] : [[name, facesOf(id, properties, name)]])).filter(([, f]) => f !== ''))
    const solid = facesOf(id, properties, 'solid')
    blocks[id] = {
      properties,
      ...(blockEntity ? { blockEntityId: blockEntity } : {}),
      ...(replaceable.trim() === 'true' ? { replaceable: true } : {}),
      ...(Object.keys(ports).length ? { ports } : {}),
      ...(solid ? { solid } : {}),
      ...(slots.has(id) ? { slots: slots.get(id) } : {}),
    }
  }
  const out = join(resolve(outArg), `${namespace}-${suffix}.json`)
  // どの jar を入れたゲームに聞いたか。jar 自体はリポジトリに入れない
  writeFileSync(out, JSON.stringify({ source: jars[namespace] ?? null, namespace, blocks }, null, 2) + '\n')
  console.log(`${Object.keys(blocks).length} 個のブロックを ${out} に書いた`)
}
