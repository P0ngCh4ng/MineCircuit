import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { electricRigs, LIMITED_CONFIG } from '../../../tests/fixtures/createaddition/electricRigs'
import { BlockVolume } from '../../domain/blockVolume'
import { Blueprint } from '../../domain/blueprint'
import { nbt, type NbtCompound, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode } from '../calcPlugin'
import { parseTomlSubset } from '../tomlSubset'
import { CaValues } from './createAdditionValues'
import { accumulatorGroups, evaluatePower, wireNodes, type RpmLookup } from './powerNetwork'

const V17 = new CaValues('1.7', null, null)

function wire(offset: Vec3, type = 0): NbtCompound {
  return nbt.compound({ id: nbt.int(0), other: nbt.int(0), type: nbt.int(type), x: nbt.int(offset[0]), y: nbt.int(offset[1]), z: nbt.int(offset[2]) })
}

function nodes(...wires: NbtCompound[]): RawNbt {
  return nbt.compound({ nodes: nbt.list('compound', wires) })
}

function connector(fx: BlueprintFixture, pos: Vec3, mode: string, wires: NbtCompound[] = [], id = 'connector', facing = 'down'): BlueprintFixture {
  return fx.place(pos, `createaddition:${id}`, { facing, mode, rotation: 'none', variant: 'default' }, nodes(...wires))
}

function motor(fx: BlueprintFixture, pos: Vec3, speed = 32, active = 1): BlueprintFixture {
  return fx.place(pos, 'createaddition:electric_motor', { facing: 'east', powered: 'false' }, nbt.compound({ ScrollValue: nbt.int(speed), active: nbt.byte(active) }))
}

/** 発電機（[1,0,0]）→ 取り込む接続（[1,1,0]）→ 電線 → 出す接続（[5,1,0]）→ モーター（[5,0,0]） */
function line(fx = blueprintFixture().dataVersion(3955)): BlueprintFixture {
  fx.place([1, 0, 0], 'createaddition:alternator', { facing: 'east' })
  connector(fx, [1, 1, 0], 'pull', [wire([4, 0, 0])])
  connector(fx, [5, 1, 0], 'push', [wire([-4, 0, 0])])
  return motor(fx, [5, 0, 0])
}

/** 発電機 → 電線 → モーターに、電気を出せる蓄電池（2段。下の段だけ EnergyContent を書く。null なら書かない）を足す */
function withAccumulator(stored: number | null): BlueprintFixture {
  const fx = blueprintFixture().dataVersion(3955)
  fx.place([1, 0, 0], 'createaddition:alternator', { facing: 'east' })
  connector(fx, [1, 1, 0], 'pull', [wire([4, 0, 0])])
  connector(fx, [5, 1, 0], 'push', [wire([-4, 0, 0]), wire([-2, -1, 1])])
  motor(fx, [5, 0, 0])
  const bottom = { top: 'false', bottom: 'true' }
  if (stored === null) fx.place([3, 0, 0], 'createaddition:modular_accumulator', bottom)
  else fx.place([3, 0, 0], 'createaddition:modular_accumulator', bottom, nbt.compound({ EnergyContent: nbt.compound({ energy: nbt.int(stored) }) }))
  fx.place([3, 1, 0], 'createaddition:modular_accumulator', { top: 'true', bottom: 'false' })
  return connector(fx, [3, 0, 1], 'pull', [wire([2, 1, -1])], 'connector', 'north')
}

function evaluate(fx: BlueprintFixture, rpm: number | null = 64, opts: { values?: CaValues; mode?: CalcMode; rpmAt?: RpmLookup } = {}) {
  const log = new AssumptionLog()
  const result = evaluatePower(fx.toBlueprint(), opts.values ?? V17, opts.mode ?? 'saved', opts.rpmAt ?? (() => rpm), log)
  return { ...result, log: log.list().map((a) => a.message), messages: result.issues.map((i) => `${i.severity ?? 'error'}:${i.message}`) }
}

