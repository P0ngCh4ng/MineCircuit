// 物の通り道を、ブロックごとの置き方で、そのブロックのすべての状態について確かめる（docs/create-verification.md「2. 状態の組み合わせ」）。
// 真ん中に置いて6つの面にチェストを並べる置き方（createItemPathStates.test.ts）では物が流れないブロック
// （デポ・ベルトのファンネル・トンネル・上の機械など）を、物が流れる置き方（ベルトの上のトンネル、デポの上のプレスなど）に置く。
// 期待値はコードの式をなぞらず、「置き方ごとまわす・反転すると、物のつながりと物の動き（止まる時間も）が同じだけ動く」という性質で書く。
import { describe, expect, it } from 'vitest'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { recipeTypeId, type CreateRecipeKind } from '../../src/calc/create/createRecipeTypes'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { transformCreateBlockEntity, transformCreateState } from '../../src/calc/create/createTransform'
import { CREATE_STRESS_PLUGIN_ID, ITEM_INPUT_PORT_KIND } from '../../src/calc/create/kineticGraph'
import type { VirtualPort } from '../../src/calc/virtualPort'
import { transformPos, type BlockTransform } from '../../src/domain/blockTransform'
import type { Vec3 } from '../../src/domain/vec3'
import type { ProcessingRecipe, RecipeBook, RecipeResult } from '../../src/io/modpack/recipes'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { LAYOUTS, SIZE, type Layout, type LayoutDef } from '../fixtures/create/itemLayouts'
import { CATALOGS, stateCombinations, type Catalog } from './createBlockCatalog'
import { FLOWS_HERE, itemLinks, itemMoves, rpmSign, tracedBlocks } from './itemPathCompare'

const PIVOT: Vec3 = [4, 0, 4]
const BOX = { min: [0, 0, 0] as Vec3, max: [SIZE[0] - 1, SIZE[1] - 1, SIZE[2] - 1] as Vec3 }

const TRANSFORMS: readonly { name: string; t: BlockTransform }[] = [
  { name: '90°', t: { translate: [0, 0, 0], quarterTurns: 1, mirror: 'none', pivot: PIVOT } },
  { name: '180°', t: { translate: [0, 0, 0], quarterTurns: 2, mirror: 'none', pivot: PIVOT } },
  { name: 'x の反転', t: { translate: [0, 0, 0], quarterTurns: 0, mirror: 'x', pivot: PIVOT } },
  { name: 'z の反転', t: { translate: [0, 0, 0], quarterTurns: 0, mirror: 'z', pivot: PIVOT } },
]

// ---- レシピ（テスト用。Mod の数値ではなく、物が変わることだけを見る） ----

const out = (item: string): RecipeResult => ({ item, count: 1, chance: 1 })
const recipe = (id: string, type: CreateRecipeKind, items: string[], duration: number, result: string): ProcessingRecipe => ({
  id,
  type: recipeTypeId(type),
  items,
  tags: [],
  duration,
  results: [out(result)],
})
const BOOK: RecipeBook = {
  recipes: [
    recipe('test:pressing', 'pressing', ['minecraft:iron_ingot'], 0, 'create:iron_sheet'),
    recipe('test:compacting', 'compacting', ['minecraft:flint'], 0, 'minecraft:granite'),
    recipe('test:mixing', 'mixing', ['minecraft:andesite'], 0, 'create:andesite_alloy'),
    recipe('test:milling', 'milling', ['minecraft:wheat'], 150, 'create:wheat_flour'),
    recipe('test:crushing', 'crushing', ['minecraft:gravel'], 250, 'minecraft:flint'),
    recipe('test:cutting', 'cutting', ['minecraft:oak_log'], 50, 'minecraft:stripped_oak_log'),
    recipe('test:splashing', 'splashing', ['minecraft:gravel'], 0, 'minecraft:flint'),
  ],
  scriptsChangeRecipes: false,
  itemTags: {},
}
const PACK: CalcModpack = {
  hasNamespace: () => true,
  config: () => Promise.resolve(null),
  recipeBook: () => Promise.resolve(BOOK),
}

// ---- 計算と変換 ----

function ports(l: Layout): VirtualPort[] {
  return [
    ...l.items.map(
      (p, i): VirtualPort => ({
        id: `item-${i}`,
        pos: p.pos,
        pluginId: CREATE_STRESS_PLUGIN_ID,
        kind: ITEM_INPUT_PORT_KIND,
        params: { rate: 1 },
        items: { item: p.item },
      }),
    ),
    ...l.sources.map(
      (p, i): VirtualPort => ({
        id: `source-${i}`,
        pos: p.pos,
        pluginId: CREATE_STRESS_PLUGIN_ID,
        kind: 'rotation-source',
        params: { rpm: p.rpm, capacity: Number.MAX_SAFE_INTEGER },
      }),
    ),
  ]
}

