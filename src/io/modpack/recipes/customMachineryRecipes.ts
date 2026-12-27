// Custom Machinery の機械のレシピの読み方（docs/custom-machinery.md「レシピ」。#363）。
// 条件（requirements）は書いてあるまま持ち、意味は計算（calc/custommachinery/）で決める。
// KubeJS の `event.recipes.custommachinery.custom_machine(機械, 時間).requireItem(…)…` は、JSON と同じ条件に直す。

import { ScriptFluid, itemOf, toPlainJson, toSingleId, withNamespace } from '../kubejsScripts/scriptValues'
import { isObject, type MachineRecipe, type ProcessingRecipe, type RecipeFormat, type RecipeResult, type RecipeScriptMethod } from './recipeFormat'

const NAMESPACE = 'custommachinery'
const TYPE = 'custom_machine'
/** 応力の条件（Custom Machinery Create）。Mod の ID ではなく Custom Machinery の namespace で登録される */
const CONTRAPTION = `${NAMESPACE}:contraption`

type Requirement = Readonly<Record<string, unknown>>

/** 条件の種類の ID。namespace がなければ Custom Machinery のもの */
function requirementType(value: string): string {
  return value.includes(':') ? value : `${NAMESPACE}:${value}`
}

function isMode(r: Requirement, mode: 'input' | 'output'): boolean {
  return typeof r.mode === 'string' && r.mode.toLowerCase() === mode
}

/** 応力の条件の回転数か応力が負の数か */
function negativeStress(r: Requirement): boolean {
  return r.type === CONTRAPTION && [r.speed, r.stress].some((v) => typeof v === 'number' && v < 0)
}

