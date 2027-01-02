// Modpack に合わせた、画面なしの Minecraft サーバーを用意する（servers.json）。計算に関わる Mod だけを入れる。
//
//   node scripts/gameCheck/setup.mjs <servers.json の名前> <サーバーのフォルダ> [--accept-eula]
//
// - 名前の代わりに、servers.json の1つ分と同じ形の .json のパスも渡せる（scripts/versionSupport/support.mjs が作る）。
// - サーバーのフォルダはリポジトリの外に置く。もう用意できていれば、足りない物だけを取り寄せる。
// - --accept-eula は、利用者が Minecraft の利用規約（https://aka.ms/MinecraftEULA）に同意したときだけ付ける。
// - 取り寄せ先：Mojang（server.jar とクライアントの jar）、Fabric・NeoForge・Forge、Modrinth（Mod）。どれも公式の配布元。ハッシュを確かめる。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { unzipSync } from 'fflate'

const PROFILES = JSON.parse(readFileSync(new URL('./servers.json', import.meta.url), 'utf8'))
const args = process.argv.slice(2)
const acceptEula = args.includes('--accept-eula')
const [name, dirArg] = args.filter((a) => !a.startsWith('--'))
const profile = name?.endsWith('.json') ? JSON.parse(readFileSync(name, 'utf8')) : Object.hasOwn(PROFILES, name ?? '') ? PROFILES[name] : null
if (!profile || !dirArg) {
  console.error(`使い方: node scripts/gameCheck/setup.mjs <${Object.keys(PROFILES).join(' | ')}> <サーバーのフォルダ> [--accept-eula]`)
  process.exit(2)
}
const dir = resolve(dirArg)
mkdirSync(join(dir, 'mods'), { recursive: true })

/** 取り寄せる。URL は公式の配布元だけ。Forge の配布元は、ある物にも 404 を返すことがあるので、間を空けて tries 回まで試す（10 回で 7 分ほど）。いくつも同時に動くので、間をばらす */
async function get(url, tries = 10) {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'generic-client' } })
      if (!res.ok) throw new Error(`${url} を取り寄せられません（${res.status}）`)
      return res
    } catch (e) {
      if (n >= tries) throw e
      await new Promise((done) => setTimeout(done, n * 8000 * (0.8 + Math.random() * 0.4)))
    }
  }
}
const json = async (url) => (await get(url)).json()

/** ハッシュを確かめて保存する。同じ物がもうあれば取り寄せない */
async function download(url, file, algorithm, want, tries) {
  const hash = (b) => createHash(algorithm).update(b).digest('hex')
  if (existsSync(file) && hash(readFileSync(file)) === want) return
  const data = Buffer.from(await (await get(url, tries)).arrayBuffer())
  if (hash(data) !== want) throw new Error(`${url} のハッシュが合いません`)
  writeFileSync(file, data)
}

/** 決めた版の Java。環境変数 JAVA_17・JAVA_21 があれば、それを使う */
function javaPath(version) {
  const root = '/usr/lib/jvm'
  const env = process.env[`JAVA_${version}`]
  if (env) return env
  const found = existsSync(root) ? readdirSync(root).find((d) => new RegExp(`^java-${version}-openjdk`).test(d)) : undefined
  if (!found) throw new Error(`Java ${version} がありません。apt-get install -y openjdk-${version}-jre-headless で入れてください`)
  return join(root, found, 'bin', 'java')
}

function run(java, params) {
  const r = spawnSync(java, params, { cwd: dir, encoding: 'utf8', maxBuffer: 2 ** 28 })
  if (r.status !== 0) throw new Error(`${params.join(' ')} が失敗しました\n${(r.stdout + r.stderr).slice(-2000)}`)
}

const MODRINTH = 'https://api.modrinth.com/v2'

/** 版の一覧から、このサーバーで動く物を新しい順に */
async function versions(project) {
  const q = `game_versions=${encodeURIComponent(JSON.stringify([profile.minecraft]))}&loaders=${encodeURIComponent(JSON.stringify([profile.loader]))}`
  return json(`${MODRINTH}/project/${encodeURIComponent(project)}/version?${q}`)
}

/** servers.json の Mod と、それが必要とする Mod を集める。版を決めていない物は、一番新しい物にする */
async function resolveMods() {
  const chosen = new Map()
  const add = async (project, pinned) => {
    const list = await versions(project)
    const v = pinned === null ? list[0] : list.find((x) => x.version_number === pinned)
    if (!v) throw new Error(`${project} の ${pinned ?? 'この版で動く物'} が Modrinth にありません`)
    if (chosen.has(v.project_id)) return
    chosen.set(v.project_id, v)
    return v
  }
  const queue = []
  for (const [project, pinned] of Object.entries(profile.mods)) queue.push(await add(project, pinned))
  while (queue.length > 0) {
    for (const d of queue.shift().dependencies) {
      if (d.dependency_type !== 'required' || !d.project_id || chosen.has(d.project_id)) continue
      const v = await add(d.project_id, null)
      if (v) queue.push(v)
    }
  }
  return [...chosen.values()]
}

async function installFabric(java, meta) {
  await download(meta.downloads.server.url, join(dir, 'server.jar'), 'sha1', meta.downloads.server.sha1)
  if (!existsSync(join(dir, 'fabric-server-launch.jar'))) {
    const [installer] = await json('https://meta.fabricmc.net/v2/versions/installer')
    writeFileSync(join(dir, 'installer.jar'), Buffer.from(await (await get(installer.url)).arrayBuffer()))
    run(java, ['-jar', 'installer.jar', 'server', '-dir', dir, '-mcversion', profile.minecraft, '-loader', profile.loaderVersion])
  }
  return ['-jar', 'fabric-server-launch.jar', 'nogui']
}

