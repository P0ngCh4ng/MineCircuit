// support.mjs の結果を「報告.md」の文にする（docs/version-support.md「報告の読み方」）。

const some = (list, n = 40) => (list.length === 0 ? 'なし' : `${list.slice(0, n).map((x) => `\`${x}\``).join('、')}${list.length > n ? `、ほか ${list.length - n} 個` : ''}`)

function modSection(m) {
  const head = `### ${m.name} ${m.version}\n\n確かめた版：${m.base.version}（Minecraft ${m.base.minecraft}、${m.base.loader}）。規則の書類：${m.docs.map((d) => `docs/${d}`).join('・')}\n`
  if (m.kind === 'same') return `${head}\njar は確かめた版と同じ。見直すものはない。\n`
  if (m.kind === 'noOldJar') return `${head}\n確かめた版の jar が手元にないので、違いを調べていない。その jar を入れたフォルダを \`--old\` で渡す。\n`
  const { blocks, classes, data, recipeTypes } = m.diff
  return [
    head,
    ...(m.sameGame ? [] : ['Minecraft かローダーが違うので、中身が同じクラスも違うものとして数えられる。規則は全部見直す。', '']),
    '| 項目 | 増えた | 減った | 変わった |',
    '| --- | --- | --- | --- |',
    `| ブロック | ${blocks.added.length} | ${blocks.removed.length} | ${blocks.changed.length} |`,
    `| クラス | ${classes.added.length} | ${classes.removed.length} | ${classes.changed.length} |`,
    `| データ（レシピ・タグなど） | ${data.added.length} | ${data.removed.length} | ${data.changed.length} |`,
    '',
    `- 増えたブロック：${some(blocks.added)}`,
    `- 減ったブロック：${some(blocks.removed)}`,
    `- 状態が変わったブロック：${some(blocks.changed)}`,
    `- 増えたレシピの種類：${some(recipeTypes.added)}。減った種類：${some(recipeTypes.removed)}`,
    `- 見直す規則（出典のクラスが変わった）${m.rules.check.length} 個：${some(m.rules.check.map((r) => r.id))}`,
    `- 変わったか分からない規則（出典にクラスの名前がない）${m.rules.unknown.length} 個：${some(m.rules.unknown)}`,
    `- 規則の出典に出てこない、変わったクラス ${m.rules.others.length} 個：${some(m.rules.others)}`,
    `- ソース：${m.openLicense ? '公開ライセンスと表示されている。LICENSE の本文を見てから読む' : '公開ライセンスと表示されていない。取り寄せる前に、利用者に聞く'}（${m.license || '表示なし'}）`,
    '- 全部の名前は report.json にある',
    '',
  ].join('\n')
}

const gameChanged = (m) => m.kind === 'noOldJar' || (m.kind === 'changed' && (m.diff.blocks.added.length + m.diff.blocks.removed.length + m.diff.blocks.changed.length > 0 || m.rules.check.length + m.rules.unknown.length > 0))

/** 基準（docs/version-support.md「終える基準」）ごとの、コマンドで分かったこと。終わったかどうかは、ここでは決めない */
function criteria(r) {
  const changed = r.compared.filter((m) => m.kind === 'changed')
  const count = (f) => changed.reduce((n, m) => n + f(m), 0)
  const noOld = r.compared.filter((m) => m.kind === 'noOldJar')
  const bad = r.results.filter((x) => x.status !== 'ok')
  const game =
    r.serverError ? 'サーバーで比べられなかった（下の「ゲームとの比較」）'
    : r.results.length === 0 ? 'まだ比べていない'
    : `${r.results.length} 組を比べた。違いなし ${r.results.length - bad.length} 組、違いあり ${bad.filter((x) => x.status === 'differ').length} 組、動かなかった ${bad.filter((x) => x.status === 'failed').length} 組。動かしていない比べ方 ${r.skipped.length} 個`
  const factory = r.results.filter((x) => x.name === 'create-factories')
  const look = r.compared.filter(gameChanged)
  const rows = [
    ['1. 全部のブロックに分類がある', `増えたブロック ${count((m) => m.diff.blocks.added.length)} 個、減ったブロック ${count((m) => m.diff.blocks.removed.length)} 個、状態が変わったブロック ${count((m) => m.diff.blocks.changed.length)} 個の分類を見直す`],
    ['2. 規則の全部に出典とテストがある', `見直す規則 ${count((m) => m.rules.check.length)} 個、変わったか分からない規則 ${count((m) => m.rules.unknown.length)} 個`],
    ['3. 規則と状態がゲームと合う', game],
    ['4. 実際に使う規模の設計図 5 つが合う', factory.length === 0 ? 'この実行では比べていない' : factory.every((x) => x.status === 'ok') ? '違いなし（Create の設計図）' : '違いか失敗がある'],
    ['5. 利用者がゲームで見る', look.length === 0 ? '要らない（規則もブロックも同じ）' : `規則かブロックが変わった見込み：${look.map((m) => m.name).join('、')}。見直して、どちらも変わっていなければ要らない`],
    ['6. 前の版との違いを全部書き出した', noOld.length === 0 ? '書き出した（下の「確かめた版との違い」）。1 つずつ「計算に入れた」か「影響なし（理由）」を付ける' : `${noOld.map((m) => m.name).join('、')} は、前の版の jar がなく書き出せない`],
    ['7. 前に完了した版の結果が変わっていない', 'コードを直したあとに確かめる（前の版の名前で、同じコマンドを動かす）'],
  ]
  if (r.kind === 'pack') {
    const fresh = r.others.filter((o) => o.kind === 'new')
    rows.push(['8. 全部の Mod が分かれている', fresh.length === 0 ? '分かれている' : `分けていない Mod ${fresh.length} 個（下の「まだ分けていない Mod」）`])
    rows.push(['9. 実物の設定とスクリプトで比べた', r.results.length === 0 ? 'まだ比べていない' : '比べた。残った違いの 1 つずつに理由を書く'])
  }
  return rows
}

