// Create のほかの種類のレシピ（作業台・精錬・石切り・アドオンの機械・Custom Machinery）の中身を、ゲームが読んだものと比べる。
// 使うのは recipeContents.mjs。ゲームの行は recipeDump.js の OTHER。

/** スクリプトのレシピは、ID を KubeJS とアプリがそれぞれ決めるので、ID を外して比べる */
export const byScript = (id) => /^kubejs:(?:script|custom_machine)\/|^[a-z0-9_.-]+:kjs[_/]/.test(id)
/** 中身まで比べる種類（gameType の名前）。recipeDump.js の OTHERS と同じにする。ほかの種類は、あるかどうかだけを比べる */
export const WITH_CONTENTS = /^(?:smelting|blasting|smoking|crafting|stonecutting)$|^create:mechanical_crafting$|createaddition|^(?:rolling|charging|liquid_burning)$|^estrogen:centrifuging$|^createbigcannons:melting$|custommachinery/
const sorted = (ids) => [...new Set(ids)].sort()
const list = (s) => (s ? s.split(',') : [])
/** `/` で並べた ID を分ける。ID の中にも `/` があるので、次が `namespace:` のものだけを区切りとする */
export const idsOf = (s) => s.split(/\/(?=[a-z0-9_.-]+:)/)

/** アイテムのほかに並べ方も決まる種類 */
const isGrid = (type) => type === 'crafting' || type === 'create:mechanical_crafting'

/** 比べる形。材料の並びは、形のあるレシピは上の行から、ないレシピは名前順 */
function normal(r) {
  const cells = r.ingredients.map(sorted)
  const flat = r.size || !isGrid(r.type) ? cells : cells.map((c) => c.join('/')).sort()
  return JSON.stringify({
    id: byScript(r.id) ? '（スクリプト）' : r.id,
    type: r.type,
    ...(r.machine
      ? { machine: r.machine, time: r.time, priority: r.priority, requirements: r.requirements.map((q) => q.replace(/@$/, '@input')).sort() }
      : {
          ingredients: flat,
          ...(isGrid(r.type) ? { size: r.size ?? null } : {}),
          results: r.results,
          ...(r.fluids.length > 0 ? { fluids: r.fluids.map(sorted) } : {}),
          ...(r.fluidResults.length > 0 ? { fluidResults: r.fluidResults } : {}),
          ...(r.type === 'createbigcannons:melting' || r.type === 'createaddition:liquid_burning' || r.type === 'estrogen:centrifuging' ? { time: r.time } : {}),
          ...(r.type === 'createaddition:charging' ? { energy: r.energy } : {}),
        }),
  })
}

/** 形のあるレシピの、まわりの空きの行と列を除く。ゲームは作業台のレシピを読むときに除く */
function trim(ingredients, size) {
  let [w, h] = size.split('x').map(Number)
  let rows = Array.from({ length: h }, (_, y) => ingredients.slice(y * w, y * w + w))
  const empty = (c) => c.length === 0
  while (rows.length > 0 && rows[0].every(empty)) rows = rows.slice(1)
  while (rows.length > 0 && rows.at(-1).every(empty)) rows = rows.slice(0, -1)
  while (rows.length > 0 && rows[0].length > 0 && rows.every((r) => empty(r[0]))) rows = rows.map((r) => r.slice(1))
  while (rows.length > 0 && rows[0].length > 0 && rows.every((r) => empty(r.at(-1)))) rows = rows.map((r) => r.slice(0, -1))
  h = rows.length
  w = h > 0 ? rows[0].length : 0
  return { ingredients: rows.flat(), size: `${w}x${h}` }
}

const still = (ids) => (ids.every((id) => id.includes(':flowing_')) ? ids.map((id) => id.replace(':flowing_', ':')) : ids.filter((id) => !id.includes(':flowing_')))