/** インストーラーが使う部品を、先に並べて取る。Forge の配布元は応答が遅く、インストーラーに任せると時間切れで失敗する */
async function libraries(installer) {
  const zip = unzipSync(readFileSync(installer), { filter: (e) => e.name === 'install_profile.json' || e.name === 'version.json' })
  const all = Object.values(zip).flatMap((b) => JSON.parse(Buffer.from(b).toString('utf8')).libraries ?? [])
  const queue = all.map((l) => l.downloads?.artifact).filter((a) => a?.url && a.sha1 && !a.path.split('/').includes('..'))
  const work = async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      const file = join(dir, 'libraries', a.path)
      mkdirSync(dirname(file), { recursive: true })
      // Forge の配布元は、ある部品にも 404 を返すことがある。よその部品は、ほかの公式の配布元にもあるので、順に試す。中身は sha1 で確かめる
      const urls = [a.url, `https://maven.neoforged.net/releases/${a.path}`, `https://repo1.maven.org/maven2/${a.path}`]
      for (let n = 0; ; n++) {
        try {
          await download(urls[n % urls.length], file, 'sha1', a.sha1, 1)
          break
        } catch (e) {
          if (n >= 17) throw new Error(`${a.url} と、ほかの配布元から取り寄せられません`, { cause: e })
          // 3 か所を試すごとに、待つ時間を延ばす（合わせて約 4 分）
          if (n % urls.length === urls.length - 1) await new Promise((done) => setTimeout(done, (n + 1) * 5000))
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, work))
}

/** NeoForge か Forge。版は、loaderVersion で始まる一番新しい物 */
async function installForgeLike(java) {
  const [base, artifact, group] =
    profile.loader === 'neoforge' ? ['https://maven.neoforged.net/releases/net/neoforged/neoforge', 'neoforge', 'neoforged']
    // NeoForge の 1.20.1 の版。Forge 47.1 の Mod がそのまま動く
    : profile.loaderVersion.startsWith('47.1.') ? ['https://maven.neoforged.net/releases/net/neoforged/forge', 'forge', 'neoforged']
    : ['https://maven.minecraftforge.net/net/minecraftforge/forge', 'forge', 'minecraftforge']
  // Forge の版は「<Minecraft の版>-<Forge の版>」
  const want = profile.loader === 'neoforge' ? profile.loaderVersion : `${profile.minecraft}-${profile.loaderVersion}`
  const xml = await (await get(`${base}/maven-metadata.xml`)).text()
  const version = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]).filter((v) => v.startsWith(want) && !v.includes('beta')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
  if (!version) throw new Error(`${profile.loader} ${profile.loaderVersion} がありません`)
  const argsFile = join('libraries', 'net', group, artifact, version, 'unix_args.txt')
  // インストーラーは途中で失敗しても unix_args.txt を残すので、最後まで終わった印を別に置く
  const done = join(dir, `installed-${version}`)
  if (!existsSync(done)) {
    const url = `${base}/${version}/${artifact}-${version}-installer.jar`
    await download(url, join(dir, 'installer.jar'), 'sha1', (await (await get(`${url}.sha1`)).text()).trim())
    await libraries(join(dir, 'installer.jar'))
    run(java, ['-jar', 'installer.jar', '--installServer', dir])
    writeFileSync(done, '')
  }
  return [`@${argsFile}`, 'nogui']
}

const java = javaPath(profile.java)
const manifest = await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')
const meta = await json(manifest.versions.find((v) => v.id === profile.minecraft).url)
// アプリの計算が本体のレシピとタグを読めるように、クライアントの jar をランチャーと同じ場所に置く。サーバーは使わない
const clientDir = join(dir, 'versions', profile.minecraft)
mkdirSync(clientDir, { recursive: true })
await download(meta.downloads.client.url, join(clientDir, `${profile.minecraft}.jar`), 'sha1', meta.downloads.client.sha1)
const launch = profile.loader === 'fabric' ? await installFabric(java, meta) : await installForgeLike(java)
const mods = await resolveMods()
const files = new Set()
for (const v of mods) {
  const file = v.files.find((f) => f.primary) ?? v.files[0]
  // ファイル名は配布元が決めた文字列なので、フォルダの外へ出ないように、使える文字だけにする
  const safe = `${v.project_id}-${file.filename.replace(/[^\w.+-]/g, '_')}`
  files.add(safe)
  await download(file.url, join(dir, 'mods', safe), 'sha512', file.hashes.sha512)
}
// 前に入れた、今は使わない版を消す（mods/ はこのスクリプトのもの）
for (const f of readdirSync(join(dir, 'mods'))) if (!files.has(f)) rmSync(join(dir, 'mods', f), { recursive: true })
// 入れた Mod のブロックの ID。jar の blockstates のファイル名から取る（中身は開かない）
const blocks = new Set()
for (const f of files) {
  unzipSync(readFileSync(join(dir, 'mods', f)), {
    filter: (e) => {
      const m = /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(e.name)
      if (m) blocks.add(`${m[1]}:${m[2]}`)
      return false
    },
  })
}
if (acceptEula) writeFileSync(join(dir, 'eula.txt'), 'eula=true\n')
writeFileSync(join(dir, 'minecircuit-server.json'), JSON.stringify({ name: basename(name, '.json'), title: profile.title, minecraft: profile.minecraft, loader: profile.loader, java, launch, blocks: [...blocks].sort() }, null, 1))
console.log(`${profile.title}：Minecraft ${profile.minecraft}、Mod ${mods.length} 個`)
for (const v of mods) console.log(`- ${v.name}（${v.version_number}）`)
