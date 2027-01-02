// Create Astral の Mod のブロックの一覧（ゲームに聞いたもの。scripts/gameCheck/blockDump.mjs）と、計算を突き合わせる。
// docs/verification.md「完了の基準」の条件 1（全部のブロックに「扱う」か「扱わない（理由）」が付き、扱わないブロックは画面に出る）。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILTIN_PLUGINS, CREATE_TABLES, UNCALCULATED_TABLES } from '../../src/calc/builtinPlugins'
import type { CreateKineticAddon } from '../../src/calc/create/createAddons'
import { UNCALCULATED_PLUGIN_ID, uncalculatedPlugin, uncalculatedReason } from '../../src/calc/uncalculated'
import type { BlockState } from '../../src/domain/blockState'
import { nbt } from '../../src/domain/nbt'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { facesPerState, stateCombinations, type CatalogBlock } from './createBlockCatalog'
import { PLAIN } from './modBlockReasons'

interface ModCatalog {
  readonly namespace: string
  readonly blocks: Readonly<Record<string, CatalogBlock & { readonly slots?: number }>>
}

const DIR = join(process.cwd(), 'tests', 'verification', 'blocks')
const FILES = ['ae2-fabric-1.18.2.json', 'techreborn-1.18.2.json', ...readdirSync(join(DIR, 'mods')).map((f) => join('mods', f))]
const CATALOGS = FILES.map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as ModCatalog)

const FACES = 'dunswe'
const faces = (list: readonly string[]): string => [...FACES].filter((f) => list.some((d) => d.startsWith(f))).join('')
const nameOf = (id: string): string => id.split(':')[1]!
const alone = (state: BlockState, b: CatalogBlock) =>
  blueprintFixture({ dataVersion: 2975 })
    .place([0, 0, 0], state.id.toString(), state.properties, b.blockEntityId ? nbt.compound({ id: nbt.string(b.blockEntityId) }) : undefined)
    .toBlueprint()

/** 口を、わざとゲームの一覧と違う答えにしているブロック → 理由 */
const DIFFERENT: readonly (readonly [RegExp, string])[] = [
  [/^ae2:cable_bus$/, '口は、付けた部品で決まる。一覧は部品のないときなので、口がない'],
  [/^ae2:debug_item_gen$/, '開発用'],
  [/^ae2:(controller|energy_acceptor|quantum_ring)$/, 'Forge 版は物の口があると答えるが、枠が 0 個なので物は入らない'],
  [/^tconstruct:(seared|scorched)_(drain|chute)$/, '口は、組み上がった炉につながったときだけある。一覧は炉のないときなので、口がない'],
  [/^industrialforegoing:(animal_baby_separator|fluid_collector|fluid_extractor|fluid_placer|laser_drill|mechanical_dirt|mob_detector|mob_slaughter_factory|sewer|stasis_chamber|water_condensator)$/, '物の口があると答えるが、アドオンの枠しかなく、ホッパーから何も入らない。サーバーで 2 種類を試した'],
  [/^powah:reactor_(starter|basic|hardened|blazing|niotic|spirited|nitro)$/, '口は、組み上がった形の一部になったときだけある。一覧は 1 個だけのときなので、口がない'],
  [/^techreborn:rubber_plank_stair$/, '階段の形は、タグ（minecraft:stairs）で決める'],
]

/** 物の口が一部の面だけにあるブロック。計算では、口があるとだけ答え、物の行き先は計算しないと知らせる */
const SOME_FACES = /^gtceu:(creative|.+_(super|quantum))_chest$|^mekanism:(chemical_infuser|dimensional_stabilizer|electric_pump|electrolytic_separator|fluidic_plenisher|isotopic_centrifuge|logistical_sorter|pigment_mixer|solar_neutron_activator)$/