export function writeReport(r) {
  const fresh = r.others.filter((o) => o.kind === 'new')
  const out = [
    `# ${r.title} の対応の報告`,
    '',
    `Minecraft ${r.minecraft}、${r.loader}。終える基準と、次にすることは docs/version-support.md。`,
    '',
    '## 基準ごとの今の状態',
    '',
    '| 基準 | 分かったこと |',
    '| --- | --- |',
    ...criteria(r).map(([a, b]) => `| ${a} | ${b} |`),
    '',
  ]
  const same = r.compared.filter((m) => m.kind === 'same')
  if (r.compared.length > 0) out.push('## 確かめた版との違い', '', ...(same.length > 1 ? [`jar が同じ：${same.map((m) => `${m.name} ${m.version}`).join('、')}`, ''] : []), ...r.compared.filter((m) => m.kind !== 'same' || same.length <= 1).map(modSection))
  if (fresh.length > 0) {
    out.push('## まだ分けていない Mod', '', '「計算する」「計算しない（理由）」「未対応」のどれかに分ける。', '', '| Mod | ID | 版 | ブロック | レシピの種類 | ソース |', '| --- | --- | --- | --- | --- | --- |')
    out.push(...fresh.map((o) => `| ${o.name} | \`${o.id}\` | ${o.version} | ${o.blocks} | ${o.recipeTypes} | ${o.openLicense ? '公開ライセンスの表示' : '利用者に聞く'}（${o.license || '表示なし'}） |`), '')
  }
  if (r.kind === 'mod') for (const o of r.others.filter((x) => x.kind !== 'new')) out.push(`${o.name}（\`${o.id}\`）は計算しない：${o.reason ?? 'ブロックを足さない'}。`, '')
  if (r.kind === 'pack') {
    const rest = r.others.filter((o) => o.kind !== 'new')
    out.push(`計算しないと決めてある Mod ${rest.filter((o) => o.kind === 'excluded').length} 個。ブロックを足さない Mod ${rest.filter((o) => o.kind === 'noBlocks').length} 個。`, '')
    if (r.notOnModrinth.length > 0) out.push(`Modrinth から取れなかった jar：${some(r.notOnModrinth)}`, '')
  }
  out.push('## ゲームとの比較', '')
  if (r.serverError) out.push('サーバーで比べられなかった。', '', '```', r.serverError, '```', '')
  if (r.results.length > 0) {
    out.push('| 比べ方 | 結果 | 秒 | 内容 |', '| --- | --- | --- | --- |')
    out.push(...r.results.map((x) => `| ${r.suites[x.name]}${x.dir && x.dir !== '.' ? `（${x.dir}）` : ''} | ${{ ok: '違いなし', differ: '違いあり', failed: '動かなかった' }[x.status]} | ${x.seconds ?? ''} | ${(x.summary ?? '').replaceAll('|', '｜')} |`), '')
    for (const x of r.results.filter((y) => y.status === 'differ')) {
      const old = new Set(x.sameAsBefore ?? [])
      const rows = (x.differ ?? []).filter((d) => !old.has(d))
      const list = (ds) => [...ds.slice(0, 100).map((d) => `- ${d.slice(0, 400)}`), ...(ds.length > 100 ? [`- ほか ${ds.length - 100} 個（report.json）`] : [])]
      out.push(`### 違い：${r.suites[x.name]}（${x.dir}）`, '', `全部の出力は ${x.log}。`, '')
      if (x.sameAsBefore) out.push(`この版だけの違い ${rows.length} 個。前の版でも同じ違い ${old.size} 個。`, '')
      out.push(...list(rows), '')
      if (old.size > 0) out.push('前の版でも同じ：', '', ...list([...old]), '')
    }
  }
  if (r.dropped.length > 0) out.push(`この版と合わないので、サーバーから外した Mod：${some(r.dropped)}`, '')
  if (r.skipped.length > 0) out.push('動かしていない比べ方：', '', ...r.skipped.map((s) => `- ${r.suites[s.name]}：${s.skip}`), '')
  return `${out.join('\n')}\n`
}