/** 周りの形に機械（m）がないか、書き方のない文字があるか。形として読めないものは false */
function isBrokenStructure(r: Requirement): boolean {
  if (r.type !== `${NAMESPACE}:structure` || !Array.isArray(r.pattern) || !isObject(r.keys)) return false
  const letters = new Set((r.pattern.flat() as unknown[]).flatMap((row) => (typeof row === 'string' ? [...row] : [])))
  return !letters.has('m') || [...letters].some((c) => c !== ' ' && c !== 'm' && !Object.hasOwn(r.keys as object, c))
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** 条件の並びから、材料とできる物（KubeJS の条件や一覧に使う、どのレシピにも共通の項目）を作る */
function withRequirements(base: { readonly id: string; readonly duration: number }, machine: MachineRecipe): ProcessingRecipe {
  const items = new Set<string>()
  const tags = new Set<string>()
  const results: RecipeResult[] = []
  const fluids = new Set<string>()
  const fluidTags = new Set<string>()
  const fluidResults = new Set<string>()
  for (const r of machine.requirements) {
    const input = isMode(r, 'input')
    if (r.type === `${NAMESPACE}:item` && typeof r.item === 'string') {
      if (!input) results.push({ item: r.item, count: positive(r.amount) ?? 1, chance: typeof r.chance === 'number' ? r.chance : 1 })
      else if (r.item.startsWith('#')) tags.add(r.item.slice(1))
      else items.add(r.item)
    } else if ((r.type === `${NAMESPACE}:fluid` || r.type === `${NAMESPACE}:fluid_per_tick`) && typeof r.fluid === 'string') {
      if (!input) fluidResults.add(r.fluid)
      else if (r.fluid.startsWith('#')) fluidTags.add(r.fluid.slice(1))
      else fluids.add(r.fluid)
    }
  }
  return {
    id: base.id,
    type: `${NAMESPACE}:${TYPE}`,
    items: [...items],
    tags: [...tags],
    duration: base.duration,
    results,
    fluids: [...fluids],
    fluidTags: [...fluidTags],
    ...(fluidResults.size > 0 ? { fluidResults: [...fluidResults] } : {}),
    machine,
  }
}

function read(id: string, _type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  if (typeof data.machine !== 'string' || typeof data.time !== 'number' || !Number.isFinite(data.time)) return null
  const list = Array.isArray(data.requirements) ? data.requirements : []
  const requirements: Requirement[] = []
  for (const r of list) {
    // 種類を読めない条件は、ゲームがその条件だけを飛ばす
    if (!isObject(r) || typeof r.type !== 'string') continue
    const requirement: Requirement = { ...r, type: requirementType(r.type) }
    if (negativeStress(requirement)) continue
    // 機械（m）のない形と、書き方のない文字がある形は、レシピごと読まない
    if (isBrokenStructure(requirement)) return null
    requirements.push(requirement)
  }
  const priority = typeof data.priority === 'number' ? Math.trunc(data.priority) : 0
  return withRequirements({ id, duration: Math.trunc(data.time) }, { id: withNamespace(data.machine), priority, requirements })
}

// ---- KubeJS の関数 ----

/** 条件を足す関数。引数から条件を作れなければ足さない（ゲームでは投げる） */
function adds(make: (args: readonly unknown[]) => Requirement | null): RecipeScriptMethod {
  return (recipe, args, ctx) => {
    if (!recipe.machine) return recipe
    const requirement = make(args)
    if (!requirement) {
      ctx.note?.('Custom Machinery のレシピの、読めない条件')
      return null
    }
    if (recipe.machine.displayOnly) return recipe
    return withRequirements(recipe, { ...recipe.machine, requirements: [...recipe.machine.requirements, requirement] })
  }
}

/** 最後に足した条件に値を付ける関数（`.chance(n)`・`.delay(n)`） */
function marks(key: 'chance' | 'delay'): RecipeScriptMethod {
  return (recipe, [value]) => {
    const machine = recipe.machine
    const last = machine?.requirements.at(-1)
    if (!machine || machine.displayOnly || !last || typeof value !== 'number') return recipe
    return withRequirements(recipe, { ...machine, requirements: [...machine.requirements.slice(0, -1), { ...last, [key]: value }] })
  }
}

const cm = (type: string) => `${NAMESPACE}:${type}`

function itemRequirement(mode: 'input' | 'output') {
  return adds(([value, slot]) => {
    const item = itemOf(value)
    if (item.id === 'minecraft:air') return null
    return { type: cm('item'), mode, item: item.id, amount: item.count, ...(typeof slot === 'string' ? { slot } : {}) }
  })
}

function fluidRequirement(type: 'fluid' | 'fluid_per_tick', mode: 'input' | 'output') {
  return adds(([value, tank]) => {
    if (!(value instanceof ScriptFluid) || value.amount === null) return null
    return { type: cm(type), mode, fluid: withNamespace(value.id), amount: value.amount, ...(typeof tank === 'string' ? { tank } : {}) }
  })
}

/** `requireItemTag('#c:gems', 2)`・`requireFluidTag(…)`。タグは `#` があってもなくてもよい */
function tagRequirement(type: 'item' | 'fluid' | 'fluid_per_tick', key: 'item' | 'fluid') {
  return adds(([tag, amount]) => {
    if (typeof tag !== 'string' || typeof amount !== 'number') return null
    return { type: cm(type), mode: 'input', [key]: `#${withNamespace(tag).replace(/^#/, '')}`, amount }
  })
}

function energyRequirement(type: 'energy' | 'energy_per_tick', mode: 'input' | 'output') {
  return adds(([amount]) => (typeof amount === 'number' ? { type: cm(type), mode, amount: Math.trunc(amount) } : null))
}

/** Custom Machinery Create の `.requireSU(回転数, 応力)`・`.produceSU(…)`。応力は 1 RPM あたり。書かなければ 0 */
function stressRequirement(mode: 'input' | 'output') {
  return adds(([speed, stress]) => {
    if (typeof speed !== 'number') return null
    const requirement = { type: CONTRAPTION, mode, speed, stress: typeof stress === 'number' ? stress : 0 }
    return negativeStress(requirement) ? null : requirement
  })
}

function structureRequirement(destroy: boolean) {
  return adds(([pattern, keys]) => {
    const plain = { pattern: toPlainJson(pattern), keys: toPlainJson(keys) }
    if (!Array.isArray(plain.pattern) || !isObject(plain.keys)) return null
    const requirement = { type: cm('structure'), ...plain, ...(destroy ? { destroy: true } : {}) }
    return isBrokenStructure(requirement) ? null : requirement
  })
}

/** requireBlock の比べ方。ほかの文字はゲームが投げる */
const COMPARATOR = /^(?:>>|>=|==|<=|<<|greater|greater_or_equals|equals|lesser_or_equals|lesser)$/i

/** `requireBlock(フィルター, 許すか, x1, y1, z1, x2, y2, z2, 個数?, 比べ方?)` */
const requireBlock = adds(([filter, whitelist, ...rest]) => {
  const pos = rest.slice(0, 6)
  if (!Array.isArray(filter) || pos.length < 6 || !pos.every((v) => typeof v === 'number')) return null
  const [amount, comparator] = rest.slice(6)
  if (typeof comparator === 'string' && !COMPARATOR.test(comparator)) return null
  return {
    type: cm('block'),
    mode: 'input',
    action: 'check',
    filter: filter.map(String),
    whitelist: whitelist === true,
    pos,
    ...(typeof amount === 'number' ? { amount } : {}),
    ...(typeof comparator === 'string' ? { comparator } : {}),
  }
})

/** 中身を計算に使わない条件。種類と、書いた値だけを残す（計算の側で「ほかの条件」として出す） */
function other(type: string) {
  return adds((args) => ({ type: cm(type), values: args.map((a) => toPlainJson(a)) }))
}

const OTHER_METHODS: Readonly<Record<string, string>> = {
  mustSeeSky: 'sky',
  requireTime: 'time',
  requireWeather: 'weather',
  requireWeatherOnMachine: 'weather',
  requireRedstone: 'redstone',
  requireSkyLight: 'light',
  requireBlockLight: 'light',
  requirePosition: 'position',
  requireFuel: 'fuel',
  requireEntities: 'entity',
  biomeWhitelist: 'biome',
  biomeBlacklist: 'biome',
  dimensionWhitelist: 'dimension',
  dimensionBlacklist: 'dimension',
  runCommandOnStart: 'command',
  runCommandEachTick: 'command',
  runCommandOnEnd: 'command',
}

/** `.priority(n)`。ほかの種類のレシピには何もしない */
const priority: RecipeScriptMethod = (recipe, [n]) =>
  recipe.machine && typeof n === 'number' ? { ...recipe, machine: { ...recipe.machine, priority: Math.trunc(n) } } : recipe

const jei: RecipeScriptMethod = (recipe) => (recipe.machine ? { ...recipe, machine: { ...recipe.machine, displayOnly: true } } : recipe)

export const CUSTOM_MACHINERY_RECIPES: RecipeFormat = {
  namespace: NAMESPACE,
  types: [TYPE],
  read,
  script: {
    builder: (name) =>
      name === TYPE || name === 'customMachine'
        ? (ctx, [machine, time]) => {
            const id = toSingleId(machine)
            if (id === null || typeof time !== 'number') return null
            return withRequirements({ id: ctx.nextId(), duration: Math.trunc(time) }, { id, priority: 0, requirements: [] })
          }
        : null,
    recipeMethods: {
      requireItem: itemRequirement('input'),
      requireItemTag: tagRequirement('item', 'item'),
      produceItem: itemRequirement('output'),
      requireFluid: fluidRequirement('fluid', 'input'),
      requireFluidTag: tagRequirement('fluid', 'fluid'),
      produceFluid: fluidRequirement('fluid', 'output'),
      requireFluidPerTick: fluidRequirement('fluid_per_tick', 'input'),
      requireFluidTagPerTick: tagRequirement('fluid_per_tick', 'fluid'),
      produceFluidPerTick: fluidRequirement('fluid_per_tick', 'output'),
      requireEnergy: energyRequirement('energy', 'input'),
      produceEnergy: energyRequirement('energy', 'output'),
      requireEnergyPerTick: energyRequirement('energy_per_tick', 'input'),
      produceEnergyPerTick: energyRequirement('energy_per_tick', 'output'),
      requireSU: stressRequirement('input'),
      produceSU: stressRequirement('output'),
      requireStructure: structureRequirement(false),
      destroyStructure: structureRequirement(true),
      breakStructure: structureRequirement(true),
      requireBlock,
      priority,
      chance: marks('chance'),
      delay: marks('delay'),
      jei,
      ...Object.fromEntries(Object.entries(OTHER_METHODS).map(([name, type]) => [name, other(type)])),
    },
  },
}
