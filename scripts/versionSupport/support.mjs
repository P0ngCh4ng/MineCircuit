// 版の名前を渡すと、対応に要ることを調べる（docs/version-support.md）。
//
//   node scripts/versionSupport/support.mjs "<Mod か Modpack の名前と版>" <作業用のフォルダ> [--accept-eula]
//   例：node scripts/versionSupport/support.mjs "Create 6.0.9" /tmp/create-6.0.9 --accept-eula
//
// 1. 版を探して取り寄せる。 2. 確かめた版の jar と比べ、違いと、見直す規則を出す。
// 3. 画面なしのサーバーで、今ある試験台をゲームと比べる（--accept-eula を付けたときだけ）。 4. 「報告.md」と report.json を書く。
// 計算のコードは直さない。直す所を出すまで。
//
// --minecraft <版>・--loader <fabric か neoforge>：同じ番号の版がいくつもあるとき
// --folder <フォルダ>：Modrinth にない Modpack。mods/・config/・kubejs/ のあるフォルダ。読むだけで、変えない
// --old <フォルダ>：確かめた版の jar が Modrinth にないとき、その jar を入れたフォルダ
// --only <名前,名前>：比べ方をしぼる（supported.json の suites） / --dir <フォルダ>：その中の 1 つだけを動かす（supported.json の dirs） / --without <ID,ID>：サーバーから外す Mod（Mod の版を渡したときは、servers.json の名前）
// 違いがあると、確かめた版でも同じ試験台を動かし、この版だけの違いを分けて出す（中の before/）。
// --against <作業用のフォルダ>：もう動かした結果を使う / --skip-before：動かさない
// 遅い機械では、環境変数 GAME_TIMEOUT_SCALE で、止めるまでの時間を延ばす
// --only-needed：サーバーに、比べるのに要る Mod だけを入れる / --jobs <数>：同時に動かすサーバーの数
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { totalmem } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { affectedRules, baselineOf, blockIds, chooseSuites, diffContents, differences, findMod, incompatibleMods, isOpenLicense, jarContents, modMeta, readModList, splitTarget } from './lib.mjs'
import { download, findProject, findVersion, loaderVersionFor, primaryFile, unpackModpack } from './modrinth.mjs'
import { writeReport } from './report.mjs'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const { mods: MODS, suites: SUITES } = JSON.parse(readFileSync(new URL('./supported.json', import.meta.url), 'utf8'))
const SERVERS = JSON.parse(readFileSync(new URL('../gameCheck/servers.json', import.meta.url), 'utf8'))
const LIST = readModList(readFileSync(join(repo, 'docs', 'create-astral-mods.md'), 'utf8'))

