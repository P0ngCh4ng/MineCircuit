// 作り物の KubeJS（docs/create-throughput.md「KubeJS のスクリプトのレシピ」）。
// スクリプトが呼ぶ関数のうち、レシピとアイテムのタグに関わるものだけを本物と同じ意味で受け付け、その場でレシピ・タグに当てはめる。
// ほかの呼び出しは何もしない値（noop）を返し、名前を数える。スクリプトに渡すのはここで作った値だけにする（runScripts.ts）。

import { flattenItemTags, type ItemTagFiles, type TagKind } from '../itemTags'
import {
  RECIPE_FORMATS,
  SCRIPT_RECIPE_ID_PREFIX,
  isKnownRecipeType,
  readRecipe,
  readScriptJson,
  recipeFormat,
  type CraftingIngredient,
  type ProcessingRecipe,
  type RecipeScriptBuilder,
  type RecipeScriptContext,
} from '../recipes'
import { isKubeJs6, kubejsVersionLine, type ScriptError, type ScriptRunInput, type UnsupportedCall } from './scriptTypes'
import { snakeCase } from './scriptRecipes'
import { isSvalInternalName } from './svalNames'
import { ScriptFluid, ScriptItem, fluidAmountOf, itemOf, toPlainJson, toScriptItems, toSingleId, withNamespace, withoutChance } from './scriptValues'

/** 呼ぶイベントの処理（登録したファイルと一緒に覚える） */
interface Handler {
  readonly path: string
  readonly fn: (event: unknown) => unknown
  /** 1.18 の書き方（`onEvent(…)`）で登録した（TP-SEQ-READ） */
  readonly legacy: boolean
}

/**
 * 条件の `type` に書いた種類の名前（`create:milling`、`minecraft:smelting`、`milling`）を種類の ID にする。読まない種類は null。
 * namespace がなければ `minecraft:` を探し、なければ読み方の表の順にほかの Mod を探す
 */
function recipeTypeId(name: string): string | null {
  if (name.includes(':')) return isKnownRecipeType(name) ? name : null
  const type = snakeCase(name)
  const format = [recipeFormat('minecraft'), ...RECIPE_FORMATS].find((f) => f?.types.includes(type))
  return format ? `${format.namespace}:${type}` : null
}

/** 作ったレシピの値に続けて呼べる関数（読み方の表の `recipeMethods` をまとめたもの。#283） */
const RECIPE_METHODS: ReadonlyMap<string, (recipe: ProcessingRecipe, args: readonly unknown[]) => ProcessingRecipe> = new Map(
  RECIPE_FORMATS.flatMap((f) => Object.entries(f.script?.recipeMethods ?? {})),
)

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
function accepts(ing: CraftingIngredient, item: string, tagItems: (tag: string) => readonly string[]): boolean {
  return ing.items.includes(item) || ing.tags.some((t) => tagItems(t).includes(item))
}

