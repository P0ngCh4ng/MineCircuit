// Create: Connected の回るブロックの試験台（docs/create-connected.md「ゲームとの比べ方」）。Forge 1.20.1 のサーバーで比べる。
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { directionAxis, DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { go, STORAGE_RIGS } from './ccStorageRigs'
import { DATA_VERSION_1_20_1, motor, W } from '../create/rigHelpers'

export interface ConnectedRig {
  readonly id: string
  readonly title: string
  readonly rules: readonly string[]
  readonly build: () => BlueprintFixture
  /** 物の入口 */
  readonly ports?: readonly VirtualPort[]
  /** 入口をいっぱいにして流し続け、1 分あたりの数を比べる */
  readonly flow?: true
  /** ゲームに置いたあとの操作 */
  readonly actions?: readonly { readonly pos: Vec3; readonly block: string; readonly wait: number }[]
}

type Axis = 'x' | 'y' | 'z'
type Props = Record<string, string>
const AXES: readonly Axis[] = ['x', 'y', 'z']
const C: Vec3 = [4, 4, 4]
const positive = (d: Direction): boolean => d === 'east' || d === 'up' || d === 'south'
const room = (size: Vec3 = [9, 9, 9]): BlueprintFixture => blueprintFixture({ size, dataVersion: DATA_VERSION_1_20_1 })
const ID = (id: string): string => `create_connected:${id}`
function put(fx: BlueprintFixture, pos: Vec3, id: string, props: Props, data: Record<string, NbtTag> = {}): BlueprintFixture {
  // 中身がなければ生データを付けない。ゲームは Mod の初期値を使う
  return fx.place(pos, ID(id), props, Object.keys(data).length > 0 ? nbt.compound({ id: nbt.string(ID(id)), ...data }) : undefined)
}
const scrollOf = (n: number | undefined): Record<string, NbtTag> => (n === undefined ? {} : { ScrollValue: nbt.int(n) })
/** pos の from の側から、ゲームの中の符号で rpm に回すモーター */
function drive(fx: BlueprintFixture, pos: Vec3, from: Direction, rpm: number, far = 1): BlueprintFixture {
  const facing = oppositeDirection(from)
  return fx.place(go(pos, from, far), 'create:creative_motor', { facing }, motor(positive(facing) ? rpm : -rpm))
}
const shaft = (fx: BlueprintFixture, pos: Vec3, d: Direction, n = 1): BlueprintFixture => fx.place(go(pos, d, n), 'create:shaft', { axis: directionAxis(d), ...W })
const signal = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'minecraft:redstone_block')
/** 軸 axis に沿わない向き（信号を入れる側に使う） */
const beside = (axis: Axis): Direction => (axis === 'y' ? 'north' : 'down')
const along = (axis: Axis): Direction[] => DIRECTIONS.filter((d) => directionAxis(d) === axis)
const around = (axis: Axis): Direction[] => DIRECTIONS.filter((d) => directionAxis(d) !== axis)

function one(id: string, title: string, rules: readonly string[], fill: (fx: BlueprintFixture) => void, size?: Vec3): ConnectedRig {
  return { id, title, rules, build: () => { const fx = room(size); fill(fx); return fx } }
}

/** 中心のブロックを from から回し、ほかの全部の面にシャフトを付ける */
function spun(id: string, rules: readonly string[], block: string, props: Props, from: Direction, rpm: number, options: { readonly data?: Record<string, NbtTag>; readonly powered?: boolean } = {}): ConnectedRig {
  return one(id, `${block}：${id}`, rules, (fx) => {
    put(fx, C, block, props, options.data)
    drive(fx, C, from, rpm)
    const lever = options.powered ? beside(directionAxis(from)) : null
    for (const d of DIRECTIONS) if (d !== from && d !== lever) shaft(fx, C, d)
    if (lever) signal(fx, go(C, lever))
  })
}

const FLIPS = Array.from({ length: 16 }, (_, n) => n)
const flips = (n: number): Props => Object.fromEntries([1, 2, 3, 4].map((f) => [`face_${f}_flipped`, String((n >> (f - 1)) % 2 === 1)]))