describe.each(CATALOGS.map((c) => [c.namespace, c] as const))('%s のブロックの一覧', (namespace, catalog) => {
  const table = (CREATE_TABLES as readonly CreateKineticAddon[]).find((t) => t.namespace === namespace)!
  const blocks = Object.entries(catalog.blocks)

  it('物・液体の口のある面が、すべての状態でゲームと同じ', async () => {
    const answers = await table.load(null, blueprintFixture({ dataVersion: 2975 }).toBlueprint())
    const wrong = new Set<string>()
    for (const [id, b] of blocks) {
      if (DIFFERENT.some(([names]) => names.test(id))) continue
      const states = stateCombinations(id, b).filter((s) => s.properties.waterlogged !== 'true')
      const [item, fluid, solid] = [b.ports?.item, b.ports?.fluid, b.solid].map((v) => facesPerState(v, states.length)) as [string[], string[], string[]]
      states.forEach((s, i) => {
        if (answers.asCreate?.(s)) return
        const c = answers.contact!(s)
        if (!c) {
          // 形だけのブロック（ハーフブロック・階段・トラップドア）
          if (b.blockEntityId || b.ports || !/_(slab|stairs|trapdoor)$/.test(id)) wrong.add(`${id} の表がない`)
          return
        }
        // 枠が 0 個の入れ物は、口があっても物が入らない
        const items = b.slots === 0 ? '' : item[i]
        if (SOME_FACES.test(id) ? !c.items || !c.unhandled || !items : (c.items ? FACES : '') !== items) wrong.add(`${id} 物 ${c.items} / ${items}`)
        if (faces(c.fluids) !== fluid[i]) wrong.add(`${s.key} 液体 ${faces(c.fluids)} / ${fluid[i]}`)
        if (b.properties.waterlogged && faces(c.solid) !== solid[i]) wrong.add(`${s.key} 固い面 ${faces(c.solid)} / ${solid[i]}`)
        if ((c.fluidBlock !== undefined || c.replaceable === true) !== (b.replaceable ?? false)) wrong.add(`${id} 置き換えられるか`)
      })
    }
    expect([...wrong]).toEqual([])
  })

  it('動きのあるブロックは、計算するか、計算しないと画面に出るか、計算が要らない理由があるかの、どれか', async () => {
    const plugins = BUILTIN_PLUGINS.map((make) => make()).filter((p) => p.id !== UNCALCULATED_PLUGIN_ID && p.id !== 'create-stress')
    const missing: string[] = []
    const needless: string[] = []
    for (const [id, b] of blocks) {
      const bp = alone(stateCombinations(id, b)[0]!, b)
      let calculated = false
      for (const p of plugins) {
        if (!p.supports(bp, null)) continue
        const r = await p.run(bp, { pack: null, ports: [] })
        calculated ||= (r.probes?.length ?? 0) > 0 || r.issues.length > 0
      }
      const shown = uncalculatedReason(UNCALCULATED_TABLES, namespace, nameOf(id)) !== null
      const plain = PLAIN[namespace]?.find(([names]) => names.test(nameOf(id)))
      if ((b.blockEntityId || b.ports) && !calculated && !shown && !plain) missing.push(nameOf(id))
      if (plain && (calculated || shown)) needless.push(nameOf(id))
    }
    expect(missing).toEqual([])
    expect(needless).toEqual([])
  })

  it('理由の表のブロックは、どれもゲームにある', () => {
    // 版ごとに一覧が分かれている Mod は、どれかの版にあればよい
    const names = CATALOGS.filter((c) => c.namespace === namespace).flatMap((c) => Object.keys(c.blocks).map(nameOf))
    const listed = [...(PLAIN[namespace] ?? []).map(([r]) => r), ...(UNCALCULATED_TABLES.find((t) => t.namespace === namespace)?.blocks ?? []).map((b) => b.names)]
    expect(listed.filter((r) => !names.some((n) => r.test(n)) && !PACK_ONLY.test(r.source)).map(String)).toEqual([])
  })
})

it('[AD-CONTACT] 組み上がった炉の口は、液体と物を出し入れする。表のブロックは回らない', async () => {
  const at = async (id: string, props: Record<string, string>) => {
    const bp = blueprintFixture().place([0, 0, 0], id, props).toBlueprint()
    const t = await (CREATE_TABLES as readonly CreateKineticAddon[]).find((c) => c.namespace === 'tconstruct')!.load(null, bp)
    expect(t.block(bp.get([0, 0, 0])!, null, 'saved', [0, 0, 0])).toBeNull()
    return t.contact!(bp.get([0, 0, 0])!)!
  }
  expect((await at('tconstruct:seared_drain', { in_structure: 'true' })).fluids).toHaveLength(6)
  expect((await at('tconstruct:seared_drain', { in_structure: 'false' })).fluids).toEqual([])
  expect((await at('tconstruct:seared_chute', { in_structure: 'true' })).items).toBe(true)
  expect((await at('tconstruct:seared_chute', { in_structure: 'false' })).items).toBe(false)
})

/** 検証用のサーバーにはなく、実物の Create Astral にだけあるブロック */
const PACK_ONLY = /holster_alive/

it('計算しないブロックを、ID ごとに理由と個数で画面に出す', async () => {
  const plugin = uncalculatedPlugin(UNCALCULATED_TABLES)
  const fx = blueprintFixture().place([0, 0, 0], 'yttr:replicator').place([1, 0, 0], 'yttr:replicator').place([2, 0, 0], 'minecraft:stone')
  expect(plugin.supports(fx.toBlueprint(), null)).toBe(true)
  const r = await plugin.run(fx.toBlueprint(), { pack: null, ports: [] })
  expect(r.assumptions).toEqual([{ pos: [0, 0, 0], message: expect.stringContaining('yttr:replicator（2 個）は計算していない：') as string }])
  expect(plugin.supports(blueprintFixture().place([0, 0, 0], 'yttr:chute').toBlueprint(), null)).toBe(false)
})