/** recipeDump.js の OTHER の1行（項目の表）を、比べる形にする */
export function gameOther(r, kindOf) {
  const type = kindOf(r.type)
  if (r.machine) return normal({ id: r.id, type, ingredients: [], machine: r.machine, time: Number(r.time), priority: Number(r.priority), requirements: list(r.requirements) })
  const of = (s) => /^(.*)\*(\d+)(?:@(.*))?$/.exec(s)
  const results = (r.results !== undefined ? list(r.results) : list(r.result)).map((s) => {
    const [, id, count, chance = '1'] = of(s)
    return `${id}*${count}@${Number(chance)}`
  })
  return normal({
    id: r.id,
    type,
    ingredients: list(r.ingredients).map((c) => (c === '-' ? [] : idsOf(c))),
    size: r.size,
    results,
    fluids: list(r.fluids).map((f) => still(idsOf(f.slice(0, f.lastIndexOf('*'))))),
    fluidResults: list(r.fluidResults).map((f) => still([f.slice(0, f.lastIndexOf('*'))])[0]),
    time: Number(r.time),
    energy: Number(r.energy),
  })
}

/** アプリの書き出し（scriptRecipesExport.test.ts の others）1つを、比べる形にする。動くことのないレシピなら null */
export function appOther(r, gameType, installed) {
  const type = gameType(r.type)
  if (r.machine) return normal({ ...r, type })
  if (r.emptyTag) return null
  const raw = r.ingredients.map((ids) => installed(ids))
  // 当てはまる物のない材料があるレシピは、ゲームになくても困らない
  if (r.ingredients.some((ids, k) => ids.length > 0 && raw[k].length === 0) || r.results.some((x) => installed([x.id]).length === 0)) return null
  const cells = r.size ? trim(raw, r.size) : { ingredients: raw }
  return normal({ ...r, type, ...cells, results: r.results.map((x) => `${x.id}*${x.count}@${x.chance}`), fluids: (r.fluids ?? []).map(still), fluidResults: (r.fluidResults ?? []).map((id) => still([id])[0]) })
}

/**
 * ゲームと違うと分かっていて、そのままにするもの（理由は docs/create-verification.md「Create のほかのレシピの中身」）。
 * 当てはまれば理由、なければ null。side は、どちらにだけあるか
 */
export function knownOther(side, r, minecraft) {
  const mod = r.id.split(':')[0]
  if (minecraft === '1.21.1' && r.type.startsWith('createaddition:')) return 'Crafts & Additions の 1.21.1 版の機械は、計算に入れていない（AD-CA-VERSION）'
  if (side === 'game') {
    if (r.type === 'crafting' && r.ingredients.length === 0) return 'Mod のコードが材料を決める、作業台の特別なレシピ'
    if (['minecraft:map_extending', 'campanion:wool_tarp', 'computercraft:printed_book', 'computercraft:printed_pages', 'tconstruct:tools/modifiers/stringy_crafting_table'].includes(r.id)) return 'Mod のコードが材料を決める、作業台の特別なレシピ'
    if (mod === 'computercraft' && /^computercraft:(?:turtle|pocket)_(?:normal|advanced)\/|^computercraft:disk_\d+$/.test(r.id)) return 'ComputerCraft が見本として出すレシピ。ゲームでも作れない'
    if (mod === 'phonos') return 'Mod のコードが起動のときに作るレシピ'
    if (r.id === 'yttr:crafting/screeper_nest' || r.id === 'yttr:crafting/transfungus') return '生き物を材料にするレシピ'
  }
  if (side === 'game' && mod === 'techreborn' && /\/uu_matter\//.test(r.id)) return 'まわりの空きも照合するレシピ。メカニカルクラフターでは作れない'
  return null
}

/** 同じ中身の数を数えて、片方にしかないものを返す */
export function compareOthers(game, app) {
  // 同じ中身のスクリプトのレシピは、1802 では同じ ID になって1つにまとまる。重なりは数えない
  const distinct = (l) => [...new Set(l)]
  const count = (l) => distinct(l).reduce((m, t) => m.set(t, (m.get(t) ?? 0) + 1), new Map())
  const [g, a] = [count(game), count(app)]
  const only = (x, y) => [...x].flatMap(([t, n]) => Array(Math.max(0, n - (y.get(t) ?? 0))).fill(t))
  return { compared: game.length, onlyGame: only(g, a), onlyApp: only(a, g) }
}