const gearboxes: ConnectedRig[] = AXES.flatMap((axis) => [
  ...around(axis).map((d) => spun(`parallel-${axis}-${d}`, ['AD-CN-PARALLEL'], 'parallel_gearbox', { axis }, d, 16)),
  ...DIRECTIONS.map((d) => spun(`sixway-${axis}-${d}`, ['AD-CN-SIXWAY'], 'six_way_gearbox', { axis }, d, 16)),
  ...FLIPS.map((n) => spun(`brass-${axis}-${n}`, ['AD-CN-BRASS'], 'brass_gearbox', { axis, ...flips(n) }, around(axis)[(n + (n >> 2)) % 4]!, 16)),
])

const switches: ConnectedRig[] = AXES.flatMap((axis) =>
  along(axis).flatMap((from) =>
    (['inverted_gearshift', 'inverted_clutch'] as const).flatMap((block) =>
      [false, true].map((powered) => spun(`${block}-${from}-${powered ? 'on' : 'off'}`, ['AD-CN-INVERTED'], block, { axis, powered: String(powered) }, from, 16, { powered })),
    ),
  ),
)

const oneWay = (block: 'centrifugal_clutch' | 'freewheel_clutch', facing: Direction, from: Direction, rpm: number, scroll: number | undefined, uncoupled = 'true'): ConnectedRig =>
  spun(
    `${block === 'centrifugal_clutch' ? 'centrifugal' : 'freewheel'}-${facing}-${from === facing ? 'front' : 'back'}-${rpm}-${scroll ?? 'default'}${uncoupled === 'true' ? '' : '-coupled'}`,
    [block === 'centrifugal_clutch' ? 'AD-CN-CENTRIFUGAL' : 'AD-CN-FREEWHEEL'],
    block, { facing, uncoupled }, from, rpm, { data: scrollOf(scroll) },
  )

const clutches: ConnectedRig[] = [
  ...DIRECTIONS.flatMap((facing) => {
    const back = oppositeDirection(facing)
    return [
      oneWay('centrifugal_clutch', facing, back, 63, 64),
      oneWay('centrifugal_clutch', facing, back, -64, 64),
      oneWay('centrifugal_clutch', facing, facing, 16, 64),
      oneWay('freewheel_clutch', facing, back, 16, 0),
      oneWay('freewheel_clutch', facing, back, -16, 0),
      oneWay('freewheel_clutch', facing, back, 16, 1),
      oneWay('freewheel_clutch', facing, back, -16, 1),
      oneWay('freewheel_clutch', facing, facing, 16, 0),
    ]
  }),
  ...[undefined, 32, -32, 0, 256].flatMap((scroll) => [16, 32, 33, 128].map((rpm) => oneWay('centrifugal_clutch', 'east', 'west', rpm, scroll))),
  // 生データはあるが、目盛りの項目がない
  spun('centrifugal-no-scroll', ['AD-CN-SCROLL', 'AD-CN-CENTRIFUGAL'], 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, 'west', 16, { data: { Speed: nbt.float(0) } }),
  oneWay('centrifugal_clutch', 'east', 'west', 16, 64, 'false'),
  oneWay('centrifugal_clutch', 'east', 'west', 128, 64, 'false'),
  oneWay('centrifugal_clutch', 'east', 'east', 128, 64),
  oneWay('freewheel_clutch', 'east', 'west', 16, undefined),
  oneWay('freewheel_clutch', 'east', 'west', 16, 0, 'false'),
  oneWay('freewheel_clutch', 'east', 'east', -16, 0),
  // 切る面の側も、別のモーターで回っている
  ...([['centrifugal_clutch', 16], ['centrifugal_clutch', 128], ['freewheel_clutch', 16]] as const).map(([block, rpm]) =>
    one(`${block}-both-${rpm}`, `${block} の両側を回す`, [block === 'centrifugal_clutch' ? 'AD-CN-CENTRIFUGAL' : 'AD-CN-FREEWHEEL'], (fx) => {
      put(fx, C, block, { facing: 'east', uncoupled: 'true' }, scrollOf(block === 'centrifugal_clutch' ? 64 : 0))
      drive(fx, C, 'west', rpm)
      drive(shaft(fx, C, 'east'), C, 'east', rpm, 2)
    }),
  ),
  // 2 つのクラッチを続ける。1 つめがつながってから、2 つめがつながる
  one('centrifugal-chain', '遠心クラッチを 2 つ続ける', ['AD-CN-CENTRIFUGAL'], (fx) => {
    drive(fx, [1, 4, 4], 'west', 64)
    put(fx, [1, 4, 4], 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, scrollOf(64))
    put(shaft(fx, [1, 4, 4], 'east'), [3, 4, 4], 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, scrollOf(32))
    put(shaft(fx, [3, 4, 4], 'east'), [5, 4, 4], 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, scrollOf(65))
    shaft(fx, [5, 4, 4], 'east')
  }),
]

