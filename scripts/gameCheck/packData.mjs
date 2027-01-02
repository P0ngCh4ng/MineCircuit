// アプリが Modpack から読んだタグとレシピの一覧を、ゲームが読んだものと比べる（docs/create-verification.md「タグとレシピの一覧をゲームと比べる」）。
//
//   node scripts/gameCheck/packData.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>
//
// - 書き出しのフォルダ：tests/verification/packDataExport.test.ts が書き出したもの。
// - タグ：登録にあるブロックを1つずつ置き、アイテムを1つずつ防具立てに持たせて、どのタグに入るかをゲームに答えさせる。
// - レシピ：1.18.2 は、クライアントのふりをしてつなぎ、サーバーが送ってくるレシピの一覧（種類と ID）を読む。
//   NeoForge のサーバーは、同じ Mod を持たないクライアントを断るので、ログの「Loaded N recipes」の数を、
//   アプリのレシピの数と、アプリが読まない種類のレシピのファイルの数の合計と比べる。
//   1.20.1 の Forge のサーバーも断る。レシピは recipeContents.mjs で比べ、ここではタグだけを比べる。
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { unzipSync } from 'fflate'
import { readRecipeList } from './recipeList.mjs'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/packData.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 900_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
const PORT = Number(process.env.GAME_PORT ?? 25565)
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const modern = Number(setup.minecraft.split('.')[1]) >= 21
const data = JSON.parse(readFileSync(join(resolve(dataArg), 'packData.json'), 'utf8'))

/** 名前を出すだけでサーバーが止まるアイテム（Mod の不具合） */
const CRASHING = new Set(['drinkbeer:mixed_beer'])

/** jar のファイル名から取る ID の候補。登録にないものも混ざるが、ゲームが断るので数に入らない */
function candidates() {
  const blocks = new Set(['minecraft:water', 'minecraft:lava'])
  const items = new Set()
  const jars = [join(server, 'versions', setup.minecraft, `${setup.minecraft}.jar`), ...readdirSync(join(server, 'mods')).map((f) => join(server, 'mods', f))]
  for (const jar of jars) {
    unzipSync(readFileSync(jar), {
      filter: (e) => {
        const m = /^assets\/([^/]+)\/(blockstates|models\/item)\/([^/]+)\.json$/.exec(e.name)
        if (m) (m[2] === 'blockstates' ? blocks : items).add(`${m[1]}:${m[3]}`)
        return false
      },
    })
  }
  for (const ids of [...Object.values(data.blockTags), ...Object.values(data.fluidTags)].flat()) blocks.add(ids)
  for (const id of [...blocks, ...Object.values(data.itemTags).flat()]) items.add(id)
  return { blocks: [...blocks].sort(), items: [...items].filter((id) => !CRASHING.has(id)).sort() }
}
const { blocks, items } = candidates()
const fluids = new Set(['minecraft:water', 'minecraft:lava', ...Object.values(data.fluidTags).flat()])

/** アプリが読まない種類のレシピの数。条件付きのものは、相手の Mod がないので登録されないとして数えない */
function unreadRecipes() {
  const read = new Set(data.readTypes)
  const ids = new Set()
  const visit = (bytes) => {
    const files = unzipSync(bytes, { filter: (e) => /^data\/[^/]+\/recipe\/.+\.json$/.test(e.name) || e.name.endsWith('.jar') })
    for (const [name, content] of Object.entries(files)) {
      if (name.endsWith('.jar')) visit(content)
      else {
        const json = JSON.parse(Buffer.from(content).toString('utf8'))
        if (!read.has(json.type) && !json['neoforge:conditions']) ids.add(name)
      }
    }
  }
  visit(readFileSync(join(server, 'versions', setup.minecraft, `${setup.minecraft}.jar`)))
  for (const f of readdirSync(join(server, 'mods'))) visit(readFileSync(join(server, 'mods', f)))
  return ids.size
}

const KINDS = {
  block: { tags: Object.keys(data.blockTags).sort(), predicate: (t) => ({ condition: 'location_check', predicate: { block: modern ? { blocks: `#${t}` } : { tag: t } } }) },
  fluid: { tags: Object.keys(data.fluidTags).sort(), predicate: (t) => ({ condition: 'location_check', predicate: { fluid: modern ? { fluids: `#${t}` } : { tag: t } } }) },
  item: { tags: Object.keys(data.itemTags).sort(), predicate: (t) => ({ condition: 'entity_properties', entity: 'this', predicate: { equipment: { mainhand: modern ? { items: `#${t}` } : { tag: t } } } }) },
}

