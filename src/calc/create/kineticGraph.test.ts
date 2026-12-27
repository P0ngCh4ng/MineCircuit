import { describe, expect, it, vi } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { BlockVolume } from '../../domain/blockVolume'
import { Blueprint } from '../../domain/blueprint'
import { nbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import { FluidField } from '../fluidFlow'
import type { VirtualPort } from '../virtualPort'
import { readCreateServerConfig, type CreateServerConfig } from './createConfig'
import { CreateValueResolver } from './createValueResolver'
import { BROKEN_BELT_MESSAGE } from './beltChain'
import { CHAIN_CONVEYOR_ONE_SIDED, CONTRAPTION_NOTE, KineticGraph, OUT_OF_RANGE_NOTE, nextBeltSegment, type KineticEvaluation } from './kineticGraph'

interface Evaluated {
  graph: KineticGraph
  ev: KineticEvaluation
  log: AssumptionLog
  /** pos の実際の回転数 */
  speed(pos: Vec3): number
  /** pos のノードがあるネットワーク */
  network(pos: Vec3): KineticEvaluation['networks'][number]
  issuesAt(pos: Vec3): string[]
}

function evaluate(bp: Blueprint, ports: VirtualPort[] = [], config: CreateServerConfig | null = null): Evaluated {
  const log = new AssumptionLog()
  const values = new CreateValueResolver(config)
  const graph = KineticGraph.build(bp, ports, values, log)
  const ev = graph.evaluate({ maxRotationSpeed: values.maxRotationSpeed().value, disableStress: values.disableStress().value })
  const index = (pos: Vec3): number => {
    const i = graph.nodes.findIndex((n) => n.portId === null && n.pos.join() === pos.join())
    if (i < 0) throw new Error(`${pos.join()} にノードがありません`)
    return i
  }
  return {
    graph,
    ev,
    log,
    speed: (pos) => ev.nodes[index(pos)].speed,
    network: (pos) => ev.networks[ev.nodes[index(pos)].network],
    issuesAt: (pos) => ev.issues.filter((i) => i.pos.join() === pos.join()).map((i) => i.message),
  }
}

const scroll = (v: number) => nbt.compound({ ScrollValue: nbt.int(v) })

/** 例1 */
function example1(): BlueprintFixture {
  return blueprintFixture()
    .place([0, 0, 0], 'create:water_wheel', { facing: 'south' }, nbt.compound({ FlowScore: nbt.int(1) }))
    .place([0, 0, 1], 'create:large_cogwheel', { axis: 'z' })
    .place([1, 1, 1], 'create:cogwheel', { axis: 'z' })
    .place([1, 1, 2], 'create:mechanical_press', { facing: 'south' })
    .place([1, 1, 3], 'create:mechanical_press', { facing: 'south' })
}

/** 例2 */
function example2(): BlueprintFixture {
  return blueprintFixture()
    .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
    .place([1, 0, 0], 'create:shaft', { axis: 'x' })
    .place([2, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(64))
    .place([2, 1, 0], 'create:large_cogwheel', { axis: 'z' })
    .place([2, 1, 1], 'create:crushing_wheel', { axis: 'z' })
}

/** 例2 に出てくるブロックの、Create Astral の応力（docs/create-stress.md「Create Astral の設定」） */
const ASTRAL_EXAMPLE2_CONFIG = readCreateServerConfig(
  [
    '[kinetics]',
    '[kinetics.stressValues.v2.impact]',
    'crushing_wheel = 12.0',
    'shaft = 0.02',
    'large_cogwheel = 0.1',
    'rotation_speed_controller = 1.0',
  ].join('\n'),
  'create-server.toml',
)

describe('KineticGraph：docs/create-stress.md の例', () => {
  it('[ST-LINK-LARGE-SMALL][ST-SOURCE-WATER-WHEEL][ST-STEP-STRESS] 例1：水車と大歯車で加速し、プレスを回す（ちょうど足りる）', () => {
    const r = evaluate(example1().toBlueprint())
    expect(r.speed([0, 0, 0])).toBe(8)
    expect(r.speed([0, 0, 1])).toBe(8)
    expect(r.speed([1, 1, 1])).toBe(-16)
    expect(r.speed([1, 1, 2])).toBe(-16)
    expect(r.speed([1, 1, 3])).toBe(-16)
    const net = r.network([0, 0, 0])
    expect(net.capacity).toBe(256)
    expect(net.stress).toBe(256)
    expect(net.overloaded).toBe(false)
    // ちょうど足りるのは使用率 100% なので、余裕が少ない警告だけ（#159）
    expect(r.ev.issues.map((i) => [i.severity, i.message])).toEqual([
      ['warning', '応力の余裕が少なくなっています（使用 256 SU / 供給 256 SU、使用率 100%）。負荷を足すと止まります。（ブロック 5 個）'],
    ])
  })

  it('[ST-STEP-OVERLOAD][ST-RESULT-ISSUES] 例1：プレスを1台足すと過負荷になり、全部 0 RPM', () => {
    const r = evaluate(example1().place([1, 1, 4], 'create:mechanical_press', { facing: 'south' }).toBlueprint())
    const net = r.network([0, 0, 0])
    expect(net.stress).toBe(384)
    expect(net.overloaded).toBe(true)
    for (const pos of [[0, 0, 0], [0, 0, 1], [1, 1, 1], [1, 1, 4]] as Vec3[]) expect(r.speed(pos)).toBe(0)
    // ネットワーク全体の問題は1件にまとめ、全ブロックの位置を持つ（#153）
    const overload = r.ev.issues.filter((i) => i.message.startsWith('応力が足りません'))
    expect(overload).toHaveLength(1)
    expect(overload[0].message).toBe('応力が足りません（使用 384 SU / 供給 256 SU）。ネットワーク全体が止まります。（ブロック 6 個）')
    expect(overload[0].pos).toEqual([0, 0, 0])
    expect(overload[0].positions).toHaveLength(6)
    expect(overload[0].positions).toEqual(expect.arrayContaining([[0, 0, 0], [1, 1, 4]]))
  })

  it('[ST-LINK-CONTROLLER][ST-STEP-CONTROLLER][ST-STEP-NETWORKS] 例2：速度コントローラー', () => {
    const r = evaluate(example2().toBlueprint())
    expect(r.speed([0, 0, 0])).toBe(16)
    expect(r.speed([1, 0, 0])).toBe(16)
    expect(r.speed([2, 0, 0])).toBe(16)
    expect(r.speed([2, 1, 0])).toBe(64)
    expect(r.speed([2, 1, 1])).toBe(64)
    // 1つのネットワーク
    expect(r.network([0, 0, 0])).toBe(r.network([2, 1, 1]))
    expect(r.network([0, 0, 0]).stress).toBe(512)
    expect(r.network([0, 0, 0]).capacity).toBe(262144)
    expect(r.ev.issues).toEqual([])
  })

  it('[ST-STEP-STRESS][ST-STEP-CONTROLLER] 例2：Create Astral の値では、応力は 790.72 SU（書類の「例ごとの手順」）', () => {
    const r = evaluate(example2().toBlueprint(), [], ASTRAL_EXAMPLE2_CONFIG)
    // 粉砕ホイール 12 × 64 + 大歯車 0.1 × 64 + コントローラー 1 × 16 + シャフト 0.02 × 16
    expect(r.network([0, 0, 0]).stress).toBeCloseTo(768 + 6.4 + 16 + 0.32, 9)
    expect(r.network([0, 0, 0]).capacity).toBe(262144)
  })

  it('[ST-STEP-CONTROLLER] 例2：入力側が止まっていれば、出力側も回らない', () => {
    const bp = blueprintFixture()
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .place([2, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(64))
      .place([2, 1, 0], 'create:large_cogwheel', { axis: 'z' })
      .toBlueprint()
    expect(evaluate(bp).speed([2, 1, 0])).toBe(0)
  })

  it('[ST-STEP-CONTROLLER-REVERSE] 大歯車の側から回すと、コントローラーの側が設定値で回る', () => {
    const build = (motor: number, target: number) =>
      blueprintFixture()
        .place([1, 0, 0], 'create:shaft', { axis: 'x' })
        .place([2, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(target))
        .place([2, 1, 0], 'create:large_cogwheel', { axis: 'z' })
        .place([2, 1, 1], 'create:creative_motor', { facing: 'north' }, scroll(-motor)) // 北向きは符号が逆
        .toBlueprint()
    const r = evaluate(build(32, 64))
    expect(r.speed([2, 1, 0])).toBe(32)
    expect(r.speed([2, 0, 0])).toBe(64)
    expect(r.speed([1, 0, 0])).toBe(64)
    expect(r.network([1, 0, 0])).toBe(r.network([2, 1, 1]))
    expect(r.ev.issues).toEqual([])
    // 設定値の符号のまま。大歯車の向きには合わせない
    expect(evaluate(build(32, -48)).speed([1, 0, 0])).toBe(-48)
    // 大歯車が止まっている、または設定値が 0 なら回らない
    expect(evaluate(build(0, 64)).speed([1, 0, 0])).toBe(0)
    expect(evaluate(build(32, 0)).speed([1, 0, 0])).toBe(0)
  })

  it('[ST-STEP-CONTROLLER-REVERSE] 両側に動力源があれば今までの向き。たどれない先のコントローラーも逆向きでつなぐ', () => {
    // 両側に動力源：コントローラーから大歯車へ（大歯車は 64 と自分のモーター 32 の速いほう）
    const both = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .place([2, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(64))
      .place([2, 1, 0], 'create:large_cogwheel', { axis: 'z' })
      .place([2, 1, 1], 'create:creative_motor', { facing: 'north' }, scroll(-32))
      .toBlueprint()
    const r = evaluate(both)
    expect(r.speed([1, 0, 0])).toBe(16)
    expect(r.speed([2, 1, 0])).toBe(64)

    // 2台のコントローラーを1つの大歯車につなぐ：モーターのある側から、もう1台へ逆向きに回る
    const chain = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(32))
      .place([1, 1, 0], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 1, 1], 'create:shaft', { axis: 'z' })
      .place([1, 1, 2], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 0, 2], 'create:rotation_speed_controller', { axis: 'x' }, scroll(-8))
      .place([2, 0, 2], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const c = evaluate(chain)
    expect(c.speed([1, 1, 2])).toBe(32)
    expect(c.speed([2, 0, 2])).toBe(-8)
    expect(c.ev.issues).toEqual([])
  })

  it('[ST-STEP-CONTROLLER-BOTH] 両側に動力源があるとき。出力側だけが設定値より速ければ、入力側が設定値で回る', () => {
    const build = (input: number, target: number, output: number) =>
      evaluate(
        blueprintFixture()
          .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(input))
          .place([1, 0, 0], 'create:shaft', { axis: 'x' })
          .place([2, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(target))
          .place([2, 1, 0], 'create:large_cogwheel', { axis: 'z' })
          .place([2, 1, 1], 'create:creative_motor', { facing: 'north' }, scroll(-output)) // 北向きは符号が逆
          .toBlueprint(),
      )
    const speeds = (r: ReturnType<typeof build>) => [r.speed([1, 0, 0]), r.speed([2, 1, 0])]
    const assumed = (r: ReturnType<typeof build>) => r.log.list().some((a) => a.message.includes('両側に動力源がある'))

    // 画面なしのサーバーで、モーターを置く順を両方試して同じになった組（#376）
    for (const [input, output, expected] of [
      [16, 128, [64, 128]],
      [100, 128, [100, 128]],
      [100, 64, [100, 64]],
      [100, 32, [100, 64]],
    ] as const) {
      const r = build(input, 64, output)
      expect(speeds(r)).toEqual(expected)
      expect(assumed(r)).toBe(false)
    }
    // 両側とも設定値で回る
    expect(assumed(build(64, 64, 64))).toBe(false)
    // 置く順で変わった組は、コントローラーの側を先に回した結果にして、仮定に載せる
    for (const [input, output, expected] of [
      [16, 64, [16, 64]],
      [16, 32, [16, 64]],
      [-16, 32, [-16, 64]],
      [-16, 128, [-16, 128]],
    ] as const) {
      const r = build(input, 64, output)
      expect(speeds(r)).toEqual(expected)
      expect(assumed(r)).toBe(true)
    }
    expect(assumed(build(100, 64, -32))).toBe(true)
    // 設定値が 0 なら、どちらへも伝わらない
    expect(speeds(build(16, 0, 32))).toEqual([16, 32])
  })

  it('[ST-SOURCE-CREATIVE-MOTOR][ST-STEP-SPEED][ST-CAPACITY-GENERATED] 例3：向きの衝突。ScrollValue を -16 にすると衝突しない', () => {
    const build = (right: number) =>
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
        .place([1, 0, 0], 'create:shaft', { axis: 'x' })
        .place([2, 0, 0], 'create:creative_motor', { facing: 'west' }, scroll(right))
        .toBlueprint()
    const bad = evaluate(build(16))
    expect(bad.speed([1, 0, 0])).toBe(0)
    expect(bad.issuesAt([0, 0, 0]).some((m) => m.includes('向きがぶつかって'))).toBe(true)
    expect(bad.issuesAt([2, 0, 0]).some((m) => m.includes('向きがぶつかって'))).toBe(true)

    const good = evaluate(build(-16))
    expect(good.ev.issues).toEqual([])
    expect(good.speed([1, 0, 0])).toBe(16)
    expect(good.speed([2, 0, 0])).toBe(16)
    // 押し切られた動力源の容量も数える
    expect(good.network([1, 0, 0]).capacity).toBe(16384 * 16 * 2)
  })

  it('[ST-STEP-GROUPS][ST-STEP-RATIOS] 例4：速度の衝突', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 1, 0], 'create:cogwheel', { axis: 'z' })
      .place([0, 1, 0], 'create:cogwheel', { axis: 'z' })
      .place([0, 0, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'start' })
      .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
      .toBlueprint()
    const r = evaluate(bp)
    const conflicts = r.ev.issues.filter((i) => i.message.startsWith('回転数がぶつかって'))
    expect(conflicts.length).toBeGreaterThan(0)
    // 辺の位置を出す
    expect(conflicts.map((i) => i.pos.join(' '))).toContain('0 1 0')
  })

  it('[ST-LINK-CHAIN] 例4：チェーンだけなら比は 1 で衝突しない', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
      .place([0, 0, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'start' })
      .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
      .place([0, 1, 2], 'create:shaft', { axis: 'z' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.ev.issues).toEqual([])
    expect(r.speed([0, 1, 2])).toBe(16)
  })

  it('[ST-FACE-GEARBOX] 例5：ギアボックスの向き', () => {
    const bp = blueprintFixture()
      .place([0, 0, 1], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 1], 'create:gearbox', { axis: 'y' })
      .place([2, 0, 1], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:shaft', { axis: 'z' })
      .place([1, 0, 2], 'create:shaft', { axis: 'z' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([2, 0, 1])).toBe(-16)
    expect(r.speed([1, 0, 0])).toBe(-16)
    expect(r.speed([1, 0, 2])).toBe(16)
    expect(r.ev.issues).toEqual([])
  })

  it('[ST-SOURCE-STEAM-ENGINE] 例6：蒸気エンジン', () => {
    const bp = blueprintFixture()
      .place(
        [0, 0, 0],
        'create:powered_shaft',
        { axis: 'x' },
        nbt.compound({
          EnginePower: nbt.float(1),
          Direction: nbt.int(1),
          EngineType: nbt.string('create:steam_engine'),
        }),
      )
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([0, 0, 0])).toBe(64)
    expect(r.network([0, 0, 0]).capacity).toBe(16384)
  })
})

