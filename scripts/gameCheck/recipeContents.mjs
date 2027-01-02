// アプリが読んだ Create のレシピの中身を、ゲームが読んだものと比べる（docs/create-verification.md「スクリプトのレシピをゲームと比べる」）。
//
//   node scripts/gameCheck/recipeContents.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>
//
// - 書き出しのフォルダ：tests/verification/scriptRecipesExport.test.ts が書き出したもの。中の files/（スクリプトとデータパック）をサーバーに写す。
// - 書き出しに files/ がないとき：サーバーにある Modpack 自身の kubejs/ とデータパックのまま比べる。サーバーのメモリは GAME_MEMORY（初期値 3G）。
// - サーバーには KubeJS と kubejs-create が要る（servers.json の Mod）。ゲームの中身は recipeDump.js が KubeJS のログに書く。
// - ID のないレシピ（KubeJS が名前を決めるもの）は、ID を外して中身だけを比べる。
import { spawn } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { appOther, byScript, compareOthers, gameOther, idsOf, knownOther, WITH_CONTENTS } from './otherRecipes.mjs'
import { serverEnd } from './serverEnd.mjs'
import { writeVoidWorld } from './voidWorld.mjs'

const [serverArg, dataArg, reportArg] = process.argv.slice(2)
if (!serverArg || !dataArg || !reportArg) {
  console.error('使い方: node scripts/gameCheck/recipeContents.mjs <サーバーのフォルダ> <書き出しのフォルダ> <報告の .json>')
  process.exit(2)
}
const server = resolve(serverArg)
/** 止めるまでの時間。ほかのサーバーと同時に動かすときは、GAME_TIMEOUT_SCALE で延ばす */
const TIMEOUT_MS = 600_000 * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)
const WORLD = 'minecircuit-check'
const PORT = Number(process.env.GAME_PORT ?? 25565)
if (!existsSync(join(server, 'eula.txt'))) {
  console.error('eula.txt がありません。Minecraft の利用規約に利用者が同意してから置いてください。')
  process.exit(2)
}
const setup = JSON.parse(readFileSync(join(server, 'minecircuit-server.json'), 'utf8'))
const app = JSON.parse(readFileSync(join(resolve(dataArg), 'recipes.json'), 'utf8'))
const namespaces = new Set(['minecraft', ...app.mods])
/** ゲームの登録にある物。recipeDump.js が書き出す版（1.18.2）だけ。なければ namespace で見分ける */
let registered = null

/** ゲームと違うと分かっていて、そのままにするもの（docs/create-verification.md に理由を書く） */
const KNOWN = {
  '1.18.2': ['check:seq/empty'],
  '1.20.1': ['check:seq/empty', 'check:tag/regex_result', 'check:tag/unknown_result'],
}

const known = new Set(KNOWN[setup.minecraft] ?? [])

/** 写すフォルダ。書き出しの files/ の下 → サーバー */
const COPIED = { kubejs: 'kubejs', datapacks: 'datapacks', extra_packs: 'extra_packs', 'config/openloader': 'config/openloader', 'saves/check': WORLD }
const ownFiles = !existsSync(join(resolve(dataArg), 'files'))
const dumpScript = join(server, 'kubejs', 'server_scripts', 'recipe_dump.js')
if (setup.ownFiles && !ownFiles) {
  console.error('書き出しのフォルダに files/ があります。実物の Modpack のファイルを消すので、動かしません。MINECIRCUIT_OWN_SCRIPTS=1 で書き出してください。')
  process.exit(2)
}
const removeCopied = () => {
  if (ownFiles) {
    rmSync(dumpScript, { force: true })
    rmSync(join(server, WORLD), { recursive: true, force: true })
    return
  }
  for (const to of Object.values(COPIED)) rmSync(join(server, to), { recursive: true, force: true })
}
removeCopied()
for (const [from, to] of Object.entries(COPIED)) {
  const path = join(resolve(dataArg), 'files', from)
  if (existsSync(path)) cpSync(path, join(server, to), { recursive: true })
}
copyFileSync(fileURLToPath(new URL('./recipeDump.js', import.meta.url)), dumpScript)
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
    `server-port=${PORT}`,
    'max-tick-time=-1',
    'view-distance=2',
  ].join('\n') + '\n',
)

const list = (s) => (s ? s.split(',') : [])
const sorted = (ids) => [...new Set(ids)].sort()

/** recipeDump.js の1行を、項目の表にする */
function parse(line) {
  const [id, ...fields] = line.split('|')
  return { id, ...Object.fromEntries(fields.map((f) => [f.slice(0, f.indexOf('=')), f.slice(f.indexOf('=') + 1)])) }
}

