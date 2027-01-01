import { describe, expect, it } from 'vitest'
import { TEST_RIGS } from '../../../tests/fixtures/create/testRigs'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { runCreateStress } from './createStressPlugin'
import { cauldronRuleOf } from './createVersion'

describe('大釜の決まり（TP-VERSION）', () => {
  const at = (dataVersion: number) => blueprintFixture({ size: [1, 1, 1], dataVersion }).toBlueprint()

  it('Modpack の Create の版が 0.5.1-g からなら full。Modpack がなければ設計図の版で決める', () => {
    const old = at(2975)
    expect(['0.5.1-i-build.1629+mc1.18.2', '0.5.1.g', '0.5.1.j', '6.0.8'].map((v) => cauldronRuleOf(old, v))).toEqual(['full', 'full', 'full', 'any'])
    expect(['0.5.1-f-build.1415+mc1.18.2', '0.5.1.b', '0.5.1-build.9', '0.5.0i', null].map((v) => cauldronRuleOf(old, v))).toEqual(['any', 'any', 'any', 'any', 'any'])
    expect([null, '6.0.10'].map((v) => cauldronRuleOf(at(3955), v))).toEqual(['full', 'full'])
  })

  it('水が 2 段の大釜は、Modpack が 0.5.1-f なら吸い、0.5.1-i なら吸わない（TP-SPOUT-FLUID）', async () => {
    const rig = TEST_RIGS.find((r) => r.id === 'fluid-7-open-end')!
    const bp = rig.build(2975).toBlueprint()
    const items = async (create: string) => {
      const pack = { hasNamespace: () => true, config: async () => null, modVersions: () => ({ create }) }
      const r = await runCreateStress(bp, { pack, ports: [...(rig.ports ?? [])], mode: 'saved' })
      // 満杯の大釜は 6 列目、2 段の大釜は 7 列目
      return [16, 19].map((z) => JSON.stringify(r.probes?.find((p) => p.pos.join() === `1,0,${z}`)).includes('water_bucket'))
    }
    expect(await items('0.5.1-f-build.1415+mc1.18.2')).toEqual([true, true])
    expect(await items('0.5.1-i-build.1629+mc1.18.2')).toEqual([true, false])
  })
})
