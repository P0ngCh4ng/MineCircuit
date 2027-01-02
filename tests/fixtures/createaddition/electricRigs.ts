// Crafts & Additions の電気の試験台（docs/create-verification.md「電気をゲームと比べる」。#237）。
// 電気モーターが、回り続けるか・回ったり止まったりするか・止まったままかを、ゲームと比べる。
// 電気の通り道の状態（接続の向き・出し入れ・電線・蓄電池）を、1つずつ変えて並べる。
import { DIRECTIONS, directionAxis, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 1.18.2（Fabric 版）と 1.20.1（1.3.3）と 1.21.1（1.7.2） */
export const ELECTRIC_VERSIONS = { 'fabric-1.18': 2975, '1.20.1': 3465, '1.7': 3955 } as const
export type ElectricVersion = keyof typeof ELECTRIC_VERSIONS

export interface ElectricRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
  /** 設定ファイルを変えて動かす組。接続の上限のように、初期値では届かない規則のため */
  readonly limited: boolean
}

/** limited の組で使う設定（createaddition-common.toml）。どちらの版の項目名も書く */
export const LIMITED_CONFIG = `[wires]
	small_connector_max_input = 100
	small_connector_max_output = 50
	connector_max_input = 100
	connector_max_output = 50
	large_connector_max_input = 200
	large_connector_max_output = 150
	small_light_connector_consumption = 20
[electric_motor]
	motor_min_consumption = 16
`

const MODES = ['none', 'pull', 'push', 'passive'] as const
type Mode = (typeof MODES)[number]
type Wire = { to: Vec3; type?: number; other?: number; id?: number }

const CA = (path: string): string => `createaddition:${path}`

/** 1つの試験台を組む。座標は 1 以上にする */
class Build {
  readonly fx: BlueprintFixture
  private readonly max: [number, number, number] = [1, 1, 1]

  constructor(readonly version: ElectricVersion) {
    this.fx = blueprintFixture({ dataVersion: ELECTRIC_VERSIONS[version] })
  }

  put(pos: Vec3, id: string, props: Record<string, string> = {}, be?: RawNbt): this {
    pos.forEach((v, k) => (this.max[k] = Math.max(this.max[k]!, v + 1)))
    this.fx.place(pos, id, props, be)
    this.fx.size([...this.max])
    return this
  }

  creative(pos: Vec3): this {
    return this.put(pos, CA('creative_energy'))
  }

  /** 電気モーターと、向いた先の軸。speed を省くと生データに書かない（初期値の 32） */
  motor(pos: Vec3, facing: Direction = 'east', speed: number | null = 32, powered = false, shaft = true): this {
    const be = nbt.compound({ id: nbt.string(CA('electric_motor')), ...(speed === null ? {} : { ScrollValue: nbt.int(speed) }) })
    this.put(pos, CA('electric_motor'), { facing, powered: String(powered) }, be)
    if (shaft) this.put(addVec3(pos, directionVector(facing)), 'create:shaft', { axis: directionAxis(facing), waterlogged: 'false' })
    return this
  }

  /** クリエイティブモーターで回す発電機。発電機の facing の側から回す */
  alternator(pos: Vec3, rpm: number, facing: Direction = 'west'): this {
    this.put(pos, CA('alternator'), { facing })
    const be = nbt.compound({ id: nbt.string('create:motor'), ScrollValue: nbt.int(rpm) })
    return this.put(addVec3(pos, directionVector(facing)), 'create:creative_motor', { facing: oppositeDirection(facing) }, be)
  }