/** 比べる形。ゲームとアプリのどちらも、この形にそろえる */
function normal({ id, type, ingredients, time, results, heat, fluids, fluidResults, keepHeldItem, loops, transitionalItem, steps }) {
  const seq = type === 'create:sequenced_assembly'
  const basin = type === 'create:mixing' || type === 'create:compacting'
  // 組み立て工程は重み ÷ 合計、ほかは 1 を超える確率を 1 にする
  // ミキサーは、時間が 0 のレシピを 100 と同じ速さで混ぜる
  const total = results.reduce((s, r) => s + r.chance, 0)
  const chance = (c) => Math.round((seq ? c / total : Math.min(1, Math.max(0, c))) * 1e4) / 1e4
  return {
    id: id.startsWith('kubejs:') || id.startsWith('create:kjs') ? '（KubeJS が決めた ID）' : id,
    type,
    // 空のタグの材料を、1.20.1 はバリアブロックと書き出す。空気のできる物は、何も出さないのと同じ
    ingredients: ingredients.map((ids) => sorted(ids.length === 1 && ids[0] === 'minecraft:barrier' ? [] : ids)),
    results: results.filter((r) => r.id !== 'minecraft:air').map((r) => `${r.id}*${r.count}@${chance(r.chance)}`),
    ...(seq ? { loops, transitionalItem, steps } : { time: type === 'create:mixing' && time === 0 ? 100 : time, fluidResults }),
    // 熱はベイスンのレシピだけが使う
    ...(basin ? { heat } : {}),
    ...(basin || type === 'create:filling' ? { fluids: fluids.map(sorted) } : {}),
    ...(type === 'create:deploying' || type === 'create:item_application' ? { keepHeldItem } : {}),
  }
}

/** 中身の順。同じ中身なら液体の量の順 */
const sortKey = (r) => `${r.text} ${r.amounts.fluidAmount} ${r.amounts.fluidResultAmount}`
const byText = (x, y) => (sortKey(x) < sortKey(y) ? -1 : 1)

/** 流れる液体は、源と同じに受け付けるので、並べない */
const still = (ids) => (ids.every((id) => id.includes(':flowing_')) ? ids.map((id) => id.replace(':flowing_', ':')) : ids.filter((id) => !id.includes(':flowing_')))

function gameRecipe(r) {
  const amounts = (s) => list(s).map((f) => ({ ids: idsOf(f.slice(0, f.lastIndexOf('*'))).filter((id) => id !== ''), amount: Number(f.slice(f.lastIndexOf('*') + 1)) }))
  const cells = (s) => list(s).map((c) => (c === '-' ? [] : idsOf(c)))
  const fluids = amounts(r.fluids)
  const fluidResults = amounts(r.fluidResults)
  return {
    ...normal({
      ...r,
      ingredients: cells(r.ingredient ?? r.ingredients),
      time: Number(r.time),
      results: list(r.results).map((o) => {
        const [, id, count, chance] = /^(.*)\*(\d+)@(.*)$/.exec(o)
        return { id, count: Number(count), chance: Number(chance) }
      }),
      fluids: fluids.map((f) => still(f.ids)),
      fluidResults: fluidResults.map((f) => still(f.ids)[0]),
      keepHeldItem: r.keepHeldItem === 'true',
      loops: Number(r.loops),
      steps: list(r.steps),
    }),
    amounts: { fluidAmount: fluids[0]?.amount, fluidResultAmount: fluidResults[0]?.amount },
  }
}

/** 繰り返しを書かない組み立て工程の、Create の初期値（TP-SEQ-READ） */
const DEFAULT_LOOPS = { '1.18.2': 5, '1.20.1': 5, '1.21.1': 1 }
/** 登録にない物は、タグに書いてあっても外す */
const installed = (ids, items = registered) => ids.filter((id) => (items ? items.has(id) : namespaces.has(id.slice(0, id.indexOf(':')))))
/** 液体の一覧は書き出していないので、namespace で見分ける */
const installedFluids = (ids) => installed(ids, null)
/** 動くことのないレシピ。材料に当てはまる物がない（空のタグ）か、組み立て工程の途中の物がない。ゲームになくてもよい */
const idle = (r) => r.ingredients.some((ids) => installed(ids).length === 0) || (r.fluids ?? []).some((ids) => installedFluids(ids).length === 0) || (r.type === 'create:sequenced_assembly' && !r.transitionalItem)

