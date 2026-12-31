// Extractinator の試験台（docs/extractinator.md「ゲームと比べる」）。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { CalcModpack } from '../../../src/calc/calcPlugin'
import { CYCLE, dropItems, meanDrops } from '../../../src/calc/extractinator/exPlugin'
import type { RecipeBook } from '../../../src/io/modpack/recipes'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [40, 120, 600] as const
/** 1 つ目と 2 つ目の間に動く回数 */
const RUNS = (SNAPSHOTS[1] - SNAPSHOTS[0]) / CYCLE
/** 確率を見る試験台の、1 つのレシピの台数と、1 台に入れる数 */
const MANY = 64
const STACK = 64

/** 試験台のワールドに足すレシピ。できる物の数が決まっている */
export const TEST_RECIPE = {
  id: 'rigs:bone',
  json: {
    type: 'extractinator:extractinating',
    input: [{ item: 'minecraft:bone_block' }, { item: 'minecraft:barrel' }],
    drops: [{ drop: 'minecraft:diamond', min_drop_count: 3, max_drop_count: 3 }, { drop: 'minecraft:emerald', drop_chance: 0 }],
  },
} as const

export type ExCheck =
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number | string | null }
  | { readonly from: number; readonly to: number; readonly pos: Vec3; readonly path: string; readonly change: number }
  /** たくさんのブロックの中の、1 種類の物の合計 */
  | { readonly at: number; readonly total: readonly Vec3[]; readonly item: string; readonly min: number; readonly max: number }

export interface ExRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly ExCheck[]
}

export function extractinator(fx: BlueprintFixture, pos: Vec3, items: Readonly<Record<number, readonly [string, number]>>, props: Record<string, string> = {}): BlueprintFixture {
  const list = Object.entries(items).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(count) }))
  return fx.place(pos, 'extractinator:extractinator', { facing: 'north', waterlogged: 'false', ...props }, nbt.compound({ id: nbt.string('extractinator:extractinator'), Items: nbt.list('compound', list) }))
}

const AT: Vec3 = [0, 0, 0]
const UP: Vec3 = [0, 1, 0]
const GLASS = 'minecraft:glass'
const BONE = 'minecraft:bone_block'

function oneRigs(): ExRig[] {
  const rig = (id: string, rules: readonly string[], items: Parameters<typeof extractinator>[2], above: string | null, checks: readonly ExCheck[], props: Record<string, string> = {}, data?: ReturnType<typeof nbt.compound>): ExRig => {
    const build = extractinator(blueprintFixture(), AT, items, props)
    if (above) build.place(UP, above, above.endsWith('water') ? { level: '0' } : above.endsWith('barrel') ? { facing: 'up', open: 'false' } : above.endsWith('chest') ? { facing: 'north', type: 'single', waterlogged: 'false' } : {}, data)
    return { id, rules, build, checks }
  }
  const change = (path: string, n: number): ExCheck => ({ from: 0, to: 1, pos: AT, path, change: n })
  const at = (path: string, value: number | string | null, pos = AT, k = 1): ExCheck => ({ at: k, pos, path, value })
  const full = Object.fromEntries(Array.from({ length: 33 }, (_, i): [number, readonly [string, number]] => [i, i === 0 ? [BONE, 64] : ['minecraft:stick', 1]]))
  const stored = [change('Items[0].Count', -RUNS), change('Items[1].Count', 3 * RUNS), at('Items[1].id', 'minecraft:diamond'), at('Items[2].id', null)]
  // 飛び出したあとに、次の 1 回分が入る
  const thrown = [change('Items[0].Count', -RUNS), at('Items[1].Count', 3, AT, 0), at('Items[1].Count', 3)]
  const block = (id: string) => nbt.compound({ id: nbt.string(id) })
  return [
    rig('lid', ['EX-TICK', 'EX-INPUT', 'EX-DROP', 'EX-OUT'], { 0: [BONE, 64] }, GLASS, stored),
    rig('lid-chest', ['EX-INPUT', 'EX-ABOVE', 'EX-OUT'], { 0: [BONE, 64] }, 'minecraft:chest', [...stored, at('id', 'minecraft:chest', UP)], {}, block('minecraft:chest')),
    rig('open', ['EX-TICK', 'EX-INPUT', 'EX-OUT'], { 0: [BONE, 64] }, null, thrown),
    rig('water', ['EX-INPUT', 'EX-OUT'], { 0: [BONE, 64] }, 'minecraft:water', thrown),
    rig('above-input', ['EX-ABOVE'], {}, 'minecraft:barrel', [at('id', null, UP, 0), at('Items[0].id', null)], {}, block('minecraft:barrel')),
    rig('above-other', ['EX-ABOVE'], {}, 'minecraft:chest', [at('id', 'minecraft:chest', UP, 2), at('Items[0].id', null)], {}, block('minecraft:chest')),
    rig('no-block', ['EX-INPUT'], { 0: ['minecraft:diamond', 64] }, null, [change('Items[0].Count', 0)]),
    rig('no-recipe', ['EX-INPUT', 'EX-DROP'], { 0: ['minecraft:dirt', 64] }, null, [change('Items[0].Count', -RUNS), at('Items[1].id', null)]),
    rig('full', ['EX-OUT'], full, GLASS, [change('Items[0].Count', -RUNS), at('Items[32].id', 'minecraft:stick'), at('Items[32].Count', 1)]),
    ...['north', 'south', 'east', 'west'].map((facing) => rig(`facing-${facing}`, ['EX-TICK'], { 0: [BONE, 64] }, GLASS, stored, { facing, waterlogged: String(facing === 'east') })),
  ]
}

