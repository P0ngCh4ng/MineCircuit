import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { nbt } from '../../domain/nbt'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcResult } from '../calcPlugin'
import { runPlugins } from '../pluginRegistry'
import { estrogenKineticBlock } from './estrogenKinetics'

/** クリエイティブモーター → 歯車 → 遠心分離機 */
async function run(rpm: number): Promise<CalcResult> {
  const bp = blueprintFixture()
    .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(rpm) }))
    .place([0, 1, 0], 'create:cogwheel', { axis: 'y' })
    .place([1, 1, 0], 'estrogen:centrifuge')
    .place([1, 2, 0], 'create:shaft', { axis: 'y' })
    .toBlueprint()
  const [create] = await runPlugins(createBuiltinRegistry(), bp, null, [])
  if (create?.status !== 'ok') throw new Error('計算できない')
  return create.result
}

describe('Estrogen の回るブロック（#362）', () => {
  it('[AD-ES-CENTRIFUGE] 遠心分離機は小さい歯車で、上下のシャフトにはつながらない', async () => {
    const r = await run(256)
    const rpm = Object.fromEntries((r.rotations ?? []).map((x) => [x.pos.join(','), x.rpm]))
    expect(rpm['1,1,0']).toBe(-256)
    expect(rpm['1,2,0'] ?? 0).toBe(0)
    expect(r.summary.map((s) => s.value.value).join(' ')).toContain('使用 2,048 SU')
  })

  it('[AD-ES-SPEED] 256 RPM より遅いと動かない', async () => {
    const slow = (await run(128)).issues.map((i) => i.message).join('\n')
    expect(slow).toContain('128 RPM。256 RPM 以上が必要')
    expect((await run(256)).issues.map((i) => i.message).join('\n')).not.toContain('回転数が足りません')
  })

  it('ほかのブロックは回らない', () => {
    expect(estrogenKineticBlock(state('estrogen:dream_block'))).toBeNull()
  })
})
