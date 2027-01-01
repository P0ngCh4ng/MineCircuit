// Modpack 1 つの対応の進み具合（packs/<名前>.json）の、通信のいらない部分。コマンドは pack.mjs（docs/version-support.md「Modpack 全体の仕組み」）。
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 計算する Mod ごとに確かめる基準。番号は docs/version-support.md「終える基準」 */
export const CRITERIA = {
  blocks: '1. 全部のブロックに分類がある',
  rules: '2. 規則の全部に出典とテストがある',
  game: '3. 動く・止まる規則と全部の状態が、ゲームと合う',
  factories: '4. 実際に使う規模の設計図 5 つが、ゲームと合う',
  diff: '6. 前の版との違いを全部書き出し、1 つずつ「計算に入れた」か「影響なし（理由）」を付けた',
  regression: '7. 前に完了した版の結果が変わっていない',
}

/** same：前の結果を使う / update：版が違う / new：計算を新しく作る / excluded：計算しない / unsupported：未対応 / unsorted：まだ分けていない */
export const STATUS = { same: '済み（確かめた版と同じ jar）', update: '版の違いを直す', new: '新しく計算を作る', excluded: '計算しない', unsupported: '未対応', unsorted: 'まだ分けていない' }

const working = (m) => m.status === 'update' || m.status === 'new'
/** その Mod に要る基準。前の版がない Mod に、前の版との違いはない */
export const criteriaOf = (m) => Object.keys(CRITERIA).filter((c) => m.status === 'update' || c !== 'diff')

export const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '')

const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 12)

/** 報告（support.mjs の report.json）を、進み具合に合わせる。同じ版の Mod の記録は残し、版が変わった Mod はやり直しにする。known：ほかの Modpack で「計算しない」と決めた Mod（ID → 理由） */
export function mergeReport(old, name, report, known = new Map()) {
  const mods = {}
  const keep = (id, row, status, reason) => {
    const before = old?.mods[id]
    const base = { name: row.name, version: row.version, license: row.license || '', openLicense: row.openLicense === true }
    // 対応の途中で supported.json に足すと、報告では「確かめた版と同じ」になる。基準の記録は消さない
    if (before && before.version === row.version && before.status !== 'unsorted' && !(before.status === 'same' && status !== 'same')) mods[id] = { ...before, ...base }
    else mods[id] = { ...base, status, ...(reason ? { reason } : {}) }
  }
  for (const m of report.compared) {
    keep(m.id, m, m.kind === 'same' ? 'same' : 'update')
    mods[m.id].suites = m.suites
  }
  for (const o of report.others) {
    const reason = o.kind === 'excluded' ? (o.reason ?? '計算しないと決めてある') : o.kind === 'noBlocks' ? 'ブロックを足さない' : known.get(o.id)
    keep(o.id, o, reason ? 'excluded' : 'unsorted', reason)
  }
  for (const file of report.notOnModrinth) keep(file, { name: file, version: '', license: '' }, 'unsorted')
  for (const file of report.notOnModrinth) mods[file].noJar = true

  const suites = {}
  for (const key of Object.keys(report.suites)) {
    const runs = report.results.filter((r) => r.name === key)
    const skip = report.skipped.find((s) => s.name === key)?.skip
    const status = runs.some((r) => r.status === 'failed') ? 'failed' : runs.some((r) => r.status === 'differ') ? 'differ' : runs.length > 0 ? 'ok' : 'skipped'
    const differ = runs.flatMap((r) => r.differ ?? [])
    const now = { title: report.suites[key], status, ...(skip ? { skip } : {}), ...(status === 'differ' ? { differ: differ.length, hash: hash([...differ].sort()) } : {}) }
    const before = old?.suites[key]
    // 違いか飛ばした理由が前と同じときだけ、前に書いた理由を残す
    if (before?.explained && before.status === status && before.hash === now.hash && before.skip === now.skip) now.explained = before.explained
    suites[key] = now
  }
  const changed = JSON.stringify(old?.suites) !== JSON.stringify(suites)
  return { name, title: report.title, minecraft: report.minecraft, loader: report.loader, mods, suites, serverError: report.serverError, user: changed ? null : (old?.user ?? null), finished: null }
}