describe('KineticGraph：つながりの規則', () => {
  it('[ST-LINK-LARGE-LARGE][ST-LINK-NEIGHBORS] 大歯車同士は直角に組んだ斜めでかみ合う', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:large_cogwheel', { axis: 'y' })
      .place([1, 2, 0], 'create:large_cogwheel', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([0, 1, 0])).toBe(16)
    // 差 (1, 1, 0)：A の軸 y の成分 > 0、B の軸 x の成分 > 0 → 比 1
    expect(r.speed([1, 2, 0])).toBe(16)
  })

  it('[ST-LINK-COG][ST-LINK-SHAFT] 小歯車同士は −1、軸の向きに重ねるとシャフトとしてつながる', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:cogwheel', { axis: 'y' })
      .place([1, 1, 0], 'create:cogwheel', { axis: 'y' })
      .place([1, 2, 0], 'create:cogwheel', { axis: 'y' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 1, 0])).toBe(-16)
    expect(r.speed([1, 2, 0])).toBe(-16)
  })

  it('[ST-FACE-GEARSHIFT][ST-FACE-CLUTCH] ギアシフトに信号が入ると逆回り、クラッチに信号が入ると切れる', () => {
    const build = (block: string, powered: string) =>
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
        .place([1, 0, 0], block, { axis: 'x', powered })
        .place([2, 0, 0], 'create:shaft', { axis: 'x' })
        .toBlueprint()
    expect(evaluate(build('create:gearshift', 'false')).speed([2, 0, 0])).toBe(16)
    expect(evaluate(build('create:gearshift', 'true')).speed([2, 0, 0])).toBe(-16)
    expect(evaluate(build('create:clutch', 'false')).speed([2, 0, 0])).toBe(16)
    expect(evaluate(build('create:clutch', 'true')).speed([2, 0, 0])).toBe(0)
  })

  it('[ST-FACE-CLUTCH][ST-FACE-SEQUENCED-GEARSHIFT] 切れているブロック自身は、入ってきた側と同じ回転数で回る', () => {
    const line = (block: string, props: Record<string, string>, fill: (fx: ReturnType<typeof blueprintFixture>) => void) => {
      const fx = blueprintFixture().place([1, 0, 0], block, props)
      fill(fx)
      return evaluate(fx.toBlueprint()).speed([1, 0, 0])
    }
    for (const [block, props] of [
      ['create:clutch', { axis: 'x', powered: 'true' }],
      ['create:sequenced_gearshift', { axis: 'x', vertical: 'false', state: '0' }],
    ] as const) {
      expect(line(block, props, (fx) => fx.place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))), block).toBe(16)
      expect(line(block, props, (fx) => fx.place([2, 0, 0], 'create:creative_motor', { facing: 'west' }, scroll(16))), block).toBe(-16)
      // 軸の口がこちらを向いていない隣からは回らない
      expect(line(block, props, (fx) => fx.place([0, 0, 0], 'create:creative_motor', { facing: 'west' }, scroll(16))), block).toBe(0)
      // 切った側の隣も止まっている
      expect(line(block, props, (fx) => fx.place([0, 0, 0], 'create:shaft', { axis: 'x' })), block).toBe(0)
      expect(line(block, props, () => {}), block).toBe(0)
    }
  })

  it('[ST-FACE-CLUTCH] 切れているクラッチは、入ってきた側のネットワークに入り、自身の応力もそこで数える', () => {
    const config = readCreateServerConfig(['[kinetics.stressValues.v2.impact]', 'clutch = 2.0', 'shaft = 1.0'].join('\n'), 'create-server.toml')
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:clutch', { axis: 'x', powered: 'true' })
      .place([2, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp, [], config)
    expect(r.network([1, 0, 0])).toBe(r.network([0, 0, 0]))
    expect(r.network([0, 0, 0]).stress).toBe(2 * 16)
    expect(r.network([2, 0, 0])).toMatchObject({ stress: 0, capacity: 0 })
    // 止まっていると出すのは、先の軸だけ
    expect(r.issuesAt([1, 0, 0])).toEqual([])
    expect(r.issuesAt([2, 0, 0])).toEqual(['動力源につながっていません。回りません。（ブロック 1 個）'])
  })

  it('[ST-REDSTONE-SAVED] 保存した信号の状態で切る・逆にする・比を変える・台車を回すときと、状態がないときは仮定に載せる', () => {
    const outside = '信号の源が設計図の外なら、置いた所では変わる'
    // 範囲外の仮定（OUT_OF_RANGE_NOTE）は除いて見る
    const notes = (r: Evaluated) => r.log.list().filter((a) => a.message.includes('信号')).map((a) => [a.message, a.pos?.join()])
    const shaftLine = (block: string, props: Record<string, string>) =>
      evaluate(
        blueprintFixture()
          .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
          .place([1, 0, 0], block, props)
          .place([2, 0, 0], 'create:shaft', { axis: 'x' })
          .toBlueprint(),
      )
    expect(notes(shaftLine('create:clutch', { axis: 'x', powered: 'true' }))).toEqual([[`クラッチに信号が入っている（保存した状態）ので、回転を切るとした。${outside}`, '1,0,0']])
    expect(notes(shaftLine('create:gearshift', { axis: 'x', powered: 'true' }))).toEqual([
      [`ギアシフトに信号が入っている（保存した状態）ので、片側の回る向きを逆にするとした。${outside}`, '1,0,0'],
    ])
    // 信号が入っていなければ載せない
    expect(notes(shaftLine('create:clutch', { axis: 'x', powered: 'false' }))).toEqual([])
    expect(notes(shaftLine('create:gearshift', { axis: 'x', powered: 'false' }))).toEqual([])
    // 保存した状態がなければ、入っていないとして回す
    const unknown = shaftLine('create:clutch', { axis: 'x' })
    expect(unknown.speed([2, 0, 0])).toBe(16)
    expect(notes(unknown)).toEqual([['クラッチに信号が入っているか分からない（ブロック状態に powered がない）ので、入っていないとした', '1,0,0']])

    // ガントリーのシャフト
    const gantry = (powered: string) =>
      evaluate(
        blueprintFixture()
          .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
          .place([1, 0, 0], 'create:gantry_shaft', { facing: 'east', part: 'single', powered })
          .toBlueprint(),
      )
    expect(notes(gantry('true'))).toEqual([[`ガントリーのシャフトに信号が入っている（保存した状態）ので、台車を動かさず、台車の歯車を回すとした。${outside}`, '1,0,0']])
    expect(notes(gantry('false'))).toEqual([])

    // 調整できるチェーンギアシフト
    const chain = (be: ReturnType<typeof nbt.compound> | undefined) =>
      evaluate(
        blueprintFixture()
          .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
          .place([0, 0, 1], 'create:adjustable_chain_gearshift', { axis: 'z', axis_along_first: 'false', part: 'start', powered: 'false' }, be)
          .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
          .toBlueprint(),
      )
    const strong = chain(nbt.compound({ Signal: nbt.int(15) }))
    expect(strong.speed([0, 1, 1])).toBe(32)
    expect(notes(strong)).toEqual([[`調整できるチェーンギアシフトに強さ 15 の信号が入っている（保存した状態）ので、チェーンでつながる先との速度比を変えるとした。${outside}`, '0,0,1']])
    expect(notes(chain(nbt.compound({ Signal: nbt.int(0) })))).toEqual([])
    expect(notes(chain(undefined))).toEqual([['調整できるチェーンギアシフトに信号が入っているか分からない（生データに Signal がない）ので、入っていないとした', '0,0,1']])
  })

  it('[ST-FACE-OWN-SPEED] ギアボックス・ギアシフト自身の回転数は、回転が入ってきた面の回転数', () => {
    // 例5 と同じ並び。西から +16 が入る。面ごとの回転数は例5 のまま、ギアボックス自身はゲームと同じ +16
    const fromWest = blueprintFixture()
      .place([0, 0, 1], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 1], 'create:gearbox', { axis: 'y' })
      .place([2, 0, 1], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:shaft', { axis: 'z' })
      .place([1, 0, 2], 'create:shaft', { axis: 'z' })
      .toBlueprint()
    const west = evaluate(fromWest)
    expect(west.speed([1, 0, 1])).toBe(16)
    expect(west.speed([2, 0, 1])).toBe(-16)
    expect(west.speed([1, 0, 2])).toBe(16)
    expect(west.ev.nodes[west.graph.nodes.findIndex((n) => n.id === 'create:gearbox')].theoreticalSpeed).toBe(16)

    // 南から入ると、同じ回転のまとまりでもギアボックス自身は南の面の回転数になる
    const fromSouth = blueprintFixture()
      .place([1, 0, 3], 'create:creative_motor', { facing: 'north' }, scroll(16))
      .place([1, 0, 2], 'create:shaft', { axis: 'z' })
      .place([1, 0, 1], 'create:gearbox', { axis: 'y' })
      .place([2, 0, 1], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const south = evaluate(fromSouth)
    // north を向いたモーターは軸の負の向きなので、南のシャフトは −16。面の係数は南 −1・東 +1 なので C = 16
    expect(south.speed([1, 0, 2])).toBe(-16)
    expect(south.speed([1, 0, 1])).toBe(-16)
    expect(south.speed([2, 0, 1])).toBe(16)

    // 信号の入ったギアシフトに負の側（西）から入る。出る側（東）は逆回り、ギアシフト自身は入ってきた側と同じ
    const gearshift = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:gearshift', { axis: 'x', powered: 'true' })
      .place([2, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const shift = evaluate(gearshift)
    expect(shift.speed([1, 0, 0])).toBe(16)
    expect(shift.speed([2, 0, 0])).toBe(-16)
  })

  it('[ST-FACE-OWN-SPEED] 面のないところから回るギアボックス（そのブロックに付けた仮の動力源）は、計算の値のまま', () => {
    const bp = blueprintFixture()
      .place([1, 0, 1], 'create:gearbox', { axis: 'y' })
      .place([0, 0, 1], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const port: VirtualPort = {
      id: 'p',
      pos: [1, 0, 1],
      pluginId: 'create-stress',
      kind: 'rotation-source',
      params: { rpm: 16, capacity: 1024 },
    }
    const r = evaluate(bp, [port])
    expect(r.speed([1, 0, 1])).toBe(16)
    expect(r.speed([0, 0, 1])).toBe(-16)
  })

  it('[ST-LINK-BELT] ベルトはブロック状態だけで区間をたどる', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(32))
      .place([0, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start' })
      .place([1, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'middle' })
      .place([2, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end' })
      .place([2, 0, 2], 'create:shaft', { axis: 'z' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 0, 1])).toBe(32)
    expect(r.speed([2, 0, 2])).toBe(32)
  })

  it('[ST-LINK-SHAFT][ST-AXIS-DIRECTIONAL] 液体のバルブは軸でつながる（DirectionalAxisKineticBlock。#237）', () => {
    // facing=north（z）、axis_along_first=true → 回転軸 x
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:fluid_valve', { facing: 'north', axis_along_first: 'true', enabled: 'false', waterlogged: 'false' })
      .place([2, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 0, 0])).toBe(16)
    expect(r.speed([2, 0, 0])).toBe(16)
  })

  describe('[ST-LINK-GANTRY][ST-STEP-EDGES] ガントリー：信号を受けたシャフトと、その上の台車（規則 9。#237）', () => {
    const vec: Record<string, Vec3> = {
      up: [0, 1, 0],
      down: [0, -1, 0],
      east: [1, 0, 0],
      west: [-1, 0, 0],
      south: [0, 0, 1],
      north: [0, 0, -1],
    }
    const at = (base: Vec3, d: string, n: number): Vec3 => [base[0] + vec[d]![0] * n, base[1] + vec[d]![1] * n, base[2] + vec[d]![2] * n]
    /** shaft の向きのシャフトを3つ並べ、真ん中に pinion の向きの台車を付ける */
    const build = (shaft: string, pinion: string, alongFirst: string, powered: string) => {
      const motor: Vec3 = [4, 4, 4]
      const middle = at(motor, shaft, 2)
      const carriage = at(middle, pinion, 1)
      const bp = blueprintFixture()
        .place(motor, 'create:creative_motor', { facing: shaft }, scroll(16))
        .place(at(motor, shaft, 1), 'create:gantry_shaft', { facing: shaft, part: 'start', powered })
        .place(middle, 'create:gantry_shaft', { facing: shaft, part: 'middle', powered })
        .place(at(motor, shaft, 3), 'create:gantry_shaft', { facing: shaft, part: 'end', powered })
        .place(carriage, 'create:gantry_carriage', { facing: pinion, axis_along_first: alongFirst })
        .toBlueprint()
      return { r: evaluate(bp), middle, carriage }
    }

    // 期待する比は GantryCarriageBlockEntity.getGantryPinionModifier の表
    it.each([
      ['up', 'east', 'false', -1],
      ['up', 'west', 'false', 1],
      ['down', 'east', 'false', 1],
      ['east', 'south', 'false', -1],
      ['east', 'north', 'false', 1],
      ['south', 'up', 'true', -1],
      ['south', 'down', 'true', 1],
      ['north', 'down', 'true', -1],
    ])('シャフト %s・台車 %s：比 %s', (shaft, pinion, alongFirst, ratio) => {
      const { r, middle, carriage } = build(shaft, pinion, alongFirst, 'true')
      expect(Math.abs(r.speed(middle))).toBe(16)
      expect(r.speed(carriage)).toBe(r.speed(middle) * (ratio as number))
    })

    it('シャフトが信号を受けていなければ、台車はつながらない', () => {
      const { r, middle, carriage } = build('up', 'east', 'false', 'false')
      expect(r.speed(middle)).toBe(16)
      expect(r.speed(carriage)).toBe(0)
    })

    it('台車の軸の口は、ほかのシャフトとつながる', () => {
      // 台車 facing=east・axis_along_first=false → 回転軸 z
      const bp = blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
        .place([0, 0, 1], 'create:gantry_carriage', { facing: 'east', axis_along_first: 'false' })
        .place([0, 0, 2], 'create:shaft', { axis: 'z' })
        .toBlueprint()
      expect(evaluate(bp).speed([0, 0, 2])).toBe(16)
    })
  })

  describe('[ST-LINK-GANTRY-SUPPORT] ガントリーの台車は、後ろにシャフトがないと壊れる（#279）', () => {
    const message = 'ガントリーの台車の後ろにガントリーのシャフトがありません。台車は壊れて落ちます'
    const carriage = (behind: { id: string; props?: Record<string, string> } | null) => {
      const f = blueprintFixture({ size: [3, 1, 3] })
        .place([1, 0, 1], 'create:gantry_carriage', { facing: 'east', axis_along_first: 'false' })
        .place([1, 0, 2], 'create:shaft', { axis: 'z' })
      if (behind) f.place([0, 0, 1], behind.id, behind.props ?? {})
      return evaluate(f.toBlueprint())
    }

    it('後ろに向きの合うシャフトがあれば残る', () => {
      const r = carriage({ id: 'create:gantry_shaft', props: { facing: 'up', part: 'single', powered: 'false' } })
      expect(r.graph.nodes.some((n) => n.id === 'create:gantry_carriage')).toBe(true)
      expect(r.ev.issues.map((i) => i.message)).not.toContain(message)
    })

    it.each([
      ['なにもない', null],
      ['ふつうの軸', { id: 'create:shaft', props: { axis: 'x' } }],
      ['台車と同じ軸のシャフト', { id: 'create:gantry_shaft', props: { facing: 'east', part: 'single', powered: 'false' } }],
      ['向きのないシャフト', { id: 'create:gantry_shaft', props: { part: 'single' } }],
    ])('後ろが%sなら、台車を計算に入れず問題に出す', (_name, behind) => {
      const r = carriage(behind)
      expect(r.graph.nodes.some((n) => n.id === 'create:gantry_carriage')).toBe(false)
      expect(r.issuesAt([1, 0, 1])).toContain(message)
    })

    it('後ろが設計図の外なら、あるとみなして仮定に載せる', () => {
      const bp = blueprintFixture({ size: [1, 1, 1] }).place([0, 0, 0], 'create:gantry_carriage', { facing: 'east', axis_along_first: 'false' }).toBlueprint()
      const r = evaluate(bp)
      expect(r.graph.nodes.some((n) => n.id === 'create:gantry_carriage')).toBe(true)
      expect(r.log.list().map((a) => a.message)).toContain('ガントリーの台車の後ろが設計図の外にあるので、シャフトがあるとみなした')
    })
  })

  it('[ST-MIN-SPEED] ミキサーは中速（30 RPM）未満なら「回転数が足りない」', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:cogwheel', { axis: 'y' })
      .place([1, 1, 0], 'create:mechanical_mixer')
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 1, 0])).toBe(-16)
    expect(r.issuesAt([1, 1, 0]).some((m) => m.startsWith('回転数が足りません'))).toBe(true)
    // 足りなくても応力は数える
    expect(r.network([1, 1, 0]).stress).toBe(4 * 16)
  })

  it('[ST-STEP-MAX-SPEED] 上限を超えると速度超過', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(256))
      .place([0, 1, 0], 'create:large_cogwheel', { axis: 'y' })
      .place([1, 1, 1], 'create:cogwheel', { axis: 'y' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.issuesAt([1, 1, 1]).some((m) => m.startsWith('回転が速すぎます'))).toBe(true)
  })
})

