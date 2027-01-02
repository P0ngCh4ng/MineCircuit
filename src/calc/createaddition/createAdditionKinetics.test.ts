import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { createBuiltinRegistry } from '../builtinPlugins'
import type { CalcMode, CalcResult } from '../calcPlugin'
import { runPlugins } from '../pluginRegistry'
import { CREATE_ADDITION_KINETICS, caKineticTable, transformCaState } from './createAdditionKinetics'
import { CaValues } from './createAdditionValues'

const CONNECTOR = { rotation: 'none', variant: 'default' }

function wire(offset: Vec3): NbtCompound {
  return nbt.compound({ id: nbt.int(0), other: nbt.int(0), type: nbt.int(0), x: nbt.int(offset[0]), y: nbt.int(offset[1]), z: nbt.int(offset[2]) })
}

/** 発電機（x）→ 取り込む接続 → 電線 → 出す接続 → 電気モーター（x + 4、東向き） */
function powerLine(fx: BlueprintFixture, x: number, motorSpeed: number): BlueprintFixture {
  return fx
    .place([x, 0, 0], 'createaddition:alternator', { facing: 'east' })
    .place([x, 1, 0], 'createaddition:connector', { facing: 'down', mode: 'pull', ...CONNECTOR }, nbt.compound({ nodes: nbt.list('compound', [wire([4, 0, 0])]) }))
    .place([x + 4, 1, 0], 'createaddition:connector', { facing: 'down', mode: 'push', ...CONNECTOR }, nbt.compound({ nodes: nbt.list('compound', [wire([-4, 0, 0])]) }))
    .place([x + 4, 0, 0], 'createaddition:electric_motor', { facing: 'east', powered: 'false' }, nbt.compound({ ScrollValue: nbt.int(motorSpeed), active: nbt.byte(1) }))
}

/**
 * クリエイティブモーター（creativeRpm）→ 発電機 1 → モーター 1（32 RPM、60 FE/t）→ シャフト → 発電機 2 → モーター 2（4 RPM、8 FE/t）→ シャフト。
 * モーター 1 が止まると発電機 2 も止まり、モーター 2 も止まる
 */
function cascade(creativeRpm: number): BlueprintFixture {
  const fx = blueprintFixture().dataVersion(3955).place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, nbt.compound({ ScrollValue: nbt.int(creativeRpm) }))
  powerLine(fx, 1, 32)
  // 発電機 2 をモーター 1 の隣に置くと、電気も直接つながる（CA-ADJ-OUTPUT）ので、シャフトを挟む
  fx.place([6, 0, 0], 'create:shaft', { axis: 'x' })
  powerLine(fx, 7, 4)
  return fx.place([12, 0, 0], 'create:shaft', { axis: 'x' })
}

async function run(fx: BlueprintFixture, mode: CalcMode): Promise<{ create: CalcResult; power: CalcResult }> {
  const outcomes = await runPlugins(createBuiltinRegistry(), fx.toBlueprint(), null, [], mode)
  const [create, power] = outcomes.map((o) => (o.status === 'ok' ? o.result : null))
  return { create: create!, power: power! }
}

function rpmOf(r: CalcResult, pos: string): number | undefined {
  return r.rotations?.find((x) => x.pos.join(',') === pos)?.rpm
}

function stateOf(r: CalcResult, pos: string): unknown {
  return r.probes?.find((p) => p.pos.join(',') === pos)?.values.find((v) => v.label === '状態')?.value.value
}