  connector(pos: Vec3, facing: Direction, mode: Mode, wires: readonly Wire[] = [], path = 'connector'): this {
    const be = nbt.compound({
      id: nbt.string(CA(path)),
      nodes: nbt.list(
        'compound',
        wires.map((w, i) =>
          nbt.compound({
            id: nbt.int(w.id ?? i),
            other: nbt.int(w.other ?? 0),
            type: nbt.int(w.type ?? 0),
            x: nbt.int(w.to[0] - pos[0]),
            y: nbt.int(w.to[1] - pos[1]),
            z: nbt.int(w.to[2] - pos[2]),
          }),
        ),
      ),
    })
    const more: Record<string, string> = this.version !== 'fabric-1.18' ? { rotation: 'none', variant: 'default' } : {}
    const light: Record<string, string> = path === 'small_light_connector' ? { powered: 'false' } : {}
    return this.put(pos, CA(path), { facing, mode, ...more, ...light }, be)
  }

  accumulator(pos: Vec3, stored: number | null = 0, state = { top: 'true', bottom: 'true' }, height = 1, controller: Vec3 | null = null): this {
    const energy: Record<string, RawNbt> = stored === null ? {} : { EnergyContent: nbt.compound({ energy: nbt.int(stored) }) }
    // ゲームが保存する設計図と同じく、前の位置を書く。置いた位置と違うので、ゲームは組を作り直す
    const saved = (p: Vec3) => {
      const [x, y, z] = addVec3(p, [900, 60, 900])
      return this.version === '1.7' ? nbt.intArray([x, y, z]) : nbt.compound({ X: nbt.int(x), Y: nbt.int(y), Z: nbt.int(z) })
    }
    const own = controller
      ? { Controller: saved(controller) }
      : { EnergyCapacity: nbt.int(2_000_000 * height), Size: nbt.int(1), Height: nbt.int(height), ...energy }
    return this.put(pos, CA('modular_accumulator'), state, nbt.compound(new Map<string, NbtTag>(Object.entries({ id: nbt.string(CA('modular_accumulator')), LastKnownPos: saved(pos), ...own }))))
  }

  /** 出どころの上の接続と、モーターの上の接続を電線でつなぐ */
  link(from: Vec3, to: Vec3, modes: readonly [Mode, Mode] = ['pull', 'push'], type = 0): this {
    const [a, b] = [addVec3(from, [0, 1, 0]), addVec3(to, [0, 1, 0])]
    return this.connector(a, 'down', modes[0], [{ to: b, type }]).connector(b, 'down', modes[1], [{ to: a, type }])
  }
}

/** 出どころと、離れたモーターの位置 */
const SOURCE: Vec3 = [2, 2, 2]
const SINK: Vec3 = [6, 2, 2]

