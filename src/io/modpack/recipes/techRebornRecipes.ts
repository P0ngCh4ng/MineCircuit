// TechReborn の機械のレシピの読み方（docs/techreborn.md「レシピ」。#443）。GearReborn もこの種類のレシピを足す。
// スクリプトからは event.custom(json) で足されるので、作る関数は持たない（JSON と同じ読み方になる）。

import { isObject, readCraftingRecipe, readResults, resultNbt, type PoweredIngredient, type ProcessingRecipe, type RecipeFormat } from './recipeFormat'

const DROPLETS_PER_BUCKET = 81_000
const DROPLETS_PER_MB = 81

function whole(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null
}

function fullId(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`
}

/** タンクの液体の量。数は mB、`{ buckets }`・`{ droplets }` でも書ける。書いていなければ 1 バケツ */
function tankAmount(v: unknown): number {
  if (isObject(v)) {
    const buckets = whole(v.buckets)
    return buckets !== null ? buckets * DROPLETS_PER_BUCKET : (whole(v.droplets) ?? 0)
  }
  const mb = whole(v)
  return mb === null ? DROPLETS_PER_BUCKET : mb * DROPLETS_PER_MB
}

/** 材料1つ分。`fluid`・`tag`・`item` の順に見る。読めなければ null */
function readInput(v: unknown): PoweredIngredient | null {
  if (!isObject(v)) return null
  const count = whole(v.count) ?? 1
  if (typeof v.fluid === 'string') {
    const holders = (Array.isArray(v.holder) ? (v.holder as unknown[]) : [v.holder]).filter((h) => typeof h === 'string').map(fullId)
    return { items: [], tags: [], fluid: { id: fullId(v.fluid), ...(holders.length > 0 ? { holders } : {}) }, count }
  }
  if (typeof v.tag === 'string') return { items: [], tags: [fullId(v.tag)], count }
  if (typeof v.item !== 'string') return null
  const base = { items: [fullId(v.item)], tags: [], count }
  // 文字は "empty" だけに意味がある。ほかの文字は、条件なしと同じ
  if (typeof v.nbt === 'string') return v.nbt === 'empty' ? { ...base, nbt: 'empty' } : base
  const nbt = resultNbt(v, true)
  return nbt ? { ...base, nbt: { snbt: nbt.snbt } } : base
}

function read(id: string, type: string, data: Record<string, unknown>): ProcessingRecipe | null {
  const power = whole(data.power)
  const duration = whole(data.time)
  if (power === null || duration === null) return null
  const fullType = `techreborn:${type}`
  if (type === 'rolling_machine') {
    // 材料とできる物は、作業台の形のレシピとして書いてある
    const shaped = isObject(data.shaped) ? readCraftingRecipe(id, fullType, data.shaped, { shapeless: false, readMirrorFlag: false }) : null
    return shaped && { ...shaped, duration, powered: { power, inputs: [] } }
  }
  if (!Array.isArray(data.ingredients)) return null
  const read = data.ingredients.map(readInput)
  const inputs = read.filter((i) => i !== null)
  if (inputs.length < read.length) return null
  const tank = isObject(data.tank) && typeof data.tank.fluid === 'string' ? { fluid: fullId(data.tank.fluid), amount: tankAmount(data.tank.amount) } : null
  const heat = whole(data.heat)
  const startPower = whole(data['start-power'])
  return {
    id,
    type: fullType,
    items: [...new Set(inputs.flatMap((i) => i.items))],
    tags: [...new Set(inputs.flatMap((i) => i.tags))],
    duration,
    results: readResults(data.results, false, true),
    powered: { power, inputs, ...(tank ? { tank } : {}), ...(heat !== null ? { heat } : {}), ...(startPower !== null ? { startPower } : {}) },
  }
}

export const TECH_REBORN_RECIPES: RecipeFormat = {
  namespace: 'techreborn',
  types: [
    'alloy_smelter',
    'assembling_machine',
    'blast_furnace',
    'centrifuge',
    'chemical_reactor',
    'compressor',
    'distillation_tower',
    'extractor',
    'fluid_replicator',
    'fusion_reactor',
    'grinder',
    'implosion_compressor',
    'industrial_electrolyzer',
    'industrial_grinder',
    'industrial_sawmill',
    'recycler',
    'rolling_machine',
    'scrapbox',
    'solid_canning_machine',
    'vacuum_freezer',
    'wire_mill',
  ],
  read,
}
