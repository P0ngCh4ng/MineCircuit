// 版の対応（docs/version-support.md）のうち、通信もサーバーも使わない部分。support.mjs が使う。
import { strFromU8, unzipSync } from 'fflate'

/** 聞かずにソースを取り寄せてよいライセンスか（docs/create-astral-mods.md「これから」）。jar の表示で見るので、読む前に LICENSE の本文も見る */
export function isOpenLicense(text) {
  if (!text || /all rights reserved|\barr\b|\bNC\b|jerk|terrarium|computercraft/i.test(text)) return false
  return /\b(MIT|Apache|[AL]?GPL|MPL|BSD|CC0|Unlicense|GNU)/i.test(text)
}

/** zip の中のファイル → CRC。中身は開かない */
export function zipCrcs(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('zip ではありません')
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const crcs = new Map()
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('zip の一覧が壊れています')
    const nameLength = view.getUint16(at + 28, true)
    const name = strFromU8(bytes.subarray(at + 46, at + 46 + nameLength))
    if (!name.endsWith('/')) crcs.set(name, view.getUint32(at + 16, true))
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return crcs
}

/** jar が足すブロックの ID。blockstates のファイル名から取る */
export const blockIds = (bytes) => [...zipCrcs(bytes).keys()].flatMap((n) => /^assets\/([^/]+)\/blockstates\/(.+)\.json$/.exec(n)?.slice(1).join(':') ?? [])

