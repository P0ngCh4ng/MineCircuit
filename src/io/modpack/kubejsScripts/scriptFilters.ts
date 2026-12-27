// レシピの条件（`event.remove(条件)` などの1つ目。docs/create-throughput.md の TP-KJS-FILTERS。#344）。
// 版ごとに KubeJS が条件を作るのと同じに読む（1802 の `RecipeFilter.of`、KubeJS 6 の `RecipeFilter.of`、2101 の `RecipeFilter.wrap`）。

import { isKnownRecipeType, type ProcessingRecipe } from '../recipes'
import { kubeRegexOf, type RegexRules } from './scriptRegex'
import { ScriptFluid, ScriptItem, withNamespace } from './scriptValues'

/** レシピを調べる関数 */
export type RecipeMatch = (r: ProcessingRecipe) => boolean

/** 条件の読み方。版の分からないときは KubeJS 6 と同じ */
export type FilterRules = RegexRules

/** 条件を読むのに、作り物の KubeJS から借りるもの */
export interface FilterEnv {
  readonly rules: FilterRules
  /** KubeJS の版が分かっているか。分からないとき（rules は 'kubejs6'）は、関数の条件を再現しない（#346） */
  readonly versionKnown: boolean
  /** 再現しなかったものを数える */
  note(name: string): void
  /** `input`・`output` の物（ID か `#` 付きのタグ）。2101 は物にならなければ投げる */
  item(value: unknown): string | null
  /** その物（タグならタグの物のどれか）を受け付ける材料があるか */
  hasInput(r: ProcessingRecipe, idOrTag: string): boolean
  /** できる物がその物（タグならタグの物のどれか）か */
  hasOutput(r: ProcessingRecipe, idOrTag: string): boolean
  /** 2101 の関数の条件に渡す `ctx`（`RecipeMatchContext`） */
  matchContext(r: ProcessingRecipe): unknown
}

const ALWAYS: RecipeMatch = () => true
const NEVER: RecipeMatch = () => false

/** 全部・なしを表す文字（1802 にはない） */
const WORDS: ReadonlyMap<unknown, RecipeMatch> = new Map([
  ['*', ALWAYS],
  ['-', NEVER],
])

/** 2101 で、知っている項目が1つもないオブジェクトを条件にしたときのエラー（`RecipeFilter.wrap`） */
export const UNKNOWN_FILTER_2101 = 'Unable to parse recipe filter'

/** 2101 の関数の条件が真偽でない値を返したときのエラー（Rhino の `boolean` への変換。#346） */
export const NOT_BOOLEAN_2101 = 'Cannot convert to boolean'

/**
 * `event.customFilter(…)` が返す条件（1802・KubeJS 6。#346）。Java の条件なので、条件の引数に渡すと KubeJS の型の作り方
 * （`RecipeFilter.of`）がオブジェクトでない値として読み、すべてのレシピに合う
 */
export class CustomRecipeFilter {
  toString(): string {
    return 'RecipeFilter'
  }
}

/** オブジェクトとして読む値か（物・液体・配列・正規表現・関数・Java の条件でないもの） */
export function isMapLike(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    !(v instanceof ScriptItem) &&
    !(v instanceof ScriptFluid) &&
    !(v instanceof RegExp) &&
    !(v instanceof CustomRecipeFilter)
  )
}

/**
 * 条件をレシピを調べる関数にする。何も消さない（再現しない）ときは null。2101 で読めない条件は投げる。
 * 値の形ごとの読み方は TP-KJS-FILTERS の表のとおり
 */
export function recipeFilter(value: unknown, env: FilterEnv): RecipeMatch | null {
  if (value === undefined || value === null) return ALWAYS
  if (typeof value === 'string' || value instanceof RegExp) {
    return env.rules === '1802' ? ALWAYS : (WORDS.get(value) ?? idFilter(value, env))
  }
  if (typeof value === 'function') {
    // 1802・KubeJS 6 は型の作り方（`RecipeFilter.of`）が先に読み、オブジェクトでないのですべて（#346）
    if (env.rules !== '2101') {
      if (env.versionKnown) return ALWAYS
      env.note('レシピの条件 関数')
      return null
    }
    const fn = value as (ctx: unknown) => unknown
    return (r) => {
      const result = fn(env.matchContext(r))
      // Rhino は返した値を boolean に変える。真偽でなければ変えられずにエラー（InterfaceAdapter.invoke の Context.jsToJava）
      if (typeof result !== 'boolean') {
        throw new Error(`レシピの条件の関数が真偽でない値（${describe(result)}）を返しました。Minecraft 1.21 の KubeJS では true か false を返します（${NOT_BOOLEAN_2101}）`)
      }
      return result
    }
  }
  if (Array.isArray(value)) return listFilter(value, env)
  return isMapLike(value) ? mapFilter(value, env) : ALWAYS
}