rmSync(join(server, WORLD), { recursive: true, force: true })
writeVoidWorld(join(server, WORLD))
const packs = join(server, WORLD, 'datapacks')
cpSync(data.datapacks, packs, { recursive: true })
const own = join(packs, 'zz-check')
const functions = join(own, 'data', 'check', modern ? 'function' : 'functions')
const predicates = join(own, 'data', 'check', modern ? 'predicate' : 'predicates')
mkdirSync(functions, { recursive: true })
mkdirSync(predicates, { recursive: true })
writeFileSync(join(own, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: modern ? 48 : 9, description: 'MineCircuit' } }))
for (const [kind, { tags, predicate }] of Object.entries(KINDS)) {
  tags.forEach((t, k) => writeFileSync(join(predicates, `${kind}${k}.json`), JSON.stringify(predicate(t))))
  writeFileSync(join(functions, `${kind}.mcfunction`), tags.map((_, k) => `execute if predicate check:${kind}${k} run say minecircuit-in-${kind}-${k}-`).join('\n'))
}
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
    `server-port=${PORT}`,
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
/** test に合う行が出るまで待つ。サーバーが先に終わったら失敗にする */
function waitLine(test) {
  const w = { test }
  const line = new Promise((r) => (w.done = r))
  waiters.add(w)
  return Promise.race([line, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))]).finally(() => waiters.delete(w))
}
let marks = 0
/** 命令を送り、それが出した行を返す */
async function ask(commands) {
  const from = log.length
  const mark = `minecircuit-mark-${++marks}-`
  const done = waitLine((l) => l.includes(mark))
  for (const c of commands) send(c)
  send(`say ${mark}`)
  await done
  return log.slice(from)
}

/** ids を1つずつ試し、kind のタグの名前 → 入っていた ID の一覧にする。present は、ゲームに登録があった ID */
async function membership(ids, commandsFor, kinds) {
  const found = Object.fromEntries(kinds.map((k) => [k, KINDS[k].tags.map(() => [])]))
  const present = new Set()
  const CHUNK = 100
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    const lines = await ask(part.flatMap((id, k) => [`say minecircuit-id-${i + k}-`, ...commandsFor(id)]))
    let id = null
    for (const l of lines) {
      const at = /minecircuit-id-(\d+)-/.exec(l)
      if (at) id = ids[Number(at[1])]
      if (l.includes('] minecircuit-present')) present.add(id)
      const hit = /minecircuit-in-(\w+)-(\d+)-/.exec(l)
      if (hit) found[hit[1]][Number(hit[2])].push(id)
    }
  }
  return { found, present }
}

/** ゲームと違うと分かっていて、そのままにするもの。ない ID が必須のタグはゲームが捨てるが、アプリは登録にある ID の一覧を持たない */
const KNOWN = new Set(['rigs:broken_id'])
/** ない物を使うレシピ。ゲームは読めずに飛ばす。アプリは登録にある ID の一覧を持たないので残す */
const unreadable = (id, errors) => errors.includes(id)

/** アプリのタグの中身と、ゲームの中身の違い。登録にない ID は、どちらにも数えない */
function compareTags(kind, expected, found, present) {
  const differ = []
  let compared = 0
  KINDS[kind].tags.forEach((t, k) => {
    const app = new Set(expected[t].filter((id) => present.has(id)))
    const game = new Set(found[k].filter((id) => present.has(id)))
    compared += new Set([...app, ...game]).size
    const onlyApp = [...app].filter((id) => !game.has(id))
    const onlyGame = [...game].filter((id) => !app.has(id))
    if (!KNOWN.has(t) && onlyApp.length + onlyGame.length > 0) differ.push({ kind, tag: t, onlyApp, onlyGame })
  })
  return { kind, tags: KINDS[kind].tags.length, ids: present.size, compared, differ }
}

/** サーバーが送ってきたレシピの一覧と、アプリの一覧の違い */
function compareList(list, loadErrors) {
  const game = new Map(list.map((r) => [r.id, r.type]))
  const app = new Map(data.recipes)
  const types = new Set(app.values())
  return {
    game: game.size,
    app: app.size,
    onlyApp: [...app].filter(([id]) => !game.has(id) && !unreadable(id, loadErrors)),
    otherType: [...app].filter(([id, type]) => game.has(id) && game.get(id) !== type).map(([id, type]) => [id, type, game.get(id)]),
    onlyGame: [...game].filter(([id, type]) => types.has(type) && !app.has(id)),
    unreadTypes: Object.entries(Object.groupBy([...game].filter(([id]) => !app.has(id)), ([, type]) => type)).map(([type, l]) => [type, l.length]),
  }
}