describe('KineticGraph：組み間違いの検査（#148）', () => {
  const motor = (b: BlueprintFixture, speed = 32) => b.place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(speed))

  it('[ST-STEP-NODES] 回るブロックなのにブロック状態がなければ、計算に入れず問題に出す', () => {
    const r = evaluate(motor(blueprintFixture()).place([1, 0, 0], 'create:mechanical_press').toBlueprint())
    expect(r.graph.nodes.some((n) => n.pos.join() === '1,0,0')).toBe(false)
    expect(r.issuesAt([1, 0, 0])).toEqual([expect.stringContaining('ブロック状態がないので、回転軸が決まりません')])
    expect(r.ev.issues.find((i) => i.pos.join() === '1,0,0')?.severity).toBeUndefined()
  })

  it('[ST-STEP-NODES] 値の読めないブロック状態も問題に出す。回らないブロックは何も出さない', () => {
    const r = evaluate(
      blueprintFixture()
        .place([0, 0, 0], 'create:shaft', { axis: 'w' })
        .place([2, 0, 0], 'create:andesite_casing')
        .place([4, 0, 0], 'minecraft:stone')
        .toBlueprint(),
    )
    expect(r.issuesAt([0, 0, 0])).toEqual([expect.stringContaining('ブロック状態（axis=w）から回転軸が決まりません')])
    expect(r.issuesAt([2, 0, 0])).toEqual([])
    expect(r.issuesAt([4, 0, 0])).toEqual([])
  })

  it('[ST-STEP-STOPPED][ST-RESULT-ISSUES] 動力源につながらない回るブロックは警告', () => {
    const r = evaluate(
      motor(blueprintFixture())
        .place([1, 0, 0], 'create:shaft', { axis: 'x' })
        .place([3, 0, 0], 'create:shaft', { axis: 'x' })
        .place([4, 0, 0], 'create:cogwheel', { axis: 'x' })
        .toBlueprint(),
    )
    expect(r.issuesAt([1, 0, 0])).toEqual([])
    // ネットワークごとに1件（#153）
    expect(r.ev.issues).toEqual([
      {
        pos: [3, 0, 0],
        message: '動力源につながっていません。回りません。（ブロック 2 個）',
        severity: 'warning',
        positions: [[3, 0, 0], [4, 0, 0]],
      },
    ])
  })

  it('[ST-STEP-STOPPED] 動力源が止まっていれば、つながったブロックは「回転数が 0」の警告', () => {
    const r = evaluate(motor(blueprintFixture(), 0).place([1, 0, 0], 'create:shaft', { axis: 'x' }).toBlueprint())
    expect(r.ev.issues.map((i) => [i.message, i.positions])).toEqual([
      ['回転数が 0 です。つながっている動力源が止まっています。（ブロック 2 個）', [[0, 0, 0], [1, 0, 0]]],
    ])
  })

  it('[ST-STEP-STOPPED][ST-PORT-SOURCE] 仮の動力源につながっていれば警告を出さない', () => {
    const bp = blueprintFixture().place([0, 0, 0], 'create:shaft', { axis: 'x' }).toBlueprint()
    const port: VirtualPort = {
      id: 'p1',
      pluginId: 'create-stress',
      kind: 'rotation-source',
      pos: [0, 0, 0],
      params: { rpm: 32, capacity: 256 },
    }
    expect(evaluate(bp, [port]).ev.issues).toEqual([])
  })

  it('[ST-STEP-OVERLOAD] 過負荷のネットワークには警告を重ねない', () => {
    const r = evaluate(
      blueprintFixture()
        .place([0, 0, 0], 'create:hand_crank', { facing: 'west' })
        .place([1, 0, 0], 'create:mechanical_press', { facing: 'east' })
        .place([2, 0, 0], 'create:mechanical_press', { facing: 'east' })
        .place([3, 0, 0], 'create:mechanical_press', { facing: 'east' })
        .toBlueprint(),
    )
    expect(r.network([1, 0, 0]).overloaded).toBe(true)
    expect(r.ev.issues.some((i) => i.severity === 'warning')).toBe(false)
  })
})