/** 信号を受けたブレーキ 2 つ。モーター 1 つでは回せない（32,768 対 16,384 SU/RPM） */
function heavy(fx: BlueprintFixture, pos: Vec3, d: Direction, n = 2): BlueprintFixture {
  const side = beside(directionAxis(d))
  for (let i = 0; i < n; i++) signal(put(fx, go(pos, d, i), 'brake', { axis: directionAxis(d), powered: 'true' }), go(go(pos, d, i), side))
  return fx
}

const LONG: Vec3 = [14, 9, 9]
const START: Vec3 = [2, 4, 4]
const overloads: ConnectedRig[] = [
  ...AXES.flatMap((axis) =>
    [0, 1].map((powered) => one(`brake-${axis}-${powered}`, `ブレーキ ${axis} ${powered}`, ['AD-CN-BRAKE'], (fx) => {
      const [from, to] = along(axis) as [Direction, Direction]
      put(fx, C, 'brake', { axis, powered: String(powered === 1) })
      if (powered) signal(fx, go(C, beside(axis)))
      shaft(drive(fx, C, from, 32), C, to)
    })),
  ),
  one('brake-two', 'ブレーキ 2 つで止まる', ['AD-CN-BRAKE'], (fx) => void heavy(drive(fx, START, 'west', 32), START, 'east'), LONG),
  ...([[undefined, 'coupled', false], [1, 'coupled', false], [40, 'coupled', false], [1, 'coupled', true], [1, 'uncoupled', false], [1, 'uncoupled', true], [5, 'uncoupling', false]] as const).map(([delay, state, powered]) =>
    one(`overstress-${delay ?? 'default'}-${state}-${powered ? 'on' : 'off'}`, `過負荷クラッチ：${state} ${powered}`, ['AD-CN-OVERSTRESS'], (fx) => {
      drive(fx, START, 'west', 32)
      put(fx, START, 'overstress_clutch', { axis: 'x', state, powered: String(powered) }, scrollOf(delay))
      if (powered) signal(fx, go(START, 'down'))
      heavy(shaft(shaft(fx, START, 'east'), START, 'east', 2), go(START, 'east', 3), 'east')
    }, LONG),
  ),
  ...AXES.flatMap((axis) => along(axis).map((from) =>
    one(`overstress-fine-${from}`, `過負荷でないクラッチ：${from}`, ['AD-CN-OVERSTRESS'], (fx) => {
      put(fx, C, 'overstress_clutch', { axis, state: 'coupled', powered: 'false' }, scrollOf(1))
      shaft(drive(fx, C, from, 32), C, oppositeDirection(from))
    }),
  )),
  ...([[40, 5], [5, 40]] as const).map(([a, b]) => one(`overstress-two-${a}-${b}`, `過負荷クラッチ 2 つ：${a} と ${b}`, ['AD-CN-OVERSTRESS'], (fx) => {
    drive(fx, START, 'west', 32)
    put(fx, START, 'overstress_clutch', { axis: 'x', state: 'coupled', powered: 'false' }, scrollOf(a))
    put(shaft(fx, START, 'east'), go(START, 'east', 2), 'overstress_clutch', { axis: 'x', state: 'coupled', powered: 'false' }, scrollOf(b))
    heavy(shaft(shaft(fx, START, 'east', 3), START, 'east', 4), go(START, 'east', 5), 'east')
  }, LONG)),
  one('shear-break', 'シアピンが壊れる', ['AD-CN-SHEAR'], (fx) => {
    put(drive(fx, START, 'west', 32), START, 'shear_pin', { axis: 'x', ...W })
    heavy(shaft(shaft(fx, START, 'east'), START, 'east', 2), go(START, 'east', 3), 'east')
  }, LONG),
  one('shear-slow-clutch', 'シアピンと、遅い過負荷クラッチ', ['AD-CN-SHEAR', 'AD-CN-OVERSTRESS'], (fx) => {
    put(drive(fx, START, 'west', 32), START, 'overstress_clutch', { axis: 'x', state: 'coupled', powered: 'false' }, scrollOf(60))
    put(shaft(fx, START, 'east'), go(START, 'east', 2), 'shear_pin', { axis: 'x', ...W })
    heavy(shaft(shaft(fx, START, 'east', 3), START, 'east', 4), go(START, 'east', 5), 'east')
  }, LONG),
  ...AXES.map((axis) => one(`shear-fine-${axis}`, `シアピン ${axis}`, ['AD-CN-SHEAR'], (fx) => {
    const [from, to] = along(axis) as [Direction, Direction]
    shaft(drive(put(fx, C, 'shear_pin', { axis, ...W }), C, from, 32), C, to)
  })),
]

