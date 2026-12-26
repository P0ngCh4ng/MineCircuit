import { describe, expect, it } from 'vitest'
import { blueprintFixture, state } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcResult } from '../calcPlugin'
import { runPlugins } from '../pluginRegistry'
import { ENDER_OUTSIDE_NOTE, enderKineticBlock, transmitterKey } from './enderTransmissionKinetics'

function network(channel: number, password: string): NbtCompound {
  return nbt.compound({ ForgeData: nbt.compound({ channel: nbt.int(channel), password: nbt.string(password) }) })
}

async function run(bp: ReturnType<typeof blueprintFixture>): Promise<CalcResult> {
  const [create] = await runPlugins(createBuiltinRegistry(), bp.toBlueprint(), null, [])
  if (create?.status !== 'ok') throw new Error('計算できない')
  return create.result
}

function motor(rpm: number): NbtCompound {
  return nbt.compound({ ScrollValue: nbt.int(rpm) })
}

describe('Create Ender Transmission の回るブロック（#362）', () => {
  it('[AD-ET-CHANNEL] [AD-REMOTE] [AD-ET-OUTSIDE] 同じチャンネル・同じ合言葉の送信機が、離れていても同じ回転数でつながる', async () => {
    const r = await run(
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, motor(32))
        .place([1, 0, 0], 'createendertransmission:energy_transmitter', { facing: 'east' }, network(3, 'a'))
        .place([5, 0, 5], 'createendertransmission:energy_transmitter', { facing: 'up' }, network(3, 'a'))
        .place([5, 1, 5], 'create:shaft', { axis: 'y' })
        .place([8, 0, 0], 'createendertransmission:energy_transmitter', { facing: 'up' }, network(3, 'b'))
        .place([8, 0, 8], 'createendertransmission:energy_transmitter', { facing: 'up' }, network(4, 'a'))
        .place([5, 4, 5], 'createendertransmission:energy_transmitter', { facing: 'up' }, network(3, 'a')),
    )
    const rpm = Object.fromEntries((r.rotations ?? []).map((x) => [x.pos.join(','), x.rpm]))
    expect([rpm['1,0,0'], rpm['5,0,5'], rpm['5,1,5'], rpm['5,4,5']]).toEqual([32, 32, 32, 32])
    expect([rpm['8,0,0'] ?? 0, rpm['8,0,8'] ?? 0]).toEqual([0, 0])
    // 3つの送信機が 8 SU/RPM ずつ使う
    expect(r.summary.map((s) => s.value.value).join(' ')).toContain('使用 768 SU')
    expect(r.assumptions.map((a) => a.message)).toContain(ENDER_OUTSIDE_NOTE)
  })

  it('[AD-ET-CHANNEL] 設定していない送信機は、チャンネル 0・合言葉なし', () => {
    expect(transmitterKey(null)).toBe('0|')
    expect(transmitterKey(nbt.compound({}))).toBe('0|')
    expect(transmitterKey(network(9, 'x'))).toBe('9|x')
  })

  it('[AD-ET-ENERGY] 送信機の軸の口は向きの両側で、応力は 8 SU/RPM', () => {
    const b = enderKineticBlock(state('createendertransmission:energy_transmitter', { facing: 'north' }), null)
    expect([b?.axis, b?.shaftFaces, b?.impact.value]).toEqual(['z', ['north', 'south'], 8])
    expect(enderKineticBlock(state('createendertransmission:energy_transmitter'), null)).toBeNull()
    expect(enderKineticBlock(state('createendertransmission:energy_transmitter', { facing: 'x' }), null)).toBeNull()
    expect(enderKineticBlock(state('createendertransmission:item_transmitter'), null)).toBeNull()
  })

  it('[AD-ET-LOADER] チャンクローダーは下の軸で回り、中速より遅いと動かない', async () => {
    const at = (rpm: number) =>
      run(
        blueprintFixture()
          .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, motor(rpm))
          .place([0, 1, 0], 'createendertransmission:chunk_loader'),
      )
    const slow = await at(16)
    expect(slow.issues.some((i) => i.message.includes('回転数が足りません'))).toBe(true)
    const ok = await at(32)
    expect(ok.issues).toEqual([])
    expect(ok.summary.map((s) => s.value.value).join(' ')).toContain('使用 512 SU')
  })
})