export function electricRigs(version: ElectricVersion): ElectricRig[] {
  const rigs: ElectricRig[] = []
  const add = (id: string, rules: readonly string[], make: (b: Build) => Build, limited = false): void => {
    rigs.push({ id: `el-${id}`, rules, fixture: make(new Build(version)).fx, limited })
  }
  const modern = version !== 'fabric-1.18'

  // モーターの向き・回転数・信号
  for (const facing of DIRECTIONS) {
    const back = oppositeDirection(facing)
    for (const speed of [-256, -64, -1, 0, 1, 16, 256, null]) {
      add(`motor-${facing}-${speed ?? 'none'}`, ['CA-MOTOR-SPEED', 'CA-MOTOR-ACTIVE'], (b) =>
        b.motor([3, 3, 3], facing, speed).creative(addVec3([3, 3, 3], directionVector(back))))
    }
    // 信号は、電源の反対側ではなく横から入れる
    const side: Direction = directionAxis(facing) === 'y' ? 'north' : 'down'
    add(`motor-${facing}-powered`, ['CA-MOTOR-ACTIVE'], (b) =>
      b.motor([3, 3, 3], facing, 32, true)
        .creative(addVec3([3, 3, 3], directionVector(back)))
        .put(addVec3([3, 3, 3], directionVector(side)), 'minecraft:redstone_block'))
  }

  // 隣へ出す。出どころの6面と、受け取る側の6面
  for (const dir of DIRECTIONS) {
    const next = addVec3([4, 4, 4], directionVector(dir))
    for (const facing of DIRECTIONS) {
      // 口の側に電源があると、軸は置けない。モーター自身の回転数で比べる
      add(`adjacent-creative-${dir}-${facing}`, ['CA-ADJ-OUTPUT', 'CA-CREATIVE'], (b) => b.creative([4, 4, 4]).motor(next, facing, 16, false, facing !== oppositeDirection(dir)))
      if (dir === facing) continue
      // 発電機の facing の側はクリエイティブモーターがある。モーターの軸は発電機に向けない（回転がつながるので）
      const away = dir === 'up' || dir === 'down' ? (directionAxis(facing) === 'y' ? 'east' : oppositeDirection(facing)) : dir
      add(`adjacent-alternator-${dir}-${facing}`, ['CA-ADJ-OUTPUT'], (b) => b.alternator([4, 4, 4], 64, facing).motor(next, away, 16))
    }
    // 蓄電池は6面から受け取るか。受け取れば、接続を通して離れたモーターが回る
    const battery: Vec3 = [4, 4, 4]
    const wireSide: Direction = dir === 'up' ? 'east' : 'up'
    const c1 = addVec3(battery, directionVector(wireSide))
    add(`accumulator-from-${dir}`, ['CA-ADJ-OUTPUT', 'CA-CREATIVE'], (b) =>
      b.accumulator(battery).creative(next)
        .connector(c1, oppositeDirection(wireSide), 'pull', [{ to: [8, 5, 4] }])
        .motor([8, 4, 4], 'east').connector([8, 5, 4], 'down', 'push', [{ to: c1 }]))
    // 蓄電池が自分から出す面。上は top、下は bottom が true のときだけ
    for (const [top, bottom] of [['true', 'true'], ['true', 'false'], ['false', 'true']] as const) {
      const away: Direction = directionAxis(dir) === 'y' ? 'east' : dir
      add(`accumulator-beside-${dir}-${top}-${bottom}`, ['CA-ACC-OUTPUT'], (b) => b.accumulator(battery, 1_000_000, { top, bottom }).motor(next, away))
    }
  }
  for (const mode of MODES) {
    add(`adjacent-connector-${mode}`, ['CA-ADJ-OUTPUT', 'CA-CONNECTOR-MODE'], (b) => b.alternator(SOURCE, 64).motor(SINK).link(SOURCE, SINK, [mode, 'push']))
  }
  // 電源どうしの間に何もない、電源のないモーター
  add('motor-alone', ['CA-MOTOR-ACTIVE'], (b) => b.motor([2, 2, 2]))

  // 接続の向き：付いているブロックだけとやりとりする
  for (const facing of DIRECTIONS) {
    const at = (p: Vec3): Vec3 => addVec3(p, directionVector(oppositeDirection(facing)))
    const [a, c] = [at([4, 4, 4]), at([9, 4, 4])]
    add(`side-source-${facing}`, ['CA-CONNECTOR-SIDE'], (b) =>
      b.creative([4, 4, 4]).connector(a, facing, 'pull', [{ to: [9, 5, 4] }]).motor([9, 4, 4]).connector([9, 5, 4], 'down', 'push', [{ to: a }]))
    if (facing !== 'west') {
      add(`side-sink-${facing}`, ['CA-CONNECTOR-SIDE'], (b) =>
        b.creative([4, 4, 4]).connector([4, 5, 4], 'down', 'pull', [{ to: c }]).motor([9, 4, 4]).connector(c, facing, 'push', [{ to: [4, 5, 4] }]))
    }
    if (facing === 'down') continue
    // 発電機・蓄電池の上で、ほかを向いている接続。版によっては、付いていない面からも受け取る
    for (const mode of MODES) {
      for (const kind of ['alternator', 'accumulator'] as const) {
        add(`beside-${kind}-${mode}-${facing}`, ['CA-CONNECTOR-SIDE', 'CA-ADJ-OUTPUT', 'CA-ACC-OUTPUT'], (b) => {
          if (kind === 'alternator') b.alternator([4, 4, 4], 64)
          else b.accumulator([4, 4, 4], 1_000_000)
          b.connector([4, 5, 4], facing, mode, [{ to: [9, 5, 4] }]).motor([9, 4, 4]).connector([9, 5, 4], 'down', 'push', [{ to: [4, 5, 4] }])
          return b.put(addVec3([4, 5, 4], directionVector(facing)), 'minecraft:stone')
        })
      }
    }
    // 上に置いた接続が、ほかを向いている。落ちないように、向いた先に石を置く
    for (const wrong of ['source', 'sink'] as const) {
      const [fa, fc]: [Direction, Direction] = wrong === 'source' ? [facing, 'down'] : ['down', facing]
      add(`side-${wrong}-wrong-${facing}`, ['CA-CONNECTOR-SIDE'], (b) => {
        b.creative([4, 4, 4]).connector([4, 5, 4], fa, 'pull', [{ to: [9, 5, 4] }]).motor([9, 4, 4]).connector([9, 5, 4], fc, 'push', [{ to: [4, 5, 4] }])
        return b.put(addVec3(wrong === 'source' ? [4, 5, 4] : [9, 5, 4], directionVector(facing)), 'minecraft:stone')
      })
    }
  }

  // 接続の出し入れの組み合わせ。電源・蓄えのある蓄電池・発電機から
  for (const from of MODES) {
    for (const to of MODES) {
      add(`mode-creative-${from}-${to}`, ['CA-CONNECTOR-MODE', 'CA-CREATIVE'], (b) => b.creative(SOURCE).motor(SINK).link(SOURCE, SINK, [from, to]))
      add(`mode-stored-${from}-${to}`, ['CA-CONNECTOR-MODE', 'CA-STORED'], (b) => b.accumulator(SOURCE, 1_000_000).motor(SINK).link(SOURCE, SINK, [from, to]))
      // 向かい合わせに付いた接続どうし。左の網に電源、右の網にモーター
      add(`facing-${from}-${to}`, ['CA-CONNECTOR-SIDE', 'CA-CONNECTOR-MODE'], (b) =>
        b.creative([2, 2, 2]).connector([2, 3, 2], 'down', 'pull', [{ to: [4, 3, 2] }])
          .connector([4, 3, 2], 'east', from, [{ to: [2, 3, 2] }])
          .connector([5, 3, 2], 'west', to, [{ to: [7, 3, 2] }])
          .motor([7, 2, 2]).connector([7, 3, 2], 'down', 'push', [{ to: [5, 3, 2] }]))
    }
  }

  // 片方の接続だけが、もう片方の接続に向いている
  for (const left of MODES) {
    for (const right of MODES) {
      for (const sourceLeft of [true, false]) {
        add(`one-way-${left}-${right}-${sourceLeft ? 'left' : 'right'}`, ['CA-CONNECTOR-SIDE', 'CA-CONNECTOR-MODE'], (b) => {
          const [near, far]: [Vec3, Vec3] = [[4, 3, 2], [5, 3, 2]]
          const [l, r]: [Vec3, Vec3] = [[1, 3, 2], [8, 3, 2]]
          b.connector(near, 'east', left, [{ to: l }]).put([5, 2, 2], 'minecraft:stone').connector(far, 'down', right, [{ to: r }])
          const [s, m, sc, mc] = sourceLeft ? [l, r, near, far] : [r, l, far, near]
          return b.creative(addVec3(s, [0, -1, 0])).connector(s, 'down', 'pull', [{ to: sc }])
            .motor(addVec3(m, [0, -1, 0]), 'south').connector(m, 'down', 'push', [{ to: mc }])
        })
      }
    }
  }

  // 引き出す接続と、相手の網の大きさ。間に接続を1つ足すと、網の接続が 3 つになる
  for (const [hops, speed] of [[2, 4], [2, 9], [2, 10], [2, 13], [2, 14], [3, 14], [3, 15], [3, 18], [3, 19]] as const) {
    add(`one-way-draw-${hops}-${speed}`, ['CA-CONNECTOR-SIDE'], (b) => {
      const [far, relay, s]: Vec3[] = [[5, 3, 2], [7, 3, 2], [10, 3, 2]] as const
      const path = hops === 2 ? [far!, s!] : [far!, relay!, s!]
      if (hops === 3) b.put([7, 2, 2], 'minecraft:stone').connector(relay!, 'down', 'none', [{ to: far!, id: 0 }, { to: s!, id: 1 }])
      b.put([5, 2, 2], 'minecraft:stone').connector(far!, 'down', 'push', [{ to: path[1]! }])
      b.creative([10, 2, 2]).connector(s!, 'down', 'pull', [{ to: path.at(-2)!, other: hops === 3 ? 1 : 0 }])
      return b.connector([4, 3, 2], 'east', 'pull', [{ to: [1, 3, 2] }]).motor([1, 2, 2], 'south', speed).connector([1, 3, 2], 'down', 'push', [{ to: [4, 3, 2] }])
    })
  }

  // 電線
  const wired = (id: string, make: (b: Build) => Build, rules = ['CA-WIRE-NODES']): void => add(`wire-${id}`, rules, (b) => make(b.creative(SOURCE).motor(SINK)))
  const [A, C]: [Vec3, Vec3] = [addVec3(SOURCE, [0, 1, 0]), addVec3(SINK, [0, 1, 0])]
  wired('none', (b) => b.connector(A, 'down', 'pull').connector(C, 'down', 'push'))
  for (const type of [0, 1, 2, 3]) wired(`type-${type}`, (b) => b.link(SOURCE, SINK, ['pull', 'push'], type))
  wired('only-source', (b) => b.connector(A, 'down', 'pull', [{ to: C }]).connector(C, 'down', 'push'))
  wired('only-sink', (b) => b.connector(A, 'down', 'pull').connector(C, 'down', 'push', [{ to: A }]))
  wired('to-air', (b) => b.connector(A, 'down', 'pull', [{ to: [4, 3, 2] }]).connector(C, 'down', 'push', [{ to: [4, 3, 2] }]))
  wired('other-index', (b) => b.connector(A, 'down', 'pull', [{ to: C, other: 1 }]).connector(C, 'down', 'push', [{ to: A, other: 2 }]))
  wired('last-id', (b) => b.connector(A, 'down', 'pull', [{ to: C, id: 3, other: 2 }]).connector(C, 'down', 'push', [{ to: A, id: 2, other: 3 }]))
  for (const mode of MODES) {
    // 途中の接続は石に付いている。出し入れの設定によらず、電気を通すか
    wired(`relay-${mode}`, (b) =>
      b.put([4, 2, 5], 'minecraft:stone')
        .connector(A, 'down', 'pull', [{ to: [4, 3, 5] }])
        .connector([4, 3, 5], 'down', mode, [{ to: A }, { to: C }])
        .connector(C, 'down', 'push', [{ to: [4, 3, 5], other: 1 }]))
  }
  wired('relay-three', (b) => {
    const hops: Vec3[] = [A, [2, 3, 5], [4, 3, 5], [6, 3, 5], C]
    hops.forEach((p, i) => {
      const wires = [hops[i - 1], hops[i + 1]].flatMap((to, k) => (to ? [{ to, id: k, other: 1 - k }] : []))
      if (i > 0 && i < 4) b.put(addVec3(p, [0, -1, 0]), 'minecraft:stone')
      b.connector(p, 'down', i === 0 ? 'pull' : i === 4 ? 'push' : 'none', wires)
    })
    return b
  })
  wired('fan-out', (b) =>
    b.connector(A, 'down', 'pull', [{ to: C }, { to: [6, 3, 5] }, { to: [6, 3, 8] }])
      .connector(C, 'down', 'push', [{ to: A }])
      .motor([6, 2, 5]).connector([6, 3, 5], 'down', 'push', [{ to: A, other: 1 }])
      .motor([6, 2, 8]).connector([6, 3, 8], 'down', 'push', [{ to: A, other: 2 }]))

  // 電線の長さ。設計図に入っている電線を、ゲームが使うか
  const lengths: [string, Vec3][] = [11, 12, 13, 15, 16, 17].map((n) => [String(n), [n, 0, 0]])
  lengths.push(['8-8-3', [8, 3, 8]], ['8-8-4', [8, 4, 8]], ['8-8-5', [8, 5, 8]])
  for (const [name, d] of lengths) {
    add(`length-${name}`, ['CA-WIRE-LENGTH'], (b) => b.creative(SOURCE).motor(addVec3(SOURCE, d)).link(SOURCE, addVec3(SOURCE, d)))
  }
  if (modern) {
    const paths = ['connector', 'large_connector', 'small_light_connector'] as const
    for (const p of paths) {
      for (const q of paths) {
        for (const type of [0, 1, 2, 3]) {
          for (const n of type === 1 ? [4, 16, 17, 32, 33] : [4]) {
            const to: Vec3 = [2 + n, 3, 2]
            add(`kind-${p}-${q}-${type}-${n}`, ['CA-WIRE-LARGE', 'CA-WIRE-LENGTH'], (b) =>
              b.creative(SOURCE).connector(A, 'down', 'pull', [{ to, type }], p).motor([2 + n, 2, 2]).connector(to, 'down', 'push', [{ to: A, type }], q))
          }
        }
      }
    }
    for (const mode of MODES) {
      for (const p of ['large_connector', 'small_light_connector'] as const) {
        add(`mode-${p}-${mode}`, ['CA-CONNECTOR-MODE'], (b) =>
          b.creative(SOURCE).connector(A, 'down', 'pull', [{ to: C, type: 1 }], p).motor(SINK).connector(C, 'down', mode, [{ to: A, type: 1 }], p))
      }
    }
  }

  // 蓄電池：蓄えだけ・電源から通す・向きが逆
  for (const stored of [null, 0, 1_000_000]) {
    add(`stored-${stored ?? 'none'}`, ['CA-STORED'], (b) => b.accumulator(SOURCE, stored).motor(SINK).link(SOURCE, SINK))
  }
  const through = (id: string, near: Mode, far: Mode, sourceLeft: boolean): void => {
    // 左の網 —— 蓄電池 —— 右の網。左右にモーターを1つずつ置き、電源は片方だけに置く
    add(`through-${id}`, ['CA-CONNECTOR-MODE', 'CA-STORED'], (b) => {
      const source: Vec3 = sourceLeft ? [2, 2, 5] : [12, 2, 5]
      const [l, r]: [Vec3, Vec3] = [[2, 3, 2], [12, 3, 2]]
      const s = addVec3(source, [0, 1, 0])
      return b.motor([2, 2, 2], 'west').connector(l, 'down', 'push', [{ to: [6, 3, 2] }, ...(sourceLeft ? [{ to: s }] : [])])
        .connector([6, 3, 2], 'east', near, [{ to: l }])
        .accumulator([7, 3, 2])
        .connector([8, 3, 2], 'west', far, [{ to: r }])
        .motor([12, 2, 2]).connector(r, 'down', 'push', [{ to: [8, 3, 2] }, ...(sourceLeft ? [] : [{ to: s }])])
        .creative(source).connector(s, 'down', 'pull', [{ to: sourceLeft ? l : r, other: 1 }])
    })
  }
  through('in-out-left', 'push', 'pull', true)
  through('in-out-right', 'push', 'pull', false)
  through('in-in-left', 'push', 'push', true)
  through('out-out-left', 'pull', 'pull', true)
  through('out-in-left', 'pull', 'push', true)
  // 並べた蓄電池が1つの組になるか。電源を付けた蓄電池と、接続を付けた蓄電池が別の組なら、モーターは回らない。
  // 上下の隣へは自分から出す（CA-ACC-OUTPUT）ので、横に離れたものどうしで見る。電源は外側、接続は上に付ける
  const stack = (id: string, size: Vec3, skip: readonly string[] = [], tap: Vec3 = [size[0] - 1, size[1] - 1, size[2] - 1], feed: Vec3 = [-1, 0, 0]): void =>
    add(`stack-${id}`, ['CA-ACC-FORM'], (b) => {
      const o: Vec3 = [2, 1, 1]
      for (let y = 0; y < size[1]; y++) {
        for (let z = 0; z < size[2]; z++) {
          for (let x = 0; x < size[0]; x++) {
            if (skip.includes([x, y, z].join())) continue
            b.accumulator(addVec3(o, [x, y, z]), 0, { top: String(y === size[1] - 1), bottom: String(y === 0) })
          }
        }
      }
      const c = addVec3(o, addVec3(tap, [0, 1, 0]))
      const to: Vec3 = [c[0] + 4, c[1], c[2]]
      return b.creative(addVec3(o, feed)).connector(c, 'down', 'pull', [{ to }]).motor(addVec3(to, [0, -1, 0])).connector(to, 'down', 'push', [{ to: c }])
    })
  stack('1x2', [1, 2, 1])
  stack('1x5', [1, 5, 1])
  stack('1x6', [1, 6, 1])
  stack('2x1x1', [2, 1, 1])
  stack('1x1x2', [1, 1, 2])
  stack('2x1x2', [2, 1, 2])
  stack('2x3x2', [2, 3, 2])
  stack('3x1x3', [3, 1, 3])
  stack('3x2x3', [3, 2, 3])
  stack('4x1x4', [4, 1, 4])
  stack('3x1x2', [3, 1, 2])
  stack('2x1x2-missing', [2, 1, 2], ['1,0,0'])
  stack('2x2x2-missing', [2, 2, 2], ['1,1,0'], [0, 1, 0])
  // 組の中の蓄えは、組み直しても残るか。ゲームが保存する形（上の段は Controller だけを持つ）で書く
  add('stack-saved', ['CA-ACC-FORM', 'CA-STORED'], (b) =>
    b.accumulator([2, 2, 2], 3_000_000, { top: 'false', bottom: 'true' }, 2).accumulator([2, 3, 2], null, { top: 'true', bottom: 'false' }, 1, [2, 2, 2])
      .connector([2, 4, 2], 'down', 'pull', [{ to: [6, 4, 2] }]).motor([6, 3, 2]).connector([6, 4, 2], 'down', 'push', [{ to: [2, 4, 2] }]))

  // 作る量と使う量の境目。32 RPM の発電機は 45 FE/t、モーターは 24 RPM で 45、25 RPM で 46 FE/t
  for (const speed of [1, 4, 23, 24, 25, 26, 48, 256]) {
    add(`amount-wire-${speed}`, ['CA-MOTOR-USE', 'CA-NET-SHORTAGE'], (b) => b.alternator(SOURCE, 32).motor(SINK, 'east', speed).link(SOURCE, SINK))
    add(`amount-adjacent-${speed}`, ['CA-MOTOR-USE', 'CA-ADJ-OUTPUT'], (b) => b.alternator(SOURCE, 32).motor([3, 2, 2], 'east', speed))
  }
  for (const [x, y] of [[12, 12], [12, 13], [4, 19], [4, 20], [4, 21]] as const) {
    add(`amount-two-${x}-${y}`, ['CA-MOTOR-USE', 'CA-ADJ-OUTPUT'], (b) => b.alternator(SOURCE, 32).motor([3, 2, 2], 'east', x).motor([2, 3, 2], 'up', y))
  }
  // 発電機2つを1つの網にまとめる
  for (const speed of [48, 49]) {
    add(`amount-sum-${speed}`, ['CA-NET-SUPPLY'], (b) =>
      b.alternator(SOURCE, 32).alternator([2, 2, 5], 32)
        .connector(A, 'down', 'pull', [{ to: C }]).connector([2, 3, 5], 'down', 'pull', [{ to: C, other: 1 }])
        .motor(SINK, 'east', speed).connector(C, 'down', 'push', [{ to: A }, { to: [2, 3, 5] }]))
  }
  if (modern) {
    // 明かり付きの接続は、つながっているだけで 1 FE/t を使う。6 RPM で 8 FE/t、7 RPM で 9 FE/t を作り、モーターは 8 FE/t を使う
    for (const [rpm, lights] of [[6, 0], [6, 1], [7, 1], [7, 2], [8, 2], [8, 3], [8, 4]] as const) {
      add(`light-${rpm}-${lights}`, ['CA-LIGHT-USE'], (b) => {
        const at = Array.from({ length: lights }, (_, i): Vec3 => [4, 3, 5 + i * 2])
        const hops = [C, ...at]
        b.alternator(SOURCE, rpm).motor(SINK, 'east', 4).connector(A, 'down', 'pull', [{ to: C }])
        b.connector(C, 'down', 'push', [{ to: A }, ...(at[0] ? [{ to: at[0] }] : [])])
        at.forEach((p, i) => {
          const next = hops[i + 2]
          b.put(addVec3(p, [0, -1, 0]), 'minecraft:stone')
          b.connector(p, 'down', 'none', [{ to: hops[i]!, other: 1 }, ...(next ? [{ to: next }] : [])], 'small_light_connector')
        })
        return b
      })
    }
  }

  // ここから、接続の上限を小さくした設定（LIMITED_CONFIG）で動かす
  const limit = (id: string, make: (b: Build) => Build): void => add(`limit-${id}`, ['CA-CONNECTOR-LIMIT'], make, true)
  // 出力の上限 50：26 RPM は 48、27 RPM は 50、28 RPM は 52 FE/t
  for (const speed of [8, 26, 27, 28, 64]) {
    limit(`out-${speed}`, (b) => b.creative(SOURCE).motor(SINK, 'east', speed).link(SOURCE, SINK))
    limit(`out-alternator-${speed}`, (b) => b.alternator(SOURCE, 128).motor(SINK, 'east', speed).link(SOURCE, SINK))
    // 接続を2つ付ければ、2倍まで通る
    limit(`out-double-${speed}`, (b) =>
      b.creative(SOURCE).connector(A, 'down', 'pull', [{ to: C }, { to: [6, 1, 2] }]).motor(SINK, 'east', speed * 2)
        .connector(C, 'down', 'push', [{ to: A }]).connector([6, 1, 2], 'up', 'push', [{ to: A, other: 1 }]))
  }
  // 入力の上限 100：モーター3つで合わせて 90・105・120 FE/t。電源・発電機・蓄電池から
  for (const speed of [16, 17, 18, 19, 21, 26]) {
    for (const kind of ['creative', 'alternator', 'stored'] as const) {
      limit(`in-${kind}-${speed}`, (b) => {
        if (kind === 'creative') b.creative(SOURCE)
        else if (kind === 'alternator') b.alternator(SOURCE, 128)
        else b.accumulator(SOURCE, 1_000_000)
        const sinks: Vec3[] = [SINK, [6, 2, 5], [6, 2, 8]]
        b.connector(A, 'down', 'pull', sinks.map((s) => ({ to: addVec3(s, [0, 1, 0]) })))
        sinks.forEach((s, i) => b.motor(s, 'east', speed).connector(addVec3(s, [0, 1, 0]), 'down', 'push', [{ to: A, other: i }]))
        return b
      })
    }
  }
  if (modern) {
    for (const speed of [78, 80, 82]) {
      limit(`large-out-${speed}`, (b) =>
        b.creative(SOURCE).connector(A, 'down', 'pull', [{ to: C, type: 1 }], 'large_connector').motor(SINK, 'east', speed).connector(C, 'down', 'push', [{ to: A, type: 1 }], 'large_connector'))
    }
  }
  return rigs
}
