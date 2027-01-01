// 比べ方を1つ、ゲームと比べる（docs/create-verification.md「プルリクエストで自動で比べる」）。
//
//   node scripts/gameCheck/ciRun.mjs '<ciPlan.mjs が出した1組の JSON>' <作業用のフォルダ>
//
// - 違いがあるか、動かなかったら、もう1回だけ動かす。2回とも出た違いだけを失敗にする。1回だけの違いも書く。
// - 理由の分かっている違いは knownDifferences.json に書く。失敗にしない。
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 測った値は回ごとに少し変わるので、ゲームの値を除いて同じ違いかを見る */
const sameKey = (text) => text.replace(/ゲーム(は)? ?-?[\d.]+/g, 'ゲーム')

/** 1回目と2回目の違いを分ける。known は [{ match, reason }]。match は違いの文に含まれる文字 */
export function judge(first, second, known) {
  const reasonOf = (d) => known.find((k) => d.includes(k.match))?.reason
  const again = new Set(second.map(sameKey))
  const before = new Set(first.map(sameKey))
  const fresh = first.filter((d) => !reasonOf(d))
  return {
    known: first.filter(reasonOf).map((d) => ({ text: d, reason: reasonOf(d) })),
    wrong: fresh.filter((d) => again.has(sameKey(d))),
    once: [...fresh.filter((d) => !again.has(sameKey(d))), ...second.filter((d) => !reasonOf(d) && !before.has(sameKey(d)))],
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const job = JSON.parse(process.argv[2])
  const work = resolve(process.argv[3])
  const repo = fileURLToPath(new URL('../..', import.meta.url))
  const known = JSON.parse(readFileSync(new URL('./knownDifferences.json', import.meta.url), 'utf8'))[job.name]?.[job.minecraft] ?? []

  /** 1回動かす。error は、比べられなかった理由 */
  const attempt = () => {
    rmSync(join(work, 'report.json'), { force: true })
    const args = [job.target, work, '--minecraft', job.minecraft, '--loader', job.loader, '--only', job.name, '--dir', job.dir, '--skip-before', '--accept-eula', ...(job.onlyNeeded ? ['--only-needed'] : []), ...(job.without.length > 0 ? ['--without', job.without.join()] : [])]
    spawnSync('node', ['scripts/versionSupport/support.mjs', ...args], { cwd: repo, stdio: 'inherit' })
    if (!existsSync(join(work, 'report.json'))) return { results: [], differ: [], error: '報告ができなかった' }
    const report = JSON.parse(readFileSync(join(work, 'report.json'), 'utf8'))
    const failed = report.results.filter((r) => r.status === 'failed')
    for (const r of report.results) if (r.log) console.log(`::group::${r.name} ${r.dir}\n${readFileSync(join(work, r.log), 'utf8')}\n::endgroup::`)
    const empty = report.results.filter((r) => r.status === 'differ' && r.differ.length === 0)
    const error =
      report.serverError ? report.serverError
      : failed.length > 0 ? failed.map((r) => `${r.dir}：${r.summary}`).join(' / ')
      : empty.length > 0 ? `${empty.map((r) => r.dir).join('・')}：違いの中身を読めない`
      : report.results.length === 0 ? `比べなかった（${report.skipped.map((s) => s.skip).join(' / ')}）`
      : null
    return { results: report.results, differ: report.results.flatMap((r) => (r.differ ?? []).map((d) => `${r.dir === '.' ? '' : `${r.dir} `}${d}`)), error }
  }

  let first = attempt()
  const unknown = (a) => a.error || a.differ.some((d) => !known.some((k) => d.includes(k.match)))
  let last = first
  let note = ''
  if (unknown(first)) {
    console.log('違いがあるか、動かなかったので、もう1回動かす')
    last = attempt()
    // 1回目が動かなかったときは、2回目だけで決める
    if (first.error) {
      note = `1回目は動かなかった：${first.error.split('\n')[0]}`
      first = last
    }
  }
  const { wrong, once, known: explained } = judge(first.differ, last.differ, known)
  const bad = last.error !== null || wrong.length > 0
  const list = (head, items) => (items.length === 0 ? [] : ['', `${head}（${items.length} 個）：`, ...items.slice(0, 50).map((d) => `- ${d}`), ...(items.length > 50 ? [`- ほか ${items.length - 50} 個`] : [])])
  const lines = [
    `### ${bad ? '失敗' : '合格'}：${job.title}（${job.minecraft}）`,
    '',
    ...last.results.map((r) => `- ${r.dir}：${r.summary}`),
    ...(last.error ? ['', `比べられなかった：${last.error}`] : []),
    ...(note ? ['', note] : []),
    ...list('ゲームと違う', wrong),
    ...list('2回のうち1回だけ違った。失敗にはしない', once),
    ...list('理由の分かっている違い', explained.map((k) => `${k.text}（${k.reason}）`)),
  ]
  console.log(lines.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  process.exitCode = bad ? 1 : 0
}
