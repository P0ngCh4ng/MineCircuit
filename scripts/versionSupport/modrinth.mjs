// Modrinth から、Mod と Modpack の版を探して取り寄せる（docs/version-support.md）。ハッシュを確かめてから使う。
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { versionMatches } from './lib.mjs'

const API = 'https://api.modrinth.com/v2'

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'generic-client' } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`${url} を取り寄せられません（${res.status}）`)
  return res
}

/** 名前か slug の合う Mod か Modpack。なければ null */
export async function findProject(name) {
  const slug = name.trim().toLowerCase().replace(/\s+/g, '-')
  const direct = await get(`${API}/project/${encodeURIComponent(slug)}`)
  if (direct) return direct.json()
  const found = await (await get(`${API}/search?limit=10&query=${encodeURIComponent(name)}`)).json()
  const hit = found.hits.find((h) => h.title.toLowerCase() === name.trim().toLowerCase())
  return hit ? (await get(`${API}/project/${hit.project_id}`)).json() : null
}

/** 版を1つに決める。決まらなければ、候補を並べて止める */
export async function findVersion(slugs, want, { minecraft, loader }) {
  const all = []
  for (const slug of slugs) all.push(...((await (await get(`${API}/project/${encodeURIComponent(slug)}/version`))?.json()) ?? []))
  const fits = all.filter((v) => (!want || versionMatches(v.version_number, want)) && (!minecraft || v.game_versions.includes(minecraft)) && (!loader || v.loaders.includes(loader)))
  const exact = fits.filter((v) => v.version_number === want)
  const list = exact.length > 0 ? exact : fits
  const kinds = new Set(list.map((v) => `${v.game_versions.join()}|${v.loaders.filter((l) => l !== 'quilt').join()}`))
  if (list.length === 0) throw new Error(`${slugs.join('・')} の ${want ?? '版'} が Modrinth にありません。新しい版：${all.slice(0, 8).map((v) => v.version_number).join('、')}`)
  if (want && (list.length > 1 || kinds.size > 1)) {
    const rows = list.slice(0, 15).map((v) => `- ${v.version_number}（Minecraft ${v.game_versions.join('・')}、${v.loaders.join('・')}）`)
    throw new Error(`合う版が ${list.length} 個あります。版をもっと詳しく書くか、--minecraft と --loader を付けてください。\n${rows.join('\n')}`)
  }
  return list[0]
}

/** ハッシュを確かめて保存する。もうあれば取り寄せない */
export async function download(file, path) {
  const ok = (b) => createHash('sha512').update(b).digest('hex') === file.hashes.sha512
  if (existsSync(path) && ok(readFileSync(path))) return readFileSync(path)
  const data = Buffer.from(await (await get(file.url)).arrayBuffer())
  if (!ok(data)) throw new Error(`${file.url} のハッシュが合いません`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  return data
}

export const primaryFile = (version) => version.files.find((f) => f.primary) ?? version.files[0]

/** dir の外を指さない場所だけを返す */
function inside(dir, path) {
  const to = resolve(dir, path)
  if (!to.startsWith(resolve(dir) + sep)) throw new Error(`Modpack のファイルの場所がおかしいので止めます：${path}`)
  return to
}

/** .mrpack を、サーバーで使う形のフォルダに広げる。返すのは Minecraft とローダーの版 */
export async function unpackModpack(bytes, dir) {
  const files = unzipSync(bytes)
  const index = JSON.parse(strFromU8(files['modrinth.index.json']))
  const skipped = []
  const wanted = index.files.filter((f) => f.path.endsWith('.jar') && f.path.startsWith('mods/'))
  const queue = [...wanted]
  const failed = []
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let f = queue.pop(); f; f = queue.pop()) {
        if (f.env?.server === 'unsupported') {
          skipped.push(f.path)
          continue
        }
        const url = f.downloads.find((u) => new URL(u).hostname === 'cdn.modrinth.com')
        if (!url) failed.push(f.path)
        else await download({ url, hashes: f.hashes }, inside(dir, f.path))
      }
    }),
  )
  for (const root of ['overrides/', 'server-overrides/']) {
    for (const [name, data] of Object.entries(files)) {
      if (!name.startsWith(root) || name.endsWith('/')) continue
      const to = inside(dir, name.slice(root.length))
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, data)
    }
  }
  const loader = ['fabric-loader', 'neoforge', 'forge', 'quilt-loader'].find((l) => index.dependencies[l])
  return { minecraft: index.dependencies.minecraft, loader: loader?.replace('-loader', ''), loaderVersion: index.dependencies[loader], clientOnly: skipped, notOnModrinth: failed, dir: join(dir) }
}

/** そのローダーの、Minecraft の版に合う新しい版 */
export async function loaderVersionFor(minecraft, loader) {
  if (loader === 'fabric') return (await (await get(`https://meta.fabricmc.net/v2/versions/loader/${minecraft}`)).json()).find((l) => l.loader.stable).loader.version
  // Forge は、その Minecraft の版で一番新しい版（setup.mjs が選ぶ）
  if (loader === 'forge') return ''
  const [, minor, patch = '0'] = minecraft.split('.')
  return `${minor}.${patch}.`
}