async function run(l: Layout): Promise<CalcResult> {
  const fx = blueprintFixture({ size: SIZE })
  for (const c of l.cells) {
    if (c.nbt) fx.place(c.pos, c.state, c.nbt)
    else fx.place(c.pos, c.state)
  }
  return runCreateStress(fx.toBlueprint(), { pack: PACK, ports: ports(l), mode: 'saved' })
}

/**
 * 置き方ごとまわす・反転する。ブロックの状態と生データの中の相対位置も変え、動力源の回転数は同じ向きに回るよう符号を合わせる。
 * keepFacingSpeed なら、反転でも回る向きを逆にしない（LayoutDef.mirrorKeepsFacingSpeed）
 */
function transformLayout(l: Layout, t: BlockTransform, keepFacingSpeed = false): Layout {
  const flip = keepFacingSpeed && t.mirror !== 'none' ? -1 : 1
  const at = new Map(l.cells.map((c) => [c.pos.join(','), c.state]))
  return {
    cells: l.cells.map((c) => {
      const pos = transformPos(t, c.pos)
      const moved = transformCreateState(c.state, t) ?? c.state
      const be = c.nbt ? (transformCreateBlockEntity(c.state, c.nbt, t, c.pos, pos, BOX)?.nbt ?? c.nbt) : undefined
      return { pos, state: moved, ...(be ? { nbt: be } : {}) }
    }),
    items: l.items.map((p) => ({ ...p, pos: transformPos(t, p.pos) })),
    sources: l.sources.map((p) => ({ pos: transformPos(t, p.pos), rpm: p.rpm * rpmSign(at.get(p.pos.join(','))!, t) * flip })),
  }
}

const short = (ls: readonly string[]): string => (ls.length > 6 ? `${ls.slice(0, 6).join(' ')} …（${ls.length} 本）` : ls.join(' '))

function blocksOf(c: Catalog, def: LayoutDef): string[] {
  return def.ids.filter((id) => c.blocks[id])
}

for (const c of CATALOGS) {
  describe(`${c.name}：物の通り道の置き方ごとの状態の組み合わせ`, () => {
    it('たどるブロックは、真ん中に置く置き方か、どれかの置き方で確かめる', () => {
      const covered = new Set([...FLOWS_HERE, ...LAYOUTS.flatMap((d) => [...d.ids, ...(d.fixed ?? [])])])
      expect(tracedBlocks().filter((id) => c.blocks[id] && !covered.has(id))).toEqual([])
    })

    for (const def of LAYOUTS) {
      it(`${def.name}：すべての状態で、置き方ごとまわす・反転すると、物のつながりと物の動きも同じだけ動く`, { timeout: 600_000 }, async () => {
        const problems: string[] = []
        const flowing = new Map<string, number>()
        let held = false
        for (const id of blocksOf(c, def)) {
          flowing.set(id, 0)
          const states = stateCombinations(id, c.blocks[id]!)
          for (const s of states) {
            for (const layout of def.build(s)) {
              const before = await run(layout)
              const links = itemLinks(before)
              if (links.length) flowing.set(id, flowing.get(id)! + 1)
              if ((before.itemMoves ?? []).some((m) => m.hold > 0)) held = true
              for (const { name, t } of TRANSFORMS) {
                const after = await run(transformLayout(layout, t, def.mirrorKeepsFacingSpeed !== undefined))
                const wantLinks = itemLinks(before, t)
                const gotLinks = itemLinks(after)
                if (wantLinks.join(' ') !== gotLinks.join(' ')) {
                  problems.push(`${s.key}：${name} でつながりが [${short(wantLinks)}] でなく [${short(gotLinks)}]`)
                }
                const wantMoves = itemMoves(before, t)
                const gotMoves = itemMoves(after)
                if (wantMoves.join('\n') !== gotMoves.join('\n')) {
                  const missing = wantMoves.filter((m) => !gotMoves.includes(m))
                  const extra = gotMoves.filter((m) => !wantMoves.includes(m))
                  problems.push(`${s.key}：${name} で物の動きが違う。ない [${missing.slice(0, 3).join(' / ')}]、余る [${extra.slice(0, 3).join(' / ')}]`)
                }
              }
            }
          }
        }
        expect(problems.slice(0, 20)).toEqual([])
        // 物がどこにも行かないと、この確かめ方は効かない。どのブロックも、どこかの状態で物が流れること
        expect([...flowing].filter(([, n]) => n === 0).map(([id]) => id)).toEqual([])
        if (def.holds) expect(held, '物が止まる時間がどこにも出ない').toBe(true)
      })
    }
  })
}
