// Modpack の名前を渡すと、全部の Mod の対応を最後まで進めるための入口（docs/version-support.md「Modpack 全体の仕組み」）。
//
//   node scripts/versionSupport/pack.mjs start "<Modpack の名前と版>" <作業用のフォルダ> [support.mjs の引数]
//     取り寄せ、確かめた版との違いとゲームとの比較を調べ、進み具合（packs/<名前>.json）を作るか、今の結果に合わせる。
//   node scripts/versionSupport/pack.mjs update "<新しい版>" "<完了した版>" <新しい版のフォルダ> <Minecraft の版> <ローダー>
//     完了した版とファイルごとに比べ、違うものだけを残りにする。フォルダは mods/（jar か packwiz の .pw.toml）・config/・kubejs/ のある所
//   node scripts/versionSupport/pack.mjs file "<名前と版>" <設定のファイル> "<計算に入れたことか、影響がない理由>"
//   node scripts/versionSupport/pack.mjs next "<名前と版>"            次にすること。終わりなら 0、作業があれば 1、利用者の返事待ちだけなら 3 で終わる
//   node scripts/versionSupport/pack.mjs sort "<名前と版>" <Mod の ID> <new か excluded か unsupported> "<理由>"
//   node scripts/versionSupport/pack.mjs license "<名前と版>" <Mod の ID> <yes か no> "<利用者の返事と日付>"
//   node scripts/versionSupport/pack.mjs done "<名前と版>" <Mod の ID> <基準> "<確かめたこと>"
//   node scripts/versionSupport/pack.mjs explain "<名前と版>" <比べ方> "<残った違いか、飛ばした理由>"
//   node scripts/versionSupport/pack.mjs user "<名前と版>" "<利用者のゲームでの結果と日付>"
//   node scripts/versionSupport/pack.mjs finish "<名前と版>"          足りないものがあると失敗する
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { answerLicense, CRITERIA, explainFile, explainSuite, fingerprint, finish, fromFinished, mergeReport, packPage, recordCriterion, recordUser, remaining, slugOf, sortMod, STATUS } from './packs.mjs'

const dir = fileURLToPath(new URL('./packs/', import.meta.url))
const pages = fileURLToPath(new URL('../../docs/modpacks/', import.meta.url))
const [command, name, ...rest] = process.argv.slice(2)
const today = () => new Date().toISOString().slice(0, 10)

function fail(text) {
  console.error(text)
  process.exit(2)
}
if (!command || !name) fail('使い方は scripts/versionSupport/pack.mjs の先頭')
const slug = slugOf(name)
if (!slug) fail('Modpack の名前を英数字で書いてください')
const file = join(dir, `${slug}.json`)
const load = (path) => JSON.parse(readFileSync(path, 'utf8'))

function save(pack) {
  for (const d of [dir, pages]) mkdirSync(d, { recursive: true })
  writeFileSync(file, `${JSON.stringify(pack, null, 2)}\n`)
  writeFileSync(join(pages, `${slug}.md`), packPage(pack))
}

/** ほかの Modpack で「計算しない」と決めた Mod */
function knownExcluded() {
  const known = new Map()
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    if (!f.endsWith('.json') || f === `${slug}.json`) continue
    for (const [id, m] of Object.entries(load(join(dir, f)).mods)) if (m.status === 'excluded') known.set(id, m.reason)
  }
  return known
}

const HOW = {
  files: '違いを読み、計算に関わるなら手順 4〜6 で直す。file で 1 つずつ書く',
  sort: '名前・ブロックの一覧・ソースを見て分け、sort で書く。手間がかかることは「未対応」の理由にならない。手順 3',
  mod: '手順 4〜6。計算がない Mod は「新しい Mod を足すとき」も。基準を 1 つ満たすごとに done で書く',
  server: 'ログを見て直し、start をもう一度動かす',
  settings: '違いは手順 4 に戻って直す。理由が書けるものは explain で書く。手順 7',
  ask: 'まとめて 1 回で聞き、返事を license で書く。返事を待つ間は、ほかの作業を進める',
  user: '自動で判定する設計図を作って渡し、結果を user で書く。手順 8。そのあと finish',
}