/**
 * 配列の条件。どれかに合うもの。空の配列は、1802 だけすべてに合う。1つだけの配列は、オブジェクトのほかはすべてに合う。
 * すべてに合う項目か、再現しない項目があれば、そこで決まり、後の項目は読まない（後に読めない項目があってもエラーにならない）
 */
function listFilter(list: readonly unknown[], env: FilterEnv): RecipeMatch | null {
  if (list.length === 0 && env.rules === '1802') return ALWAYS
  if (list.length === 1 && !isMapLike(list[0])) return ALWAYS
  const parts: RecipeMatch[] = []
  for (const item of list) {
    const part = recipeFilter(item, env)
    if (part === null || part === ALWAYS) return part
    parts.push(part)
  }
  return (r) => parts.some((matches) => matches(r))
}

/** オブジェクトの条件。書いた項目のすべてに合うもの。知らない項目は飛ばして数える。再現しない項目があれば、その名前を数えて null */
function mapFilter(obj: Record<string, unknown>, env: FilterEnv): RecipeMatch | null {
  const entries = Object.entries(obj)
  if (entries.length === 0) return ALWAYS
  const parts: RecipeMatch[] = []
  let known = 0
  for (const [key, v] of entries) {
    const part = filterPart(key, v, obj, env)
    if (part === undefined) {
      env.note(`レシピの条件 ${key}`)
      continue
    }
    known++
    if (part === null) {
      env.note(`レシピの条件 ${key}`)
      return null
    }
    parts.push(part)
  }
  if (known === 0 && env.rules === '2101') {
    throw new Error(
      `レシピの条件の項目（${Object.keys(obj).join('・')}）を読めません。Minecraft 1.21 の KubeJS では、知らない項目だけの条件はエラーになります（${UNKNOWN_FILTER_2101}）`,
    )
  }
  return (r) => parts.every((p) => p(r))
}

/** 項目1つ。知らない項目は undefined、再現しないものは null */
function filterPart(key: string, v: unknown, obj: Record<string, unknown>, env: FilterEnv): RecipeMatch | null | undefined {
  const any = (f: (x: unknown) => RecipeMatch | null): RecipeMatch | null => {
    const list = (Array.isArray(v) ? v : [v]).map(f)
    if (list.some((p) => p === null)) return null
    return (r) => list.some((p) => p!(r))
  }
  // id・type・mod・group は値を文字にしてから読むので、配列（`[a, b]`）はどの版も何にも合わない（#346）
  const scalar = (f: (x: unknown) => RecipeMatch | null): RecipeMatch | null => (Array.isArray(v) ? NEVER : f(v))
  switch (key) {
    case 'or':
      return recipeFilter(v, env)
    case 'not': {
      const inner = recipeFilter(v, env)
      return inner ? (r) => !inner(r) : null
    }
    case 'id':
      return scalar((x) => (typeof x === 'string' || x instanceof RegExp ? idFilter(x, env) : null))
    case 'mod':
      return scalar((x) => (typeof x === 'string' ? (r) => r.id.split(':')[0] === x : null))
    // レシピの JSON の group（書いていなければ空の文字。`GroupFilter`。#342）
    case 'group':
      return scalar((x) => (typeof x === 'string' ? (r) => (r.group ?? '') === x : null))
    case 'type':
      return scalar((x) => {
        if (x instanceof RegExp) {
          const plain = new RegExp(x.source, x.flags.replace(/[gy]/g, ''))
          return (r) => plain.test(r.type)
        }
        if (typeof x !== 'string') return null
        // namespace がなければ minecraft: だけ。読まない種類は、ここにあるどのレシピにも合わない（#340・#342）
        const id = withNamespace(x)
        const t = isKnownRecipeType(id) ? id : null
        return (r) => t !== null && r.type === t
      })
    case 'output':
      return any((x) => {
        const id = env.item(x)
        return id ? (r) => env.hasOutput(r, id) : null
      })
    case 'input':
      return any((x) => {
        const id = env.item(x)
        return id ? (r) => env.hasInput(r, id) : null
      })
    // 1802 の物の一致を比べる条件（`Boolean.TRUE.equals`）。`input`・`output` を書いたときだけ意味を持つ。ほかの版は知らない項目
    case 'exact':
      if (env.rules !== '1802') return undefined
      return v === true && ('input' in obj || 'output' in obj) ? null : ALWAYS
    default:
      return undefined
  }
}

/** ID の条件：`/…/` の形の文字と正規表現は ID の中を探す、ほかは ID。直せない正規表現は null */
function idFilter(x: string | RegExp, env: FilterEnv): RecipeMatch | null {
  const re = kubeRegexOf(x, env.rules)
  if (re === null) {
    env.note('レシピの条件 直せない /正規表現/')
    return null
  }
  if (re !== undefined) return (r) => re.test(r.id)
  const id = withNamespace(x as string)
  return (r) => r.id === id
}

/** エラーの文に書く値 */
function describe(v: unknown): string {
  if (typeof v === 'object' && v !== null) return Array.isArray(v) ? '配列' : 'オブジェクト'
  return typeof v === 'string' ? `'${v}'` : String(v)
}