/** 材料の並びから、材料の ID とタグ（重ねない）を作る */
function flatIngredients(list: readonly CraftingIngredient[]): { items: string[]; tags: string[] } {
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

/** 作り物の KubeJS の状態。1回の実行につき1つ作る */
export class FakeKubeJs {
  readonly recipes = new Map<string, ProcessingRecipe>()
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
  /** Mod の版（TP-KJS-CREATE-VERSION。#338） */
  private readonly modVersions: Readonly<Record<string, string>>
  /** KubeJS 2101 の物（`.withChance(…)` がエラーになる。TP-KJS-ITEMS。#338） */
  private readonly noChance: boolean
  /** KubeJS 6（1902.6〜・2001）の決まりで動かす（消す・置き換える相手、条件の type、引数が1つの JSON。#340） */
  private readonly kubejs6: boolean
  /** スクリプトで足したレシピの ID（KubeJS 6 では、消す・置き換える相手にならない。TP-KJS-FILTERS） */
  private readonly scriptIds = new Set<string>()
  private readonly unsupported = new Map<string, number>()
  private readonly recipeHandlers: Handler[] = []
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

  constructor(input: ScriptRunInput) {
    for (const r of input.recipes) this.recipes.set(r.id, r)
    const copy = (tags: ItemTagFiles): ItemTagFiles =>
      Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, { replace: v.replace, values: [...v.values] }]))
    this.itemTags = copy(input.itemTags)
    this.blockTags = copy(input.blockTags)
    this.fluidTags = copy(input.fluidTags)
    this.modIds = new Set(input.modIds)
    this.fluidBucket = input.fluidBucket ?? null
    this.modVersions = input.modVersions ?? {}
    this.noChance = kubejsVersionLine(this.modVersions.kubejs) === '2101'
    this.kubejs6 = isKubeJs6(this.modVersions.kubejs)
  }

  /** Mod の版。なければ null */
  private modVersion(modId: string): string | null {
    return Object.hasOwn(this.modVersions, modId) ? this.modVersions[modId] : null
  }

  /** スクリプトに返す物。KubeJS 2101 なら `.withChance(…)` を受け付けない物にする */
  private scriptItem<T>(value: T): T {
    return this.noChance ? withoutChance(value) : value
  }

  /** 再現しなかった呼び出しを数える */
  note(name: string): void {
    this.unsupported.set(name, (this.unsupported.get(name) ?? 0) + 1)
  }

  unsupportedCalls(): UnsupportedCall[] {
    return [...this.unsupported.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1))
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
      of: (id: unknown, count?: unknown) => this.scriptItem(itemOf(id, count)),
      empty: new ScriptItem('minecraft:air'),
      getEmpty: () => new ScriptItem('minecraft:air'),
      exists: () => true,
      isItem: (v: unknown) => v instanceof ScriptItem,
    }
    const ingredient = {
      of: (v: unknown, count?: unknown) => {
        if (v instanceof RegExp) this.note('Ingredient.of(/正規表現/)')
        const items = toScriptItems(v)
        if (items.length === 0) return new ScriptItem('minecraft:air')
        if (items.length === 1) return this.scriptItem(typeof count === 'number' ? items[0].withCount(count) : items[0])
        return this.scriptItem(items)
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
        if (key === 'isForge' || key === 'isFabric' || key === 'isNeoForge') return () => false
        return this.unsupportedValue(`Platform.${String(key)}`)
      },
    })
    const unsupportedGlobal = (name: string) =>
      new Proxy(function unsupported() {}, {
        get: (_t, key) => this.unsupportedValue(`${name}.${String(key)}`),
        apply: (_t, _this, args: unknown[]) => this.unsupportedValue(`${name}(${typeof args[0] === 'string' ? args[0] : ''})`),
      })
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
      java: unsupportedGlobal('java'),
      Java: unsupportedGlobal('Java'),
      Utils: unsupportedGlobal('Utils'),
      JsonIO: unsupportedGlobal('JsonIO'),
      NBT: unsupportedGlobal('NBT'),
      Text: unsupportedGlobal('Text'),
      Component: unsupportedGlobal('Component'),
      // Mod の KubeJS の連携が足す大域（読み方の表。recipes/）
      ...Object.assign({}, ...RECIPE_FORMATS.map((f) => f.script?.globals ?? {})),
    }
  }

  // ---- イベントを呼ぶ ----

  /** 登録したタグのイベント、レシピのイベントの順に呼ぶ（ゲームもタグを先に読む） */
  fireEvents(): void {
    for (const h of this.tagHandlers) this.call(h, this.tagEvent(this.tagStore(h.kind)))
    this.flatTags = flattenItemTags(this.itemTags)
    for (const h of this.recipeHandlers) this.call(h, this.recipeEvent())
  }

  private call(h: Handler, event: unknown): void {
    this.currentPath = h.path
    this.legacyEvent = h.legacy
    try {
      h.fn(event)
    } catch (e) {
      this.errors.push({ path: h.path, message: e instanceof Error ? e.message : String(e) })
    }
  }

  // ---- タグ ----

  private tagStore(kind: TagKind): ItemTagFiles {
    return kind === 'item' ? this.itemTags : kind === 'block' ? this.blockTags : this.fluidTags
  }

  /** タグのイベント。store はその種類のタグ（イベントの中で書き換える） */
  private tagEvent(store: ItemTagFiles): unknown {
    const values = (v: unknown): string[] => {
      const out: string[] = []
      for (const x of Array.isArray(v) ? v : [v]) {
        if (typeof x === 'string' && (x.startsWith('/') || x.startsWith('@'))) {
          this.note(`タグの値 ${x.startsWith('/') ? '/正規表現/' : '@Mod'}`)
          continue
        }
        const id = toSingleId(x)
        if (id) out.push(id)
      }
      return out
    }
    const tagName = (t: unknown): string | null => (typeof t === 'string' ? withNamespace(t.replace(/^#/, '')) : null)
    const file = (tag: string) => (Object.hasOwn(store, tag) ? store[tag] : (store[tag] = { replace: false, values: [] }))
    const add = (t: unknown, v: unknown) => {
      const tag = tagName(t)
      if (!tag) return
      const f = file(tag)
      store[tag] = { replace: f.replace, values: [...new Set([...f.values, ...values(v)])] }
    }
    const remove = (t: unknown, v: unknown) => {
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
    const removeAllTagsFrom = (v: unknown) => {
      const drop = new Set(values(v))
      for (const [tag, f] of Object.entries(store)) store[tag] = { replace: f.replace, values: f.values.filter((x) => !drop.has(x)) }
    }
    const get = (t: unknown) => ({
      add: (v: unknown) => add(t, v),
      remove: (v: unknown) => remove(t, v),
      removeAll: () => removeAll(t),
      getObjectIds: () => {
        const tag = tagName(t)
        return tag && Object.hasOwn(store, tag) ? [...store[tag].values] : []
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
    this.recipes.set(current.id, current)
    this.scriptIds.add(current.id)
    this.added++
    const builder: Record<string, unknown> = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (key === 'processingTime' || key === 'processing_time') {
          return (n: unknown) => {
            if (typeof n === 'number' && Number.isFinite(n) && n >= 0) {
              current = { ...current, duration: Math.floor(n) }
              this.recipes.set(current.id, current)
            }
            return builder
          }
        }
        if (key === 'id') {
          return (id: unknown) => {
            if (typeof id === 'string' && id !== '') {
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
        // Mod の読み方が足す呼び出し（Create の `.heated()` など。#283）
        const method = RECIPE_METHODS.get(key)
        if (method) {
          return (...args: unknown[]) => {
            current = method(current, args)
            this.recipes.set(current.id, current)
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
   * 消す・置き換える・`forEachRecipe` などの相手のレシピ（TP-KJS-FILTERS）。KubeJS 6 は jar・kubejs/data のレシピだけ
   * （`RecipesEventJS.recipeStream` が `originalRecipes` だけを見る。#340）。ほかの版は、スクリプトで足したものも
   */
  private targets(): ProcessingRecipe[] {
    const all = [...this.recipes.values()]
    return this.kubejs6 ? all.filter((r) => !this.scriptIds.has(r.id)) : all
  }

  /** 作り物の KubeJS がレシピの読み方の表に渡す値 */
  private context(): RecipeScriptContext {
    return {
      nextId: () => this.nextId(),
      nested: (v: unknown) => this.nested(v),
      take: (v: unknown) => this.take(v),
      legacy: this.legacyEvent,
      modVersion: (modId: string) => this.modVersion(modId),
    }
  }

  /** JSON で書いたレシピを足す（`event.custom(json)`・KubeJS 6 の引数が1つの JSON）。読めなければ何もしない値 */
  private addJson(plain: unknown): unknown {
    const given = typeof plain === 'object' && plain !== null && typeof (plain as { id?: unknown }).id === 'string' ? (plain as { id: string }).id : null
    const recipe = readScriptJson(this.context(), given ?? this.nextId(), plain)
    return recipe ? this.addRecipe(recipe) : NOOP
  }

  /**
   * `event.recipes.create.milling(…)` の関数。KubeJS 6 では、引数がオブジェクト1つなら、その種類のレシピの JSON として読む
   * （`RecipeTypeFunction.createRecipe`。TP-KJS-RECIPE-CALLS。#340）
   */
  private typedFunction({ builder, typeId }: TypedBuilder): (...args: unknown[]) => unknown {
    const fn = this.scriptFunction(builder)
    return (...args) => {
      const [only] = args
      if (this.kubejs6 && args.length === 1 && isPlainObject(only) && !this.builders.has(only)) {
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
    return (...args) => {
      const recipe = builder(this.context(), args)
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
    // `event.recipes.createMilling(…)`（1.18）。表にない Mod の種類は何もしない
    const recipes = new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (typeof key !== 'string') return undefined
        if (byNamespace.has(key)) return byNamespace.get(key)
        const b = prefixedBuilder(key)
        return b ? this.typedFunction(b) : NOOP
      },
    })
    const custom = (json: unknown) => this.addJson(toPlainJson(json))
    const remove = (filter: unknown) => {
      const match = this.filter(filter)
      if (!match) return
      for (const r of this.targets()) {
        if (match(r)) {
          this.recipes.delete(r.id)
          this.removed++
        }
      }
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
        const next = which === 'input' ? this.replaceInput(r, fromId, toId) : this.replaceOutput(r, fromId, toId)
        if (next !== r) {
          this.recipes.set(r.id, next)
          this.replacedIds.add(r.id)
        }
      }
    }
    const each = (filter: unknown, fn: unknown) => {
      const match = this.filter(filter)
      if (!match || typeof fn !== 'function') return
      for (const r of this.targets()) if (match(r)) (fn as (r: unknown) => unknown)(this.recipeView(r))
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
        return match ? this.targets().filter(match).map((r) => this.recipeView(r)) : []
      },
      containsRecipe: (filter: unknown) => {
        const match = this.filter(filter)
        return match ? this.targets().some(match) : false
      },
      countRecipes: (filter: unknown) => {
        const match = this.filter(filter)
        return match ? this.targets().filter(match).length : 0
      },
    }
    for (const name of OTHER_RECIPE_METHODS) methods[name] = () => NOOP
    // `event.smelting(…)`・`event.shaped(…)` など、KubeJS が本体のために持つ関数（読み方の表）
    for (const f of RECIPE_FORMATS) for (const [name, b] of Object.entries(f.script?.eventMethods ?? {})) methods[name] = this.scriptFunction(b)
    return this.eventObject('レシピのイベント', methods)
  }

  /** `forEachRecipe` に渡すレシピ。ID と種類だけを読める */
  private recipeView(r: ProcessingRecipe): unknown {
    const known: Record<string, unknown> = {
      getId: () => r.id,
      getType: () => r.type,
      getMod: () => r.id.split(':')[0],
      id: r.id,
      type: r.type,
    }
    return new Proxy(Object.create(null) as Record<string, unknown>, {
      get: (_t, key) => {
        if (typeof key === 'string' && key in known) return known[key]
        if (typeof key === 'symbol' || key === 'then') return undefined
        return this.unsupportedValue(`レシピの ${key}`)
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

  /** `event.remove` などの条件を、レシピを調べる関数にする。読めない条件なら null（何もしない） */
  filter(value: unknown): ((r: ProcessingRecipe) => boolean) | null {
    if (value === undefined || value === null) return () => true
    if (typeof value === 'string') {
      if (value === '*') return () => true
      const id = withNamespace(value)
      return (r) => r.id === id
    }
    if (value instanceof RegExp) return (r) => value.test(r.id)
    if (Array.isArray(value)) {
      const parts = value.map((v) => this.filter(v))
      if (parts.some((p) => p === null)) return null
      return (r) => parts.some((p) => p!(r))
    }
    if (typeof value !== 'object') return null
    const obj = value as Record<string, unknown>
    const parts: ((r: ProcessingRecipe) => boolean)[] = []
    for (const [key, v] of Object.entries(obj)) {
      const part = this.filterPart(key, v)
      if (!part) {
        this.note(`レシピの条件 ${key}`)
        return null
      }
      parts.push(part)
    }
    return (r) => parts.every((p) => p(r))
  }

  private filterPart(key: string, v: unknown): ((r: ProcessingRecipe) => boolean) | null {
    const any = (f: (x: unknown) => ((r: ProcessingRecipe) => boolean) | null) => {
      const list = (Array.isArray(v) ? v : [v]).map(f)
      if (list.some((p) => p === null)) return null
      return (r: ProcessingRecipe) => list.some((p) => p!(r))
    }
    switch (key) {
      case 'not': {
        const inner = this.filter(v)
        return inner ? (r) => !inner(r) : null
      }
      case 'or':
        return Array.isArray(v) ? this.filter(v) : null
      case 'id':
        return any((x) => (x instanceof RegExp ? (r) => x.test(r.id) : typeof x === 'string' ? (r) => r.id === withNamespace(x) : null))
      case 'mod':
        return any((x) => (typeof x === 'string' ? (r) => r.id.split(':')[0] === x : null))
      case 'type':
        return any((x) => {
          if (x instanceof RegExp) return (r) => x.test(r.type)
          if (typeof x !== 'string') return null
          // KubeJS 6 は namespace がなければ minecraft: だけ（`TypeFilter(UtilsJS.getMCID(…))`。#340）
          const t = recipeTypeId(this.kubejs6 ? withNamespace(x) : x)
          // 読まない種類は、ここにあるどのレシピにも合わない
          return (r) => t !== null && r.type === t
        })
      case 'output':
        return any((x) => {
          const id = toSingleId(x)
          return id ? (r) => r.results.some((res) => this.itemMatches(res.item, id)) : null
        })
      case 'input':
        return any((x) => {
          const id = toSingleId(x)
          if (!id) return null
          // KubeJS 6 は、その物（タグならタグの物のどれか）を受け付ける材料があるか（`ItemComponents.INPUT.isInput`。#340）
          if (this.kubejs6) return (r) => this.matchItems(id).some((item) => this.acceptedBy(r, item))
          if (id.startsWith('#')) {
            const tag = id.slice(1)
            return (r) => r.tags.includes(tag) || r.items.some((item) => this.itemMatches(item, id))
          }
          return (r) => r.items.includes(id) || r.tags.some((tag) => this.tagItems(tag).includes(id))
        })
      default:
        return null
    }
  }

  /** アイテムが、ID かタグ（`#` 付き）に合うか */
  private itemMatches(item: string, idOrTag: string): boolean {
    return idOrTag.startsWith('#') ? this.tagItems(idOrTag.slice(1)).includes(item) : item === idOrTag
  }

  private tagItems(tag: string): readonly string[] {
    this.flatTags ??= flattenItemTags(this.itemTags)
    return this.flatTags[tag] ?? []
  }

  /** KubeJS 6 の照らす物（`ReplacementMatch.of`）：ID ならその物、タグならタグの物（物のないタグは何にも合わない） */
  private matchItems(idOrTag: string): readonly string[] {
    return idOrTag.startsWith('#') ? this.tagItems(idOrTag.slice(1)) : [idOrTag]
  }

  /** レシピの材料のどれかが物を受け付けるか（並びがなければ、材料の ID とタグを1つの材料とみる） */
  private acceptedBy(r: ProcessingRecipe, item: string): boolean {
    const tagItems = (t: string) => this.tagItems(t)
    return (r.ingredients ?? [r]).some((ing) => accepts(ing, item, tagItems))
  }

  /** 材料の from（ID か `#` 付きのタグ）を to に置き換える（TP-KJS-REPLACE）。変わらなければ同じものを返す */
  private replaceInput(r: ProcessingRecipe, from: string, to: string): ProcessingRecipe {
    const toIng: CraftingIngredient = to.startsWith('#') ? { items: [], tags: [to.slice(1)] } : { items: [to], tags: [] }
    if (this.kubejs6) {
      // 元の物を受け付ける材料を、材料ごと替える（`RecipeComponent.replaceInput`。#340）
      const tagItems = (t: string) => this.tagItems(t)
      const matched = this.matchItems(from)
      const hit = (ing: CraftingIngredient) => matched.some((item) => accepts(ing, item, tagItems))
      if (!r.ingredients) return hit(r) ? { ...r, ...toIng } : r
      if (!r.ingredients.some(hit)) return r
      const ingredients = r.ingredients.map((ing) => (hit(ing) ? toIng : ing))
      return { ...r, ...flatIngredients(ingredients), ingredients }
    }
    const next = swapIngredient(r, from, to)
    if (next === null) return r
    const ingredients = r.ingredients?.map((ing) => swapIngredient(ing, from, to) ?? ing)
    return { ...r, ...next, ...(ingredients ? { ingredients } : {}) }
  }

  /** できる物の from を to に置き換える（TP-KJS-REPLACE）。KubeJS 6 は from のタグの物も替える。to のタグは扱わない */
  private replaceOutput(r: ProcessingRecipe, from: string, to: string): ProcessingRecipe {
    if (to.startsWith('#') || (!this.kubejs6 && from.startsWith('#'))) return r
    const matched = this.matchItems(from)
    if (!r.results.some((x) => matched.includes(x.item))) return r
    return { ...r, results: r.results.map((x) => (matched.includes(x.item) ? { ...x, item: to } : x)) }
  }
}

/** オブジェクトで書いた値か（物・液体・配列・正規表現でないもの） */
function isPlainObject(v: unknown): v is object {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof ScriptItem) && !(v instanceof ScriptFluid) && !(v instanceof RegExp)
}

/**
 * 材料1つ（またはレシピの材料の ID とタグ）の from（ID か `#` 付きのタグ）を to にする。ID か同じタグだけを替える。
 * from がなければ null
 */
function swapIngredient(ing: CraftingIngredient, from: string, to: string): CraftingIngredient | null {
  const fromTag = from.startsWith('#') ? from.slice(1) : null
  const hit = fromTag ? ing.tags.includes(fromTag) : ing.items.includes(from)
  if (!hit) return null
  const items = fromTag ? [...ing.items] : ing.items.filter((x) => x !== from)
  const tags = fromTag ? ing.tags.filter((x) => x !== fromTag) : [...ing.tags]
  if (to.startsWith('#')) tags.push(to.slice(1))
  else items.push(to)
  return { items: [...new Set(items)], tags: [...new Set(tags)] }
}
