import { describe, expect, it } from 'vitest'
import { TEST_RIGS } from '../../../tests/fixtures/create/testRigs'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { runCreateStress } from './createStressPlugin'
import { traceItemPaths } from './createItemPath'
import { AssumptionLog } from '../assumptionLog'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
import { CREATE_RULES, createRulesOf, defaultLoopsOf } from './createVersion'

const F = '0.5.1-f-build.1415+mc1.18.2'
const I = '0.5.1-i-build.1629+mc1.18.2'

describe('0.5.1 の途中で変わった決まり（TP-VERSION）', () => {
  const at = (dataVersion: number) => blueprintFixture({ size: [1, 1, 1], dataVersion }).toBlueprint()

  it('Modpack の Create の版が 0.5.1-g から後なら新しい決まり。Modpack がなければ設計図の版で決める', () => {
    const old = at(2975)
    // 溶鉱炉のレシピの `_manual_only` だけは、0.5.1 のどの版も調べない
    for (const v of [I, '0.5.1.h', '0.5.1.j']) expect(createRulesOf(old, v)).toEqual({ ...CREATE_RULES['6.0'], sixTagFilters: false, skipsManualBlasting: false })
    for (const v of [F, '0.5.1.b', '0.5.1-build.9', '0.5.0i', null]) expect(createRulesOf(old, v)).toEqual(CREATE_RULES['0.5.1'])
    for (const v of [null, '6.0.10']) expect(createRulesOf(at(3955), v)).toEqual(CREATE_RULES['6.0'])
    // ベルトの点とベイスンの出口は h から
    expect(createRulesOf(old, '0.5.1.g')).toEqual({ cauldrons: 'full', listFilterNbt: true, sixTagFilters: false, skipsManualOnly: true, skipsManualBlasting: false, flatArmBelts: false, ignoresRecipeFilter: false })
  })

  it('[TP-SEQ-READ] 繰り返しを書いていない組み立て工程は、1.20.1 まで 5 回、1.21 から 1 回', () => {
    expect([2975, 3465, 3955].map((v) => defaultLoopsOf(at(v)))).toEqual([5, 5, 1])
  })

  /** 試験台 id を、Modpack の Create の版ごとに計算する */
  const run = async (id: string, create: string) => {
    const rig = TEST_RIGS.find((r) => r.id === id)!
    const pack = { hasNamespace: () => true, config: async () => null, modVersions: () => ({ create }) }
    return runCreateStress(rig.build(2975).toBlueprint(), { pack, ports: [...(rig.ports ?? [])], mode: 'saved' })
  }

  it('水が 2 段の大釜は、Modpack が 0.5.1-f なら吸い、0.5.1-i なら吸わない（TP-SPOUT-FLUID）', async () => {
    const items = async (create: string) => {
      const r = await run('fluid-7-open-end', create)
      // 満杯の大釜は 6 列目、2 段の大釜は 7 列目
      return [16, 19].map((z) => JSON.stringify(r.probes?.find((p) => p.pos.join() === `1,0,${z}`)).includes('water_bucket'))
    }
    expect(await items(F)).toEqual([true, true])
    expect(await items(I)).toEqual([true, false])
  })

  it('縦のベルトは、0.5.1-f なら機械アームの点になり、0.5.1-i ならならない（TP-ARM-POINT）', async () => {
    const chest = async (create: string) => JSON.stringify((await run('version-2-arm-vertical-belt', create)).probes?.find((p) => p.pos.join() === '2,0,4') ?? null).includes('cobblestone')
    expect(await chest(F)).toBe(false)
    expect(await chest(I)).toBe(true)
  })
  it('[TP-BASIN-SPOUT-FILTER] ベイスンの出口の先のベイスンのフィルターに合わない物は、0.5.1-f なら出ず、0.5.1-i なら出る', async () => {
    const rig = TEST_RIGS.find((r) => r.id === 'version-3-basin-to-basin')!
    const inputs = ['minecraft:grindstone', 'minecraft:smoker']
    const recipe: ProcessingRecipe = { id: 'x:stick', type: 'create:mixing', items: inputs, tags: [], duration: 100, results: [{ item: 'minecraft:stick', count: 1, chance: 1 }] }
    const barrels = (old: boolean) => {
      const r = traceItemPaths(rig.ports!, {
        bp: rig.build(2975).toBlueprint(),
        recipes: { recipes: [recipe], scriptsChangeRecipes: false, itemTags: {}, tagOwners: [] },
        log: new AssumptionLog(),
        rpmAt: () => 128,
        bulkPressing: false,
        rules: CREATE_RULES[old ? '0.5.1' : '6.0'],
      })
      return [1, 5].map((z) => r.records.some((x) => x.pos.join() === `0,0,${z}` && x.arrivals.some((a) => a.item === 'minecraft:stick')))
    }
    expect([barrels(true), barrels(false)]).toEqual([[true, false], [true, true]])
  })
})
