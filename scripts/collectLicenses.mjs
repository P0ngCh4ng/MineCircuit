// 配布物に入るもの（npm と Rust のライブラリ、規則を読み取った Mod）のライセンスの表示を1つのファイルにまとめる。
// 使い方：npm ci のあと、node scripts/collectLicenses.mjs（Rust の cargo が要る。crate のソースを crates.io から取り寄せる）
// 出力：src/view/licenses/thirdPartyLicenses.txt（画面の「ライセンス」で出す）
// 依存を変えたら作り直す。古いままだと src/view/licenses/thirdPartyLicenses.test.ts が失敗する
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TEXTS = join(ROOT, 'scripts/licenseTexts')
const OUT = join(ROOT, 'src/view/licenses/thirdPartyLicenses.txt')

/** 配布する OS（.github/workflows/desktop.yml と #348） */
const TARGETS = ['x86_64-pc-windows-msvc', 'aarch64-apple-darwin', 'x86_64-apple-darwin']

/** 型だけに使い、配布物に入らない npm のパッケージ */
const NPM_NOT_SHIPPED = new Set(['typescript'])

/** ライセンスのファイルが入っていないものと、代わりに使う文。crate: は同じ作者の crate のファイル */
const FALLBACKS = [
  [/^@tauri-apps\/plugin-/, 'crate:tauri-plugin-dialog'],
  [/^(objc2|objc2-.*|block2|dispatch2)$/, 'objc2.txt'],
  [/^webview2-com(-macros|-sys)?$/, 'webview2-com.txt'],
  [/^alloc-stdlib$/, 'crate:alloc-no-stdlib'],
  [/^selectors$/, 'crate:cssparser'],
]

const LICENSE_FILE = /^(licen[sc]e|copying|unlicense|copyright|notice)/i

/** `MIT OR Apache-2.0` のように MIT を選べるか */
const canChooseMit = (expression) => !/\bAND\b/.test(expression) && expression.split(/\s+OR\s+|\s*\/\s*/).includes('MIT')

const normalize = (text) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()

const readText = (path) => normalize(readFileSync(path, 'utf8'))

/** フォルダにあるライセンスの文。MIT を選べるときは MIT のファイルだけ */
function licenseTexts(dir, expression) {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && LICENSE_FILE.test(f.name) && !f.name.endsWith('.spdx'))
    .map((f) => f.name)
    .sort()
  const mit = canChooseMit(expression) ? files.filter((f) => /mit/i.test(f)) : []
  return (mit.length > 0 ? mit : files).map((f) => readText(join(dir, f)))
}

function npmPackages() {
  const { packages } = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))
  return Object.entries(packages)
    .filter(([path, p]) => path !== '' && !p.dev)
    .map(([path, p]) => ({ name: path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length), path, ...p }))
    .filter((p) => !NPM_NOT_SHIPPED.has(p.name))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license,
      source: `https://www.npmjs.com/package/${p.name}`,
      texts: licenseTexts(join(ROOT, p.path), p.license),
    }))
}

function cratePackages() {
  const cargo = (args) =>
    execFileSync('cargo', args, { cwd: join(ROOT, 'src-tauri'), encoding: 'utf8', maxBuffer: 1 << 28 })
  const shipped = new Set()
  for (const target of TARGETS) {
    const tree = cargo(['tree', '--locked', '-e', 'normal', '--target', target, '--prefix', 'none', '-f', '{p}'])
    for (const line of tree.split('\n')) {
      const m = /^(\S+) v(\S+)/.exec(line)
      if (m) shipped.add(`${m[1]} ${m[2]}`)
    }
  }
  return JSON.parse(cargo(['metadata', '--locked', '--format-version', '1']))
    .packages.filter((p) => p.source !== null && shipped.has(`${p.name} ${p.version}`))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? '',
      source: `https://crates.io/crates/${p.name}/${p.version}`,
      texts: licenseTexts(dirname(p.manifest_path), p.license ?? ''),
    }))
}

const crates = cratePackages()

/** 文が入っていないものに、FALLBACKS の文を付ける */
function withFallback(item) {
  if (item.texts.length > 0) return item
  const fallback = FALLBACKS.find(([name]) => name.test(item.name))?.[1]
  const texts = fallback?.startsWith('crate:')
    ? crates.find((c) => c.name === fallback.slice('crate:'.length))?.texts
    : fallback && [readText(join(TEXTS, fallback))]
  if (!texts?.length) throw new Error(`${item.name} ${item.version} のライセンスの文が見つかりません。FALLBACKS に足してください`)
  return { ...item, texts }
}

const fixed = (name, license, source, file) => ({ name, version: '', license, source, texts: [readText(join(TEXTS, file))] })

const sections = [
  {
    title: 'Mod（規則と数値を読み取って書き直したもの。画像・モデル・翻訳は含まない）',
    items: [
      fixed('Create', 'MIT（コードだけ）', 'https://github.com/Creators-of-Create/Create', 'create.txt'),
      fixed('Create Fabric', 'MIT（コードだけ）', 'https://github.com/Fabricators-of-Create/create', 'create-fabric.txt'),
      fixed('Create Crafts & Additions', 'MIT', 'https://github.com/mrh0/createaddition', 'createaddition.txt'),
    ],
  },
  { title: '画面と計算（ブラウザ版・デスクトップ版）', items: npmPackages().map(withFallback) },
  {
    title: 'デスクトップ版だけ',
    items: [
      fixed('Rust の標準ライブラリ', 'MIT OR Apache-2.0', 'https://github.com/rust-lang/rust', 'rust.txt'),
      fixed('Microsoft Edge WebView2 SDK', 'BSD-3-Clause', 'https://www.nuget.org/packages/Microsoft.Web.WebView2', 'webview2-sdk.txt'),
      ...crates.map(withFallback),
    ],
  },
]

const label = (item) => [item.name, item.version].filter(Boolean).join(' ')
const RULE = '='.repeat(72)
const out = [
  'MineCircuit が使っているもののライセンス',
  '',
  'このファイルは scripts/collectLicenses.mjs で作る。手で直さない。',
  '同じ文のライセンスは、1つにまとめて最後に載せる。[ ] の数字が文の番号。',
  'ソースコードは、それぞれの URL から入手できる（MPL-2.0 のものを含む。どれも改変していない）。',
]
/** 文 → 番号 */
const numbers = new Map()
const users = []
for (const { title, items } of sections) {
  out.push('', RULE, title, RULE, '')
  for (const item of items.sort((a, b) => (label(a) < label(b) ? -1 : 1))) {
    const refs = item.texts.map((text) => {
      if (!numbers.has(text)) {
        numbers.set(text, numbers.size + 1)
        users.push([])
      }
      const n = numbers.get(text)
      users[n - 1].push(label(item))
      return n
    })
    out.push(`- ${label(item)} | ${item.license} | ${item.source} [${[...new Set(refs)].join(', ')}]`)
  }
}
for (const [text, n] of numbers) {
  out.push('', RULE, `[${n}] ${[...new Set(users[n - 1])].join(', ')}`, RULE, '', text)
}
if (!existsSync(dirname(OUT))) mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, `${out.join('\n')}\n`)
console.log(`${OUT}：${sections.reduce((n, s) => n + s.items.length, 0)} 件、文 ${numbers.size} 種類`)
