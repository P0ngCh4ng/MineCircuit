// 作り物の KubeJS（docs/create-throughput.md「KubeJS のスクリプトのレシピ」）。
// スクリプトが呼ぶ関数のうち、レシピとアイテムのタグに関わるものだけを本物と同じ意味で受け付け、その場でレシピ・タグに当てはめる。
// ほかの呼び出しは何もしない値（noop）を返し、名前を数える。スクリプトに渡すのはここで作った値だけにする（runScripts.ts）。

import { unifyRecipes, unifyTags } from '../almostUnified'
import { flattenItemTags, REMOVE, type ItemTagFiles, type TagKind } from '../itemTags'
import {
  DIFFERENCE_PREFIX,
  RECIPE_FORMATS,
  SCRIPT_RECIPE_ID_PREFIX,
  differenceItems,
  isBorrowedCrafting,
  readRecipe,
  readScriptJson,
  staysWhenRemoved,
  type CraftingGrid,
  type CraftingIngredient,
  type OtherRecipe,
  type PoweredIngredient,
  type PoweredRecipe,
  type ProcessingRecipe,
  type RecipeResult,
  type RecipeScriptApi,
  type RecipeScriptBuilder,
  type RecipeScriptContext,
  type RecipeScriptMethod,
} from '../recipes'
import type { ModLoader } from '../modMetadata'
import { CustomRecipeFilter, isMapLike, recipeFilter, type FilterEnv, type RecipeMatch } from './scriptFilters'
import { isKubeJs6, kubejsVersionLine, registryKey, type ScriptError, type ScriptRunInput, type UnsupportedCall } from './scriptTypes'
import { snakeCase } from './scriptRecipes'
import { kubeRegexOf } from './scriptRegex'
import { scriptJson, unwrapJson } from './scriptJson'
import { scriptTicks, type ScriptTimeRules } from './scriptTime'
import { isSvalInternalName } from './svalNames'
import { ScriptFluid, ScriptItem, containsScriptFluid, fluidAmountOf, itemOf, toIngredientList, toIngredients, toPlainJson, toResults, toScriptItems, toSingleId, withNamespace, withoutChance } from './scriptValues'

/** 呼ぶイベントの処理（登録したファイルと一緒に覚える） */
interface Handler {
  readonly path: string
  readonly fn: (event: unknown) => unknown
  /** 1.18 の書き方（`onEvent(…)`）で登録した（TP-SEQ-READ） */
  readonly legacy: boolean
}

/** 作ったレシピの値に続けて呼べる関数（読み方の表の `recipeMethods` をまとめたもの。#283） */
const RECIPE_METHODS: ReadonlyMap<string, RecipeScriptMethod> = new Map(RECIPE_FORMATS.flatMap((f) => Object.entries(f.script?.recipeMethods ?? {})))

/** レシピの種類の namespace の読み方の表の、作り物の KubeJS の口。なければ undefined */
function scriptApiOf(recipe: ProcessingRecipe): RecipeScriptApi | undefined {
  return RECIPE_FORMATS.find((f) => recipe.type.startsWith(`${f.namespace}:`))?.script
}

/** タグの `getObjectIds()` に使う登録の手がかり（TP-KJS-TAGS。#344） */
interface RegistrySets {
  readonly namespaces: ReadonlySet<string>
  readonly ids: Readonly<Record<TagKind, ReadonlySet<string>>>
}

/** レシピを作る関数と、その種類の ID（`create:milling`） */
interface TypedBuilder {
  readonly builder: RecipeScriptBuilder
  readonly typeId: string
}

/** `milling`・`sequencedAssembly` → 種類の ID（`create:milling`・`create:sequenced_assembly`） */
function typeIdOf(namespace: string, name: string): string {
  return `${namespace}:${snakeCase(name)}`
}

/** `createMilling` → Create の `milling` の関数（`prefixedNames` の Mod だけ）。ほかは null */
function prefixedBuilder(name: string): TypedBuilder | null {
  for (const f of RECIPE_FORMATS) {
    if (!f.script?.prefixedNames || !name.startsWith(f.namespace) || name.length <= f.namespace.length) continue
    const rest = name.slice(f.namespace.length)
    if (!/^[A-Z]/.test(rest)) continue
    const short = rest[0].toLowerCase() + rest.slice(1)
    const b = f.script.builder(short)
    if (b) return { builder: b, typeId: typeIdOf(f.namespace, short) }
  }
  return null
}

/** 材料1つが、物を受け付けるか（ID か、タグの物）。tagItems はタグの物 */
function accepts(ing: Pick<PoweredIngredient, 'items' | 'tags'>, item: string, tagItems: (tag: string) => readonly string[]): boolean {
  return ing.items.includes(item) || ing.tags.some((t) => tagItems(t).includes(item))
}

/** 材料の並びから、材料の ID とタグ（重ねない）を作る */
function flatIngredients(list: readonly { readonly items: readonly string[]; readonly tags: readonly string[] }[]): { items: string[]; tags: string[] } {
  return { items: [...new Set(list.flatMap((i) => i.items))], tags: [...new Set(list.flatMap((i) => i.tags))] }
}

/** 読まない種類のレシピを作る、よく使う呼び出し。何もしないが、再現しないものとしては数えない */
const OTHER_RECIPE_METHODS = new Set([
  'campfireCooking',
  'smithing',
  'smithingTransform',
  'smithingTrim',
])

/** 何もしない値。呼んでも、どの項目を読んでも、自分を返す */
export const NOOP: unknown = (() => {
  const target = function noop() {}
  let proxy: unknown = null
  const handler: ProxyHandler<typeof target> = {
    get: (_t, key) => {
      if (key === Symbol.toPrimitive) return () => ''
      if (key === Symbol.iterator) return function* empty() {}
      // ほかの記号（処理系が「new できない関数」の印に使うものなど）は持たない
      if (typeof key === 'symbol' || key === 'then' || isSvalInternalName(key)) return undefined
      if (key === 'toString' || key === 'valueOf' || key === 'toJSON') return () => ''
      if (key === 'length' || key === 'size') return 0
      return proxy
    },
    apply: () => proxy,
    construct: () => proxy as object,
    has: () => false,
    set: () => true,
    deleteProperty: () => true,
  }
  proxy = new Proxy(target, handler)
  return proxy
})()

/** 読み方の表にない種類のレシピを、条件と `forEachRecipe` に使う形にしたもの。結果には入れない */
interface OtherEntry {
  readonly recipe: ProcessingRecipe
  readonly json: Record<string, unknown>
}

const OTHER_RESULT_KEYS = ['result', 'output', 'results', 'outputs'] as const
const OTHER_INPUT_KEYS = ['ingredients', 'ingredient', 'input', 'inputs', 'key'] as const

/**
 * できる物と材料を、よくある項目の名前から読む（TP-KJS-FOR-EACH）。ゲームは Mod のコードが返す物を使うので、項目の名前が違えば分からない。
 * できる物は1つ目だけ（`Recipe.getResultItem` は1つ）
 */
function otherEntry({ id, type, json: text }: OtherRecipe): OtherEntry {
  const json = JSON.parse(text) as Record<string, unknown>
  const first = <T>(keys: readonly string[], read: (v: unknown) => T[]): T[] => keys.map((k) => read(json[k])).find((v) => v.length > 0) ?? []
  const inputs = (v: unknown): CraftingIngredient[] => toIngredientList(typeof v === 'object' && v !== null && !('item' in v) && !('tag' in v) ? Object.values(v) : v)
  const ingredients = first(OTHER_INPUT_KEYS, inputs)
  const results = first(OTHER_RESULT_KEYS, toResults).slice(0, 1)
  const group = typeof json.group === 'string' && json.group !== '' ? { group: json.group } : {}
  return { recipe: { id, type, ...flatIngredients(ingredients), ingredients, duration: 0, results, ...group }, json }
}

