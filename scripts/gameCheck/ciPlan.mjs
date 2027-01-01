// 変わったファイルから、ゲームと比べる組を選ぶ（docs/create-verification.md「プルリクエストで自動で比べる」）。
//
//   git diff --name-only <前> <後> | node scripts/gameCheck/ciPlan.mjs
//   node scripts/gameCheck/ciPlan.mjs --only <all か、supported.json の suites の名前,名前>
//
// 選んだ組を JSON で出す。GITHUB_OUTPUT があれば、そこにも書く（.github/workflows/game-check.yml）。
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = posix.join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (path) => readFileSync(posix.join(repo, path), 'utf8')
const isFile = (path) => existsSync(posix.join(repo, path)) && statSync(posix.join(repo, path)).isFile()

/** 変わると、全部の比べ方が変わりうるファイル */
const COMMON = /^(scripts\/gameCheck\/(setup\.mjs|servers\.json|ciPlan\.mjs|ciRun\.mjs|knownDifferences\.json)|scripts\/versionSupport\/(support\.mjs|lib\.mjs|modrinth\.mjs|supported\.json)|\.github\/workflows\/game-check\.yml|package-lock\.json)$/
/** 全部の Mod の計算を読み込む所。ここから先をたどると、どの Mod の変更でも全部の比べ方が選ばれる */
const REGISTRY = 'src/calc/builtinPlugins.ts'

const usedBy = new Map()
/** ファイルが読み込むファイルを、先まで全部集める */
export function filesUsedBy(start) {
  const known = usedBy.get(start)
  if (known) return known
  const seen = new Set()
  usedBy.set(start, seen)
  const queue = [start]
  while (queue.length > 0) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (file === REGISTRY || !/\.(ts|mjs)$/.test(file)) continue
    const text = read(file)
    for (const [, path] of text.matchAll(/(?:\bfrom|\bimport|\bimport\()\s*'(\.[^']+)'/g)) {
      const base = posix.join(dirname(file), path.replace(/\?.*$/, ''))
      const found = [base, `${base}.ts`, `${base}/index.ts`].find(isFile)
      if (found) queue.push(found)
    }
    // サーバーに入れるスクリプトは、名前で読む（ae2Nodes.js など）
    if (file.startsWith('scripts/gameCheck/')) {
      for (const name of readdirSync(posix.join(repo, 'scripts/gameCheck'))) if (/\.(js|java)$/.test(name) && text.includes(name)) queue.push(`scripts/gameCheck/${name}`)
    }
  }
  return seen
}

/** 変わったファイルに関係する比べ方の名前 */
export function suitesFor(files, { suites }) {
  if (files.some((f) => COMMON.test(f))) return Object.keys(suites)
  const folder = (f) => /^src\/calc\/([^/]+)\//.exec(f)?.[1]
  // 単体テストは計算を変えない。ほかは、読み込んでいないファイルでも、同じ Mod のフォルダなら関係するとみなす
  const folders = new Set(files.filter((f) => !/\.test\.ts$/.test(f)).map(folder).filter(Boolean))
  return Object.entries(suites)
    .filter(([, suite]) => {
      const used = [...filesUsedBy(`tests/verification/${suite.test}.test.ts`), ...filesUsedBy(`scripts/gameCheck/${suite.runner}`)]
      const own = new Set([...suite.needs.map((id) => id.replace(/_/g, '')), ...used.map(folder)])
      return files.some((f) => used.includes(f)) || [...folders].some((d) => own.has(d))
    })
    .map(([name]) => name)
}

/** 比べ方を、Minecraft の版とフォルダごとの組にする。Modrinth にない Mod が要る組は unavailable に入れる */
export function jobsFor(names, { mods, suites }, servers) {
  const jobs = []
  const unavailable = []
  for (const name of names) {
    const suite = suites[name]
    for (const minecraft of Object.keys(suite.dirs)) {
      const checked = (id) => mods[id].checked.find((c) => c.minecraft === minecraft && c.modrinth)
      const missing = suite.needs.filter((id) => !checked(id))
      if (missing.length > 0) {
        unavailable.push({ name, title: suite.title, minecraft, missing: missing.map((id) => mods[id].name) })
        continue
      }
      // この比べ方を持つ Mod を、渡す名前に使う
      const id = [...suite.needs].reverse().find((n) => mods[n].suites.includes(name))
      const { modrinth, loader } = checked(id)
      // servers.json のサーバーに入っている Mod だけで済む組は、そのサーバーを使う。ほかは、起動しない組み合わせを避けるため、要る Mod だけを入れる
      const base = Object.values(servers).find((s) => s.minecraft === minecraft && s.loader === loader)
      const onlyNeeded = !suite.needs.every((n) => mods[n].modrinth.some((slug) => Object.hasOwn(base?.mods ?? {}, slug)))
      // フォルダが 2 つ以上ある比べ方は、フォルダごとに分けて同時に動かす
      const dirs = suite.dirs[minecraft]
      for (const dir of dirs) jobs.push({ name, dir, title: dirs.length > 1 ? `${suite.title}・${dir}` : suite.title, minecraft, loader, target: `${id} ${modrinth}`, onlyNeeded, without: suite.without ?? [] })
    }
  }
  return { jobs, unavailable }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const supported = JSON.parse(read('scripts/versionSupport/supported.json'))
  const at = process.argv.indexOf('--only')
  let names
  if (at > 0) {
    const only = process.argv[at + 1]
    names = only === 'all' ? Object.keys(supported.suites) : only.split(',').map((s) => s.trim())
    const unknown = names.filter((n) => !Object.hasOwn(supported.suites, n))
    if (unknown.length > 0) {
      console.error(`supported.json の suites にない名前：${unknown.join('・')}`)
      process.exit(2)
    }
  } else names = suitesFor(readFileSync(0, 'utf8').split('\n').filter(Boolean), supported)
  const { jobs, unavailable } = jobsFor(names, supported, JSON.parse(read('scripts/gameCheck/servers.json')))
  console.log(JSON.stringify(jobs, null, 1))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `jobs=${JSON.stringify(jobs)}\n`)
  const lines = [
    jobs.length === 0 ? '計算に関わる変更がないので、ゲームとの比較は動かさない。' : `ゲームと比べる組：${jobs.length} 個`,
    ...jobs.map((j) => `- ${j.title}（${j.minecraft}）`),
    ...(unavailable.length > 0 ? ['', '自動では比べられない組（Modrinth から取れない Mod が要る）：', ...unavailable.map((u) => `- ${u.title}（${u.minecraft}）：${u.missing.join('・')}`)] : []),
  ]
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  else console.error(lines.join('\n'))
}