const appRecipe = (r) => ({
  ...normal({
    ...r,
    ingredients: r.ingredients.map((ids) => installed(ids)),
    // 登録にない物を出すレシピは、ゲームでは何も出さない。Mod が登録しない物は、jar を読んでも見分けられない
    results: r.results.map((x) => (registered && !registered.has(x.id) ? { id: 'minecraft:air', count: 0, chance: 1 } : x)),
    fluids: (r.fluids ?? []).map((f) => still(installedFluids(f))),
    fluidResults: r.fluidResults.map((id) => still([id])[0]),
    loops: r.loops ?? DEFAULT_LOOPS[setup.minecraft],
  }),
  amounts: { fluidAmount: r.fluidAmount, fluidResultAmount: r.fluidResultAmount },
})

/** アプリの種類の ID を、ゲームが書き出す種類の名前にする。作業台のレシピは、形のあるなしを見分けずに書き出される */
function gameType(type) {
  if (type.startsWith('minecraft:crafting_')) return 'crafting'
  return type.replace(/^minecraft:/, '')
}
/** Crafts & Additions の種類は、1.21.1 では namespace なしで、液体燃料は 1.18.2 では別の名前で書き出される */
const KIND_NAMES = {
  rolling: 'createaddition:rolling',
  charging: 'createaddition:charging',
  liquid_burning: 'createaddition:liquid_burning',
  'createaddition:crude_burning': 'createaddition:liquid_burning',
}
/** Custom Machinery の種類は名前を持たず、クラスの名前で書き出される */
const kindOf = (text) => (/\bcustommachinery\b/.test(text) && !text.includes(':') ? 'custommachinery:custom_machine' : (KIND_NAMES[text] ?? text.replace(/^minecraft:/, '')))
/** Create のほかの種類のレシピの中身を比べる。ゲームが書き出していなければ null */
function compareOtherContents() {
  if (otherLines.length === 0 || !app.others) return null
  // 物のないタグが材料にあるレシピは、ゲームでも作れない。ゲームの行では空きのマスと見分けられないので、比べない
  const emptyTag = new Set(app.others.filter((r) => r.emptyTag).map((r) => r.id))
  const { compared, onlyGame, onlyApp } = compareOthers(
    otherLines.filter((r) => !emptyTag.has(r.id)).map((r) => gameOther(r, kindOf)),
    app.others.filter((r) => WITH_CONTENTS.test(gameType(r.type))).map((r) => appOther(r, gameType, installed)).filter((t) => t !== null),
  )
  const all = [...onlyGame.map((t) => ['game', JSON.parse(t)]), ...onlyApp.map((t) => ['app', JSON.parse(t)])]
  const differ = []
  const explained = {}
  for (const [side, r] of all) {
    const why = knownOther(side, r, setup.minecraft)
    if (why) explained[why] = (explained[why] ?? 0) + 1
    else differ.push({ side, recipe: r })
  }
  return { compared, differ, explained }
}
/** Create のほかの、アプリが読む種類のレシピがあるかどうか（中身を比べないものだけ）。種類ごとに、違う ID と、スクリプトのレシピの数の違いを返す */
function compareKinds() {
  const of = (list, type) => [...new Set(list.filter(([id, t]) => t === type && !known.has(id)).map(([id]) => id))]
  const inApp = app.kinds.map(([id, type]) => [id, gameType(type)])
  const contents = otherLines.length > 0 && app.others
  const types = app.readTypes.filter((type) => (!type.startsWith('create:') || type === 'create:mechanical_crafting') && !(contents && WITH_CONTENTS.test(gameType(type))))
  return [...new Set(types.map(gameType))].map((type) => {
    const [g, a] = [of(kinds, type), of(inApp, type)]
    const [gameIds, appIds] = [new Set(g), new Set(a)]
    return {
      type,
      game: g.length,
      app: a.length,
      onlyGame: g.filter((id) => !byScript(id) && !appIds.has(id)),
      onlyApp: a.filter((id) => !byScript(id) && !gameIds.has(id)),
      scripts: [g.filter(byScript).length, a.filter(byScript).length],
    }
  })
}