type Pack = Pick<CalcModpack, 'hasNamespace'>

/** 1 回の個数の分散。1 種類の物の合計が、平均からどれだけ離れるかを見積もる */
function spread(book: RecipeBook, pack: Pack, recipe: NonNullable<RecipeBook['recipes'][number]['loot']>, id: string): number {
  return recipe.drops.reduce((sum, d) => {
    const items = dropItems(book, pack, d)
    const p = (d.chance * items.filter((i) => i === id).length) / items.length || 0
    const counts = Array.from({ length: d.max - d.min + 1 }, (_, i) => d.min + i)
    const [mean, square] = [1, 2].map((e) => (p * counts.reduce((s, n) => s + n ** e, 0)) / counts.length)
    return sum + square! - mean! ** 2
  }, 0)
}

/** 本物のレシピを、たくさんの台で動かす。合計は、平均から標準偏差の 5 倍まで */
function lootRigs(book: RecipeBook, pack: Pack): ExRig[] {
  return book.recipes.flatMap((r, n): ExRig[] => {
    if (!r.loot || r.id === TEST_RECIPE.id) return []
    const input = r.loot.input.items[0] ?? book.itemTags[r.loot.input.tags[0]!]?.[0]
    if (!input) return []
    const build = blueprintFixture()
    const total: Vec3[] = []
    for (let i = 0; i < MANY; i++) {
      const pos: Vec3 = [i % 8, 0, Math.floor(i / 8)]
      total.push(pos)
      extractinator(build, pos, { 0: [input, STACK] }).place([pos[0], 1, pos[2]], GLASS)
    }
    const runs = MANY * STACK
    const checks = [...meanDrops(book, pack, r.loot)].map(([item, mean]): ExCheck => {
      const slack = 5 * Math.sqrt(runs * spread(book, pack, r.loot!, item)) + 1
      return { at: 2, total, item, min: Math.floor(runs * mean - slack), max: Math.ceil(runs * mean + slack) }
    })
    return [{ id: `loot-${n}`, rules: ['EX-DROP', 'EX-RECIPE-READ'], build, checks: [...checks, { at: 2, total, item: input, min: 0, max: 0 }] }]
  })
}

export const extractinatorRigs = (book: RecipeBook, pack: Pack): ExRig[] => [...oneRigs(), ...lootRigs(book, pack)]