/** 中心の歯車のまわり 8 マスのうち、横の 4 マスと斜めの 4 マス */
const PARTS = ['none', 'start', 'middle', 'end']
const chains: ConnectedRig[] = AXES.flatMap((axis) =>
  ['true', 'false'].flatMap((first) => PARTS.map((part) =>
    one(`chain-${axis}-${first}-${part}`, `チェーンの歯車：${axis} ${first} ${part}`, ['AD-CN-CHAIN-COG'], (fx) => {
      const [from] = along(axis) as [Direction, Direction]
      const props = (p: string): Props => ({ axis, axis_along_first: first, part: p })
      drive(put(fx, C, 'encased_chain_cogwheel', props(part)), C, from, 16)
      const connection = first === 'true' ? (axis === 'x' ? 'y' : 'x') : axis === 'z' ? 'y' : 'z'
      for (const d of around(axis)) {
        const at = go(C, d)
        if (directionAxis(d) !== connection) fx.place(at, 'create:cogwheel', { axis, ...W })
        else {
          const joins = positive(d) ? part === 'start' || part === 'middle' : part === 'end' || part === 'middle'
          // つながらない側に置くと、ゲームがつなぎ直すので、つながる側だけに置く
          if (joins) put(fx, at, 'encased_chain_cogwheel', props(positive(d) ? 'end' : 'start'))
        }
      }
    }),
  )),
)
chains.push(one('chain-create', 'Create のチェーンドライブとつなぐ', ['AD-CN-CHAIN-COG'], (fx) => {
  const props = (part: string): Props => ({ axis: 'x', axis_along_first: 'true', part })
  drive(put(fx, C, 'encased_chain_cogwheel', props('start')), C, 'west', 16)
  fx.place(go(C, 'up'), 'create:encased_chain_drive', props('end'))
  shaft(fx, go(C, 'up'), 'east')
}))

// 並べた 2 組のチェーンは、組どうしではつながらずにかみ合う
chains.push(...AXES.flatMap((axis) => ['true', 'false'].map((first) => one(`chain-mesh-${axis}-${first}`, `並べたチェーンの歯車：${axis} ${first}`, ['AD-CN-CHAIN-COG'], (fx) => {
  const connection = first === 'true' ? (axis === 'x' ? 'y' : 'x') : axis === 'z' ? 'y' : 'z'
  const [, next] = along(connection) as [Direction, Direction]
  const side = around(axis).find((d) => directionAxis(d) !== connection)!
  for (const at of [C, go(C, side)]) {
    put(fx, at, 'encased_chain_cogwheel', { axis, axis_along_first: first, part: 'start' })
    put(fx, go(at, next), 'encased_chain_cogwheel', { axis, axis_along_first: first, part: 'end' })
  }
  drive(fx, C, along(axis)[0]!, 16)
}))))