const child = spawn(setup.java, [`-Xmx${process.env.GAME_MEMORY ?? '3G'}`, ...setup.launch], { cwd: server, stdio: ['pipe', 'pipe', 'inherit'] })
const log = []
const game = []
/** ゲームのすべてのレシピの [ID, 種類] */
const kinds = []
/** Mod の組み合わせが合わず、ゲームでも種類を読めないレシピの ID */
const broken = []
/** Create のほかの種類のレシピの中身 */
const otherLines = []
let finish
const dumped = new Promise((r) => (finish = r))
createInterface({ input: child.stdout }).on('line', (line) => {
  log.push(line)
  const m = /: RECIPE (.*)$/.exec(line)
  if (m) game.push(parse(m[1]))
  const otherLine = /: OTHER (.*)$/.exec(line)
  if (otherLine) otherLines.push(parse(otherLine[1]))
  const kind = /: KIND (.*)\|(.*)$/.exec(line)
  if (kind) kinds.push([kind[1], kindOf(kind[2])])
  const items = /: ITEMS (.*)$/.exec(line)
  if (items) registered = new Set(items[1].split(','))
  const broke = /: BROKEN (.*)$/.exec(line)
  if (broke) broken.push(broke[1])
  if (/: RECIPES \d+$/.test(line)) finish()
})
const exited = new Promise((r) => child.on('exit', (code) => r(code)))
const killer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)

try {
  await Promise.race([dumped, exited.then((code) => Promise.reject(new Error(`サーバーが終わりました（終了コード ${code}）`)))])
  const inGame = new Set(game.map((r) => r.id))
  const group = (recipes) => Map.groupBy(recipes.filter((r) => !known.has(r.id)), (r) => r.id)
  // ID を決めていない同じ中身のレシピは、1802 では同じ ID になって1つにまとまる。重なりは数えない
  const distinct = (l) => (l.length > 0 && !l[0].id.includes(':') ? [...new Map(l.map((r) => [JSON.stringify(r), r])).values()] : l)
  const [ofGame, ofApp] = [group(game.map(gameRecipe)), group(app.recipes.filter((r) => !idle(r) || inGame.has(r.id)).map(appRecipe))]
  const differ = []
  let compared = 0
  for (const id of sorted([...ofGame.keys(), ...ofApp.keys()])) {
    const [g, a] = [ofGame.get(id) ?? [], ofApp.get(id) ?? []].map((l) => distinct(l).map(({ amounts, ...r }) => ({ text: JSON.stringify(r), amounts })).sort(byText))
    compared += g.length
    // 液体の量は、アプリが持つものだけ比べる
    const same = g.length === a.length && g.every((r, k) => r.text === a[k].text && Object.entries(a[k].amounts).every(([key, v]) => v === undefined || v === r.amounts[key]))
    if (!same) differ.push({ id, game: g, app: a })
  }
  const others = compareKinds()
  const contents = compareOtherContents()
  writeFileSync(resolve(reportArg), JSON.stringify({ compared, differ, kinds: others, contents }, null, 2))
  console.log(`${setup.title}（Minecraft ${setup.minecraft}）：Create のレシピ ${compared} 個の中身を比べた。違うもの ${differ.length} 個`)
  for (const d of differ) {
    console.log(`- ${d.id}`)
    for (const [who, l] of [['ゲーム', d.game], ['アプリ', d.app]]) console.log(`  ${who}：${l.map((r) => `${r.text} ${JSON.stringify(r.amounts)}`).join('\n          ') || 'ない'}`)
  }
  for (const k of others) {
    const same = k.onlyGame.length + k.onlyApp.length === 0 && k.scripts[0] === k.scripts[1]
    if (!same) process.exitCode = 1
    if (k.game + k.app > 0) console.log(`${k.type}：ゲーム ${k.game} 個、アプリ ${k.app} 個${same ? '' : `。ゲームだけ ${k.onlyGame.length} 個（${k.onlyGame.slice(0, 5).join('、')}）、アプリだけ ${k.onlyApp.length} 個（${k.onlyApp.slice(0, 5).join('、')}）、スクリプトのレシピの数 ${k.scripts.join(' と ')}`}`)
  }
  if (contents) {
    console.log(`Create のほかのレシピ ${contents.compared} 個の中身を比べた。違うもの ${contents.differ.length} 個`)
    for (const [why, n] of Object.entries(contents.explained)) console.log(`- 分かっている違い ${n} 個：${why}`)
    for (const d of contents.differ.slice(0, 40)) console.log(`- ${d.side === 'game' ? 'ゲームだけ' : 'アプリだけ'}：${JSON.stringify(d.recipe).slice(0, 400)}`)
    if (contents.differ.length > 0) process.exitCode = 1
  }
  if (broken.length > 0) console.log(`ゲームで種類を読めず、比べていないレシピ ${broken.length} 個（${broken.slice(0, 5).join('、')}）`)
  if (differ.length > 0) process.exitCode = 1
} catch (e) {
  console.error(String(e))
  console.error(log.slice(-40).join('\n'))
  process.exitCode = 2
} finally {
  if (child.exitCode === null) child.stdin.write('stop\n')
  await serverEnd(child, exited)
  clearTimeout(killer)
  removeCopied()
}