describe('KineticGraph：範囲外と仮の入出力', () => {
  it('[ST-STEP-OUT-OF-RANGE] 軸の口の先が設計図の外なら、空気とみなして仮定に載せる', () => {
    const bp = blueprintFixture({ size: [3, 1, 1] })
      .place([0, 0, 0], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp)
    const notes = r.log.list().filter((a) => a.message === OUT_OF_RANGE_NOTE)
    expect(notes.map((a) => a.pos)).toEqual([[0, 0, 0]])
  })

  it('[ST-PORT-SOURCE][ST-PORT-LOAD][ST-PORT-SIGN][ST-PORT-OUT-OF-RANGE] 仮の動力源と仮の負荷', () => {
    const bp = blueprintFixture({ size: [2, 1, 1] })
      .place([0, 0, 0], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:mechanical_press', { facing: 'east' })
      .toBlueprint()
    const ports: VirtualPort[] = [
      { id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { rpm: -32, capacity: 1000 } },
      { id: 'out', pos: [1, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: { stress: 500 } },
    ]
    const r = evaluate(bp, ports)
    expect(r.speed([1, 0, 0])).toBe(-32)
    const net = r.network([0, 0, 0])
    expect(net.capacity).toBe(1000)
    expect(net.stress).toBe(8 * 32 + 500)
    expect(net.overloaded).toBe(false)
    // 仮の入出力を付けたブロックは範囲外の仮定に載せない
    expect(r.log.list().some((a) => a.message === OUT_OF_RANGE_NOTE)).toBe(false)
    // 動力源の向きは選んでいないので、仮定に載せる
    expect(r.log.list().filter((a) => a.message === '仮の動力源は、付けたブロックと同じ向きに回るとみなした').map((a) => a.pos)).toEqual([[0, 0, 0]])
  })

  it('[ST-RESULT-ISSUES] 応力の使用率が 90% を超えたら、ネットワークごとに1件の警告（#159）', () => {
    const bp = blueprintFixture({ size: [2, 1, 1] })
      .place([0, 0, 0], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const withLoad = (stress: number): VirtualPort[] => [
      { id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { rpm: 32, capacity: 1000 } },
      { id: 'out', pos: [1, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: { stress } },
    ]
    // ちょうど 90% は出さない
    expect(evaluate(bp, withLoad(900)).ev.issues).toEqual([])
    expect(evaluate(bp, withLoad(901)).ev.issues).toEqual([
      {
        pos: [0, 0, 0],
        message: '応力の余裕が少なくなっています（使用 901 SU / 供給 1,000 SU、使用率 90%）。負荷を足すと止まります。（ブロック 2 個）',
        severity: 'warning',
        positions: [[0, 0, 0], [1, 0, 0]],
      },
    ])
    // 過負荷ならエラーだけ（警告を重ねない）
    const over = evaluate(bp, withLoad(1001)).ev.issues
    expect(over.map((i) => i.severity ?? 'error')).toEqual(['error'])
  })

  it('[ST-PORT-ATTACH] 面を選ばずにブロックに付ける。回転しないブロックにはつなげない（#195）', () => {
    // 以前は軸の口でない面（シャフトの上）には付けられなかった。今はブロックそのものが回る
    const bp = blueprintFixture({ size: [2, 1, 1] })
      .place([0, 0, 0], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'minecraft:stone')
      .toBlueprint()
    const r = evaluate(bp, [
      { id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { rpm: 16, capacity: 100 } },
      { id: 'bad', pos: [1, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: { stress: 10 } },
    ])
    expect(r.speed([0, 0, 0])).toBe(16)
    expect(r.issuesAt([0, 0, 0])).toEqual([])
    expect(r.issuesAt([1, 0, 0]).some((m) => m.includes('つなげません'))).toBe(true)
  })

  it('[ST-PORT-ATTACH] ギアボックスに付けた動力源は、ギアボックスの回転数になる', () => {
    const bp = blueprintFixture({ size: [2, 1, 1] })
      .place([0, 0, 0], 'create:gearbox', { axis: 'y' })
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp, [
      { id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { rpm: 32, capacity: 1000 } },
    ])
    expect(Math.abs(r.speed([1, 0, 0]))).toBe(32)
    expect(r.network([1, 0, 0]).capacity).toBe(1000)
  })

  it('[ST-WATER-WHEEL-FLOW] nbt のない水車で、周りに水がなければ止まり、問題に出す', () => {
    const bp = blueprintFixture().size([3, 3, 1]).place([1, 1, 0], 'create:water_wheel', { facing: 'north' }).toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 1, 0])).toBe(0)
    expect(r.issuesAt([1, 1, 0]).some((m) => m.startsWith('水車に流れる水が当たっていません'))).toBe(true)
  })
})

describe('KineticGraph：書類の規則ごとの確かめ（#237）', () => {
  it('[ST-LINK-CHAIN] 可変チェーンギアシフトは Signal で比が変わる（0 なら 1、それ以外は 1 + (Signal + 1) / 16）', () => {
    const build = (signal: number) =>
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
        .place(
          [0, 0, 1],
          'create:adjustable_chain_gearshift',
          { axis: 'z', axis_along_first: 'false', part: 'start', powered: 'false' },
          nbt.compound({ Signal: nbt.int(signal) }),
        )
        .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
        .place([0, 1, 2], 'create:shaft', { axis: 'z' })
        .toBlueprint()
    expect(evaluate(build(0)).speed([0, 1, 2])).toBe(16)
    // Signal がなければ 0 とみなす
    const noSignal = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
      .place([0, 0, 1], 'create:adjustable_chain_gearshift', { axis: 'z', axis_along_first: 'false', part: 'start', powered: 'false' })
      .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'end' })
      .toBlueprint()
    expect(evaluate(noSignal).speed([0, 1, 1])).toBe(16)
    // 15 → 1 + 16 / 16 = 2
    expect(evaluate(build(15)).speed([0, 1, 2])).toBe(32)
    // 7 → 1 + 8 / 16 = 1.5
    expect(evaluate(build(7)).speed([0, 1, 2])).toBe(24)
  })

  it('[ST-LINK-CHAIN] つながる向き（axis_along_first で決まる）が違うチェーンドライブはつながらない', () => {
    // 下は axis=z・axis_along_first=false でつながる向きは y。上は true で x
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
      .place([0, 0, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'false', part: 'start' })
      .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'end' })
      .toBlueprint()
    expect(evaluate(bp).speed([0, 1, 1])).toBe(0)
  })

  it('[ST-LINK-CHAIN-CONVEYOR][ST-NBT-POS] チェーンコンベアは Connections の相手と比 1。位置は int 配列と {X, Y, Z} の両方を読む', () => {
    const conveyor = (rel: 'array' | 'compound', to: Vec3) =>
      nbt.compound({
        Connections: nbt.list('compound', [
          rel === 'array'
            ? nbt.intArray(to)
            : nbt.compound({ X: nbt.int(to[0]), Y: nbt.int(to[1]), Z: nbt.int(to[2]) }),
        ] as never),
      })
    for (const form of ['array', 'compound'] as const) {
      const bp = blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
        .place([0, 1, 0], 'create:chain_conveyor', {}, conveyor(form, [3, 0, 0]))
        .place([3, 1, 0], 'create:chain_conveyor', {}, conveyor(form, [-3, 0, 0]))
        .toBlueprint()
      const r = evaluate(bp)
      expect(r.speed([3, 1, 0]), form).toBe(16)
      // 互いに持つつながりは1本の辺
      expect(r.graph.edges.filter((e) => e.kind === 'chain-conveyor'), form).toHaveLength(1)
    }
  })

  it('[ST-LINK-CHAIN-CONVEYOR] つながる先が設計図の外なら、仮定に載せる', () => {
    const bp = blueprintFixture({ size: [1, 2, 1] })
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:chain_conveyor', {}, nbt.compound({ Connections: nbt.list('intArray', [nbt.intArray([5, 0, 0])]) }))
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.log.list().some((a) => a.message.startsWith('チェーンコンベアのつながる先が設計図の外'))).toBe(true)
  })

  it('[ST-FACE-SEQUENCED-GEARSHIFT] シーケンスギアシフトは待機中とみなし、2つの面の間を切って仮定に載せる', () => {
    const gearshift = { axis: 'x', vertical: 'false', state: '0' }
    // 東（軸の正の面）から回すと、ギアシフトは回り、西のシャフトには伝わらない
    const fromEast = evaluate(
      blueprintFixture()
        .place([0, 0, 0], 'create:shaft', { axis: 'x' })
        .place([1, 0, 0], 'create:sequenced_gearshift', gearshift)
        .place([2, 0, 0], 'create:creative_motor', { facing: 'west' }, scroll(16))
        .toBlueprint(),
    )
    expect(fromEast.speed([1, 0, 0])).toBe(-16)
    expect(fromEast.speed([0, 0, 0])).toBe(0)
    expect(fromEast.log.list().some((a) => a.message.startsWith('シーケンスギアシフトは待機中'))).toBe(true)
    // 西から回しても、東のシャフトには伝わらない
    const fromWest = evaluate(
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
        .place([1, 0, 0], 'create:sequenced_gearshift', gearshift)
        .place([2, 0, 0], 'create:shaft', { axis: 'x' })
        .toBlueprint(),
    )
    expect(fromWest.speed([2, 0, 0])).toBe(0)
  })

  it('[ST-SOURCE-WINDMILL] 風車は Running と LastGenerated の回転数。nbt がなければ止まっているとみなす', () => {
    const build = (be: ReturnType<typeof nbt.compound> | undefined) =>
      blueprintFixture().place([0, 0, 0], 'create:windmill_bearing', { facing: 'up' }, be).toBlueprint()
    const running = evaluate(build(nbt.compound({ Running: nbt.byte(1), LastGenerated: nbt.float(4) })))
    expect(running.speed([0, 0, 0])).toBe(4)
    expect(running.network([0, 0, 0]).capacity).toBe(512 * 4)
    expect(evaluate(build(nbt.compound({ Running: nbt.byte(0), LastGenerated: nbt.float(4) }))).speed([0, 0, 0])).toBe(0)
    const unknown = evaluate(build(undefined))
    expect(unknown.speed([0, 0, 0])).toBe(0)
    expect(unknown.log.list().some((a) => a.message.startsWith('風車が回っているかが分からない'))).toBe(true)
  })

  it('[ST-SOURCE-CRANK] ハンドルは回しているとみなし 32 RPM。Backwards と負の向きで符号が変わる', () => {
    const build = (facing: string, backwards: boolean) =>
      blueprintFixture()
        .place([0, 0, 0], 'create:hand_crank', { facing }, nbt.compound({ Backwards: nbt.byte(backwards ? 1 : 0) }))
        .toBlueprint()
    expect(evaluate(build('east', false)).speed([0, 0, 0])).toBe(32)
    expect(evaluate(build('east', true)).speed([0, 0, 0])).toBe(-32)
    expect(evaluate(build('west', false)).speed([0, 0, 0])).toBe(-32)
    expect(evaluate(build('west', true)).speed([0, 0, 0])).toBe(32)
    const r = evaluate(build('up', false))
    expect(r.network([0, 0, 0]).capacity).toBe(8 * 32)
    expect(r.log.list().some((a) => a.message === 'ハンドルは回しているとみなした')).toBe(true)
  })

  it('[ST-CAPACITY-VALVE-HANDLE] 色付きのバルブのハンドルは、銅のハンドルの容量を使う', () => {
    const bp = blueprintFixture().place([0, 0, 0], 'create:red_valve_handle', { facing: 'up' }).toBlueprint()
    expect(evaluate(bp).network([0, 0, 0]).capacity).toBe(8 * 32)
    // 設定ファイルで銅のハンドルだけを変えると、色付きのハンドルも変わる。色ごとの項目は使わない
    const config = readCreateServerConfig(
      ['[kinetics]', '[kinetics.stressValues.v2.capacity]', 'copper_valve_handle = 10.0', 'red_valve_handle = 100.0'].join('\n'),
      'create-server.toml',
    )
    expect(evaluate(bp, [], config).network([0, 0, 0]).capacity).toBe(10 * 32)
  })

  it('[ST-STEP-SPEED] 同じ向きの動力源が2つあれば、速いほうの回転数になる', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .place([2, 0, 0], 'create:creative_motor', { facing: 'west' }, scroll(-64))
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([1, 0, 0])).toBe(64)
    expect(r.ev.issues).toEqual([])
  })

  it('[ST-STEP-NODES] Create の追加 Mod のブロックは計算に入れず、仮定に載せる。ほかの Mod は何も載せない', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'createaddition:electric_motor', { facing: 'east' })
      .place([1, 0, 0], 'minecraft:stone')
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.graph.nodes).toHaveLength(0)
    expect(r.log.list().map((a) => a.message)).toEqual(['createaddition:electric_motor は Create の追加 Mod のブロックなので、計算に入れていない'])
  })

  it('[AD-NONE] 回るブロックがないと確かめた namespace は、仮定にも載せない（#363）', () => {
    const bp = blueprintFixture().place([0, 0, 0], 'createastral:copper_heating_coil').place([1, 0, 0], 'createdeco:brass_mesh_fence').toBlueprint()
    expect(evaluate(bp).log.list()).toEqual([])
  })
})