describe('電力のネットワーク', () => {
  it('[CA-ALT-OUTPUT] [CA-MOTOR-USE] [CA-WIRE-NODES] [CA-CONNECTOR-MODE] [CA-NET-SUPPLY] [CA-NET-DEMAND] 発電機の電気が電線を通ってモーターに届く', () => {
    const r = evaluate(line())
    expect(r.networks).toHaveLength(1)
    // 64 RPM：480 × 64 / 256 × 0.75 = 90。モーターは 32 RPM で 480 × 32 / 256 = 60
    expect(r.networks[0]).toMatchObject({ supply: 90, demand: 60, hasSource: true })
    expect(r.wires).toBe(1)
    expect(r.issues).toEqual([])
  })

  it('[CA-ALT-OUTPUT] 回転数は整数に切り捨て、符号は見ない。初期値で 256 RPM なら 360 FE/t', () => {
    expect(evaluate(line(), -256).networks[0].supply).toBe(360)
    expect(evaluate(line(), 33.9).networks[0].supply).toBe(Math.floor((480 * 33) / 256 * 0.75))
  })

  it('[CA-MOTOR-USE] 使う量は設定の回転数で決まり、最小は 8 FE/t。止まっているモーターは使わない', () => {
    const slow = blueprintFixture().dataVersion(3955)
    motor(line(slow), [5, 0, 0], -4)
    expect(evaluate(slow).networks[0].demand).toBe(8)
    const off = blueprintFixture().dataVersion(3955)
    motor(line(off), [5, 0, 0], 32, 0)
    expect(evaluate(off).networks[0].demand).toBe(0)
  })

  it('[CA-ALT-IDLE] 回っていない発電機は警告', () => {
    expect(evaluate(line(), 0).messages).toContain('warning:発電機が回っていないか、回転数が足りないので、電気を作りません。')
    expect(evaluate(line(), null).messages).toContain('warning:発電機が回っていないか、回転数が足りないので、電気を作りません。')
  })

  it('[CA-NET-SHORTAGE] 足りないときは、蓄電池がなければエラー', () => {
    const r = evaluate(line(), 16)
    expect(r.networks[0]).toMatchObject({ supply: 22, demand: 60 })
    expect(r.messages).toContain('error:電力 1：電気が足りません（作る 22 FE/t、使う 60 FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。')
    expect(r.issues.find((i) => i.severity === undefined)?.positions).toEqual([[5, 0, 0]])
  })

  it('[CA-NET-SHORTAGE] [CA-NET-GROUP] [CA-STORED] 蓄えのある蓄電池があれば警告にして、今の蓄えで空になるまでの時間を出す。積んだ蓄電池は1つにする', () => {
    const r = evaluate(withAccumulator(2_000_000), 16)
    expect(r.networks).toHaveLength(1)
    expect(r.networks[0]).toMatchObject({ storageCapacity: 4_000_000, storageStored: 2_000_000 })
    // 不足 38 FE/t。2,000,000 / 38 / 20 / 60 ≒ 43.9 分。上の段は EnergyContent がないので空
    expect(r.messages).toContain('warning:電力 1：作る量より 38 FE/t 多く使います。蓄電池の今の蓄え（2,000,000 FE）でおよそ 43.9 分もち、そのあと電気が足りなくなります。')
    expect(r.log).toContain('並んだ蓄電池は、ゲームが置いたときに作る組にまとめた（生データの Controller は見ていない）')
    expect(r.log).not.toContain('蓄電池の生データに EnergyContent がないので、空とみなした')
    expect(evaluate(withAccumulator(null), 16).log).toContain('蓄電池の生データに EnergyContent がないので、空とみなした')
    // 1 分より短ければ秒で出す。1000 / 38 / 20 ≒ 1.3 秒
    expect(evaluate(withAccumulator(1000), 16).messages).toContain('warning:電力 1：作る量より 38 FE/t 多く使います。蓄電池の今の蓄え（1,000 FE）でおよそ 1 秒もち、そのあと電気が足りなくなります。')
  })

  it('[CA-NET-SHORTAGE] [CA-STORED] 蓄電池が空なら、容量があってもエラー', () => {
    for (const stored of [0, null]) {
      const r = evaluate(withAccumulator(stored), 16)
      expect(r.networks[0]).toMatchObject({ storageCapacity: 4_000_000, storageStored: 0, hasSource: true })
      expect(r.messages).toContain('error:電力 1：電気が足りません（作る 22 FE/t、使う 60 FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。')
    }
  })

  it('[CA-MOTOR-FEED] [CA-MOTOR-NO-POWER] 電気の入口がないモーター、出どころのないネットワークのモーターは回さず、警告', () => {
    const alone = motor(blueprintFixture().dataVersion(3955), [0, 0, 0])
    const r1 = evaluate(alone)
    expect(r1.messages).toEqual(['warning:電気モーターに電気が来ていないので、回りません。接続（電線から出す向き）か発電機をつないでください。'])
    expect(r1.devices[0]).toMatchObject({ active: false, use: 0, motorState: 'no-input' })
    const noSource = connector(motor(blueprintFixture().dataVersion(3955), [0, 0, 0]), [0, 1, 0], 'push')
    const r2 = evaluate(noSource)
    expect(r2.messages).toEqual(['warning:電気モーターが、発電機・蓄えのある蓄電池・電源のどれにもつながっていないので、回りません。'])
    expect(r2.devices.find((d) => d.kind === 'motor')?.motorState).toBe('no-source')
    // 空の蓄電池だけにつながるモーターも回らない
    const empty = withAccumulator(0)
    empty.place([1, 0, 0], 'minecraft:air')
    expect(evaluate(empty).devices.find((d) => d.kind === 'motor')?.motorState).toBe('no-source')
    // 止めてあるモーターは、電気が来なくても警告しない
    expect(evaluate(motor(blueprintFixture().dataVersion(3955), [0, 0, 0], 32, 0)).messages).toEqual([])
  })

  it('[CA-ADJ-OUTPUT] [CA-CREATIVE] 発電機と電源は、隣のモーター・蓄電池へ直接出す', () => {
    const fx = blueprintFixture().dataVersion(3955).place([0, 0, 0], 'createaddition:alternator', { facing: 'north' })
    motor(fx, [1, 0, 0], 256)
    expect(evaluate(fx, 256).networks[0]).toMatchObject({ supply: 360, demand: 480 })
    const creative = blueprintFixture().dataVersion(3955).place([0, 0, 0], 'createaddition:creative_energy')
    motor(creative, [0, 1, 0])
    creative.place([0, 0, 1], 'createaddition:modular_accumulator', { top: 'true', bottom: 'true' })
    const r = evaluate(creative)
    expect(r.networks[0].supply).toBe(Infinity)
    expect(r.issues).toEqual([])
  })

  it('[CA-CONNECTOR-LIMIT] 接続の上限を超える量は、上限までしか通らない', () => {
    const toml = new Map([
      ['wires.small_connector_max_input', 50],
      ['wires.small_connector_max_output', 40],
    ])
    const r = evaluate(line(), 64, { values: new CaValues('1.7', toml, 'config/createaddition-common.toml') })
    // 1.7.2 の発電機は、接続が取り込む分とは別に自分からも出すので、入力は上限の2倍まで通る
    expect(r.networks[0]).toMatchObject({ supply: 90, demand: 60 })
    expect(r.messages).toEqual([
      'warning:電気モーターの使う量（60 FE/t）が、接続の出力の上限（40 FE/t）を超えています。',
      'error:電力 1：接続の上限か、電気を出し入れする向きのために、電気が足りません（届く 40 FE/t、使う 60 FE/t）。ゲームではモーターが、回ったり止まったりを繰り返します。',
    ])
    expect(evaluate(line(), 128, { values: new CaValues('1.7', toml, null) }).messages[0]).toBe('warning:接続の入力の上限（100 FE/t）より多く作っています。上限までしか電線に入りません。')
    // Fabric 版は、取り込んだ電気を出力の上限までしか電線へ渡さない
    expect(evaluate(line(), 64, { values: new CaValues('fabric-1.18', toml, null) }).networks[0]).toMatchObject({ supply: 40 })
  })

  it('[CA-CONNECTOR-SIDE] 接続は facing の隣とやりとりする。1.7.2 の取り込む接続は、ほかを向いていても隣の発電機から受け取る', () => {
    const fx = blueprintFixture().dataVersion(3955).place([1, 0, 0], 'createaddition:alternator', { facing: 'east' })
    connector(fx, [1, 1, 0], 'pull', [], 'connector', 'up')
    connector(fx, [2, 0, 0], 'none', [], 'connector', 'west')
    connector(fx, [0, 0, 0], 'pull', [], 'connector', 'west')
    connector(fx, [1, 2, 0], 'pull', [], 'connector', 'down')
    fx.place([1, 0, 1], 'createaddition:connector', { facing: 'sideways', mode: 'pull' })
    const r = evaluate(fx)
    // none の接続と、取り込む接続どうしは、つながらない
    const around = (e: ReturnType<typeof evaluate>) => e.networks[e.networkAt.get('1,0,0')! - 1].devices.map((i) => e.devices[i].pos.join())
    expect(around(r)).toEqual(['0,0,0', '1,0,0', '1,0,1', '1,1,0'])
    expect(r.networks).toHaveLength(3)
    // Fabric 版は、向いている隣だけ
    const fabric = evaluate(fx, 64, { values: new CaValues('fabric-1.18', null, null) })
    expect(around(fabric)).toEqual(['1,0,0'])
    expect(fabric.networks).toHaveLength(6)
  })

  it('[CA-CONNECTOR-MODE] モーターに付いた取り込む接続は、何もしない', () => {
    const fx = connector(motor(blueprintFixture().dataVersion(3955), [0, 0, 0]), [0, 1, 0], 'pull')
    expect(evaluate(fx).devices.find((d) => d.kind === 'motor')?.motorState).toBe('no-input')
  })

  it('[CA-WIRE-NODES] 範囲の外・接続のない位置を指す電線は警告にして、読めない項目は飛ばす', () => {
    const fx = blueprintFixture().dataVersion(3955).size([4, 2, 1])
    connector(fx, [0, 0, 0], 'none', [wire([10, 0, 0]), wire([1, 0, 0]), wire([2, 0, 0])])
    fx.place([1, 0, 0], 'minecraft:stone')
    const r = evaluate(fx)
    expect(r.messages).toEqual([
      'warning:電線の先（10, 0, 0）が設計図の範囲の外なので、計算に入れていません。',
      'warning:電線の先（1, 0, 0）に接続がありません。',
      'warning:電線の先（2, 0, 0）に接続がありません。',
    ])
    const odd = nbt.compound({ nodes: nbt.list('compound', [nbt.compound({ x: nbt.int(1) })]) })
    expect(wireNodes(odd)).toEqual([])
    expect(wireNodes(nbt.compound({ nodes: nbt.list('int', [nbt.int(1)]) }))).toEqual([])
    expect(wireNodes(nbt.compound({ nodes: nbt.int(1) }))).toEqual([])
    expect(wireNodes(null)).toEqual([])
    expect(wireNodes(nbt.compound({ nodes: nbt.list('compound', [nbt.compound({ x: nbt.int(1), y: nbt.int(0), z: nbt.int(0) })]) }))).toEqual([
      { offset: [1, 0, 0], type: 0, id: 0, other: 0 },
    ])
  })

  it('[CA-WIRE-LENGTH] [CA-WIRE-LARGE] [CA-WIRE-MUTUAL] 長すぎる電線と、大きい接続どうしの銅の電線はエラー。片方にしかない電線は数えない', () => {
    const fx = blueprintFixture().dataVersion(3955)
    connector(fx, [0, 0, 0], 'none', [wire([17, 0, 0])])
    connector(fx, [17, 0, 0], 'none', [wire([-17, 0, 0])], 'large_connector')
    connector(fx, [0, 1, 0], 'none', [wire([3, 0, 0], 0)], 'large_connector')
    connector(fx, [3, 1, 0], 'none', [wire([-3, 0, 0], 0)], 'large_connector')
    connector(fx, [0, 2, 0], 'none', [wire([3, 0, 0], 1)], 'large_connector')
    connector(fx, [3, 2, 0], 'none', [wire([-3, 0, 0], 1)], 'large_connector')
    // 片方にしかない電線
    connector(fx, [0, 3, 0], 'none', [wire([3, 0, 0])])
    connector(fx, [3, 3, 0], 'none', [])
    const r = evaluate(fx)
    expect(r.messages).toEqual([
      'error:電線が長すぎます（17 ブロック。上限 16）。ゲームではこの電線を張れません。',
      'error:大きい接続どうしは、銅の電線ではつなげません。金かエレクトラムの電線にしてください。',
      'warning:電線の先（3, 3, 0）の接続に、この電線が書かれていません。ゲームでは電気が通らないので、計算に入れていません。',
    ])
    expect(r.wires).toBe(3)
    expect(r.networkAt.get('0,3,0')).not.toBe(r.networkAt.get('3,3,0'))
  })

  it('[CA-WIRE-LARGE] 1.7.2 は、大きい接続どうしを飾りの電線でつなげない。1.20.1 はつなげる', () => {
    const fx = blueprintFixture().dataVersion(3465)
    connector(fx, [0, 0, 0], 'none', [wire([3, 0, 0], 3)], 'large_connector')
    connector(fx, [3, 0, 0], 'none', [wire([-3, 0, 0], 3)], 'large_connector')
    expect(evaluate(fx, 64, { values: new CaValues('1.20.1', null, null) }).messages).toEqual([])
    expect(evaluate(fx).messages).toEqual(['error:大きい接続どうしは、銅の電線ではつなげません。金かエレクトラムの電線にしてください。'])
  })

  it('[CA-LIGHT-USE] [CA-UNKNOWN-BLOCK] 明かり付きの接続は 1 FE/t 使う。電気を受け取れない知らないブロックは仮定に載せ、圧延機は載せない', () => {
    const fx = blueprintFixture().dataVersion(3955)
    fx.place([1, 0, 0], 'createaddition:alternator', { facing: 'east' })
    connector(fx, [1, 1, 0], 'pull', [wire([4, 0, 0])])
    connector(fx, [5, 1, 0], 'push', [wire([-4, 0, 0]), wire([0, 0, 1])])
    motor(fx, [5, 0, 0])
    connector(fx, [5, 1, 1], 'none', [wire([0, 0, -1])], 'small_light_connector')
    fx.place([0, 3, 0], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
    fx.place([0, 4, 0], 'createaddition:rolling_mill', { facing: 'east' })
    const r = evaluate(fx)
    expect(r.networks[0].demand).toBe(61)
    expect(r.log).toEqual(['createaddition:tesla_coil の電気の出入りは計算に入れていない'])
    // どこにもつながらない知らないブロックは、ネットワークにしない
    expect(r.networks).toHaveLength(1)
    expect(r.networkAt.has('0,3,0')).toBe(false)
  })

  it('[CA-UNKNOWN-USE] [CA-NET-SHORTAGE] 電気を受け取れる知らないブロックは、受け取れる上限まで使うとみなす。上限で足りなければ警告だけ', () => {
    // 出す接続（出力の上限 1000）の先のテスラコイルと、発電機の隣のテスラコイル（generator_max_output 5000）
    const fx = line()
    connector(fx, [1, 1, 1], 'push', [wire([0, 0, -1])], 'connector', 'up')
    fx.place([1, 2, 1], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
    fx.place([1, 0, 1], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
    const r = evaluate(fx)
    expect(r.networks.map((n) => n.unknownDemand)).toEqual([5000, 1000])
    expect(r.networks[0]).toMatchObject({ supply: 90, demand: 60, unknownDemand: 5000 })
    expect(r.log).toContain('createaddition:tesla_coil の使う量は分からないので、受け取れる上限（1,000 FE/t）まで使うとみなした')
    expect(r.log).toContain('createaddition:tesla_coil の使う量は分からないので、受け取れる上限（5,000 FE/t）まで使うとみなした')
    expect(r.messages).toEqual([
      'warning:電線の先（1, 1, 0）の接続に、この電線が書かれていません。ゲームでは電気が通らないので、計算に入れていません。',
      'warning:電力 1：使う量の分からないブロックが上限（5,000 FE/t）まで使うと、電気が足りません（作る 90 FE/t、使う最大 5,060 FE/t）。',
    ])
    // 動かしたときも、上限で足りないだけならモーターは止めない
    expect(evaluate(fx, 64, { mode: 'running' }).devices.find((d) => d.kind === 'motor')?.motorState).toBe('on')
    // クリエイティブの電源なら足りる
    const creative = blueprintFixture().dataVersion(3955).place([0, 0, 0], 'createaddition:creative_energy')
    creative.place([0, 1, 0], 'createaddition:tesla_coil', { facing: 'up', powered: 'false' })
    expect(evaluate(creative).issues).toEqual([])
  })

  it('[CA-MOTOR-ACTIVE] 動かしたときは、active でなく powered で決める', () => {
    const fx = blueprintFixture().dataVersion(3955)
    motor(line(fx), [5, 0, 0], 32, 0)
    const r = evaluate(fx, 64, { mode: 'running' })
    expect(r.networks[0].demand).toBe(60)
    expect(r.log).toEqual(['動かしたときなので、電気モーターは電気が来るなら回し始め、足りないネットワークのものは止めた'])
  })

  it('[CA-MOTOR-SETTLE] 動かしたときは、足りないネットワークのモーターを止まるとする。保存された状態では止めない', () => {
    expect(evaluate(line(), 16, { mode: 'running' }).devices.find((d) => d.kind === 'motor')?.motorState).toBe('short')
    expect(evaluate(line(), 16).devices.find((d) => d.kind === 'motor')?.motorState).toBe('on')
    expect(evaluate(line(), 64, { mode: 'running' }).devices.find((d) => d.kind === 'motor')?.motorState).toBe('on')
  })

  it('[CA-NET-SHORTAGE] モーターがなくても足りなければエラー。位置はネットワークの先頭のブロック', () => {
    const fx = blueprintFixture().dataVersion(3955).place([1, 0, 0], 'createaddition:alternator', { facing: 'east' })
    connector(fx, [1, 1, 0], 'pull', [wire([1, 0, 0])])
    connector(fx, [2, 1, 0], 'none', [wire([-1, 0, 0])], 'small_light_connector')
    const r = evaluate(fx, 0)
    const shortage = r.issues.find((i) => i.severity === undefined)
    expect(shortage?.message).toBe('電力 1：電気が足りません（作る 0 FE/t、使う 1 FE/t）。ゲームではモーターが止まります。')
    expect(shortage?.positions).toHaveLength(1)
  })

  // ゲームと比べた試験台（tests/verification/electricRigsExport.test.ts）から、規則ごとに代表を選んだもの
  it.each([
    // 接続の passive は Fabric 版だけで働く。発電機・電源が押し込んだ分は取り込むが、蓄電池からは取り込まない
    ['mode-creative-passive-passive', 'on', 'no-input', 'no-input'],
    ['mode-stored-passive-push', 'no-source', 'no-source', 'no-source'],
    ['mode-stored-pull-passive', 'on', 'no-input', 'no-input'],
    ['mode-creative-none-push', 'no-source', 'no-source', 'no-source'],
    // 向かい合わせの接続どうし
    ['facing-push-pull', 'on', 'on', 'on'],
    ['facing-passive-passive', 'on', 'no-source', 'no-source'],
    ['facing-pull-push', 'no-source', 'no-source', 'no-source'],
    // 片方だけが向いている接続どうし。1.7.2 だけ通る。引き出す側へは、網の接続 1 つにつき 10 FE/t まで
    ['one-way-push-pull-left', 'no-source', 'no-source', 'on'],
    ['one-way-draw-2-10', 'no-source', 'no-source', 'on'],
    ['one-way-draw-2-13', 'no-source', 'no-source', 'short'],
    ['one-way-draw-3-15', 'no-source', 'no-source', 'on'],
    ['beside-alternator-pull-east', 'no-source', 'no-source', 'on'],
    // 電線：Fabric 版は片方だけに書かれていても通す。1.7.2 は口の番号まで合わせる
    ['wire-only-source', 'on', 'on', 'no-source'],
    ['wire-other-index', 'on', 'on', 'no-source'],
    // 蓄電池：上下の隣へ自分から出す。組は正方形で、高さ 5 まで
    ['accumulator-beside-up-false-true', 'on', 'on', 'on'],
    ['accumulator-beside-east-true-true', 'no-input', 'no-input', 'no-input'],
    ['stack-2x1x1', 'no-source', 'no-source', 'no-source'],
    ['stack-2x3x2', 'on', 'on', 'on'],
    ['stack-3x1x2', 'no-source', 'no-source', 'no-source'],
    ['stack-1x6', 'on', 'on', 'on'],
    // 接続を1つ挟むと2倍まで通る（1.7.2）。Fabric 版は入力も出力の上限で頭打ち
    ['limit-out-double-26', 'short', 'on', 'on'],
    ['limit-in-creative-19', 'short', 'on', 'on'],
    ['limit-in-stored-26', 'short', 'on', 'on'],
  ] as const)('[CA-FLOW] [CA-CONNECTOR-PAIR] [CA-CONNECTOR-MODE] [CA-ACC-OUTPUT] [CA-ACC-FORM] 試験台 %s：Fabric 版は %s、1.20.1 は %s、1.7.2 は %s', (id, fabric, forge, modern) => {
    for (const [version, want] of [['fabric-1.18', fabric], ['1.20.1', forge], ['1.7', modern]] as const) {
      const rig = electricRigs(version).find((r) => r.id === `el-${id}`)!
      const values = new CaValues(version, rig.limited ? parseTomlSubset(LIMITED_CONFIG) : null, null)
      const r = evaluate(rig.fixture, 128, { values, mode: 'running' })
      expect(r.devices.filter((d) => d.kind === 'motor').map((d) => d.motorState), version).toContain(want)
    }
  })

  it('[CA-ACC-FORM] 組は、下の段の角から、入る数が一番多い幅で作る', () => {
    const box = (x: number, y: number, z: number): Vec3[] =>
      Array.from({ length: x * y * z }, (_, i) => [i % x, Math.floor(i / (x * z)), Math.floor(i / x) % z])
    const sizes = (p: readonly Vec3[]) => accumulatorGroups(p, 3, 5).map((g) => g.length)
    expect(sizes(box(1, 6, 1))).toEqual([5, 1])
    expect(sizes(box(4, 1, 4))).toEqual([9, 1, 1, 1, 1, 1, 1, 1])
    expect(sizes(box(2, 2, 2).filter((p) => p.join() !== '1,1,0'))).toEqual([4, 1, 1, 1])
  })

  it('リージョンが重なる位置は、先のリージョンのブロックだけを使う', () => {
    const alt = fx3955Alternator()
    const a = new BlockVolume({ name: 'a', size: [2, 1, 1], palette: [alt], cells: Int32Array.of(0, -1) })
    const b = new BlockVolume({ name: 'b', size: [2, 1, 1], offset: [1, 0, 0], palette: [alt], cells: Int32Array.of(0, 0) })
    const r = evaluatePower(new Blueprint('two', 'litematic', 3955, [a, b]), V17, 'saved', () => 64, new AssumptionLog())
    expect(r.devices.map((d) => d.pos)).toEqual([[0, 0, 0], [2, 0, 0]])
  })
})

function fx3955Alternator() {
  return blueprintFixture().place([0, 0, 0], 'createaddition:alternator', { facing: 'east' }).toBlueprint().get([0, 0, 0])!
}