function showNext(pack) {
  const tasks = remaining(pack)
  const count = Object.entries(STATUS).map(([s, t]) => [t, Object.values(pack.mods).filter((m) => m.status === s).length]).filter(([, n]) => n > 0)
  console.log(`${pack.title}（Minecraft ${pack.minecraft}、${pack.loader}）\n${count.map(([t, n]) => `${t} ${n} 個`).join('、')}`)
  if (tasks.length === 0) {
    console.log(pack.finished ? `完了（${pack.finished}）` : '残りはない。finish を動かす')
    return pack.finished ? 0 : 1
  }
  const now = tasks.find((t) => !t.wait) ?? tasks[0]
  console.log(`\n次にすること：${now.text}\n  ${HOW[now.kind]}`)
  for (const id of now.mods.slice(0, 50)) console.log(`  - ${id}（${pack.mods[id].name} ${pack.mods[id].version}。${pack.mods[id].license || 'ライセンスの表示なし'}）`)
  for (const f of now.files ?? []) console.log(`  - ${f}`)
  for (const c of now.missing ?? []) console.log(`  - ${c}：${CRITERIA[c]}`)
  for (const s of now.suites ?? []) console.log(`  - ${s}：${pack.suites[s].title}（${pack.suites[s].status}）${pack.suites[s].skip ?? ''}`)
  const later = tasks.filter((t) => t !== now)
  if (later.length > 0) console.log(`\nそのあと：\n${later.map((t) => `  - ${t.text}${t.wait ? '（利用者の返事が要る。今のうちに聞く）' : ''}`).join('\n')}`)
  return tasks.every((t) => t.wait) ? 3 : 1
}

if (command === 'start') {
  const [work, ...args] = rest
  if (!work) fail('作業用のフォルダも渡してください')
  const began = Date.now()
  spawnSync('node', [fileURLToPath(new URL('./support.mjs', import.meta.url)), name, work, ...args], { stdio: 'inherit' })
  const path = join(resolve(work), 'report.json')
  if (!existsSync(path) || statSync(path).mtimeMs < began) fail('報告ができなかった。上の出力を見て直す')
  const report = load(path)
  if (report.kind !== 'pack') fail(`「${name}」は Mod 1 つの名前。Mod だけなら support.mjs を使う`)
  const pack = mergeReport(existsSync(file) ? load(file) : null, name, report, knownExcluded())
  save(pack)
  process.exitCode = showNext(pack)
} else if (command === 'update') {
  const [from, folder, minecraft, loader] = rest
  const before = join(dir, `${slugOf(from ?? '')}.json`)
  if (!loader) fail('完了した版・フォルダ・Minecraft の版・ローダーも渡してください')
  if (!existsSync(before)) fail(`「${from}」の進み具合がない。start を使う`)
  if (existsSync(file)) fail(`「${name}」の進み具合がもうある。next で続きを見る`)
  const pack = fromFinished(load(before), name, fingerprint(resolve(folder)), { minecraft, loader })
  save(pack)
  process.exitCode = showNext(pack)
} else {
  if (!existsSync(file)) fail(`「${name}」の進み具合がない。先に start を動かす`)
  const pack = load(file)
  const actions = {
    next: () => {},
    sort: () => sortMod(pack, rest[0], rest[1], rest[2]),
    license: () => (['yes', 'no'].includes(rest[1]) ? answerLicense(pack, rest[0], rest[1] === 'yes', rest[2]) : fail('yes か no を書いてください')),
    done: () => recordCriterion(pack, rest[0], rest[1], rest[2]),
    explain: () => explainSuite(pack, rest[0], rest[1]),
    file: () => explainFile(pack, rest[0], rest[1]),
    user: () => recordUser(pack, rest[0]),
    finish: () => finish(pack, today()),
  }
  if (!actions[command]) fail(`${command} という操作はない`)
  try {
    actions[command]()
  } catch (e) {
    fail(e.message)
  }
  if (command !== 'next') save(pack)
  process.exitCode = showNext(pack)
}