/** 計算に関わらない所。絵・翻訳・メニュー・クエスト */
const IGNORED = /^(kubejs\/assets\/|kubejs\/(probe|exported)\/|config\/(fancymenu|ftbquests)\/)/
/** Modpack のフォルダの Mod と設定の、ファイルごとのハッシュ。Mod は jar か、packwiz の .pw.toml（ハッシュが書いてある）から読む。改行の違いは見ない */
export function fingerprint(folder) {
  const mods = {}
  const files = {}
  for (const f of readdirSync(join(folder, 'mods'))) {
    const bytes = () => readFileSync(join(folder, 'mods', f))
    if (f.endsWith('.jar')) mods[f] = createHash('sha1').update(bytes()).digest('hex')
    else if (f.endsWith('.pw.toml')) {
      const text = bytes().toString('utf8')
      const get = (key) => new RegExp(`^${key} = ["'](.*)["']\\s*$`, 'm').exec(text)?.[1]
      if (get('hash-format') !== 'sha1') throw new Error(`${f} のハッシュが sha1 でない`)
      mods[get('filename')] = get('hash')
    }
  }
  for (const d of ['config', 'configureddefaults', 'defaultconfigs', 'kubejs', 'global_packs']) {
    if (!existsSync(join(folder, d))) continue
    for (const e of readdirSync(join(folder, d), { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue
      const path = join(e.parentPath, e.name)
      const name = path.slice(join(folder, '/').length).replaceAll('\\', '/')
      if (!IGNORED.test(name)) files[name] = createHash('sha256').update(readFileSync(path).toString('latin1').replaceAll('\r\n', '\n')).digest('hex').slice(0, 12)
    }
  }
  return { mods, files }
}

/** 完了した版の Modpack と比べる。同じ jar と同じ設定は前の結果を使い、増えたか変わったものだけを残りにする */
export function fromFinished(base, name, print, versions) {
  if (!base.finished) throw new Error(`「${base.name}」は、まだ完了していない`)
  const changes = (a, b) => [...Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => [k, k in a ? '変わった' : '増えた']), ...Object.keys(a).filter((k) => !(k in b)).map((k) => [k, '減った'])]
  const mods = {}
  for (const [file, how] of changes(base.print.mods, print.mods)) if (how !== '減った') mods[file] = { name: file, version: '', license: '', openLicense: false, status: 'unsorted' }
  const files = Object.fromEntries(changes(base.print.files, print.files).map(([f, how]) => [f, { how }]))
  const removedMods = changes(base.print.mods, print.mods).filter(([, how]) => how === '減った').map(([f]) => f)
  for (const f of removedMods) files[`mods/${f}`] = { how: '減った' }
  return { name, title: name, ...versions, base: base.name, sameMods: Object.keys(print.mods).length - Object.keys(mods).length, mods, files, suites: {}, serverError: null, user: null, finished: null, print }
}

const settled = (s) => s.status === 'ok' || (s.status !== 'failed' && Boolean(s.explained))
/** 理由のない違い・失敗・飛ばした比べ方 */
const openSuites = (pack, names = Object.keys(pack.suites)) => names.filter((n) => !pack.suites[n] || !settled(pack.suites[n]))

/** まだ足りないもの。上から順に進める。wait：利用者の返事がないと進めない */
export function remaining(pack) {
  const tasks = []
  const all = Object.entries(pack.mods)
  const unsorted = all.filter(([, m]) => m.status === 'unsorted')
  if (unsorted.length > 0) tasks.push({ kind: 'sort', mods: unsorted.map(([id]) => id), text: `分けていない Mod ${unsorted.length} 個を、「計算する」「計算しない」「未対応」に分ける` })
  const files = Object.entries(pack.files ?? {}).filter(([, f]) => !f.explained)
  if (files.length > 0) tasks.push({ kind: 'files', mods: [], files: files.map(([f, { how }]) => `${f}（${how}）`), text: `前の版と違う設定とスクリプト ${files.length} 個が、計算に関わるか調べる` })
  const ask = all.filter(([, m]) => working(m) && !m.openLicense && !m.permission)
  const active = all.filter(([, m]) => working(m) && (m.openLicense || m.permission))
  // 版の違いを先に直す。その中では、ほかの Mod の土台になる、比べ方の多い Mod から
  const rank = ([, m]) => (m.status === 'update' ? 1000 : 0) + (m.suites?.length ?? 0)
  for (const [id, m] of active.sort((a, b) => rank(b) - rank(a))) {
    const missing = criteriaOf(m).filter((c) => !m.criteria?.[c])
    if (missing.length > 0) tasks.push({ kind: 'mod', mods: [id], missing, text: `${m.name} ${m.version}：${STATUS[m.status]}。残りの基準 ${missing.length} 個` })
  }
  if (pack.serverError) tasks.push({ kind: 'server', mods: [], text: `サーバーで比べられなかった：${pack.serverError.split('\n')[0]}` })
  const open = openSuites(pack)
  if (open.length > 0) tasks.push({ kind: 'settings', mods: [], suites: open, text: `9. Modpack の設定のままの比べ方 ${open.length} 個に、違い・失敗・飛ばしたものが残っている` })
  if (ask.length > 0) tasks.push({ kind: 'ask', wait: true, mods: ask.map(([id]) => id), text: `公開ライセンスでない Mod ${ask.length} 個のソースを読んでよいか、利用者に聞く` })
  // 利用者に見てもらうのは、ほかが全部終わってから 1 回だけ。規則もブロックも変わっていなければ要らない（基準 5）
  if (tasks.length === 0 && !pack.user && all.some(([, m]) => working(m))) tasks.push({ kind: 'user', wait: true, mods: all.filter(([, m]) => working(m)).map(([id]) => id), text: '5. 変わった Mod を 1 枚の設計図にまとめ、利用者にゲームで 1 回見てもらう' })
  return tasks
}

const need = (ok, text) => {
  if (!ok) throw new Error(text)
}
const modOf = (pack, id) => {
  need(pack.mods[id], `${id} は、この Modpack にない`)
  return pack.mods[id]
}
const evidence = (text) => need(typeof text === 'string' && text.trim().length >= 5, '理由か、確かめたこと（PR・書類・数）を書いてください')

/** Mod を分ける */
export function sortMod(pack, id, status, reason) {
  const m = modOf(pack, id)
  need(['new', 'excluded', 'unsupported'].includes(status), '分け方は new・excluded・unsupported のどれか')
  evidence(reason)
  need(!m.noJar || status === 'unsupported', `${id} は jar がない。Modpack のフォルダを --folder で渡すか、unsupported にする`)
  need(status !== 'unsupported' || m.noJar || (!m.openLicense && m.permission !== true), 'unsupported にできるのは、ソースを読む許可がない Mod と、jar が手に入らない Mod だけ')
  const { criteria: _, ...rest } = m
  pack.mods[id] = { ...rest, status, reason }
}

/** 利用者の返事。「読まない」なら未対応にする */
export function answerLicense(pack, id, yes, reason) {
  const m = modOf(pack, id)
  evidence(reason)
  if (yes) pack.mods[id] = { ...m, permission: true, permissionNote: reason }
  else sortMod(pack, id, 'unsupported', reason)
}

/** 基準を 1 つ満たしたと書く。ゲームとの比較は、報告に違いが残っていると書けない */
export function recordCriterion(pack, id, criterion, text) {
  const m = modOf(pack, id)
  need(working(m), `${id} は「${STATUS[m.status]}」なので、基準を書かない`)
  need(criteriaOf(m).includes(criterion), `基準は ${criteriaOf(m).join('・')} のどれか`)
  evidence(text)
  if (criterion === 'game') {
    need((m.suites ?? []).length > 0, `${id} の比べ方が supported.json にない。足してから、もう一度 start を動かす`)
    const open = openSuites(pack, m.suites)
    need(open.length === 0, `比べ方に、理由のない違い・失敗・飛ばしたものがある：${open.join('・')}`)
  }
  m.criteria = { ...m.criteria, [criterion]: text }
}

/** 残った違いか、飛ばした比べ方に理由を付ける */
export function explainSuite(pack, name, text) {
  const s = pack.suites[name]
  need(s, `${name} という比べ方はない`)
  need(s.status !== 'failed', `${name} は動いていない。直して動かす`)
  need(s.status !== 'ok', `${name} に違いはない`)
  evidence(text)
  s.explained = text
}

/** 前の版と違う設定かスクリプトを、計算に入れたか、影響がない理由を書く */
export function explainFile(pack, file, text) {
  need(pack.files?.[file], `${file} は、前の版と違うファイルにない`)
  evidence(text)
  pack.files[file].explained = text
}

export function recordUser(pack, text) {
  evidence(text)
  const left = remaining(pack).filter((t) => t.kind !== 'user')
  need(left.length === 0, `先に終えること：${left[0]?.text}`)
  pack.user = text
}

export function finish(pack, date) {
  const left = remaining(pack)
  need(left.length === 0, `まだ終わっていない：${left.map((t) => t.text).join(' / ')}`)
  pack.finished = date
}

const cell = (s) => String(s ?? '').replaceAll('|', '｜').replaceAll('\n', ' ')
/** 人が読む一覧（docs/modpacks/<名前>.md） */
export function packPage(pack) {
  const tasks = remaining(pack)
  const all = Object.entries(pack.mods)
  const out = [`# ${pack.title} の対応`, '', '<!-- scripts/versionSupport/pack.mjs が書く。手で直さない -->', '', `Minecraft ${pack.minecraft}、${pack.loader}。Mod ${all.length + (pack.sameMods ?? 0)} 個。状態：${pack.finished ? `完了（${pack.finished}）` : `途中（残り ${tasks.length} 件）`}。`, '']
  if (tasks.length > 0) out.push('## 残り', '', ...tasks.map((t, i) => `${i + 1}. ${t.text}${t.wait ? '（利用者の返事が要る）' : ''}`), '')
  for (const [status, title] of Object.entries(STATUS)) {
    const list = all.filter(([, m]) => m.status === status)
    if (list.length === 0) continue
    const crit = status === 'update' || status === 'new'
    out.push(`## ${title}（${list.length} 個）`, '', `| Mod | ID | 版 | ${crit ? '満たした基準' : '理由'} |`, '| --- | --- | --- | --- |')
    out.push(...list.map(([id, m]) => `| ${cell(m.name)} | \`${id}\` | ${cell(m.version)} | ${crit ? `${criteriaOf(m).filter((c) => m.criteria?.[c]).length}/${criteriaOf(m).length}` : cell(m.reason)} |`), '')
  }
  if (pack.base) out.push('## 前の版と同じもの', '', `「${pack.base}」と同じ jar の Mod ${pack.sameMods} 個は、その版の結果を使う。`, '')
  const files = Object.entries(pack.files ?? {})
  if (files.length > 0) out.push('## 前の版と違う設定とスクリプト', '', '| ファイル | 違い | 計算への影響 |', '| --- | --- | --- |', ...files.map(([f, x]) => `| \`${cell(f)}\` | ${x.how} | ${cell(x.explained)} |`), '')
  const suites = Object.values(pack.suites)
  if (suites.length > 0) out.push('## Modpack の設定のままの比較', '', '| 比べ方 | 結果 | 理由 |', '| --- | --- | --- |', ...suites.map((s) => `| ${cell(s.title)} | ${{ ok: '違いなし', differ: `違い ${s.differ} 個`, failed: '動かなかった', skipped: '動かしていない' }[s.status]} | ${cell(s.explained ?? s.skip)} |`), '')
  if (pack.note) out.push('## 結果の書類', '', pack.note, '')
  if (pack.user) out.push('## 利用者のゲームでの確認', '', pack.user, '')
  return out.join('\n')
}