const string = { type: 'string' }
const flag = { type: 'boolean', default: false }
const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: { minecraft: string, loader: string, folder: string, old: string, against: string, only: string, dir: string, without: string, jobs: string, 'accept-eula': flag, 'only-needed': flag, 'skip-before': flag },
})
if (positionals.length !== 2) {
  console.error('使い方: node scripts/versionSupport/support.mjs "<Mod か Modpack の名前と版>" <作業用のフォルダ> [--accept-eula]')
  process.exit(2)
}
const target = splitTarget(positionals[0])
const work = resolve(positionals[1])
if (`${work}/`.startsWith(repo)) throw new Error('作業用のフォルダは、リポジトリの外にしてください')
mkdirSync(work, { recursive: true })
const split = (v) => (v ? v.split(',').map((s) => s.trim()) : [])
const safe = (name) => name.replace(/[^\w.+-]/g, '_')
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`)

/** 確かめた版の jar。Modrinth か --old のフォルダから取る。なければ null */
async function oldJar(id, base) {
  if (base.modrinth) {
    const version = await findVersion(MODS[id].modrinth, base.modrinth, base)
    const file = primaryFile(version)
    return download(file, join(work, 'jars', 'old', safe(file.filename)))
  }
  if (!opt.old) return null
  for (const f of readdirSync(opt.old).filter((n) => n.endsWith('.jar'))) {
    const bytes = readFileSync(join(opt.old, f))
    const meta = modMeta(bytes)
    if (meta?.id === id && meta.version === base.version) return bytes
  }
  return null
}

async function rulesOf(id) {
  const all = {}
  for (const file of MODS[id].rules) {
    for (const list of Object.values(await import(new URL(`../../tests/verification/${file}`, import.meta.url)))) Object.assign(all, list)
  }
  return all
}

/** 対応済みの Mod の、この版と、確かめた版の違い */
async function compareMod(id, bytes, meta, minecraft) {
  const base = baselineOf(MODS[id].checked, minecraft, meta.loader)
  const before = await oldJar(id, base)
  const row = { id, name: MODS[id].name, version: meta.version, license: meta.license, openLicense: isOpenLicense(meta.license), docs: MODS[id].docs, suites: MODS[id].suites, base, sameGame: base.minecraft === minecraft && base.loader === meta.loader }
  if (!before) return { ...row, kind: 'noOldJar' }
  if (Buffer.compare(before, bytes) === 0) return { ...row, kind: 'same' }
  const [old, now] = [jarContents(before), jarContents(bytes)]
  const diff = diffContents(old, now)
  return { ...row, kind: 'changed', diff, rules: affectedRules(await rulesOf(id), old, now, diff.classes) }
}

// 1. 版を探す
/** ゲームの版・ローダー・Mod の jar（ID → {bytes, meta}）・サーバーに入れるもの */
async function resolveTarget() {
  const known = findMod(MODS, target.name)
  if (!opt.folder && known) {
    if (MODS[known].modrinth.length === 0) throw new Error(`${MODS[known].name} は Modrinth にありません。jar を入れたフォルダを --folder で渡してください`)
    return fromMod(await findVersion(MODS[known].modrinth, target.version, opt))
  }
  if (opt.folder) {
    if (!opt.minecraft || !opt.loader) throw new Error('--folder には、--minecraft と --loader も付けてください')
    const dir = join(work, 'pack')
    rmSync(dir, { recursive: true, force: true })
    for (const name of ['mods', 'config', 'defaultconfigs', 'kubejs', 'global_packs']) if (existsSync(join(opt.folder, name))) cpSync(join(opt.folder, name), join(dir, name), { recursive: true })
    return fromPack({ minecraft: opt.minecraft, loader: opt.loader, loaderVersion: null, clientOnly: [], notOnModrinth: [], dir })
  }
  const project = await findProject(target.name)
  if (!project) throw new Error(`「${target.name}」は Modrinth に見つかりません。CurseForge だけにある Modpack は、フォルダを --folder で渡してください`)
  const version = await findVersion([project.slug], target.version, opt)
  if (project.project_type !== 'modpack') return fromMod(version)
  const file = primaryFile(version)
  const bytes = await download(file, join(work, 'jars', safe(file.filename)))
  rmSync(join(work, 'pack'), { recursive: true, force: true })
  return { ...fromPack(await unpackModpack(bytes, join(work, 'pack'))), title: `${project.title} ${version.version_number}` }

  async function fromMod(v) {
    const jar = primaryFile(v)
    const data = await download(jar, join(work, 'jars', 'new', safe(jar.filename)))
    const meta = modMeta(data)
    if (!meta) throw new Error(`${jar.filename} から Mod の ID を読めません`)
    const loader = opt.loader ?? v.loaders.find((l) => l !== 'quilt')
    return { kind: 'mod', title: `${meta.name} ${meta.version}`, minecraft: opt.minecraft ?? v.game_versions.at(-1), loader, modrinth: { project: v.project_id, number: v.version_number }, jars: new Map([[meta.id, { bytes: data, meta, file: jar.filename }]]) }
  }
  function fromPack(pack) {
    const jars = new Map()
    // Mod の名前が書かれていない jar。ほかの Mod を動かす部品（Kotlin for Forge など）
    const parts = []
    for (const f of readdirSync(join(pack.dir, 'mods')).filter((n) => n.endsWith('.jar'))) {
      const bytes = readFileSync(join(pack.dir, 'mods', f))
      const meta = modMeta(bytes)
      if (meta?.id) jars.set(meta.id, { bytes, meta, file: f })
      else parts.push(f)
    }
    return { kind: 'pack', title: positionals[0], ...pack, jars, parts }
  }
}

// 3. サーバー
const java = (minecraft) => {
  const [, minor, patch = 0] = minecraft.split('.').map(Number)
  return minor > 20 || (minor === 20 && patch >= 5) ? 21 : 17
}

async function prepareServer(t, suiteNames) {
  const server = join(work, 'server')
  const base = Object.values(SERVERS).find((s) => s.minecraft === t.minecraft && s.loader === t.loader)
  const profile = { title: t.title, minecraft: t.minecraft, loader: t.loader, loaderVersion: t.loaderVersion ?? base?.loaderVersion ?? (await loaderVersionFor(t.minecraft, t.loader)), java: java(t.minecraft), mods: {} }
  if (t.kind === 'mod') {
    const [id] = t.jars.keys()
    const own = MODS[id]?.modrinth ?? []
    const support = ['fabric-api', 'kubejs', 'kubejs-create', 'open-loader']
    for (const [slug, v] of Object.entries(base?.mods ?? {})) if (!own.includes(slug) && !split(opt.without).includes(slug) && (!opt['only-needed'] || support.includes(slug))) profile.mods[slug] = v
    profile.mods[t.modrinth.project] = t.modrinth.number
    // Modrinth に「要る Mod」として書かれていないもの
    for (const slug of new Set([id, ...suiteNames.flatMap((n) => SUITES[n].needs)].flatMap((x) => MODS[x]?.also ?? []))) profile.mods[slug] ??= null
    // 比べるのに要る、ほかの Mod。確かめた版を入れる
    for (const need of new Set(suiteNames.flatMap((n) => SUITES[n].needs))) {
      if (need === id) continue
      const c = MODS[need].checked.find((x) => x.minecraft === t.minecraft && x.loader === t.loader && x.modrinth)
      if (!c) continue
      const version = await findVersion(MODS[need].modrinth, c.modrinth, c)
      if (!MODS[need].modrinth.some((s) => profile.mods[s])) profile.mods[version.project_id] = c.modrinth
    }
  }
  writeFileSync(join(work, 'server-profile.json'), JSON.stringify(profile, null, 1))
  const args = ['scripts/gameCheck/setup.mjs', join(work, 'server-profile.json'), server, ...(opt['accept-eula'] ? ['--accept-eula'] : [])]
  const r = spawnSync('node', args, { cwd: repo, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`サーバーを用意できません\n${(r.stdout + r.stderr).slice(-1500)}`)
  const infoFile = join(server, 'minecircuit-server.json')
  const info = JSON.parse(readFileSync(infoFile, 'utf8'))
  if (t.kind === 'pack') {
    const without = new Set(split(opt.without))
    for (const [id, jar] of t.jars) if (!jar.meta.clientOnly && !without.has(id)) copyFileSync(join(t.dir, 'mods', jar.file), join(server, 'mods', safe(jar.file)))
    for (const file of t.parts) copyFileSync(join(t.dir, 'mods', file), join(server, 'mods', safe(file)))
    for (const name of ['config', 'defaultconfigs', 'kubejs', 'global_packs']) {
      rmSync(join(server, name), { recursive: true, force: true })
      if (existsSync(join(t.dir, name))) cpSync(join(t.dir, name), join(server, name), { recursive: true })
    }
    // 実物の設定とスクリプトを使う印。これがないと、比べるスクリプトが kubejs/ と config/ を消す
    info.ownFiles = true
  } else {
    // 比べるのに要る設定（起動のときにレシピを書き出させるなど）。実物の Modpack では、設定を変えない
    for (const [path, text] of suiteNames.flatMap((n) => Object.entries(SUITES[n].files ?? {}))) {
      mkdirSync(dirname(join(server, path)), { recursive: true })
      writeFileSync(join(server, path), text)
    }
  }
  return { server, info, infoFile }
}

/** サーバーに入っている Mod（ID → {version, file}）を読み、そのブロックの一覧をサーバーの情報に書く */
function readInstalled({ server, info, infoFile }) {
  const installed = new Map()
  const blocks = new Set()
  for (const file of readdirSync(join(server, 'mods')).filter((n) => n.endsWith('.jar'))) {
    const bytes = readFileSync(join(server, 'mods', file))
    const meta = modMeta(bytes)
    if (meta?.id) installed.set(meta.id, { version: meta.version, file })
    for (const id of blockIds(bytes)) blocks.add(id)
  }
  info.blocks = [...blocks].sort()
  writeFileSync(infoFile, JSON.stringify(info, null, 1))
  return installed
}

/** 起動できるまで、合わない Mod と、要る Mod がそろわない Mod を外す。外した Mod は dropped に入れる。Modpack では、計算する Mod は外さない */
async function bootWithout(s, t, dropped) {
  for (;;) {
    const installed = readInstalled(s)
    const log = await boot(s, t)
    if (log === null) return installed
    const ids = incompatibleMods(log).filter((id) => installed.has(id) && (t.kind === 'mod' ? !t.jars.has(id) : !MODS[id]))
    if (ids.length === 0) throw new Error(`サーバーが起動しません（${join(work, 'boot.log')}）。Mod の組み合わせが合わないときは、--only-needed か --without を付けてください。\n${log.split('\n').slice(-15).join('\n')}`)
    for (const id of ids) {
      say(`${id} ${installed.get(id).version} は、このサーバーでは起動しないので外す`)
      rmSync(join(s.server, 'mods', installed.get(id).file))
      dropped.push(`${id} ${installed.get(id).version}`)
    }
  }
}

/** 物を流し続ける設計図の測り方（supported.json の suites.<名前>.flow） */
const flowEnv = (f) => (f ? { FLOW_STEP: String(f.step), FLOW_WARM_SECONDS: String(f.warm), FLOW_SECONDS: String(f.seconds) } : {})
const memory = (t) => process.env.GAME_MEMORY ?? (t.kind === 'pack' ? '8G' : '3G')

/** 1度起動して止める。起動したら null、しなければログを返す。起動できない組み合わせを、比べる前に見つける。Mod の変換の結果も、ここで作られる */
async function boot({ server, info }, t) {
  const world = 'minecircuit-check'
  rmSync(join(server, world), { recursive: true, force: true })
  writeFileSync(join(server, 'server.properties'), [`level-name=${world}`, 'level-type=flat', 'generator-settings={"layers":[],"biome":"minecraft:the_void"}', 'generate-structures=false', 'online-mode=false', 'server-ip=127.0.0.1', `server-port=${await freePort()}`, 'max-tick-time=-1', 'view-distance=2'].join('\n') + '\n')
  const child = spawn(info.java, [`-Xmx${memory(t)}`, ...info.launch], { cwd: server, stdio: ['pipe', 'pipe', 'pipe'] })
  const timer = setTimeout(() => child.kill('SIGKILL'), 900_000)
  const log = []
  let ready = false
  child.stderr.on('data', (d) => log.push(String(d)))
  for await (const line of createInterface({ input: child.stdout })) {
    log.push(line)
    // 失敗すると、止まらずに残る Mod がある
    if (!ready && /Exception stopping the server|Failed to start the minecraft server/.test(line)) child.kill('SIGKILL')
    if (/Done \(/.test(line)) {
      ready = true
      child.stdin.write('stop\n')
      // 保存のあとも終わらない Mod がある
      setTimeout(() => child.kill('SIGKILL'), 90_000).unref()
    }
  }
  clearTimeout(timer)
  writeFileSync(join(work, 'boot.log'), log.join('\n'))
  return ready ? null : log.join('\n')
}

/** 同時に動かすための写し。書き換えないものはハードリンクにする */
function copyServer(server, n) {
  const to = join(work, 'servers', String(n))
  rmSync(to, { recursive: true, force: true })
  mkdirSync(to, { recursive: true })
  const shared = new Set(['mods', 'libraries', 'versions', '.fabric'])
  for (const name of readdirSync(server).filter((f) => f !== 'minecircuit-check' && f !== 'logs')) {
    const r = spawnSync('cp', [shared.has(name) ? '-al' : '-a', join(server, name), join(to, name)])
    if (r.status !== 0) throw new Error(`サーバーを写せません：${String(r.stderr)}`)
  }
  return to
}

function run(command, params, env, log) {
  return new Promise((done) => {
    const child = spawn(command, params, { cwd: repo, env: { ...process.env, ...env } })
    const out = []
    child.stdout.on('data', (d) => out.push(String(d)))
    child.stderr.on('data', (d) => out.push(String(d)))
    child.on('close', (code) => {
      writeFileSync(log, out.join(''))
      done({ code, text: out.join('') })
    })
  })
}

/** あいているポート。決まった番号だと、ほかのサーバーと重なったときに起動しない */
function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer().once('error', fail)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

/** 比べ方を1つ動かす。status：ok（違いなし）・differ（違いあり）・failed（動かなかった） */
async function runSuite({ name, dirs }, server, port, t, jobs) {
  const suite = SUITES[name]
  const rigs = join(work, 'rigs', name)
  const logs = join(work, 'logs')
  rmSync(rigs, { recursive: true, force: true })
  const env = { [suite.env]: rigs, MINECIRCUIT_MODPACK: server, ...suite.exportEnv, ...(t.kind === 'pack' ? { MINECIRCUIT_OWN_SCRIPTS: '1' } : {}) }
  say(`${suite.title}：試験台を書き出す`)
  const made = await run('npx', ['vitest', 'run', '--silent=true', `tests/verification/${suite.test}.test.ts`], env, join(logs, `${name}-export.log`))
  if (made.code !== 0) return [{ name, dir: '', status: 'failed', summary: `試験台を書き出せない（logs/${name}-export.log）` }]
  const results = []
  for (const dir of dirs) {
    const expected = join(rigs, dir, 'expected.json')
    if (existsSync(expected) && JSON.parse(readFileSync(expected, 'utf8')).rigs?.length === 0) {
      say(`${suite.title}（${dir}）：この Modpack の Mod だけで作れる試験台がない`)
      continue
    }
    const label = safe(`${name}${dir === '.' ? '' : `-${dir}`}`)
    say(`${suite.title}（${dir}）：ゲームと比べる`)
    const started = Date.now()
    const file = join(work, 'reports', `${label}.json`)
    rmSync(file, { force: true })
    const r = await run('node', [`scripts/gameCheck/${suite.runner}`, server, join(rigs, dir), file], { GAME_PORT: String(port), GAME_TIMEOUT_SCALE: String(jobs * (t.kind === 'pack' ? 4 : 1) * Number(process.env.GAME_TIMEOUT_SCALE ?? 1)), GAME_MEMORY: memory(t), ...(suite.settleTicks?.[dir] ? { SETTLE_TICKS: String(suite.settleTicks[dir]) } : {}), ...flowEnv(suite.flow) }, join(logs, `${label}.log`))
    const lines = r.text.split('\n').filter((l) => l.trim() && !/^(\s*[-–]|Picked up |\s{2})/.test(l))
    const status = r.code === 0 ? 'ok' : r.code === 1 ? 'differ' : 'failed'
    // 報告の形から違いを読めないときは、出力の行を使う
    const found = status === 'differ' ? differences(JSON.parse(readFileSync(file, 'utf8'))) : []
    const differ = status === 'differ' && found.length === 0 ? r.text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2)) : found
    results.push({ name, dir, status, seconds: Math.round((Date.now() - started) / 1000), summary: status === 'failed' ? lines[0] : lines.slice(0, 8).join(' / '), differ, log: `logs/${label}.log` })
    say(`${suite.title}（${dir}）：${{ ok: '違いなし', differ: '違いあり', failed: '動かなかった' }[status]}`)
  }
  return results
}

const t = await resolveTarget().catch((e) => {
  console.error(String(e.message ?? e))
  process.exit(2)
})
say(`${t.title}（Minecraft ${t.minecraft}、${t.loader}）`)

// 2. 確かめた版と比べる
const compared = []
const others = []
for (const [id, jar] of t.jars) {
  if (MODS[id]) compared.push(await compareMod(id, jar.bytes, jar.meta, t.minecraft))
  else {
    const { blocks, recipeTypes } = jarContents(jar.bytes)
    const kind = LIST.excluded.has(id) ? 'excluded' : Object.keys(blocks).length === 0 ? 'noBlocks' : 'new'
    others.push({ id, name: jar.meta.name, version: jar.meta.version, license: jar.meta.license, openLicense: isOpenLicense(jar.meta.license), kind, reason: LIST.excluded.get(id) ?? null, blocks: Object.keys(blocks).length, recipeTypes: recipeTypes.size })
  }
}
const allNames = [...new Set(compared.flatMap((m) => m.suites))]
const names = allNames.filter((n) => !opt.only || split(opt.only).includes(n))

let suites = names.map((name) => ({ name, skip: '--accept-eula を付けていないので、動かしていない' }))
const results = []
/** サーバーから外した、この版と合わない Mod */
const dropped = []
let serverError = null
if (opt['accept-eula'] && names.length > 0) {
  if (!['fabric', 'neoforge', 'forge'].includes(t.loader)) serverError = `${t.loader} のサーバーを用意する仕組みがない（あるのは Fabric・NeoForge・Forge）`
  else {
    try {
      say('サーバーを用意する')
      const s = await prepareServer(t, names)
      say('サーバーを1度起動する')
      const installed = await bootWithout(s, t, dropped)
      suites = chooseSuites(SUITES, names, installed, t.minecraft, t.kind === 'pack')
      if (opt.dir) suites = suites.map((x) => (x.dirs ? { ...x, dirs: x.dirs.filter((d) => d === opt.dir) } : x))
      const queue = suites.filter((x) => !x.skip)
      if (queue.length > 0) {
        for (const d of ['logs', 'reports']) mkdirSync(join(work, d), { recursive: true })
        const room = Math.max(1, Math.floor(totalmem() / 2 ** 30 / (parseInt(memory(t)) + 1)))
        const jobs = Math.min(queue.length, room, Number(opt.jobs ?? 3))
        await Promise.all(
          Array.from({ length: jobs }, async (_, n) => {
            const server = copyServer(s.server, n)
            for (let next = queue.shift(); next; next = queue.shift()) results.push(...(await runSuite(next, server, await freePort(), t, jobs)))
          }),
        )
      }
    } catch (e) {
      serverError = String(e.message ?? e)
    }
  }
}
// 前に同じフォルダで動かした結果のうち、今回動かしていないものは残す（--only で直した所だけを動かすため）
const reportFile = join(work, 'report.json')
const last = existsSync(reportFile) ? JSON.parse(readFileSync(reportFile, 'utf8')) : null
if (last?.title === t.title) {
  const again = new Set(results.map((r) => r.name))
  const kept = last.results.filter((r) => allNames.includes(r.name) && !again.has(r.name))
  results.push(...kept)
  suites = [...suites, ...last.skipped.filter((s) => !names.includes(s.name))].filter((s) => !kept.some((k) => k.name === s.name))
  for (const d of last.dropped) if (!dropped.includes(d)) dropped.push(d)
}
// 今回選ばなかった比べ方も、動かしていないものとして書く
const unselected = '--only で選んでいないので、動かしていない'
suites = suites.map((s) => (s.skip?.startsWith('--accept-eula') && opt['accept-eula'] ? { ...s, skip: unselected } : s))
for (const name of allNames) if (!results.some((r) => r.name === name) && !suites.some((s) => s.name === name)) suites.push({ name, skip: unselected })
results.sort((a, b) => allNames.indexOf(a.name) - allNames.indexOf(b.name))
const report = { title: t.title, kind: t.kind, minecraft: t.minecraft, loader: t.loader, clientOnly: t.clientOnly ?? [], notOnModrinth: t.notOnModrinth ?? [], compared, others, dropped, skipped: suites.filter((s) => s.skip), results, serverError, suites: Object.fromEntries(allNames.map((n) => [n, SUITES[n].title])) }
// 違いがあれば、確かめた版でも同じ試験台を動かし、この版だけの違いを分ける
const wrong = results.filter((r) => r.status === 'differ' && !r.sameAsBefore).map((r) => r.name)
const old = compared[0]
if (!opt.against && !opt['skip-before'] && opt['accept-eula'] && t.kind === 'mod' && wrong.length > 0 && old.kind === 'changed' && old.sameGame && old.base.modrinth) {
  say(`違いがあったので、確かめた版（${old.base.version}）でも同じ試験台を動かす`)
  opt.against = join(work, 'before')
  const args = [`${old.name} ${old.base.modrinth}`, opt.against, '--minecraft', t.minecraft, '--loader', t.loader, '--only', [...new Set(wrong)].join(), '--accept-eula', ...(opt['only-needed'] ? ['--only-needed'] : []), ...(opt.jobs ? ['--jobs', opt.jobs] : [])]
  spawnSync('node', [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' })
}
if (opt.against && existsSync(join(opt.against, 'report.json'))) {
  const before = JSON.parse(readFileSync(join(opt.against, 'report.json'), 'utf8'))
  for (const x of results) {
    const y = before.results.find((r) => r.name === x.name && r.dir === x.dir)
    if (y && y.status !== 'failed') x.sameAsBefore = (x.differ ?? []).filter((d) => y.differ.includes(d))
  }
}
writeFileSync(reportFile, JSON.stringify(report, null, 1))
writeFileSync(join(work, '報告.md'), writeReport(report))
console.log(`\n${basename(work)}/報告.md に書いた（${work}）`)
if (serverError) console.error(serverError)
process.exitCode = serverError || results.some((r) => r.status === 'failed') ? 2 : results.some((r) => r.status === 'differ') ? 1 : 0