describe('Crafts & Additions のアドオンの表', () => {
  it('Create に渡す表は、設計図の版の値で答える', async () => {
    const bp = blueprintFixture().dataVersion(2975).place([0, 0, 0], 'createaddition:rolling_mill', { facing: 'east' }).toBlueprint()
    const table = await CREATE_ADDITION_KINETICS.load(null, bp)
    expect(table.notes).toEqual([])
    expect(table.block(state('createaddition:rolling_mill', { facing: 'east' }), null, 'saved', [0, 0, 0])?.impact.value).toBe(16)
  })

  it('[CA-MOTOR-FEED] 電気の来ないモーターは、active が true でも回転の計算で回さない', async () => {
    const fx = blueprintFixture()
      .dataVersion(3955)
      .place([0, 0, 0], 'createaddition:electric_motor', { facing: 'east', powered: 'false' }, nbt.compound({ ScrollValue: nbt.int(32), active: nbt.byte(1) }))
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
    for (const mode of ['saved', 'running'] as const) {
      const { create, power } = await run(fx, mode)
      expect(rpmOf(create, '1,0,0') ?? 0).toBe(0)
      expect(stateOf(power, '0,0,0')).toBe('止まっている（電気が来ていない）')
    }
  })

  it('[CA-MOTOR-SETTLE] 動かしたときは、足りないモーターを止めて回転を計算し直す。止めたモーターの発電機も止まる', async () => {
    // クリエイティブモーター 16 RPM：発電機 1 は 22 FE/t でモーター 1（60 FE/t）に足りない
    const { create, power } = await run(cascade(16), 'running')
    expect([rpmOf(create, '5,0,0'), rpmOf(create, '7,0,0'), rpmOf(create, '12,0,0')].map((v) => v ?? 0)).toEqual([0, 0, 0])
    expect(stateOf(power, '5,0,0')).toBe('回り続けない（電気が足りない）')
    // モーター 1 が止まったので発電機 2 も止まり、モーター 2 も足りなくなる
    expect(stateOf(power, '11,0,0')).toBe('回り続けない（電気が足りない）')
    expect(power.issues.filter((i) => i.severity === undefined).map((i) => i.message)).toEqual([
      '電力 1：電気が足りません（作る 22 FE/t、使う 60 FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。',
      '電力 2：電気が足りません（作る 0 FE/t、使う 8 FE/t）。ゲームではモーターが止まります。',
    ])
  })

  it('[CA-ALT-MIN-SPEED] Fabric 1.18.2 版と 1.20.1 の発電機は、30 RPM より遅いと電気を作らない。1.7.2 版は遅くても作る', async () => {
    const at = async (dataVersion: number, rpm: number) => {
      const fx = blueprintFixture().dataVersion(dataVersion).place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, nbt.compound({ ScrollValue: nbt.int(rpm) }))
      fx.place([1, 0, 0], 'createaddition:alternator', { facing: 'west' })
      const { create, power } = await run(fx, 'running')
      const values = power.probes?.find((p) => p.pos.join() === '1,0,0')?.values ?? []
      const value = (label: string) => values.find((v) => v.label === label)?.value.value
      return { rpm: value('回転数'), output: value('作る量'), slow: create.issues.some((i) => i.message.startsWith('回転数が足りません')) }
    }
    // 画面なしのサーバーで測った境目（#376）
    expect(await at(2975, 29)).toEqual({ rpm: '29 RPM', output: '0 FE/t', slow: true })
    expect(await at(2975, 30)).toEqual({ rpm: '30 RPM', output: '42 FE/t', slow: false })
    expect(await at(3465, 29)).toEqual({ rpm: '29 RPM', output: '0 FE/t', slow: true })
    expect(await at(3955, 16)).toEqual({ rpm: '16 RPM', output: '22 FE/t', slow: false })
  })

  it('[CA-MOTOR-SETTLE] 足りていれば止めない。保存された状態では、足りなくても回したまま', async () => {
    const enough = await run(cascade(64), 'running')
    expect([rpmOf(enough.create, '5,0,0'), rpmOf(enough.create, '11,0,0'), rpmOf(enough.create, '12,0,0')]).toEqual([32, 4, 4])
    expect(stateOf(enough.power, '11,0,0')).toBe('回っている')
    const saved = await run(cascade(16), 'saved')
    expect(rpmOf(saved.create, '12,0,0')).toBe(4)
    expect(stateOf(saved.power, '5,0,0')).toBe('回っている')
  })

  it('[CA-MOTOR-SETTLE] 保存された状態では答えを変えない。止めたモーターは2回目には数えない', () => {
    const bp = cascade(16).toBlueprint()
    const table = caKineticTable(bp, new CaValues('1.7', null, null))
    expect(table.settle(() => 16, 'saved')).toBe(false)
    expect(table.settle(() => 16, 'running')).toBe(true)
    expect(table.settle(() => 16, 'running')).toBe(false)
    const motor = state('createaddition:electric_motor', { facing: 'east', powered: 'false' })
    expect(table.block(motor, nbt.compound({ ScrollValue: nbt.int(32) }), 'running', [5, 0, 0])?.source?.speed.value).toBe(0)
  })
})

describe('回転・反転', () => {
  const servo = (facing: string, roll: number) => state('createaddition:servo_motor', { facing, roll: String(roll) })
  const turned = (facing: string, roll: number, mirror: 'none' | 'x' | 'z', quarterTurns: 0 | 1 | 2 | 3) => {
    const p = transformCaState(servo(facing, roll), { translate: [0, 0, 0], pivot: [0, 0, 0], mirror, quarterTurns }).properties
    return `${p.facing} ${p.roll}`
  }

  it('[AD-CA-TRANSFORM] サーボモーターの roll は、向きに合わせて変わる', () => {
    // 画面なしのサーバー（ATM10）で、全部の状態を 11 通りに回して比べた値
    expect(turned('down', 0, 'none', 1)).toBe('down 1')
    expect(turned('up', 3, 'none', 2)).toBe('up 1')
    expect(turned('north', 1, 'none', 1)).toBe('east 3')
    expect(turned('east', 1, 'none', 1)).toBe('south 1')
    expect(turned('east', 1, 'none', 2)).toBe('west 3')
    expect(turned('west', 1, 'none', 3)).toBe('south 3')
    expect(turned('down', 0, 'x', 0)).toBe('down 2')
    expect(turned('up', 1, 'z', 0)).toBe('up 3')
    expect(turned('north', 1, 'x', 0)).toBe('north 3')
    expect(turned('east', 1, 'x', 0)).toBe('west 1')
    expect(turned('south', 1, 'z', 2)).toBe('south 3')
  })

  it('[AD-CA-TRANSFORM] roll のないブロックは、共通の規則だけで変わる', () => {
    const next = (id: string, props: Record<string, string>) => transformCaState(state(id, props), { translate: [0, 0, 0], pivot: [0, 0, 0], mirror: 'none', quarterTurns: 1 }).properties
    expect(next('createaddition:electric_motor', { facing: 'north' })).toEqual({ facing: 'east' })
    expect(next('createaddition:electrum_block', {})).toEqual({})
  })
})