describe('KineticGraph：規則の分かれ道（#237）', () => {
  it('[ST-LINK-LARGE-LARGE] 差の2つの成分の符号が違えば −1', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:large_cogwheel', { axis: 'y' })
      .place([1, 0, 0], 'create:large_cogwheel', { axis: 'x' })
      .toBlueprint()
    // 差 (1, −1, 0)：A の軸 y の成分 < 0、B の軸 x の成分 > 0 → −1
    expect(evaluate(bp).speed([1, 0, 0])).toBe(-16)
  })

  it('[ST-LINK-LARGE-SMALL] 小歯車から大歯車へは −0.5', () => {
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:cogwheel', { axis: 'y' })
      .place([1, 1, 1], 'create:large_cogwheel', { axis: 'y' })
      .toBlueprint()
    expect(evaluate(bp).speed([1, 1, 1])).toBe(-8)
  })

  it('[ST-STEP-RATIOS] つながり方で向きが1つに決まらなければ、向きの衝突', () => {
    // 2つの小歯車（−1）と、その後ろのチェーン（1）で輪になる
    const bp = blueprintFixture()
      .place([0, 0, 2], 'create:creative_motor', { facing: 'north' }, scroll(16))
      .place([0, 0, 1], 'create:cogwheel', { axis: 'z' })
      .place([1, 0, 1], 'create:cogwheel', { axis: 'z' })
      .place([0, 0, 0], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'start' })
      .place([1, 0, 0], 'create:encased_chain_drive', { axis: 'z', axis_along_first: 'true', part: 'end' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.ev.issues.some((i) => i.message.startsWith('回転の向きがぶつかっています'))).toBe(true)
    expect(r.speed([0, 0, 1])).toBe(0)
  })

  it('[ST-LINK-BELT] 次の区間の位置（BeltBlock.nextSegmentPosition）', () => {
    const next = (facing: string, slope: string) => nextBeltSegment([5, 5, 5], state('create:belt', { facing, slope, part: 'start' }))
    expect(next('east', 'horizontal')).toEqual([6, 5, 5])
    expect(next('north', 'upward')).toEqual([5, 6, 4])
    expect(next('south', 'downward')).toEqual([5, 4, 6])
    expect(next('east', 'vertical')).toEqual([5, 6, 5])
    expect(next('west', 'vertical')).toEqual([5, 4, 5])
    expect(next('up', 'horizontal')).toBeNull()
  })

  it('[ST-LINK-BELT][ST-LINK-BELT-CHAIN] 続きが設計図の外なら仮定に載せる。途中がベルトでなければ、切れたベルトは壊れてつながらない', () => {
    const out = evaluate(
      blueprintFixture({ size: [2, 1, 2] })
        .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
        .place([0, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start' })
        .place([1, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'middle' })
        .toBlueprint(),
    )
    expect(out.speed([1, 0, 1])).toBe(16)
    expect(out.log.list().some((a) => a.message.startsWith('ベルトの続きが設計図の外'))).toBe(true)
    const cut = evaluate(
      blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'south' }, scroll(16))
        .place([0, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'start' })
        .place([1, 0, 1], 'create:shaft', { axis: 'x' })
        .place([2, 0, 1], 'create:belt', { facing: 'east', slope: 'horizontal', part: 'end' })
        .toBlueprint(),
    )
    // start は1区間だけ、end は start に戻れないので、どちらも壊れてノードにならない
    expect(cut.graph.nodes.some((n) => n.id === 'create:belt')).toBe(false)
    expect(cut.speed([1, 0, 1])).toBe(0)
    expect(cut.ev.issues.filter((i) => i.message === BROKEN_BELT_MESSAGE)).toHaveLength(2)
  })

  it('[ST-LINK-CHAIN-CONVEYOR-MUTUAL] 相手の Connections にこちらがなければつながず、仮定に載せる。相手に生データがなくてもつながない', () => {
    const conveyor = (...to: Vec3[]) => nbt.compound({ Connections: nbt.list('intArray', to.map((t) => nbt.intArray(t))) })
    const build = (other: ReturnType<typeof conveyor> | undefined) =>
      evaluate(
        blueprintFixture({ size: [4, 2, 1] })
          .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
          .place([0, 1, 0], 'create:chain_conveyor', {}, conveyor([3, 0, 0]))
          .place([3, 1, 0], 'create:chain_conveyor', {}, other)
          .toBlueprint(),
      )
    for (const other of [conveyor([-2, 0, 0]), undefined]) {
      const r = build(other)
      expect(r.speed([3, 1, 0])).toBe(0)
      expect(r.graph.edges.filter((e) => e.kind === 'chain-conveyor')).toEqual([])
      expect(r.log.list()).toContainEqual({ pos: [0, 1, 0], message: CHAIN_CONVEYOR_ONE_SIDED })
    }
    expect(build(conveyor([-2, 0, 0], [-3, 0, 0])).speed([3, 1, 0])).toBe(16)
  })

  it('[ST-CONTRAPTION-ASSEMBLY] 動く仕掛けの元のブロックは、置かれたままの形でつなぎ、仮定に載せる', () => {
    const r = evaluate(
      blueprintFixture({ size: [2, 1, 1] })
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
        .place([1, 0, 0], 'create:mechanical_bearing', { facing: 'east' })
        .toBlueprint(),
    )
    expect(r.speed([1, 0, 0])).toBe(16)
    expect(r.log.list()).toContainEqual({ pos: [1, 0, 0], message: CONTRAPTION_NOTE })
  })

  it('[ST-LINK-CONTROLLER] 真上が水平の軸の大歯車で、コントローラーと軸が違うときだけ。設定値がなければ 16', () => {
    const build = (above: { id: string; axis: string } | null, be?: ReturnType<typeof scroll>) => {
      const f = blueprintFixture()
        .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(32))
        .place([1, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, be)
      if (above) f.place([1, 1, 0], above.id, { axis: above.axis })
      return evaluate(f.toBlueprint())
    }
    expect(build({ id: 'create:large_cogwheel', axis: 'z' }).speed([1, 1, 0])).toBe(16)
    expect(build({ id: 'create:large_cogwheel', axis: 'z' }, scroll(-48)).speed([1, 1, 0])).toBe(-48)
    expect(build({ id: 'create:cogwheel', axis: 'z' }).speed([1, 1, 0])).toBe(0)
    expect(build({ id: 'create:large_cogwheel', axis: 'y' }).speed([1, 1, 0])).toBe(0)
    expect(build({ id: 'create:large_cogwheel', axis: 'x' }).speed([1, 1, 0])).toBe(0)
    expect(build(null).graph.controllers).toEqual([])
  })

  it('[ST-STEP-CONTROLLER] コントローラーの出力が入力に戻る輪は、仮定に載せて計算に入れない', () => {
    // 大歯車の後ろからギアボックスで回して、コントローラーの入力に戻す
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(32))
      .place([0, 1, 0], 'create:large_cogwheel', { axis: 'z' })
      .place([0, 1, 1], 'create:gearbox', { axis: 'x' })
      .place([0, 0, 1], 'create:gearbox', { axis: 'z' })
      .place([1, 0, 1], 'create:gearbox', { axis: 'y' })
      .place([1, 0, 0], 'create:gearbox', { axis: 'y' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.log.list().some((a) => a.message.startsWith('速度コントローラーの出力が入力に戻っている'))).toBe(true)
  })

  describe('水車の水の流れ（#279）', () => {
    const sourceOf = (r: Evaluated, pos: Vec3) => r.graph.nodes.find((n) => n.pos.join() === pos.join())?.source?.speed.source

    /** 東西に流れる水路を、南北のガラスの壁ではさむ */
    const walls = (fx: BlueprintFixture, y: number, from: number, to: number) => {
      for (let x = from; x <= to; x++) fx = fx.place([x, y, 0], 'minecraft:glass', {}).place([x, y, 2], 'minecraft:glass', {})
      return fx
    }

    /** 水源の西はガラス。水車は [2,1,1]（軸 z）。下の段は地面の上の空き */
    const channel = (be?: ReturnType<typeof nbt.compound>) =>
      walls(blueprintFixture().size([5, 4, 3]), 2, 1, 3)
        .place([2, 1, 1], 'create:water_wheel', { facing: 'south' }, be)
        .place([1, 1, 1], 'create:andesite_casing', {})
        .place([1, 2, 1], 'minecraft:water', { level: '0' })
        .place([0, 2, 1], 'minecraft:glass', {})

    it('[ST-WATER-WHEEL-FLOW][ST-FLUID-SPREAD][ST-FLUID-FLOW] 上を東へ流れ、東を落ち、下を西へ流れる水で回る。広げた水は仮定に載せる', () => {
      const r = evaluate(channel().toBlueprint())
      expect(r.speed([2, 1, 1])).toBe(-8)
      expect(sourceOf(r, [2, 1, 1])).toBe('assumed')
      expect(r.log.list().some((a) => a.message.startsWith('水車に当たる水の流れを、設計図の水を広げて計算した'))).toBe(true)
      expect(r.issuesAt([2, 1, 1])).toEqual([])
    })

    it('[ST-WATER-WHEEL-FLOW] 保存された状態では FlowScore を使い、動かしたときは水の流れから決める', () => {
      const bp = channel(nbt.compound({ FlowScore: nbt.int(1) })).toBlueprint()
      expect(evaluate(bp).speed([2, 1, 1])).toBe(8)
      const values = new CreateValueResolver(null)
      const log = new AssumptionLog()
      const graph = KineticGraph.build(bp, [], values, log, 'running')
      expect(graph.nodes.find((n) => n.pos.join() === '2,1,1')?.source?.speed.value).toBe(-8)
    })

    it('[ST-WATER-WHEEL-FLOW] 泡の柱は上向き（drag=true なら下向き）の流れ。設計図の水だけなら出どころは設計図', () => {
      // 水車 [1,1,0]（軸 z）の東に泡の柱。ほかの見るマスはガラスでふさぐ
      const wheel = (drag: string) =>
        blueprintFixture()
          .size([3, 3, 1])
          .place([1, 1, 0], 'create:water_wheel', { facing: 'south' })
          .place([2, 1, 0], 'minecraft:bubble_column', { drag })
          .place([2, 0, 0], 'minecraft:soul_sand', {})
          .place([0, 1, 0], 'minecraft:glass', {})
          .place([1, 2, 0], 'minecraft:glass', {})
          .place([1, 0, 0], 'minecraft:glass', {})
          .place([2, 2, 0], 'minecraft:glass', {})
          .toBlueprint()
      const up = evaluate(wheel('false'))
      expect(up.speed([1, 1, 0])).toBe(8)
      expect(sourceOf(up, [1, 1, 0])).toBe('blueprint')
      expect(evaluate(wheel('true')).speed([1, 1, 0])).toBe(-8)
    })

    it('[ST-WATER-WHEEL-FLOW] 保存された FlowScore が設計図の水から決め直した値と違えば、仮定に載せる（ゲームは決め直す）', () => {
      const wheel = (score: number) =>
        blueprintFixture()
          .size([3, 3, 1])
          .place([1, 1, 0], 'create:water_wheel', { facing: 'south' }, nbt.compound({ FlowScore: nbt.int(score) }))
          .place([2, 1, 0], 'minecraft:bubble_column', { drag: 'false' })
          .place([2, 0, 0], 'minecraft:soul_sand', {})
          .place([0, 1, 0], 'minecraft:glass', {})
          .place([1, 2, 0], 'minecraft:glass', {})
          .place([1, 0, 0], 'minecraft:glass', {})
          .place([2, 2, 0], 'minecraft:glass', {})
          .toBlueprint()
      const note = (r: Evaluated) => r.log.list().some((a) => a.message.startsWith('保存された FlowScore（'))
      const wrong = evaluate(wheel(-1))
      expect(wrong.speed([1, 1, 0])).toBe(-8)
      expect(note(wrong)).toBe(true)
      // −1〜1 に収めて同じなら載せない
      expect(note(evaluate(wheel(3)))).toBe(false)
      // 決め直す値が設計図の外や広げた水に頼るときは載せない
      const edge = evaluate(blueprintFixture().place([0, 0, 0], 'create:water_wheel', { facing: 'south' }, nbt.compound({ FlowScore: nbt.int(1) })).toBlueprint())
      expect(note(edge)).toBe(false)
    })

    it('[ST-WATER-WHEEL-FLOW] 逆向きに回る水車を同じ軸につなぐと、動力源の向きがぶつかる', () => {
      const bp = blueprintFixture()
        .size([1, 1, 2])
        .place([0, 0, 0], 'create:water_wheel', { facing: 'south' }, nbt.compound({ FlowScore: nbt.int(1) }))
        .place([0, 0, 1], 'create:water_wheel', { facing: 'south' }, nbt.compound({ FlowScore: nbt.int(-1) }))
        .toBlueprint()
      const r = evaluate(bp)
      expect(r.issuesAt([0, 0, 0])).toContain('動力源の回転の向きがぶつかっています。ゲームでは、置く順によって、ブロックが壊れるか、先に回った向きで回ります。')
      expect(r.speed([0, 0, 0])).toBe(0)
    })

    it('[ST-WATER-WHEEL-FLOW] 水の広がりが上限までに落ち着かなければ、仮定に載せる', () => {
      const spy = vi.spyOn(FluidField.prototype, 'settled', 'get').mockReturnValue(false)
      try {
        const r = evaluate(channel().toBlueprint())
        expect(r.log.list().some((a) => a.message.startsWith('水の広がりが計算の上限までに落ち着かなかった'))).toBe(true)
      } finally {
        spy.mockRestore()
      }
    })

    it('[ST-WATER-WHEEL-FLOW] 見るマスが設計図の外なら、外は空気とみなして仮定に載せる', () => {
      const r = evaluate(blueprintFixture().place([0, 0, 0], 'create:water_wheel', { facing: 'north' }).toBlueprint())
      expect(r.speed([0, 0, 0])).toBe(0)
      expect(r.log.list().some((a) => a.message.startsWith('水車の周りのマスが設計図の外にある'))).toBe(true)
    })

    it('[ST-WATER-WHEEL-FLOW] 大きい水車は2つ先の12マスを見て、半分の回転数', () => {
      // 大きい水車 [3,3,1]（軸 z）の上、2つ先の段 y=5 を東へ流れる水路
      const fx = walls(blueprintFixture().size([8, 7, 3]), 5, 1, 5)
        .place([3, 3, 1], 'create:large_water_wheel', { axis: 'z' })
        .place([2, 4, 1], 'create:water_wheel_structure', { facing: 'down' })
        .place([3, 4, 1], 'create:water_wheel_structure', { facing: 'down' })
        .place([4, 4, 1], 'create:water_wheel_structure', { facing: 'west' })
        .place([1, 4, 1], 'minecraft:glass', {})
        .place([1, 5, 1], 'minecraft:water', { level: '0' })
        .place([0, 5, 1], 'minecraft:glass', {})
      const r = evaluate(fx.toBlueprint())
      expect(r.speed([3, 3, 1])).toBe(-4)
    })
  })

  it('[ST-WATER-WHEEL-LARGE-SPACE] 大きな水車の周りの 3×3 がふさがっていれば回らない（#279）', () => {
    const message = '大きな水車の周りがふさがっています。軸に垂直な 3×3 のマスを空けてください（水車は壊れます）'
    const flow = nbt.compound({ FlowScore: nbt.int(1) })
    // 水車 [1,1,1]（軸 z）。[2,2,1] に block を置く
    const wheel = (block: { id: string; props?: Record<string, string> } | null, at: Vec3 = [2, 2, 1], dataVersion?: number) => {
      const f = blueprintFixture({ size: [3, 3, 3], dataVersion }).place([1, 1, 1], 'create:large_water_wheel', { axis: 'z', extension: 'false' }, flow)
      if (block) f.place(at, block.id, block.props ?? {})
      return evaluate(f.toBlueprint())
    }
    // 1.18.2（初期値）の設計図。[2,2,1] は東上の角で、羽の台は西（上の隣へ）を向く
    const open: ({ id: string; props?: Record<string, string> } | null)[] = [
      null,
      { id: 'create:water_wheel_structure', props: { facing: 'west' } },
      { id: 'minecraft:water', props: { level: '0' } },
      { id: 'minecraft:grass' },
      { id: 'minecraft:short_grass' },
      { id: 'minecraft:glow_lichen' },
      { id: 'minecraft:hanging_roots' },
      { id: 'minecraft:nether_sprouts' },
      { id: 'minecraft:snow', props: { layers: '1' } },
      { id: 'minecraft:snow', props: { layers: '7' } },
    ]
    for (const block of open) {
      const r = wheel(block)
      expect(r.speed([1, 1, 1])).toBe(4)
      expect(r.issuesAt([1, 1, 1])).not.toContain(message)
    }
    const blocked: { id: string; props?: Record<string, string> }[] = [
      { id: 'minecraft:stone' },
      // 向きの違う羽の台（下の隣へ向く）は置き換えられない
      { id: 'create:water_wheel_structure', props: { facing: 'south' } },
      { id: 'create:water_wheel_structure', props: { facing: 'down' } },
    ]
    for (const block of blocked) {
      const r = wheel(block)
      expect(r.speed([1, 1, 1])).toBe(0)
      expect(r.network([1, 1, 1]).capacity).toBe(0)
      expect(r.issuesAt([1, 1, 1])).toContain(message)
    }
    // 1.20 からの設計図では、雪は層が1つのときだけ置き換えられる
    expect(wheel({ id: 'minecraft:snow', props: { layers: '1' } }, [2, 2, 1], 3465).speed([1, 1, 1])).toBe(4)
    expect(wheel({ id: 'minecraft:snow', props: { layers: '2' } }, [2, 2, 1], 3465).speed([1, 1, 1])).toBe(0)
    // 隣の4マスの羽の台は中心を向く（[2,1,1] は西へ）
    expect(wheel({ id: 'create:water_wheel_structure', props: { facing: 'west' } }, [2, 1, 1]).speed([1, 1, 1])).toBe(4)
    expect(wheel({ id: 'create:water_wheel_structure', props: { facing: 'up' } }, [2, 1, 1]).speed([1, 1, 1])).toBe(0)
    // 軸の向き（z）の隣は 3×3 に入らない
    expect(wheel({ id: 'minecraft:stone' }, [1, 1, 2]).speed([1, 1, 1])).toBe(4)
    // 3×3 が設計図の外にかかれば、空いているとみなして仮定に載せる
    const edge = evaluate(blueprintFixture({ size: [1, 1, 1] }).place([0, 0, 0], 'create:large_water_wheel', { axis: 'z' }, flow).toBlueprint())
    expect(edge.speed([0, 0, 0])).toBe(4)
    expect(edge.log.list().map((a) => a.message)).toContain('大きな水車の周りの 3×3 が設計図の外にかかるので、外は空いているとみなした')
  })

  it('[ST-SOURCE-WATER-WHEEL] 大きい水車は半分の回転数。FlowScore は −1〜1 に収める', () => {
    const wheel = (id: string, flow: number) =>
      evaluate(blueprintFixture().place([0, 0, 0], id, { axis: 'x', facing: 'east' }, nbt.compound({ FlowScore: nbt.int(flow) })).toBlueprint())
    expect(wheel('create:large_water_wheel', 1).speed([0, 0, 0])).toBe(4)
    expect(wheel('create:water_wheel', -5).speed([0, 0, 0])).toBe(-8)
    expect(wheel('create:water_wheel', 0).speed([0, 0, 0])).toBe(0)
  })

  it('[ST-SOURCE-STEAM-ENGINE] 効率で回転数の段階が変わる。状態がなければ止まっているとみなす', () => {
    const engine = (be: ReturnType<typeof nbt.compound> | undefined) =>
      evaluate(blueprintFixture().place([0, 0, 0], 'create:powered_shaft', { axis: 'x' }, be).toBlueprint())
    const at = (power: number, direction: number, type?: string) =>
      engine(
        nbt.compound({
          EnginePower: nbt.float(power),
          Direction: nbt.int(direction),
          ...(type ? { EngineType: nbt.string(type) } : {}),
        }),
      )
    // 効率 0.5 → k = 1 + min(2, floor(2)) = 3 → 48 RPM、容量 0.5 × 1024 / 3 × 48 = 8192
    const half = at(0.5, -1)
    expect(half.speed([0, 0, 0])).toBe(-48)
    expect(half.network([0, 0, 0]).capacity).toBeCloseTo(8192)
    // 効率 0.2 → k = 1 → 16 RPM。EngineType がなければ蒸気エンジン
    expect(at(0.2, 1).speed([0, 0, 0])).toBe(16)
    // 名前空間のない EngineType もそのまま読む
    expect(at(1, 1, 'steam_engine').network([0, 0, 0]).capacity).toBe(16384)
    expect(at(0, 1).speed([0, 0, 0])).toBe(0)
    expect(at(1, 0).speed([0, 0, 0])).toBe(0)
    const unknown = engine(undefined)
    expect(unknown.speed([0, 0, 0])).toBe(0)
    expect(unknown.log.list().some((a) => a.message.startsWith('蒸気エンジンの状態（EnginePower・Direction）がない'))).toBe(true)
  })

  it('[ST-SOURCE-STEAM-ENGINE-VALID] 保存された powered_shaft は、2つ先に向きの合う蒸気エンジンがなければ回らない（#279）', () => {
    const power = nbt.compound({ EnginePower: nbt.float(1), Direction: nbt.int(1) })
    const message = '蒸気エンジンにつながっていないので、この軸は回りません（ふつうの軸に戻ります）'
    // 軸 [2,2,2]（axis=x）。周りの2つ先は全部設計図の中
    const shaft = (engine: { pos: Vec3; props: Record<string, string> } | null) => {
      const f = blueprintFixture({ size: [5, 5, 5] }).place([2, 2, 2], 'create:powered_shaft', { axis: 'x' }, power)
      if (engine) f.place(engine.pos, 'create:steam_engine', { waterlogged: 'false', ...engine.props })
      return evaluate(f.toBlueprint())
    }
    // 北 [2,2,0] に付いた南向きのエンジンは、この軸を回す
    const valid = shaft({ pos: [2, 2, 0], props: { face: 'wall', facing: 'south' } })
    expect(valid.speed([2, 2, 2])).toBe(64)
    expect(valid.issuesAt([2, 2, 2])).toEqual([])
    // 床のエンジン（上向き）が下にあれば回す
    expect(shaft({ pos: [2, 0, 2], props: { face: 'floor', facing: 'east' } }).speed([2, 2, 2])).toBe(64)
    // エンジンがない、向きが違う、軸の向き（x）にあるエンジンは回さない
    for (const engine of [
      null,
      { pos: [2, 2, 0] as Vec3, props: { face: 'wall', facing: 'north' } },
      { pos: [0, 2, 2] as Vec3, props: { face: 'wall', facing: 'east' } },
    ]) {
      const r = shaft(engine)
      expect(r.speed([2, 2, 2])).toBe(0)
      expect(r.network([2, 2, 2]).capacity).toBe(0)
      expect(r.issuesAt([2, 2, 2])).toContain(message)
    }
    // 2つ先が設計図の外なら、生データの値を使い、仮定に載せる
    const outside = evaluate(blueprintFixture({ size: [1, 1, 1] }).place([0, 0, 0], 'create:powered_shaft', { axis: 'x' }, power).toBlueprint())
    expect(outside.speed([0, 0, 0])).toBe(64)
    expect(outside.log.list().map((a) => a.message)).toContain('蒸気エンジンの軸の周りが設計図の外にかかるので、エンジンがあるとみなした')
  })

  it('[ST-PORT-SOURCE][ST-PORT-LOAD] 値の足りない仮の入出力、使えない種類、名前付きの入出力', () => {
    const bp = blueprintFixture({ size: [3, 1, 1] })
      .place([0, 0, 0], 'create:shaft', { axis: 'x' })
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .toBlueprint()
    const r = evaluate(bp, [
      { id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { rpm: 16 } },
      { id: 'load', pos: [1, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: { impact: 2 } },
      { id: 'empty', pos: [1, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: {} },
      { id: 'odd', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'heat', params: {} },
      { id: 'named', pos: [2, 0, 0], pluginId: 'create-stress', kind: 'rotation-load', params: { stress: 1 }, label: '炉' },
    ])
    // 容量のない動力源なので、impact の負荷で過負荷になる（応力は止まる前の回転数で数える）
    const net = r.network([0, 0, 0])
    expect(net.capacity).toBe(0)
    expect(net.stress).toBe(2 * 16)
    expect(net.overloaded).toBe(true)
    expect(r.log.list().some((a) => a.message === '仮の入出力の種類 heat は Create の応力では使えないので、計算に入れていない')).toBe(true)
    expect(r.issuesAt([2, 0, 0]).some((m) => m.startsWith('仮の入出力「炉」をつなげません'))).toBe(true)
    // 回転数 0 の仮の動力源は容量も 0
    const still = evaluate(bp, [{ id: 'in', pos: [0, 0, 0], pluginId: 'create-stress', kind: 'rotation-source', params: { capacity: 100 } }])
    expect(still.network([0, 0, 0]).capacity).toBe(0)
  })
})

describe('KineticGraph：分かれ道（#237）', () => {
  it('[ST-STEP-NODES] リージョンが重なる位置は、先のリージョンのブロックだけを使う（先が空気でも）', () => {
    // a は x = 0〜2（x = 2 は空気）、b は x = 1〜3。b の x = 1・2 は a に隠れる
    const a = new BlockVolume({
      name: 'a',
      size: [3, 1, 1],
      palette: [state('create:creative_motor', { facing: 'east' }), state('create:shaft', { axis: 'x' })],
      cells: Int32Array.of(0, 1, -1),
      blockEntities: new Map([[0, scroll(16)]]),
    })
    const b = new BlockVolume({
      name: 'b',
      size: [3, 1, 1],
      offset: [1, 0, 0],
      palette: [state('create:cogwheel', { axis: 'y' }), state('create:shaft', { axis: 'x' })],
      cells: Int32Array.of(0, 1, 1),
    })
    const r = evaluate(new Blueprint('two', 'litematic', 0, [a, b]))
    expect(r.graph.nodes.map((n) => [n.pos.join(), n.id])).toEqual([
      ['0,0,0', 'create:creative_motor'],
      ['1,0,0', 'create:shaft'],
      ['3,0,0', 'create:shaft'],
    ])
    expect(r.speed([1, 0, 0])).toBe(16)
    // x = 2 は空気なので、x = 3 のシャフトには伝わらない
    expect(r.speed([3, 0, 0])).toBe(0)
  })

  it('[ST-LINK-CHAIN] 隣り合うチェーンドライブでも、つながる側でなければ回さない（end の先の start）', () => {
    // 軸が y のチェーンドライブは z の向きにつながる。end の南の start は別の列
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:encased_chain_drive', { axis: 'y', axis_along_first: 'false', part: 'end' })
      .place([0, 1, 1], 'create:encased_chain_drive', { axis: 'y', axis_along_first: 'false', part: 'start' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([0, 1, 0])).toBe(16)
    expect(r.speed([0, 1, 1])).toBe(0)
    expect(r.graph.edges.filter((e) => e.kind === 'chain')).toEqual([])
  })

  it('[ST-LINK-CHAIN-CONVEYOR] つながる先が設計図の中でチェーンコンベアでなければ、つながない。Connections がなければ相手はない', () => {
    const bp = blueprintFixture({ size: [3, 2, 2] })
      .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, scroll(16))
      .place([0, 1, 0], 'create:chain_conveyor', {}, nbt.compound({ Connections: nbt.list('intArray', [nbt.intArray([2, 0, 0])]) }))
      .place([2, 1, 0], 'create:shaft', { axis: 'y' })
      .place([0, 0, 1], 'create:creative_motor', { facing: 'up' }, scroll(32))
      .place([0, 1, 1], 'create:chain_conveyor', {})
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([0, 1, 0])).toBe(16)
    expect(r.speed([2, 1, 0])).toBe(0)
    expect(r.speed([0, 1, 1])).toBe(32)
    expect(r.graph.edges.filter((e) => e.kind === 'chain-conveyor')).toEqual([])
    expect(r.log.list().some((a) => a.message.startsWith('チェーンコンベアのつながる先が設計図の外'))).toBe(false)
  })

  it('[ST-STEP-CONTROLLER] 2つのコントローラーが同じまとまりの大歯車を回すときも、両方の入力を先に解く', () => {
    // 大歯車 2 つはシャフトでつながる。コントローラーの入力はそれぞれクリエイティブモーターで回す
    const bp = blueprintFixture()
      .place([0, 0, 0], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .place([1, 0, 0], 'create:rotation_speed_controller', { axis: 'x' }, scroll(32))
      .place([1, 1, 0], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 1, 1], 'create:shaft', { axis: 'z' })
      .place([1, 1, 2], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 0, 2], 'create:rotation_speed_controller', { axis: 'x' }, scroll(32))
      .place([0, 0, 2], 'create:creative_motor', { facing: 'east' }, scroll(16))
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.graph.controllers).toHaveLength(2)
    expect(r.speed([1, 1, 0])).toBe(32)
    expect(r.speed([1, 1, 2])).toBe(32)
    expect(r.log.list().some((a) => a.message.startsWith('速度コントローラーの出力が入力に戻っている'))).toBe(false)
  })

  it('[ST-STEP-CONTROLLER][ST-LINK-LARGE-LARGE] 2つのコントローラーが互いの入力を回す輪は、仮定に載せて計算に入れない。軸の違う大歯車は斜めでも面が合わなければかみ合わない', () => {
    // コントローラー1 の大歯車 → コントローラー2 の入力。コントローラー2 の大歯車 → ギアボックスとシャフト → コントローラー1 の入力
    const bp = blueprintFixture()
      .place([1, 1, 1], 'create:rotation_speed_controller', { axis: 'x' }, scroll(32))
      .place([1, 2, 1], 'create:large_cogwheel', { axis: 'z' })
      .place([1, 2, 2], 'create:rotation_speed_controller', { axis: 'z' }, scroll(32))
      .place([1, 3, 2], 'create:large_cogwheel', { axis: 'x' })
      .place([2, 3, 2], 'create:gearbox', { axis: 'z' })
      .place([2, 2, 2], 'create:shaft', { axis: 'y' })
      .place([2, 1, 2], 'create:gearbox', { axis: 'x' })
      .place([2, 1, 1], 'create:gearbox', { axis: 'y' })
      .toBlueprint()
    const r = evaluate(bp)
    expect(r.graph.controllers).toHaveLength(2)
    // 大歯車どうし（軸 z と x、ずれは y と z）はかみ合わない
    expect(r.graph.edges.filter((e) => e.kind === 'large-large')).toEqual([])
    const loops = r.log
      .list()
      .filter((a) => a.message.startsWith('速度コントローラーの出力が入力に戻っている'))
      .map((a) => a.pos?.join())
    expect(loops.sort()).toEqual(['1,1,1', '1,2,2'])
  })
})