const IN_USE = 1_000_000
/** ハンドルの車輪。生データだけでは回り始めないので、後ろのシャフトの先のモーターで一度回してから外す（ownStateRigs.ts のハンドルと同じ） */
const cranks: ConnectedRig[] = (['crank_wheel', 'large_crank_wheel'] as const).flatMap((block) => DIRECTIONS.map((facing) => {
  const backwards = positive(facing) === (block === 'crank_wheel')
  const back = oppositeDirection(facing)
  const end = go(C, back, 2)
  const actions = [
    { pos: end, block: `create:creative_motor[facing=${facing}]{ScrollValue:16}`, wait: 2 },
    { pos: end, block: 'minecraft:air', wait: 2 },
  ]
  return { actions, ...one(`${block}-${facing}`, `${block}：${facing}`, ['AD-CN-CRANK'], (fx) => {
    const axis = directionAxis(facing)
    put(fx, C, block, { facing, axis: directionAxis(facing), ...W }, { InUse: nbt.int(IN_USE), Backwards: nbt.byte(backwards ? 1 : 0) })
    shaft(fx, C, back)
    const [u, v] = [around(axis)[0]!, around(axis)[2]!]
    if (block === 'crank_wheel') fx.place(go(C, u), 'create:cogwheel', { axis, ...W })
    fx.place(go(go(C, oppositeDirection(u)), v), block === 'crank_wheel' ? 'create:large_cogwheel' : 'create:cogwheel', { axis, ...W })
  }) }
}))

const bridge = (fx: BlueprintFixture, pos: Vec3, facing: Direction, scroll?: number): BlueprintFixture =>
  put(put(fx, pos, 'kinetic_bridge', { facing }, scrollOf(scroll)), go(pos, facing), 'kinetic_bridge_destination', { facing })
const bridges: ConnectedRig[] = [
  ...DIRECTIONS.map((facing) => one(`bridge-${facing}`, `回転の橋：${facing}`, ['AD-CN-BRIDGE'], (fx) => {
    shaft(bridge(drive(fx, C, oppositeDirection(facing), 16), C, facing, 25), C, facing, 2)
  })),
  ...[undefined, 0, 1, 15, 39, 40, 41, 45, 100].map((n) => one(`bridge-scroll-${n ?? 'default'}`, `回転の橋の目盛り：${n}`, ['AD-CN-BRIDGE'], (fx) => {
    shaft(bridge(drive(fx, C, 'west', 32), C, 'east', n), C, 'east', 2)
  })),
  one('bridge-over', '橋の先だけが過負荷', ['AD-CN-BRIDGE'], (fx) => {
    bridge(drive(fx, START, 'west', 16), START, 'east', 20)
    for (const n of [2, 3]) put(signal(fx, go(go(START, 'east', n), 'down')), go(START, 'east', n), 'brake', { axis: 'x', powered: 'true' })
  }, LONG),
  one('bridge-source-over', '入る側が過負荷なら、先も止まる', ['AD-CN-BRIDGE'], (fx) => {
    bridge(drive(fx, START, 'west', 16), START, 'east', 150)
    shaft(fx, START, 'east', 2)
  }, LONG),
  one('bridge-chain', '橋を 2 つ続ける', ['AD-CN-BRIDGE'], (fx) => {
    bridge(drive(fx, START, 'west', 16), START, 'east', 30)
    bridge(shaft(fx, START, 'east', 2), go(START, 'east', 3), 'east', 20)
    shaft(fx, START, 'east', 5)
  }, LONG),
  one('bridge-clutch', '橋の先の遠心クラッチ', ['AD-CN-BRIDGE', 'AD-CN-CENTRIFUGAL'], (fx) => {
    bridge(drive(fx, START, 'west', 128), START, 'east', 30)
    put(fx, go(START, 'east', 2), 'centrifugal_clutch', { facing: 'east', uncoupled: 'true' }, scrollOf(64))
    shaft(fx, START, 'east', 3)
  }, LONG),
]