/** Fabric が「この版と合わない」と出した Mod の ID */
export const incompatibleMods = (log) => [...new Set([...log.matchAll(/- Mod '[^']*' \(([^)]+)\) \S+ (?:requires|is incompatible with)/g)].map((m) => m[1]))]

const pick = (bytes, test) => unzipSync(bytes, { filter: (f) => test(f.name) })
const field = (text, name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(text)?.[1]

/** jar の中の、Mod の ID・版・ライセンス。Mod でなければ null */
export function modMeta(bytes) {
  const files = pick(bytes, (n) => /^(fabric\.mod\.json|META-INF\/(neoforge\.)?mods\.toml|META-INF\/MANIFEST\.MF)$/.test(n))
  const text = (name) => (files[name] ? strFromU8(files[name]) : null)
  const fabric = text('fabric.mod.json')
  if (fabric !== null) {
    let json
    try {
      json = JSON.parse(fabric)
    } catch {
      // 文字列の中に改行のある fabric.mod.json がある。ゲームは読めるが JSON.parse は読めない
      json = { id: field(fabric, 'id'), version: field(fabric, 'version'), name: field(fabric, 'name'), license: field(fabric, 'license'), environment: field(fabric, 'environment') }
    }
    return { id: json.id, version: json.version, name: json.name ?? json.id, license: [json.license ?? ''].flat().join(' / ').replace(/\s+/g, ' '), loader: 'fabric', clientOnly: json.environment === 'client' }
  }
  const toml = text('META-INF/neoforge.mods.toml') ?? text('META-INF/mods.toml')
  if (toml === null) return null
  const value = (name) => new RegExp(`^\\s*${name}\\s*=\\s*["']([^"']*)["']`, 'm').exec(toml)?.[1]
  const version = value('version') ?? ''
  const manifest = /^Implementation-Version:\s*(.+?)\s*$/m.exec(text('META-INF/MANIFEST.MF') ?? '')?.[1]
  return {
    id: value('modId'),
    version: version.includes('${') ? (manifest ?? version) : version,
    name: value('displayName') ?? value('modId'),
    license: value('license') ?? '',
    loader: files['META-INF/neoforge.mods.toml'] ? 'neoforge' : 'forge',
    clientOnly: false,
  }
}

function addProps(props, key) {
  for (const part of key.split(',')) {
    const [name, value] = part.split('=')
    if (name && value !== undefined) (props[name] ??= new Set()).add(value)
  }
}
function addWhen(props, when) {
  for (const [name, value] of Object.entries(when ?? {})) {
    if (name === 'OR' || name === 'AND') for (const w of value) addWhen(props, w)
    else for (const v of String(value).split('|')) (props[name] ??= new Set()).add(v)
  }
}

/** jar の中身のうち、版を比べるのに使うもの。jars は中に入った jar（Tech Reborn の RebornCore など） */
export function jarContents(bytes) {
  const classes = new Map()
  const collect = (data) => {
    for (const [name, crc] of zipCrcs(data)) if (name.endsWith('.class')) classes.set(name, crc)
    for (const inner of Object.values(pick(data, (n) => /^META-INF\/(jars|jarjar)\/[^/]+\.jar$/.test(n)))) collect(inner)
  }
  collect(bytes)
  const data = new Map([...zipCrcs(bytes)].filter(([n]) => n.startsWith('data/')))
  const blocks = {}
  for (const [name, file] of Object.entries(pick(bytes, (n) => /^assets\/[^/]+\/blockstates\/.+\.json$/.test(n)))) {
    const [, namespace, , ...rest] = name.split('/')
    const props = {}
    try {
      const json = JSON.parse(strFromU8(file))
      for (const key of Object.keys(json.variants ?? {})) addProps(props, key)
      for (const part of json.multipart ?? []) addWhen(props, part.when)
    } catch {
      // 読めない見た目のファイルは、名前だけを使う
    }
    blocks[`${namespace}:${rest.join('/').slice(0, -'.json'.length)}`] = Object.fromEntries(Object.keys(props).sort().map((p) => [p, [...props[p]].sort()]))
  }
  const recipeTypes = new Set()
  for (const file of Object.values(pick(bytes, (n) => /^data\/[^/]+\/recipes?\/.+\.json$/.test(n)))) {
    const type = field(strFromU8(file), 'type')
    if (type) recipeTypes.add(type.includes(':') ? type : `minecraft:${type}`)
  }
  return { classes, data, blocks, recipeTypes }
}

/** a にあって b にないもの、b だけにあるもの、両方にあって違うもの */
function compareMaps(a, b) {
  return {
    added: [...b.keys()].filter((k) => !a.has(k)).sort(),
    removed: [...a.keys()].filter((k) => !b.has(k)).sort(),
    changed: [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k)).sort(),
  }
}

/** クラスのファイル → クラスの名前（中のクラスは、外のクラスの名前） */
export const className = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/(\$.*)?\.class$/, '')

/** 2つの版の違い */
export function diffContents(before, after) {
  const blockMap = (c) => new Map(Object.entries(c.blocks).map(([id, p]) => [id, JSON.stringify(p)]))
  const types = (c) => new Map([...c.recipeTypes].map((t) => [t, 0]))
  const recipes = compareMaps(types(before), types(after))
  return { blocks: compareMaps(blockMap(before), blockMap(after)), classes: compareMaps(before.classes, after.classes), data: compareMaps(before.data, after.data), recipeTypes: { added: recipes.added, removed: recipes.removed } }
}

/**
 * 変わったクラスを出典に持つ規則。rules は ID → { source }。
 * check：出典のクラスが変わった規則。unknown：出典にクラスの名前がなく、変わったか分からない規則。
 */
export function affectedRules(rules, before, after, classes) {
  const known = new Set([...before.classes.keys(), ...after.classes.keys()].map(className))
  const touched = new Set([...classes.added, ...classes.removed, ...classes.changed].map(className))
  const check = []
  const unknown = []
  const cited = new Set()
  for (const [id, { source }] of Object.entries(rules)) {
    if (source.startsWith('このアプリ')) continue
    const names = [...new Set(source.match(/[A-Z][A-Za-z0-9]*/g) ?? [])].filter((n) => known.has(n))
    for (const n of names) cited.add(n)
    const hit = names.filter((n) => touched.has(n))
    if (hit.length > 0) check.push({ id, classes: hit })
    else if (names.length === 0) unknown.push(id)
  }
  return { check, unknown, others: [...touched].filter((n) => !cited.has(n)).sort() }
}

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** 「Create 6.0.9」を名前と版に分ける。版は、数字の入った最後の語。なければ null */
export function splitTarget(text) {
  const words = text.trim().split(/\s+/)
  const last = words.at(-1)
  return words.length > 1 && /\d/.test(last) ? { name: words.slice(0, -1).join(' '), version: last } : { name: words.join(' '), version: null }
}

/** 表の中の Mod。ID・名前・Modrinth の名前のどれかが合うもの */
export function findMod(mods, name) {
  return Object.entries(mods).find(([id, m]) => [id, m.name, ...m.modrinth].some((n) => norm(n) === norm(name)))?.[0] ?? null
}

/** 版の番号に want が区切りどおりに入っているか（6.0.1 は 6.0.10 に合わない） */
export function versionMatches(number, want) {
  const escaped = want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return number === want || new RegExp(`(^|[^0-9.])${escaped}($|[^0-9.]|\\.(?![0-9]))`).test(number)
}

/** 比べる相手にする、確かめた版。同じ Minecraft とローダーのものを先に選ぶ */
export function baselineOf(checked, minecraft, loader) {
  const score = (c) => (c.minecraft === minecraft ? 2 : 0) + (c.loader === loader ? 1 : 0)
  return [...checked].sort((a, b) => score(b) - score(a))[0]
}

/** docs/create-astral-mods.md の表から、対応したもの・これから・計算しないものの ID を読む */
export function readModList(doc) {
  const lists = { supported: new Map(), todo: new Set(), excluded: new Map() }
  let section = ''
  for (const line of doc.split('\n')) {
    if (line.startsWith('## ')) section = line
    const cells = line.startsWith('|') ? line.split('|').map((c) => c.trim()) : []
    const at = cells.findIndex((c) => /^`[^`]+`$/.test(c))
    const id = at > 0 ? cells[at].slice(1, -1) : null
    if (section.includes('対応したもの') && id) lists.supported.set(id, cells[at + 1])
    else if (section.includes('これから') && id) lists.todo.add(id)
    else if (section.includes('計算しないもの')) {
      if (id) lists.excluded.set(id, cells.at(-2))
      else for (const m of line.matchAll(/（`([^`]+)`）/g)) lists.excluded.set(m[1], 'ブロックを足さない')
    }
  }
  return lists
}

/** この版で動かす比べ方。skip は動かさない理由。suite.mayMiss の Mod はなくてもよい（その Mod のブロックを使う試験台だけを除く） */
export function chooseSuites(suites, names, installed, minecraft, ownFiles) {
  return names.map((name) => {
    const suite = suites[name]
    const missing = suite.needs.filter((id) => !installed.has(id) && !suite.mayMiss?.includes(id))
    if (!suite.dirs[minecraft]) return { name, skip: `Minecraft ${minecraft} 用の試験台がない（あるのは ${Object.keys(suite.dirs).join('・')}）` }
    if (missing.length > 0) return { name, skip: `サーバーに ${missing.join('・')} がない` }
    if (ownFiles && suite.changesConfig === true) return { name, skip: '設定かスクリプトを書き換えるので、実物の Modpack では動かさない' }
    const dirs = suite.dirs[minecraft].filter((d) => !(ownFiles && Array.isArray(suite.changesConfig) && suite.changesConfig.includes(d)))
    return { name, dirs }
  })
}

/** 比べるスクリプトの報告（形はスクリプトごとに違う）から、違いを 1 つ 1 行の文で集める */
export function differences(report) {
  const found = []
  const text = (d) => (typeof d === 'string' ? d : JSON.stringify(d))
  const walk = (value, label) => {
    if (Array.isArray(value)) for (const v of value) walk(v, label)
    else if (value && typeof value === 'object') {
      const own = [label, typeof value.id === 'string' ? value.id : ''].filter(Boolean).join(' ')
      // 置き方の報告（place.mjs）は、1 通りごとに結果を持つ
      if (value.result === 'differ') found.push(own)
      for (const [key, v] of Object.entries(value)) {
        if (/^(differ|onlyApp|onlyGame|otherType)$/.test(key) && Array.isArray(v)) found.push(...v.map((d) => `${own}${own && ' '}${key === 'differ' ? '' : `${key} `}${text(d)}`))
        else if (key === 'differ' && typeof v === 'number' && v !== 0) found.push(`${own} 数の違い ${v}`.trim())
        else walk(v, own)
      }
    }
  }
  walk(report, '')
  return found
}