/** 作り物の KubeJS の状態。1回の実行につき1つ作る */
export class FakeKubeJs {
  readonly recipes = new Map<string, ProcessingRecipe>()
  /** 読み方の表にある種類のレシピの、元の JSON の文字（TP-KJS-FOR-EACH。#494）。recipe が今のレシピと違えば、ほかの関数で変えたあとなので使わない */
  private readonly sources = new Map<string, { readonly recipe: ProcessingRecipe; readonly text: string }>()
  /** スクリプトに渡した `recipe.json`（読み方の表にある種類のレシピ。TP-KJS-FOR-EACH。#494） */
  private readonly jsonViews = new Map<string, { recipe: ProcessingRecipe; text: string; readonly data: Record<string, unknown> }>()
  /** 読み方の表にない種類のレシピ（TP-KJS-FOR-EACH。#376） */
  private readonly others = new Map<string, OtherEntry>()
  readonly itemTags: ItemTagFiles
  /** ブロックのタグ（#310） */
  readonly blockTags: ItemTagFiles
  /** 液体のタグ（#310） */
  readonly fluidTags: ItemTagFiles
  readonly errors: ScriptError[] = []
  added = 0
  removed = 0
  /** 置き換えたレシピの ID（同じレシピを何度置き換えても1つ） */
  readonly replacedIds = new Set<string>()

  private readonly modIds: ReadonlySet<string>
  /** 量を書かない液体の量（TP-KJS-FLUIDS。#334） */
  private readonly fluidBucket: number | null
  private readonly loader: ModLoader | null
  /** Mod の版（TP-KJS-CREATE-VERSION。#338） */
  private readonly modVersions: Readonly<Record<string, string>>
  /** KubeJS 2101 の物（`.withChance(…)` がエラーになる。TP-KJS-ITEMS。#338） */
  private readonly noChance: boolean
  /** KubeJS 6（1902.6〜・2001）の決まりで動かす（引数が1つの JSON、文字の条件、時間の文字。#340） */
  private readonly kubejs6: boolean
  /** KubeJS 1802 の決まりで動かす（文字の条件はすべてに合う、`exact`。TP-KJS-FILTERS。#342） */
  private readonly kubejs1802: boolean
  /** KubeJS 2101 の決まりで動かす（物にならない条件はエラー、Create のできる物の置き換え。#342） */
  private readonly kubejs2101: boolean
  /** エラーのあと、同じイベントの残りの関数を動かさない（2001。TP-KJS-ERRORS。#494） */
  private readonly stopsAtError: boolean
  /** `recipe.json` を変えると、レシピが変わる版か（2001。TP-KJS-FOR-EACH。#494） */
  private readonly editsJson: boolean
  /** スクリプトで足したレシピの ID（どの版も、消す・置き換える相手にならない。TP-KJS-FILTERS） */
  private readonly scriptIds = new Set<string>()
  /** 登録の手がかり。読めない jar があるとき・渡されないときは null */
  private readonly registry: RegistrySets | null
  private readonly unsupported = new Map<string, number>()
  readonly recipeHandlers: Handler[] = []
  /** タグのイベント。kind はタグの種類 */
  private readonly tagHandlers: (Handler & { readonly kind: TagKind })[] = []
  /** いま動かしているファイル（ID を作るのとエラーの場所に使う） */
  private currentPath = ''
  /** いま動かしているレシピのイベントが、1.18 の書き方で登録したものか */
  private legacyEvent = false
  private readonly serial = new Map<string, number>()
  /** スクリプトに返したレシピの値 → そのときのレシピ（組み立て工程の段に使う。#308） */
  private readonly builders = new WeakMap<object, () => ProcessingRecipe>()
  private flatTags: Record<string, string[]> | null = null
  /** スクリプトどうしで共有する `global` */
  private readonly sharedGlobal: Record<string, unknown> = Object.create(null) as Record<string, unknown>

  /** 再現しなかった呼び出しの数（全部の名前の合計） */
  private noted = 0