const HOUR = 3600 * 20
const battery = (fx: BlueprintFixture, facing: Direction, powered: boolean, hours: number, scroll?: number): BlueprintFixture => {
  const level = hours >= 512 ? 5 : hours <= 0 ? 0 : Math.floor((hours / 512) * 4) + 1
  put(fx, C, 'kinetic_battery', { facing, powered: String(powered), level: String(level) }, { batteryLevel: nbt.double(hours * HOUR), ...scrollOf(scroll) })
  return powered ? signal(fx, go(C, beside(directionAxis(facing)))) : fx
}
const batteries: ConnectedRig[] = [
  ...DIRECTIONS.flatMap((facing) => [0, 1].map((scroll) => one(`battery-discharge-${facing}-${scroll}`, `放電する電池：${facing} ${scroll}`, ['AD-CN-BATTERY'], (fx) => {
    shaft(shaft(battery(fx, facing, true, 256, scroll), C, facing), C, oppositeDirection(facing))
  }))),
  ...DIRECTIONS.flatMap((facing) => [0, 256, 512].map((hours) => one(`battery-charge-${facing}-${hours}`, `充電する電池：${facing} ${hours}`, ['AD-CN-BATTERY'], (fx) => {
    shaft(drive(battery(fx, facing, false, hours), C, facing, 16), C, oppositeDirection(facing))
  }))),
  ...[0, 256, 512].map((hours) => one(`battery-charge-back-${hours}`, `電池を後ろから回す：${hours}`, ['AD-CN-BATTERY'], (fx) => {
    shaft(drive(battery(fx, 'east', false, hours), C, 'west', 16), C, 'east')
  })),
  one('battery-empty', '空の電池に信号を入れる', ['AD-CN-BATTERY'], (fx) => void shaft(drive(battery(fx, 'east', true, 0), C, 'west', 16), C, 'east')),
  one('battery-both', '充電中の電池の両側を回す', ['AD-CN-BATTERY'], (fx) => void drive(drive(battery(fx, 'east', false, 256), C, 'west', 16), C, 'east', 32)),
  one('battery-back-driven', '放電中の電池を後ろから回す', ['AD-CN-BATTERY'], (fx) => void shaft(drive(battery(fx, 'east', true, 256), C, 'west', 16), C, 'east')),
]

const crosses: ConnectedRig[] = [
  ...AXES.flatMap((axis) => (['cross_connector', 'andesite_encased_cross_connector', 'brass_encased_cross_connector'] as const).map((block) =>
    one(`cross-${axis}-${block}`, `クロスコネクター：${axis} ${block}`, ['AD-CN-CROSS', 'AD-PASS'], (fx) => {
      fx.place(C, ID(block), { axis })
      AXES.forEach((a, i) => {
        const [from, to] = along(a) as [Direction, Direction]
        shaft(drive(fx, C, from, 16 * (i + 1)), C, to)
      })
    }),
  )),
  one('cross-long', 'クロスコネクターを 3 つ続ける', ['AD-CN-CROSS', 'AD-PASS'], (fx) => {
    drive(fx, [2, 4, 4], 'west', 16)
    for (const x of [2, 3, 4]) fx.place([x, 4, 4], ID('cross_connector'), { axis: x === 3 ? 'z' : 'y' })
    shaft(fx, [4, 4, 4], 'east')
  }),
  one('cross-gearbox', 'コネクターごしのギアボックスとクラッチ', ['AD-CN-CROSS', 'AD-PASS'], (fx) => {
    drive(fx, [2, 4, 4], 'west', 16).place([2, 4, 4], ID('cross_connector'), { axis: 'y' })
    put(fx, [3, 4, 4], 'six_way_gearbox', { axis: 'y' })
    fx.place([4, 4, 4], ID('cross_connector'), { axis: 'z' }).place([3, 5, 4], ID('cross_connector'), { axis: 'x' })
    shaft(fx, [3, 5, 4], 'up')
    put(fx, [5, 4, 4], 'inverted_clutch', { axis: 'x', powered: 'false' })
    shaft(fx, [5, 4, 4], 'east')
  }),
  one('cross-turned', '軸の違うシャフトは通らない', ['AD-CN-CROSS', 'AD-PASS'], (fx) => {
    drive(fx, C, 'west', 16).place(C, ID('cross_connector'), { axis: 'y' }).place(go(C, 'east'), 'create:shaft', { axis: 'z', ...W })
  }),
]

export const CONNECTED_RIGS: readonly ConnectedRig[] = [...gearboxes, ...switches, ...clutches, ...overloads, ...chains, ...cranks, ...bridges, ...batteries, ...crosses, ...STORAGE_RIGS]
