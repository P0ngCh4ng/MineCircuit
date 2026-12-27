// Create 6 が起動のときに作るレシピ（docs/create-throughput.md の TP-RECIPE-RUNTIME。#376）。
// jar にはなく、登録にあるアイテムの名前から作る（Create 6.0.10 の RuntimeDataGenerator）。
// 原木 → 樹皮を剥いだ原木 → 板材 → 階段などのソーのレシピと、コンクリートパウダーを洗うレシピ。

import type { RuntimeRecipeContext, RuntimeRecipeFiles } from './recipeFormat'

/** 樹皮を剥いだ木（`stripped_oak_log`） */
const STRIPPED_PREFIX = /(\w*)??stripped_(\w*)(_log|_wood|_stem|_hyphae|_block|(?<!_)wood)()$/
/** 樹皮を剥いだ木（`oak_log_stripped`） */
const STRIPPED_SUFFIX = /(\w*)(_log|_wood|_stem|_hyphae|_block|(?<!_)wood)(\w*)_stripped(\w*)/
/** 樹皮を剥いだものがない木 */
const NOT_STRIPPED = /^(?!stripped_)([a-z_]+)(_log|_wood|_stem|_hyphae|(?<!bioshroom)_block)(([a-z_]+)(?<!_stripped))?$/

/** 板材の名前が原木の名前と違う木 */
const MISMATCHED_WOOD: Readonly<Record<string, string>> = {
  'ars_nouveau:blue_archwood': 'ars_nouveau:archwood',
  'deeperdarker:blooming': 'deeperdarker:bloom',
}

/** 板材から切り出すもの（名前の終わり → 個数） */
const PLANK_PRODUCTS: readonly (readonly [suffix: string, count: number])[] = [
  ['_stairs', 1],
  ['_slab', 2],
  ['_fence', 1],
  ['_fence_gate', 1],
  ['_door', 1],
  ['_trapdoor', 1],
  ['_pressure_plate', 1],
  ['_button', 1],
  ['_sign', 1],
]

const CUTTING_TIME = 50

/** 木の名前を分けたもの */
interface Wood {
  /** 樹皮を剥いだ木なら、剥ぐ前の木の ID */
  readonly unstripped: string | null
  /** 板材の名前から `_planks` を除いたもの */
  readonly plankBase: string
  /** 板材の個数 */
  readonly planks: number
}

function readWood(ns: string, path: string, items: ReadonlySet<string>): Wood | null {
  const wood = (base: string, kind: string, unstripped: string | null): Wood => {
    const name = `${ns}:${base}${kind === 'wood' ? 'wood' : ''}`
    return { unstripped, plankBase: MISMATCHED_WOOD[name] ?? name, planks: kind.includes('block') ? 3 : 6 }
  }
  const prefix = STRIPPED_PREFIX.exec(path)
  if (prefix) return wood(prefix[2], prefix[3], `${ns}:${prefix[1] ?? ''}${prefix[2]}${prefix[3]}`)
  const suffix = STRIPPED_SUFFIX.exec(path)
  if (suffix) return wood(suffix[1], suffix[2], `${ns}:${suffix[1]}${suffix[2]}${suffix[3]}${suffix[4]}`)
  // 樹皮を剥いだものがあれば、板材にするのは剥いだもののほうだけ
  if (items.has(`${ns}:stripped_${path}`) || items.has(`${ns}:${path}_stripped`)) return null
  const plain = NOT_STRIPPED.exec(path)
  return plain ? wood(plain[1], plain[2], null) : null
}

/** Create 6 が起動のときに作るレシピとタグ。Create 6 がなければ空 */
export function createRuntimeRecipes({ modVersions, items }: RuntimeRecipeContext): RuntimeRecipeFiles {
  const recipes: Record<string, unknown> = {}
  const itemTags: Record<string, string[]> = {}
  // jar の版は `6.0.10` か `1.21.1-6.0.10`
  const version = /(?:^|-)(\d+)\.\d+\.\d+[^-]*$/.exec(modVersions.create ?? '')
  if (!version || Number(version[1]) < 6) return { recipes, itemTags }

  const pathOf = (id: string) => id.slice(id.indexOf(':') + 1)
  const add = (type: string, ns: string, from: string, ingredient: object, to: string, rest: { count: number; time?: number }) => {
    if (!items.has(to)) return
    recipes[`create:${type}/runtime_generated/compat/${ns}/${from}_to_${pathOf(to)}`] = {
      type: `create:${type}`,
      ingredients: [ingredient],
      results: [{ id: to, count: rest.count }],
      ...(rest.time ? { processing_time: rest.time } : {}),
    }
  }
  const cut = (from: string, to: string, count: number) =>
    add('cutting', from.slice(0, from.indexOf(':')), pathOf(from), { item: from }, to, { count, time: CUTTING_TIME })

  for (const id of items) {
    const [ns, path] = id.split(':')
    // コンクリートパウダーかどうかはブロックのクラスで決まる。ファイルからは分からないので、本体のものだけにする
    if (ns === 'minecraft' && path.endsWith('_concrete_powder')) {
      add('splashing', ns, path, { item: id }, id.replace(/_powder$/, ''), { count: 1 })
    }
    const wood = readWood(ns, path, items)
    if (!wood) continue
    const planks = `${wood.plankBase}_planks`
    if (wood.unstripped !== null) {
      if (items.has(wood.unstripped)) cut(wood.unstripped, id, 1)
      cut(id, planks, wood.planks)
    } else if (items.has(planks)) {
      const tag = `runtime_generated/compat/${ns}/${pathOf(wood.plankBase)}`
      ;(itemTags[`create:${tag}`] ??= []).push(id)
      add('cutting', 'create', `tag_${tag}`, { tag: `create:${tag}` }, planks, { count: wood.planks, time: CUTTING_TIME })
    }
    if (path.includes('_wood') || path.includes('_hyphae') || !items.has(planks)) continue
    for (const [suffix, count] of PLANK_PRODUCTS) {
      // Botania の階段とハーフブロックは `livingwood_planks_stairs`
      const base = ns === 'botania' && (suffix === '_stairs' || suffix === '_slab') ? planks : wood.plankBase
      cut(planks, `${base}${suffix}`, count)
    }
  }
  return { recipes, itemTags }
}