  constructor(private readonly input: ScriptRunInput) {
    for (const r of input.recipes) this.keepRecipe(r)
    for (const r of input.otherRecipes ?? []) this.others.set(r.id, otherEntry(r))
    const copy = (tags: ItemTagFiles): ItemTagFiles =>
      Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, { replace: v.replace, values: [...v.values] }]))
    this.itemTags = copy(input.itemTags)
    this.blockTags = copy(input.blockTags)
    this.fluidTags = copy(input.fluidTags)
    this.modIds = new Set(input.modIds)
    this.fluidBucket = input.fluidBucket ?? null
    this.loader = input.loader ?? null
    this.modVersions = input.modVersions ?? {}
    const line = kubejsVersionLine(this.modVersions.kubejs)
    this.kubejs1802 = line === '1802'
    this.kubejs2101 = line === '2101'
    this.stopsAtError = line === '2001'
    this.editsJson = line === '2001'
    this.noChance = this.kubejs2101
    this.kubejs6 = isKubeJs6(this.modVersions.kubejs)
    const reg = input.registry ?? null
    this.registry = reg && {
      namespaces: new Set(reg.namespaces),
      ids: { item: new Set(reg.items), block: new Set(reg.blocks), fluid: new Set(reg.fluids) },
    }
  }

  /**
   * タグの `getObjectIds()` に残す ID か（TP-KJS-TAGS。#344）。namespace が Modpack にない ID は除き、登録にあると分かる ID は残す。
   * ほか（と、登録の手がかりがないとき）は残して数える
   */
  private inRegistry(kind: TagKind, id: string): boolean {
    if (this.registry) {
      if (!this.registry.namespaces.has(id.split(':')[0])) return false
      if (this.registry.ids[kind].has(registryKey(id))) return true
    }
    this.note('getObjectIds で登録にあるか分からない ID')
    return true
  }

  /** 時間の文字の読み方（TP-KJS-TIME）。1802 と版の分からないときは読まない */
  private timeRules(): ScriptTimeRules | null {
    return this.kubejs6 ? 'kubejs6' : this.kubejs2101 ? '2101' : null
  }

  /** Mod の版。なければ null */
  private modVersion(modId: string): string | null {
    return Object.hasOwn(this.modVersions, modId) ? this.modVersions[modId] : null
  }

  /** スクリプトに返す物。KubeJS 2101 なら `.withChance(…)` を受け付けない物にする */
  private scriptItem<T>(value: T): T {
    return this.noChance ? withoutChance(value) : value
  }

  /** `Ingredient.of(…)` の値に、受け付ける物の一覧（`getStacks()`・`getItemIds()`）を足す。タグは、登録にある物に開く（#376） */
  private withStacks(value: ScriptItem | ScriptItem[]): ScriptItem | ScriptItem[] {
    const ids = () => {
      const all = (Array.isArray(value) ? value : [value]).flatMap((v) => (v.id.startsWith('#') ? this.tagItems(v.id.slice(1)).filter((id) => this.inRegistry('item', id)) : [v.id]))
      return [...new Set(all)]
    }
    const getStacks = () => ids().map((id) => this.scriptItem(new ScriptItem(id)))
    Object.defineProperties(value, {
      getStacks: { value: getStacks },
      stacks: { get: getStacks },
      getItemIds: { value: ids },
      itemIds: { get: ids },
    })
    return value
  }

  /** 再現しなかった呼び出しを数える */
  note(name: string): void {
    this.noted++
    this.unsupported.set(name, (this.unsupported.get(name) ?? 0) + 1)
  }

  unsupportedCalls(): UnsupportedCall[] {
    return [...this.unsupported.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
  }

  /**
   * startup_scripts/ を動かし終えた（TP-KJS-STARTUP）。残すのは `global` に入れた値だけで、
   * 登録したイベントと、数えた呼び出しは捨てる（レシピとタグには関わらない）
   */
  endStartup(): void {
    this.recipeHandlers.length = 0
    this.tagHandlers.length = 0
    this.unsupported.clear()
  }

  setCurrentPath(path: string): void {
    this.currentPath = path
  }

  /** 名前を数えて、何もしない値を返す */
  private unsupportedValue(name: string): unknown {
    this.note(name)
    return NOOP
  }

  // ---- 大域 ----

  /** スクリプトに見せる大域（JavaScript の組み込みを除く） */
  globals(): Record<string, unknown> {
    const register = (kind: 'recipes' | TagKind, fn: unknown, legacy = false): void => {
      if (typeof fn !== 'function') return
      const handler = { path: this.currentPath, fn: fn as Handler['fn'], legacy }
      if (kind === 'recipes') this.recipeHandlers.push(handler)
      else this.tagHandlers.push({ ...handler, kind })
    }
    // 1.19 からの `ServerEvents.recipes(fn)`・`ServerEvents.tags('item', fn)`（'block'・'fluid' も。#310）。
    // ほかのイベントは登録だけ受け付けて呼ばない
    const serverEvents = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (key === 'recipes') return (fn: unknown) => register('recipes', fn)
        if (key === 'tags') {
          return (type: unknown, fn: unknown) => {
            const kind = typeof type === 'string' ? /^(?:minecraft:)?(item|block|fluid)s?$/.exec(type)?.[1] : undefined
            if (kind) register(kind as TagKind, fn)
          }
        }
        return () => undefined
      },
    })
    // ほかのイベントの入れ物（StartupEvents など）。登録だけ受け付けて呼ばない
    const otherEvents = new Proxy(Object.create(null) as Record<string, unknown>, { get: () => () => undefined })
    const item = {
      of: (id: unknown, count?: unknown, nbt?: unknown) => {
        // 2101 はタグを物にできずエラー（TP-KJS-ITEMS。#376）
        if (this.kubejs2101 && typeof id === 'string' && /^(?:\d+\s*x\s+)?#/i.test(id.trim())) {
          throw new Error(`Item.of('${id}') はタグなので物にできません（Minecraft 1.21 の KubeJS ではエラーになります。Ingredient.of を使う）`)
        }
        // KubeJS 6 はタグの最初の物になる（TP-KJS-ITEMS。#494）
        const made = itemOf(id, count, nbt)
        const first = this.kubejs6 && made.id.startsWith('#') ? this.tagItems(made.id.slice(1))[0] : undefined
        return this.scriptItem(first === undefined ? made : new ScriptItem(first, made.count, made.chance))
      },
      empty: new ScriptItem('minecraft:air'),
      getEmpty: () => new ScriptItem('minecraft:air'),
      exists: () => true,
      isItem: (v: unknown) => v instanceof ScriptItem,
    }
    const ingredient = {
      of: (v: unknown, count?: unknown) => {
        const matched = this.kubejs6 ? this.matching(v) : null
        if (matched) return this.withStacks(this.scriptItem(matched.map((id) => new ScriptItem(id))))
        if (v instanceof RegExp) this.note('Ingredient.of(/正規表現/)')
        const items = toScriptItems(v)
        if (items.length === 0) return new ScriptItem('minecraft:air')
        const out = items.length === 1 ? (typeof count === 'number' ? items[0].withCount(count) : new ScriptItem(items[0].id, items[0].count, items[0].chance)) : items
        return this.withStacks(this.scriptItem(out))
      },
      all: new ScriptItem('#kubejs:all'),
      none: new ScriptItem('minecraft:air'),
      custom: () => this.unsupportedValue('Ingredient.custom'),
    }
    const fluid = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        // `Fluid.of(id, 量)`・`Fluid.water(量)`（TP-KJS-FLUIDS）。量を書かなければ、その版の 1 バケツ（#334）
        const amountOf = (amount: unknown) => (amount === undefined ? this.fluidBucket : fluidAmountOf(amount))
        if (key === 'of') return (id: unknown, amount?: unknown) => new ScriptFluid(String(id), amountOf(amount))
        if (typeof key === 'string') return (amount?: unknown) => new ScriptFluid(`minecraft:${key}`, amountOf(amount))
        return undefined
      },
    })
    const platform = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (key === 'isLoaded') return (id: unknown) => typeof id === 'string' && this.modIds.has(id)
        if (key === 'isClientEnvironment') return () => false
        // 1.21.1 の KubeJS（NeoForge）は isForge が真で、isNeoForge はない
        if (key === 'isForge') return () => this.loader === 'forge' || this.loader === 'neoforge'
        if (key === 'isFabric') return () => this.loader === 'fabric'
        if (key === 'isNeoForge') return () => this.loader === 'neoforge'
        return this.unsupportedValue(`Platform.${String(key)}`)
      },
    })
    const unsupportedGlobal = (name: string, known: Record<string, unknown> = {}, call?: (arg: unknown) => unknown) =>
      new Proxy(function unsupported() {}, {
        get: (target, key) => {
          if (typeof key === 'string' && Object.hasOwn(known, key)) return known[key]
          // 処理系は、関数を `apply` で呼ぶことがある
          if (typeof key === 'symbol' || key === 'apply' || key === 'call' || isSvalInternalName(key)) return Reflect.get(target, key) as unknown
          return this.unsupportedValue(`${name}.${key}`)
        },
        apply: (_t, _this, args: unknown[]) => call?.(args[0]) ?? this.unsupportedValue(`${name}(${typeof args[0] === 'string' ? args[0] : ''})`),
      })
    // `new (java('com.google.gson.JsonObject'))()`。レシピの JSON を組み立てるのに使うものだけ（TP-KJS-FOR-EACH。#376）
    const unsupportedJson = (n: string) => this.unsupportedValue(n)
    const javaClass = (id: unknown): unknown => {
      const empty = id === 'com.google.gson.JsonObject' ? () => ({}) : id === 'com.google.gson.JsonArray' ? () => [] : null
      if (!empty) return null
      return function JsonElement() {
        return scriptJson(empty(), unsupportedJson)
      }
    }
    const quiet = () => undefined
    return {
      onEvent: (name: unknown, fn: unknown) => {
        if (name === 'recipes') register('recipes', fn, true)
        else if (typeof name === 'string') {
          // 1.18 のタグのイベント（`item.tags`・`tags.items`。ブロック・液体も。#310）
          const m = /^(?:(item|block|fluid)\.tags|tags\.(item|block|fluid)s?)$/.exec(name)
          if (m) register((m[1] ?? m[2]) as TagKind, fn, true)
        }
      },
      ServerEvents: serverEvents,
      StartupEvents: otherEvents,
      ClientEvents: otherEvents,
      PlayerEvents: otherEvents,
      BlockEvents: otherEvents,
      ItemEvents: otherEvents,
      EntityEvents: otherEvents,
      LevelEvents: otherEvents,
      NetworkEvents: otherEvents,
      CommonAddedEvents: otherEvents,
      JEIEvents: otherEvents,
      REIEvents: otherEvents,
      Item: item,
      Ingredient: ingredient,
      Fluid: fluid,
      Platform: platform,
      console: { log: quiet, info: quiet, warn: quiet, error: quiet, debug: quiet },
      global: this.sharedGlobal,
      // 1.18 の KubeJS の設定（settings.logAddedRecipes など）。読み書きだけ受け付ける
      settings: Object.create(null) as Record<string, unknown>,
      java: unsupportedGlobal('java', {}, javaClass),
      Java: unsupportedGlobal('Java', { loadClass: (id: unknown) => javaClass(id) ?? this.unsupportedValue('Java.loadClass') }),
      Utils: unsupportedGlobal('Utils', { newList: () => [] }),
      JsonIO: unsupportedGlobal('JsonIO'),
      NBT: unsupportedGlobal('NBT'),
      Text: unsupportedGlobal('Text'),
      Component: unsupportedGlobal('Component'),
      // Mod の KubeJS の連携が足す大域（読み方の表。recipes/）
      ...Object.assign({}, ...RECIPE_FORMATS.map((f) => f.script?.globals?.((name) => this.note(name)) ?? {})),
    }
  }

  // ---- イベントを呼ぶ ----

  /** 登録したタグのイベント、レシピのイベントの順に呼ぶ（ゲームもタグを先に読む） */
  fireEvents(): void {
    for (const h of this.tagHandlers) this.call(h, this.tagEvent(h.kind))
    this.unify()
    this.flatTags = flattenItemTags(this.itemTags)
    for (const h of this.recipeHandlers) {
      // KubeJS 2001 は、エラーのあと同じイベントの残りの関数を動かさない（ほかのファイルの分も。TP-KJS-ERRORS。#494）。
      // 再現しない呼び出しのあとのエラーは、ゲームでは起きない見込みなので、続ける
      const before = this.noted
      if (!this.call(h, this.recipeEvent()) && this.stopsAtError && this.noted === before) break
    }
    this.applyJsonEdits()
    this.dropUnreadable()
  }

  /** 元からあるレシピを入れる。JSON の文字は、結果に入れないように分けて持つ */
  private keepRecipe({ source, ...recipe }: ProcessingRecipe): void {
    this.recipes.set(recipe.id, recipe)
    if (source !== undefined) this.sources.set(recipe.id, { recipe, text: source })
  }

  /** 読み方の表にある種類のレシピの `recipe.json`。JSON を持たないか、ほかの関数で変えたあとなら null */
  private recipeJson(r: ProcessingRecipe): Record<string, unknown> | null {
    const view = this.jsonViews.get(r.id)
    if (view) return view.recipe === this.recipes.get(r.id) ? view.data : null
    const source = this.sources.get(r.id)
    if (!source || source.recipe !== this.recipes.get(r.id)) return null
    const data = JSON.parse(source.text) as Record<string, unknown>
    this.jsonViews.set(r.id, { recipe: source.recipe, text: JSON.stringify(data), data })
    return data
  }

  /**
   * スクリプトが `recipe.json` の中身を変えたレシピを、読み直す（TP-KJS-FOR-EACH。#494）。KubeJS 2001 は、イベントのあとで、変えた JSON からレシピを作る。
   * 読めなくなれば消す。ほかの版では確かめていないので、変えずに数える
   */
  private applyJsonEdits(): void {
    for (const [id, view] of this.jsonViews) {
      const text = JSON.stringify(view.data)
      if (text === view.text || this.recipes.get(id) !== view.recipe) continue
      view.text = text
      if (!this.editsJson) {
        this.note('recipe.json の書き換え')
        continue
      }
      const next = readRecipe(id, structuredClone(view.data))
      if (next) {
        view.recipe = next
        this.recipes.set(id, next)
        this.replacedIds.add(id)
      } else {
        this.recipes.delete(id)
        this.removed++
      }
    }
  }

  /** 素材をまとめる（docs/almost-unified.md）。ゲームは、KubeJS のタグのイベントのあと、レシピのイベントの前に行う */
  private unify(): void {
    const { unify, unregistered = [] } = this.input
    if (!unify) return
    const { itemTags, blockTags, replacements } = unifyTags(unify, this.itemTags, this.blockTags)
    Object.assign(this.itemTags, itemTags)
    Object.assign(this.blockTags, blockTags)
    const others = [...this.others.values()].map((o) => ({ id: o.recipe.id, type: o.recipe.type, json: JSON.stringify(o.json) }))
    const recipes = [...this.recipes.values()].map((r) => {
      const source = this.sources.get(r.id)
      return source ? { ...r, source: source.text } : r
    })
    const unified = unifyRecipes(unify, replacements, { recipes, otherRecipes: others, unregistered }, true)
    this.recipes.clear()
    this.sources.clear()
    for (const r of unified.recipes) this.keepRecipe(r)
    this.others.clear()
    for (const r of unified.otherRecipes) this.others.set(r.id, otherEntry(r))
  }

  /** スクリプトで足したレシピのうち、ゲームが読めずに捨てるものを外す（読み方の表の `readable`。TP-KJS-LIMITS。#376） */
  private dropUnreadable(): void {
    const ctx = this.context()
    for (const id of [...this.scriptIds]) {
      const recipe = this.recipes.get(id)
      if (!recipe || (scriptApiOf(recipe)?.readable?.(recipe, ctx) ?? true)) continue
      this.recipes.delete(id)
      this.scriptIds.delete(id)
      this.added--
    }
  }

  /** 登録した関数を1つ呼ぶ。エラーになれば記録して false */
  private call(h: Handler, event: unknown): boolean {
    this.currentPath = h.path
    this.legacyEvent = h.legacy
    try {
      h.fn(event)
      return true
    } catch (e) {
      this.errors.push({ path: h.path, message: e instanceof Error ? e.message : String(e) })
      return false
    }
  }

  // ---- タグ ----

  private tagStore(kind: TagKind): ItemTagFiles {
    return kind === 'item' ? this.itemTags : kind === 'block' ? this.blockTags : this.fluidTags
  }

  /** タグのイベント。kind のタグを、イベントの中で書き換える */
  private tagEvent(kind: TagKind): unknown {
    const store = this.tagStore(kind)
    // 値は、いくつでも並べて書ける（どの版も `add(タグ, 値...)`）。並びを渡してもよい
    const values = (given: readonly unknown[]): string[] => {
      const out: string[] = []
      for (const x of given.flat(Infinity)) {
        if (x instanceof RegExp || (typeof x === 'string' && /^[/@]/.test(x))) {
          const found = this.matching(x, kind)
          if (found) out.push(...found)
          else this.note(`タグの値 ${typeof x === 'string' && x.startsWith('@') ? '@Mod' : '/正規表現/'}`)
          continue
        }
        const id = toSingleId(x)
        if (id) out.push(id)
      }
      return out
    }
    const tagName = (t: unknown): string | null => (typeof t === 'string' ? withNamespace(t.replace(/^#/, '')) : null)
    const file = (tag: string) => (Object.hasOwn(store, tag) ? store[tag] : (store[tag] = { replace: false, values: [] }))
    const add = (t: unknown, ...v: unknown[]) => {
      const tag = tagName(t)
      if (!tag) return
      const f = file(tag)
      store[tag] = { replace: f.replace, values: [...new Set([...f.values, ...values(v)])] }
    }
    const remove = (t: unknown, ...v: unknown[]) => {
      const tag = tagName(t)
      if (!tag) return
      const drop = new Set(values(v))
      const f = file(tag)
      store[tag] = { replace: f.replace, values: f.values.filter((x) => !drop.has(x)) }
    }
    const removeAll = (t: unknown) => {
      const tag = tagName(t)
      if (tag) store[tag] = { replace: true, values: [] }
    }
    const removeAllTagsFrom = (...v: unknown[]) => {
      const drop = new Set(values(v))
      for (const [tag, f] of Object.entries(store)) store[tag] = { replace: f.replace, values: f.values.filter((x) => !drop.has(x)) }
    }
    const get = (t: unknown) => ({
      add: (...v: unknown[]) => add(t, ...v),
      remove: (...v: unknown[]) => remove(t, ...v),
      removeAll: () => removeAll(t),
      // 入れ子のタグをたどった ID（前から順に、重ねない。`gatherIdsFor`。登録にない ID は除く。TP-KJS-TAGS。#342・#344）
      getObjectIds: () => {
        const tag = tagName(t)
        if (!tag) return []
        const out = new Set<string>()
        const seen = new Set([tag])
        const gather = (name: string): void => {
          for (const v of Object.hasOwn(store, name) ? store[name].values : []) {
            if (v.startsWith(REMOVE)) out.delete(v.slice(REMOVE.length))
            else if (!v.startsWith('#')) out.add(v)
            else if (!seen.has(v.slice(1))) {
              seen.add(v.slice(1))
              gather(v.slice(1))
            }
          }
        }
        gather(tag)
        return [...out].filter((id) => this.inRegistry(kind, id))
      },
    })
    return this.eventObject('タグのイベント', { add, remove, removeAll, removeAllTagsFrom, get })
  }

  // ---- レシピ ----

  private nextId(): string {
    const n = (this.serial.get(this.currentPath) ?? 0) + 1
    this.serial.set(this.currentPath, n)
    return `${SCRIPT_RECIPE_ID_PREFIX}${this.currentPath.replace(/\.js$/i, '')}/${n}`
  }

  /** レシピを足し、`.processingTime(n)`・`.id(id)` で変えられる値を返す */
  private addRecipe(recipe: ProcessingRecipe): unknown {
    let current = recipe
    // 消しても残る種類のレシピと ID が重なるときは、先に読んだものが残る
    if (this.stays(this.recipes.get(current.id))) current = { ...current, id: this.nextId() }
    this.recipes.set(current.id, current)
    this.scriptIds.add(current.id)
    this.added++
    /** 値の関数でゲームが読めないレシピになり、外した */
    let gone = false
    const builder: Record<string, unknown> = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (key === 'id') {
          return (id: unknown) => {
            if (!gone && typeof id === 'string' && id !== '' && !this.stays(this.recipes.get(withNamespace(id).replace(/^#/, '')))) {
              this.recipes.delete(current.id)
              this.scriptIds.delete(current.id)
              current = { ...current, id: withNamespace(id).replace(/^#/, '') }
              this.recipes.set(current.id, current)
              this.scriptIds.add(current.id)
            }
            return builder
          }
        }
        if (key === 'then' || typeof key === 'symbol') return undefined
        // 処理時間と、Mod の読み方が足す値の関数（Create の `.heated()` など。#283・#344）
        const method = this.valueMethod(key)
        if (method) {
          return (...args: unknown[]) => {
            if (gone) return builder
            const next = method(current, args)
            if (next === null) {
              // ゲームが読めないレシピは足さない
              this.recipes.delete(current.id)
              this.scriptIds.delete(current.id)
              this.added--
              gone = true
            } else {
              current = next
              this.recipes.set(current.id, current)
            }
            return builder
          }
        }
        // ほかの、処理時間と材料に関わらないもの
        return () => builder
      },
    })
    this.builders.set(builder, () => current)
    return builder
  }

  /**
   * レシピの値の関数 key（`.processingTime(n)` と、読み方の表の `recipeMethods`）。値の関数でなければ undefined。
   * 呼ぶ前に、その版のそのレシピにその関数があるかを表の `methodError` に聞き、なければ投げる（TP-KJS-SETTERS。#344）
   */
  private valueMethod(key: string): ((recipe: ProcessingRecipe, args: readonly unknown[]) => ProcessingRecipe | null) | undefined {
    const name = key === 'processing_time' ? 'processingTime' : key
    const method = name === 'processingTime' ? this.processingTime : RECIPE_METHODS.get(name)
    if (!method) return undefined
    return (recipe, args) => {
      const ctx = this.context()
      const error = scriptApiOf(recipe)?.methodError?.(recipe, name, ctx) ?? null
      if (error !== null) throw new TypeError(error)
      return method(recipe, args, ctx)
    }
  }

  /** `.processingTime(n)`。文字は KubeJS 6・2101 の時間の文字（TP-KJS-TIME。#342）。1802 は数だけ */
  private readonly processingTime: RecipeScriptMethod = (recipe, [n]) => {
    if (typeof n === 'string' && this.timeRules() === null) this.note('processingTime(文字)')
    const ticks = scriptTicks(n, this.timeRules())
    return ticks !== null ? { ...recipe, duration: ticks } : recipe
  }

  /** スクリプトが作ったレシピの値なら、足したレシピから外して返す（RecipeScriptContext.take）。ほかの値なら null */
  private take(value: unknown): ProcessingRecipe | null {
    const get = typeof value === 'object' && value !== null ? this.builders.get(value) : undefined
    if (!get) return null
    const recipe = get()
    if (this.recipes.get(recipe.id) === recipe) {
      this.recipes.delete(recipe.id)
      this.scriptIds.delete(recipe.id)
      this.added--
    }
    return recipe
  }

  /**
   * 消す・置き換える・`forEachRecipe` などの相手のレシピ（TP-KJS-FILTERS）。どの版も jar・kubejs/data のレシピだけ
   * （1802 の `RecipeEventJS`、KubeJS 6 の `RecipesEventJS.recipeStream`、2101 の `RecipesKubeEvent.recipeStream` が `originalRecipes` だけを見る。#340・#342）
   */
  private targets(): ProcessingRecipe[] {
    this.applyJsonEdits()
    return [...this.recipes.values()].filter((r) => !this.scriptIds.has(r.id))
  }

  /** targets に、読み方の表にない種類のレシピを足したもの（`forEachRecipe` などが見るもの。TP-KJS-FOR-EACH。#376） */
  private allTargets(): ProcessingRecipe[] {
    return [...this.targets(), ...[...this.others.values()].map((o) => o.recipe)]
  }

  /** jar・kubejs/data から読んだ、スクリプトで消しても残る種類のレシピか（RecipeFormat の staysWhenRemoved） */
  private stays(r: ProcessingRecipe | undefined): boolean {
    return r !== undefined && !this.scriptIds.has(r.id) && staysWhenRemoved(r.type)
  }

  /** 作り物の KubeJS がレシピの読み方の表に渡す値 */
  private context(): RecipeScriptContext {
    return {
      nextId: () => this.nextId(),
      nested: (v: unknown) => this.nested(v),
      take: (v: unknown) => this.take(v),
      legacy: this.legacyEvent,
      modVersion: (modId: string) => this.modVersion(modId),
      loader: this.loader,
      isFluid: (id: string) => id === 'minecraft:water' || id === 'minecraft:lava' || (this.registry?.ids.fluid.has(registryKey(id)) ?? false),
      isItem: (id: string) => this.registry?.ids.item.has(registryKey(id)) ?? false,
      firstOfTag: (tag: string) => this.tagItems(tag)[0] ?? null,
      expand: (v: unknown) => this.expand(v),
      note: (name: string) => this.note(name),
    }
  }

  /** RecipeScriptContext.expand */
  private expand(value: unknown): unknown {
    if (!this.kubejs6 || !this.registry) return value
    if (Array.isArray(value)) return value.map((v: unknown) => this.expand(v))
    if (value instanceof ScriptItem || value instanceof ScriptFluid) return value
    if (typeof value === 'string') {
      const m = /^(?:(\d+)x )?([@/].*)$/.exec(value)
      const ids = m ? this.matching(m[2]) : null
      return ids ? { ingredients: ids, count: m?.[1] ? Number(m[1]) : 1 } : value
    }
    if (value instanceof RegExp) return { ingredients: this.matching(value) ?? [], count: 1 }
    return isPlainObject(value) && !this.builders.has(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.expand(v)])) : value
  }

  /** `/正規表現/`・`@Mod` に合う ID（kind の種類）。どちらでもなければ null。登録の手がかりの ID（ID の path の `/` は `.` になっている。registryKey）から選ぶ */
  private matching(value: unknown, kind: TagKind = 'item'): readonly string[] | null {
    if (!this.registry) return null
    const ids = [...this.registry.ids[kind]]
    if (typeof value === 'string' && value.startsWith('@')) return ids.filter((id) => id.startsWith(`${value.slice(1)}:`))
    if (typeof value !== 'string' && !(value instanceof RegExp)) return null
    const re = kubeRegexOf(value, this.filterEnv().rules)
    return re ? ids.filter((id) => re.test(id)) : null
  }

  /** JSON で書いたレシピを足す（`event.custom(json)`・引数が1つの JSON）。読めなければ何もしない値 */
  private addJson(plain: unknown): unknown {
    const given = typeof plain === 'object' && plain !== null && typeof (plain as { id?: unknown }).id === 'string' ? (plain as { id: string }).id : null
    const recipe = readScriptJson(this.context(), given ?? this.nextId(), plain)
    return recipe ? this.addRecipe(recipe) : NOOP
  }

  /**
   * `event.recipes.create.milling(…)` の関数。KubeJS 1802・6・2101 では、引数がオブジェクト1つなら、その種類のレシピの JSON として読む
   * （1802 の `RecipeFunction.createRecipe`、6・2101 の `RecipeTypeFunction.createRecipe`。TP-KJS-RECIPE-CALLS。#340・#342）
   */
  private typedFunction({ builder, typeId }: TypedBuilder): (...args: unknown[]) => unknown {
    const fn = this.scriptFunction(builder)
    const readsJson = this.kubejs1802 || this.kubejs6 || this.kubejs2101
    return (...given) => {
      const args = given.map((v) => unwrapJson(v))
      const [only] = args
      if (readsJson && args.length === 1 && isPlainObject(only) && !this.builders.has(only)) {
        const plain = toPlainJson(only) as Record<string, unknown>
        return this.addJson({ ...plain, type: typeId })
      }
      return fn(...args)
    }
  }

  /**
   * ほかのレシピの中に書いたレシピ（RecipeScriptContext.nested）。スクリプトが作ったレシピの値は、それだけでは足さない
   * （版ごとの決まりは docs/create-throughput.md の TP-KJS-SEQ）
   */
  private nested(value: unknown): ProcessingRecipe | null {
    return this.take(value) ?? readRecipe(this.nextId(), toPlainJson(value))
  }

  /** 読み方の表の関数を、スクリプトから呼べる関数にする。作れたレシピは足し、作れなければ何もしない値を返す */
  private scriptFunction(builder: RecipeScriptBuilder): (...args: unknown[]) => unknown {
    return (...given) => {
      const recipe = builder(this.context(), given.map((v) => unwrapJson(v)))
      return recipe ? this.addRecipe(recipe) : NOOP
    }
  }

  private recipeEvent(): unknown {
    // `event.recipes.<namespace>.<種類>(…)`（`event.recipes.create.milling(…)`・`event.recipes.minecraft.smelting(…)`）
    const byNamespace = new Map<string, unknown>()
    for (const f of RECIPE_FORMATS) {
      const api = f.script
      if (!api) continue
      byNamespace.set(
        f.namespace,
        new Proxy(Object.create(null) as Record<string, unknown>, {
          get: (_t, key) => {
            if (typeof key !== 'string') return undefined
            const b = api.builder(key)
            return b ? this.typedFunction({ builder: b, typeId: typeIdOf(f.namespace, key) }) : NOOP
          },
        }),
      )
    }
    const ownCrafting = Object.fromEntries(['shaped', 'shapeless'].map((name) => [name, (...args: unknown[]) => (methods[name] as (...a: unknown[]) => unknown)(...args)]))
    // `event.recipes.createMilling(…)`（1.18）。表にない Mod の種類は何もしない
    const recipes = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (typeof key !== 'string') return undefined
        if (byNamespace.has(key)) return byNamespace.get(key)
        const b = prefixedBuilder(key)
        // KubeJS 6 は、本体の種類の代わりに自分の種類を使う書き方も持つ。中身は同じ（#494）
        if (key === 'kubejs' && this.kubejs6) return ownCrafting
        return b ? this.typedFunction(b) : NOOP
      },
    })
    // `Fluid.of(…)` をそのまま書いた JSON は、1802 と 2101 では Create が読めない形になり、レシピは足されない（TP-KJS-FLUIDS。#376）
    const custom = (given: unknown) => {
      const json = unwrapJson(given)
      if ((this.kubejs1802 || this.kubejs2101) && containsScriptFluid(json)) return NOOP
      if (!this.kubejs6 || !isPlainObject(json) || !containsScriptFluid(json)) return this.addJson(toPlainJson(json))
      // KubeJS 6 は、材料の液体なら読めず、できる物の液体なら空の物になる（#494）
      const { results, ...rest } = json as Record<string, unknown>
      if (containsScriptFluid(rest)) return NOOP
      const list = (Array.isArray(results) ? results : [results]).filter((v) => !containsScriptFluid(v))
      return this.addJson(toPlainJson({ ...rest, results: list }))
    }
    const remove = (filter: unknown) => {
      const match = this.filter(filter)
      if (!match) return
      for (const r of this.targets()) {
        if (match(r) && !this.stays(r)) {
          this.recipes.delete(r.id)
          this.removed++
        }
      }
      for (const { recipe } of this.others.values()) if (match(recipe)) this.others.delete(recipe.id)
    }
    const replace = (which: 'input' | 'output') => (a: unknown, b: unknown, c?: unknown) => {
      // 2つの引数なら、すべてのレシピが相手（1.18 の古い書き方）
      const [filter, from, to] = c === undefined ? [{}, a, b] : [a, b, c]
      const match = this.filter(filter)
      const fromId = toSingleId(from)
      const toId = toSingleId(to)
      if (!match || !fromId || !toId) return
      for (const r of this.targets()) {
        if (!match(r)) continue
        const next = which === 'input' ? this.replaceInput(r, fromId, toIngredients(to)) : this.replaceOutput(r, fromId, toId, itemOf(to).count)
        if (next === null) {
          this.recipes.delete(r.id)
          this.removed++
        } else if (next !== r) {
          this.recipes.set(r.id, next)
          this.replacedIds.add(r.id)
        }
      }
    }
    const each = (filter: unknown, fn: unknown) => {
      const match = this.filter(filter)
      if (!match || typeof fn !== 'function') return
      for (const r of this.allTargets()) if (match(r)) (fn as (r: unknown) => unknown)(this.recipeView(r))
    }
    const methods: Record<string, unknown> = {
      recipes,
      custom,
      remove,
      replaceInput: replace('input'),
      replaceOutput: replace('output'),
      forEachRecipe: each,
      findRecipes: (filter: unknown) => {
        const match = this.filter(filter)
        return match ? this.allTargets().filter(match).map((r) => this.recipeView(r)) : []
      },
      containsRecipe: (filter: unknown) => {
        const match = this.filter(filter)
        return match ? this.allTargets().some(match) : false
      },
      countRecipes: (filter: unknown) => {
        const match = this.filter(filter)
        return match ? this.allTargets().filter(match).length : 0
      },
    }
    // `event.customFilter(値)`（1802・KubeJS 6）。返す Java の条件は、条件に渡すとすべてに合う（TP-KJS-FILTERS。#346）
    if (this.kubejs1802 || this.kubejs6) methods.customFilter = (v: unknown) => this.customFilter(v)
    for (const name of OTHER_RECIPE_METHODS) methods[name] = () => NOOP
    // `event.smelting(…)`・`event.shaped(…)` など、KubeJS が本体のために持つ関数（読み方の表）
    for (const f of RECIPE_FORMATS) for (const [name, b] of Object.entries(f.script?.eventMethods ?? {})) methods[name] = this.scriptFunction(b)
    return this.eventObject('レシピのイベント', methods)
  }

  /**
   * `forEachRecipe`・`findRecipes`・2101 の関数の条件に渡す jar・kubejs/data のレシピ（TP-KJS-FOR-EACH。#344）。ID・種類・group を読め、
   * 版の分かる Create のレシピなら値の関数（TP-KJS-SETTERS）で変えられる（置き換えたレシピとして数える。読めなくなれば消す）
   */
  private recipeView(r: ProcessingRecipe): unknown {
    let current = r
    let gone = false
    const match = (args: readonly unknown[]) => this.filterItem(args[args.length - 1])
    const known: Record<string, unknown> = {
      getId: () => r.id,
      getType: () => r.type,
      getMod: () => r.id.split(':')[0],
      getGroup: () => r.group ?? '',
      getPath: () => r.id.slice(r.id.indexOf(':') + 1),
      getOrCreateId: () => r.id,
      id: r.id,
      type: r.type,
      group: r.group ?? '',
      // `hasInput(ctx, 物)`・`hasOutput(ctx, 物)`（条件の input・output と同じ）
      hasInput: (...args: unknown[]) => {
        const id = match(args)
        return id !== null && this.matchItems(id).some((item) => this.acceptedBy(current, item))
      },
      hasOutput: (...args: unknown[]) => {
        const id = match(args)
        return id !== null && current.results.some((res) => this.outputMatches(res, id))
      },
    }
    // 読み方の表にない種類は、元の JSON も読める（TP-KJS-FOR-EACH。#376）
    const other = this.others.get(r.id)
    if (other) {
      known.json = scriptJson(other.json, (n) => this.unsupportedValue(n))
      known.getOriginalRecipeResult = () => {
        const [res] = r.results
        return this.scriptItem(res ? new ScriptItem(res.item, res.count) : new ScriptItem('minecraft:air'))
      }
    }
    const view: unknown = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (typeof key === 'string' && Object.hasOwn(known, key)) return known[key]
        if (typeof key === 'symbol' || key === 'then') return undefined
        const json = key === 'json' ? this.recipeJson(r) : null
        if (json) return scriptJson(json, (n) => this.unsupportedValue(n))
        const method = this.valueMethod(key)
        if (method && scriptApiOf(current)?.editsExisting?.(current, this.context())) {
          return (...args: unknown[]) => {
            if (gone) return view
            const next = method(current, args)
            if (next === null) {
              this.recipes.delete(r.id)
              this.removed++
              gone = true
            } else {
              current = next
              this.recipes.set(r.id, next)
              this.replacedIds.add(r.id)
            }
            return view
          }
        }
        return this.unsupportedValue(`レシピの ${key}`)
      },
    })
    return view
  }

  /**
   * `event.customFilter(値)`（1802・KubeJS 6。#346）。1802 は `RecipeFilter.of` がどの値も条件にする。KubeJS 6 は Rhino が値を
   * `Predicate` に変えるので、関数とオブジェクトだけを受け付ける（ほかはエラー。`null` は `filter::test` でエラー）
   */
  private customFilter(value: unknown): CustomRecipeFilter {
    if (this.kubejs6 && typeof value !== 'function' && !isMapLike(value)) {
      throw new Error(`customFilter に関数かオブジェクトでない値（${value === null ? 'null' : typeof value}）を渡しました。Minecraft 1.19.2・1.20.1 の KubeJS ではエラーになります`)
    }
    return new CustomRecipeFilter()
  }

  /** 2101 の関数の条件に渡す `ctx`（`RecipeMatchContext`）。`recipe()` だけを再現する */
  private matchContext(r: ProcessingRecipe): unknown {
    return new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (key === 'recipe') return () => this.recipeView(r)
        if (typeof key === 'symbol' || key === 'then') return undefined
        return this.unsupportedValue(`レシピの条件 ctx.${key}`)
      },
    })
  }

  /** イベントの値。知らない項目は数えて何もしない値を返す */
  private eventObject(name: string, methods: Record<string, unknown>): unknown {
    return new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (typeof key === 'string' && Object.hasOwn(methods, key)) return methods[key]
        if (typeof key === 'symbol' || key === 'then') return undefined
        return this.unsupportedValue(`${name}の ${key}`)
      },
    })
  }

  // ---- レシピの条件 ----

  /**
   * `event.remove` などの条件を、レシピを調べる関数にする。何も消さない（再現しない）ときは null。2101 で読めない条件は投げる。
   * 版ごとの読み方は scriptFilters.ts（TP-KJS-FILTERS。#342・#344）。版の分からないときは KubeJS 6 と同じ
   */
  filter(value: unknown): RecipeMatch | null {
    return recipeFilter(value, this.filterEnv())
  }

  private filterEnv(): FilterEnv {
    return {
      rules: this.kubejs1802 ? '1802' : this.kubejs2101 ? '2101' : 'kubejs6',
      versionKnown: this.kubejs1802 || this.kubejs6 || this.kubejs2101,
      note: (name) => this.note(name),
      item: (x) => this.filterItem(x),
      // その物（タグならタグの物のどれか）を受け付ける材料がある（1802 の `anyStackMatches`、KubeJS 6 の `isInput`、2101 の `IngredientComponent.matches`。#340・#342）
      hasInput: (r, id) => this.matchItems(id).some((item) => this.acceptedBy(r, item)),
      // できる物がその物（タグならタグの物のどれか）
      hasOutput: (r, id) => r.results.some((res) => this.outputMatches(res, id)),
      matchContext: (r) => this.matchContext(r),
    }
  }

  /** 条件の `input`・`output` の物。2101 では、物にならない値（空気・空）はエラー（`RecipeFilter.wrap`。#342） */
  private filterItem(x: unknown): string | null {
    const id = toSingleId(x)
    if (this.kubejs2101 && (id === null || id === 'minecraft:air')) {
      throw new Error(`レシピの条件の物「${String(x)}」が物になりません（空気・空の値は Minecraft 1.21 の KubeJS ではエラーになります）`)
    }
    return id
  }

  /**
   * できる物が、ID かタグ（`#` 付き）に合うか。1802 の ID だけの条件は、NBT の付いたできる物に合わない
   * （`ItemStackJS.testVanilla` が NBT も比べる。TP-KJS-FILTERS。#376）
   */
  private outputMatches(result: RecipeResult, idOrTag: string): boolean {
    if (this.kubejs1802 && result.nbt && !idOrTag.startsWith('#')) return false
    return this.itemMatches(result.item, idOrTag)
  }

  /** アイテムが、ID かタグ（`#` 付き）に合うか */
  private itemMatches(item: string, idOrTag: string): boolean {
    return idOrTag.startsWith('#') ? this.tagItems(idOrTag.slice(1)).includes(item) : item === idOrTag
  }

  private tagItems(tag: string): readonly string[] {
    this.flatTags ??= flattenItemTags(this.itemTags)
    if (tag.startsWith(DIFFERENCE_PREFIX)) return differenceItems(tag, (t) => this.tagItems(t))
    return this.flatTags[tag] ?? []
  }

  /** KubeJS 6 の照らす物（`ReplacementMatch.of`）：ID ならその物、タグならタグの物（物のないタグは何にも合わない） */
  private matchItems(idOrTag: string): readonly string[] {
    return idOrTag.startsWith('#') ? this.tagItems(idOrTag.slice(1)) : [idOrTag]
  }

  /** レシピの材料のどれかが物を受け付けるか（並びがなければ、材料の ID とタグを1つの材料とみる） */
  private acceptedBy(r: ProcessingRecipe, item: string): boolean {
    const takes = (ing: CraftingIngredient) => accepts(ing, item, (t) => this.tagItems(t))
    // Hephaestus のレシピは、溶かす物と型を、Mod が作ったレシピから読む（1802 の useOriginalRecipeForFilters。HP-RECIPE-KJS）
    if (r.molten) return r.molten.item.some((want) => want.every.every(takes) && !want.except?.some(takes))
    return (r.ingredients ?? [r]).some(takes)
  }

  /**
   * 材料の from（ID か `#` 付きのタグ）を to に置き換える（TP-KJS-REPLACE）。元の物を受け付ける材料を、材料ごと替える
   * （どの版も。1802 の `anyStackMatches`、KubeJS 6 の `InputItem.replaceInput`、2101 の `IngredientKJS.matches`。#340・#342）。
   * 変わらなければ同じものを返す。ゲームが読めない形になるなら null
   */
  private replaceInput(r: ProcessingRecipe, from: string, toIng: CraftingIngredient): ProcessingRecipe | null {
    if (r.powered) return this.replacePoweredInput(r, r.powered, from, toIng)
    // KubeJS の表にない種類は、1802 では `ingredients` などの決まった項目だけを替え（形のあるレシピの `key` は替えない）、KubeJS 6 と 2101 では何も替えない
    if (isBorrowedCrafting(r.type) && (!this.kubejs1802 || r.grid?.rows)) return r
    const tagItems = (t: string) => this.tagItems(t)
    const matched = this.matchItems(from)
    const hit = (ing: CraftingIngredient) => matched.some((item) => accepts(ing, item, tagItems))
    const swap = (ing: CraftingIngredient) => (hit(ing) ? toIng : ing)
    // 並びのあるレシピ（作業台・メカニカルクラフター）は、マスごとに替える
    if (r.grid) {
      const { grid } = r
      const cellsOf = (g: CraftingGrid) => (g.rows ? g.rows.flat().flatMap((cell) => cell ?? []) : g.ingredients)
      if (!cellsOf(grid).some(hit)) return r
      const next = { ...grid, rows: grid.rows?.map((row) => row.map((cell) => cell && swap(cell))) ?? null, ingredients: grid.ingredients.map(swap) }
      return { ...r, ...flatIngredients(cellsOf(next)), grid: next }
    }
    if (!r.ingredients) return hit(r) ? { ...r, ...toIng } : r
    if (!r.ingredients.some(hit)) return r
    const ingredients = r.ingredients.map(swap)
    return { ...r, ...flatIngredients(ingredients), ingredients }
  }

  /**
   * 電気で動く機械のレシピ（TechReborn など）の材料を置き換える（TP-KJS-REPLACE）。KubeJS の表にない種類なので、1802 だけが替える。
   * 1802 は、1つでも替えると物の材料を全部書き直す。個数は残り、NBT の条件は、替えていない材料からも消える。液体の材料はそのまま。
   * 先の物が2つ以上あると、Mod が読めない形になり、レシピがなくなる。圧延機の材料（`shaped` の中）は替わらない
   */
  private replacePoweredInput(r: ProcessingRecipe, powered: PoweredRecipe, from: string, toIng: CraftingIngredient): ProcessingRecipe | null {
    const matched = this.matchItems(from)
    const hit = (ing: PoweredIngredient) => !ing.fluid && matched.some((item) => accepts(ing, item, (t) => this.tagItems(t)))
    if (!this.kubejs1802 || r.grid || !powered.inputs.some(hit)) return r
    if (toIng.items.length + toIng.tags.length > 1) return null
    const inputs = powered.inputs.map((i): PoweredIngredient => {
      if (i.fluid) return i
      const { items, tags } = hit(i) ? toIng : i
      return { items, tags, count: i.count }
    })
    return { ...r, ...flatIngredients(inputs), powered: { ...powered, inputs } }
  }

  /**
   * できる物の from（ID か、タグならタグの物。outputMatches）を to に置き換える（TP-KJS-REPLACE）。個数と確率は残す。
   * 2101 の Create の処理のレシピ・組み立て工程（`create:processing_output`）は、個数を to の数にする（`ProcessingOutputRecipeComponent.replace`）。
   * 組み立て工程の途中の物は、KubeJS 6・2101 だけ替える。to のタグは扱わない
   */
  private replaceOutput(r: ProcessingRecipe, from: string, to: string, toCount: number): ProcessingRecipe {
    // Hephaestus のレシピは「特別」の印を持ち、KubeJS が材料もできる物も読まない（HP-RECIPE-KJS）。材料は items・tags が空なので替わらない
    if (r.molten) return r
    // KubeJS の表にない種類は、1802 だけが替える。圧延機の `shaped` の中は、1802 も替えない
    if (to.startsWith('#') || ((isBorrowedCrafting(r.type) || r.powered) && !this.kubejs1802) || (r.powered && r.grid)) return r
    const matched = this.matchItems(from)
    const transit = (this.kubejs6 || this.kubejs2101) && r.transitionalItem !== undefined && matched.includes(r.transitionalItem)
    if (!transit && !r.results.some((x) => this.outputMatches(x, from))) return r
    const createOutput = this.kubejs2101 && r.type.startsWith('create:') && r.type !== 'create:mechanical_crafting'
    const results = r.results.map((x) => {
      if (!this.outputMatches(x, from)) return x
      return createOutput && x.item !== to ? { ...x, item: to, count: toCount } : { ...x, item: to }
    })
    return { ...r, results, ...(transit ? { transitionalItem: to } : {}) }
  }
}

/** オブジェクトで書いた値か（物・液体・配列・正規表現でないもの） */
function isPlainObject(v: unknown): v is object {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof ScriptItem) && !(v instanceof ScriptFluid) && !(v instanceof RegExp)
}