try {
  await waitLine((l) => /Done \([\d.,]+s\)!/.test(l))
  const loadErrors = log.flatMap((l) => /(?:Parsing error loading recipe|Couldn't parse data file for recipe|Couldn't load tag) (\S+)/.exec(l)?.[1] ?? [])
  await ask(['gamerule randomTickSpeed 0', 'forceload add 0 0', 'setblock 0 99 0 minecraft:stone', 'summon minecraft:armor_stand 4 100 4 {NoGravity:1b,Tags:["holder"]}'])
  const b = await membership(
    blocks,
    (id) => ['setblock 0 100 0 minecraft:air', `setblock 0 100 0 ${id}`, `execute if block 0 100 0 ${id} run say minecircuit-present`, 'execute positioned 0 100 0 run function check:block', 'execute positioned 0 100 0 run function check:fluid'],
    ['block', 'fluid'],
  )
  await ask(['setblock 0 100 0 minecraft:air'])
  const stand = '@e[type=minecraft:armor_stand,tag=holder,limit=1]'
  const t = await membership(
    items,
    (id) => [
      `item replace entity ${stand} weapon.mainhand with minecraft:air`,
      `item replace entity ${stand} weapon.mainhand with ${id}`,
      `execute if entity @e[type=minecraft:armor_stand,tag=holder,nbt={HandItems:[{id:"${id}"}]}] run say minecircuit-present`,
      `execute as ${stand} run function check:item`,
    ],
    ['item'],
  )
  const tags = [
    compareTags('block', data.blockTags, b.found.block, b.present),
    // 液体は、液体と同じ ID のブロックだけで比べる（水を含むサンゴなどは、ブロックの ID が液体の ID ではない）
    compareTags('fluid', data.fluidTags, b.found.fluid, new Set([...b.present].filter((id) => fluids.has(id)))),
    compareTags('item', data.itemTags, t.found.item, t.present),
  ]
  const loaded = log.flatMap((l) => /Loaded (\d+) recipes/.exec(l)?.[1] ?? []).map(Number)
  const recipes = { loaded, loadErrors, list: null, count: null }
  if (modern) {
    const unread = unreadRecipes()
    recipes.count = { game: loaded.at(-1), app: data.recipes.length, unread, differ: loaded.at(-1) - data.recipes.length - unread }
  } else if (setup.loader !== 'forge') {
    // Mod が多いと、クライアントのふりではつなげないことがある。そのときは recipeContents.mjs で比べる
    const list = await readRecipeList(PORT).catch((e) => {
      recipes.listError = String(e)
      return null
    })
    if (list) recipes.list = compareList(list, loadErrors)
  }
  writeFileSync(resolve(reportArg), JSON.stringify({ tags, recipes }, null, 2))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）`)
  for (const r of tags) {
    console.log(`${r.kind}のタグ ${r.tags} 個を、登録にある ID ${r.ids} 個で比べた（中身 ${r.compared} 個）。違うタグ ${r.differ.length} 個`)
    for (const d of r.differ) console.log(`- ${d.tag}：アプリだけ ${d.onlyApp.length} 個（${d.onlyApp.slice(0, 5).join('、')}）、ゲームだけ ${d.onlyGame.length} 個（${d.onlyGame.slice(0, 5).join('、')}）`)
  }
  console.log(`ログの Loaded N recipes：${loaded.join('、')}。アプリのレシピ ${data.recipes.length} 個、ファイル ${data.files.length} 個。読めなかったもの：${loadErrors.join('、')}`)
  if (recipes.count) console.log(`レシピの数：ゲーム ${recipes.count.game} 個、アプリ ${recipes.count.app} 個と、アプリが読まない種類 ${recipes.count.unread} 個。差 ${recipes.count.differ} 個`)
  if (recipes.listError) {
    console.log(`レシピの一覧は比べられなかった（${recipes.listError}）`)
    process.exitCode = 1
  }
  if (recipes.list) {
    const l = recipes.list
    console.log(`レシピの一覧：ゲーム ${l.game} 個、アプリ ${l.app} 個。アプリだけ ${l.onlyApp.length} 個、種類が違う ${l.otherType.length} 個、読む種類なのにゲームだけ ${l.onlyGame.length} 個`)
    for (const r of [...l.onlyApp, ...l.otherType, ...l.onlyGame]) console.log(`- ${r.join(' ')}`)
  }
  if (tags.some((r) => r.differ.length > 0) || (recipes.list?.onlyApp.length ?? 0) + (recipes.list?.otherType.length ?? 0) + (recipes.list?.onlyGame.length ?? 0) + Math.abs(recipes.count?.differ ?? 0) > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) send('stop')
  await serverEnd(child, exited)
  clearTimeout(killer)
}
