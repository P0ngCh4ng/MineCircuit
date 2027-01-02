// Create: Connected の物と液体のブロックの試験台（docs/create-connected.md「ゲームとの比べ方」）。Forge 1.20.1 のサーバーで比べる。
import { directionAxis, directionVector, DIRECTIONS, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { tankData } from '../create/conditionRigs/boilerFlow'
import { burner } from '../create/conditionRigs/processing'
import { DATA_VERSION_1_20_1, itemInput, motor, W } from '../create/rigHelpers'
import type { ConnectedRig } from './ccRigs'

type Axis = 'x' | 'y' | 'z'
const ID = (id: string): string => `create_connected:${id}`
const STONE = 'minecraft:cobblestone'
const DIRT = 'minecraft:dirt'
const PORT = 'inventory_access_port'
const BRIDGE = 'inventory_bridge'
const C: Vec3 = [4, 4, 4]
export const go = (pos: Vec3, d: Direction, n = 1): Vec3 => {
  const v = directionVector(d)
  return addVec3(pos, [v[0] * n, v[1] * n, v[2] * n])
}
const room = (size: Vec3 = [9, 9, 9]): BlueprintFixture => blueprintFixture({ size, dataVersion: DATA_VERSION_1_20_1 })
const chest = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'minecraft:chest', { facing: 'north', type: 'single', ...W }, nbt.compound({ Items: nbt.list('compound') }))
const hopper = (fx: BlueprintFixture, pos: Vec3, facing: Direction): BlueprintFixture => fx.place(pos, 'minecraft:hopper', { enabled: 'true', facing })
const chute = (fx: BlueprintFixture, pos: Vec3, id = 'create:chute'): BlueprintFixture => fx.place(pos, id, { facing: 'down', shape: 'normal', ...W })
const ends = (axis: Axis): [Direction, Direction] => DIRECTIONS.filter((d) => directionAxis(d) === axis) as [Direction, Direction]

function one(id: string, title: string, rules: readonly string[], fill: (fx: BlueprintFixture) => void, more: Partial<ConnectedRig> = {}, size?: Vec3): ConnectedRig {
  return { id, title, rules, build: () => { const fx = room(size); fill(fx); return fx }, ...more }
}
const input = (pos: Vec3, item = STONE, rate = 1, n = 0) => ({ ...itemInput(pos, item, rate), id: `input-${n}` })

/** 真鍮のシュートとふつうのシュート。入口のチェストから、下のチェストまで */
const chutes: readonly ConnectedRig[] = (['create:chute', ID('brass_chute')] as const).flatMap((id) =>
  [1, 2].map((n) =>
    one(`chute-${id === 'create:chute' ? 'plain' : 'brass'}-${n}`, `${id} ${n} 個`, ['AD-CN-CHUTE'], (fx) => {
      chest(chest(fx, [1, n + 1, 1]), [1, 0, 1])
      for (let i = 1; i <= n; i++) chute(fx, [1, i, 1], id)
    }, { flow: true, ports: [input([1, n + 1, 1], STONE, 1000)] }, [3, 5, 3]),
  ),
)

/** 幅 w・高さ h の縦の保管庫。上の角 (1, z=1) に入れて、下の反対の角のシュートに出るかを見る。入れた保管庫には、取り出すファンネルも付ける */
const silo = (id: string, w: number, h: number, options: { readonly gap?: boolean; readonly vault?: boolean } = {}): ConnectedRig =>
  one(`silo-${id}`, `縦の保管庫：${id}`, ['AD-VAULT'], (fx) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let z = 0; z < w; z++) {
      if (options.gap && y === 1) continue
      fx.place([2 + x, 2 + y, 1 + z], ID('item_silo'), { large: String(w === 3) })
    }
    if (options.vault) fx.place([2 + w, 2, 1], 'create:item_vault', { axis: 'x', large: 'false' })
    const top: Vec3 = [2, 2 + h, 1]
    hopper(chest(fx, go(top, 'up')), top, 'down')
    const split = options.gap || h > w * 3
    const out: Vec3 = options.vault ? [2 + w, 1, 1] : [1 + w, 1, w]
    chest(chute(fx, out), go(out, 'down'))
    // 組が分かれるときは、下に届かない。入れた方にあることを、ファンネルで見る
    if (split || options.vault) {
      const mouth: Vec3 = [1, 1 + h, 1]
      hopper(fx.place(mouth, 'create:andesite_funnel', { extracting: 'true', facing: 'west', powered: 'false', ...W }), go(mouth, 'down'), 'down')
    }
  }, { ports: [input([2, 3 + h, 1])] }, [7, 4 + h, 5])

const silos: readonly ConnectedRig[] = [silo('1x1', 1, 1), silo('1x3', 1, 3), silo('1x4', 1, 4), silo('2x2', 2, 2), silo('2x6', 2, 6), silo('2x7', 2, 7), silo('3x3', 3, 3), silo('3x9', 3, 9), silo('gap', 1, 3, { gap: true }), silo('vault', 1, 1, { vault: true })]

const signal = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'minecraft:redstone_block')
const portData = (powered: boolean): RawNbt => nbt.compound({ id: nbt.string(ID(PORT)), Powered: nbt.byte(powered ? 1 : 0) })
const TARGETS = ['wall', 'floor', 'ceiling'] as const
const targetOf = (target: (typeof TARGETS)[number], facing: Direction): Direction => (target === 'floor' ? 'down' : target === 'ceiling' ? 'up' : facing)
const access = (fx: BlueprintFixture, pos: Vec3, target: (typeof TARGETS)[number], facing: Direction, powered = false, attached = true): BlueprintFixture =>
  fx.place(pos, ID(PORT), { attached: String(attached && !powered), facing, target }, portData(powered))
/** pos の空いた横か上から、ホッパーで入れる。戻り値は入口のチェスト */
function feed(fx: BlueprintFixture, pos: Vec3, not: Direction): Vec3 {
  const side: Direction = not === 'west' ? 'east' : 'west'
  const at = not === 'up' ? go(pos, side) : go(pos, 'up')
  hopper(fx, at, not === 'up' ? oppositeDirection(side) : 'down')
  const from = go(at, 'up')
  chest(fx, from)
  return from
}
const feedAt = (pos: Vec3, not: Direction): Vec3 => feed(room([20, 20, 20]), pos, not)

const ports: readonly ConnectedRig[] = [
  ...TARGETS.flatMap((target) => (['north', 'east', 'south', 'west'] as const).flatMap((facing) => {
    const to = targetOf(target, facing)
    return [
      one(`port-in-${target}-${facing}`, `接続口から入れる：${target} ${facing}`, ['AD-PASSTHROUGH'], (fx) => void feed(chest(access(fx, C, target, facing), go(C, to)), C, to), { ports: [input(feedAt(C, to))] }),
      // 接続口の下のシュートは、つながる先のチェストから取り出す
      ...(to === 'down' ? [] : [one(`port-out-${target}-${facing}`, `接続口から出す：${target} ${facing}`, ['AD-PASSTHROUGH'], (fx) => {
        chest(chute(chest(access(fx, C, target, facing), go(C, to)), go(C, 'down')), go(C, 'down', 2))
      }, { ports: [input(go(C, to))] })]),
    ]
  })),
  one('port-powered', '信号の入った接続口', ['AD-PASSTHROUGH'], (fx) => void feed(signal(chest(access(fx, C, 'wall', 'east', true), go(C, 'east')), go(C, 'down')), C, 'east'), { ports: [input(feedAt(C, 'east'))] }),
  one('port-powered-out', '信号の入った接続口の下のシュート', ['AD-PASSTHROUGH'], (fx) => {
    chest(chute(signal(chest(access(fx, C, 'wall', 'east', true), go(C, 'east')), go(C, 'west')), go(C, 'down')), go(C, 'down', 2))
  }, { ports: [input(go(C, 'east'))] }),
  one('port-nothing', '先に入れ物のない接続口', ['AD-PASSTHROUGH'], (fx) => void feed(access(fx, C, 'wall', 'east', false, false), C, 'east'), { ports: [input(feedAt(C, 'east'))] }),
  one('port-port', '接続口の先の接続口', ['AD-PASSTHROUGH'], (fx) => {
    feed(access(fx, C, 'wall', 'east', false, false), C, 'east')
    chest(access(fx, go(C, 'east'), 'wall', 'east'), go(C, 'east', 2))
  }, { ports: [input(feedAt(C, 'east'))] }),
  one('port-silo', '接続口の先の縦の保管庫', ['AD-PASSTHROUGH', 'AD-VAULT'], (fx) => {
    feed(access(fx, C, 'wall', 'east'), C, 'east')
    for (const y of [3, 4, 5]) fx.place([5, y, 4], ID('item_silo'), { large: 'false' })
    chest(chute(fx, [5, 2, 4]), [5, 1, 4])
  }, { ports: [input(feedAt(C, 'east'))] }),
  one('port-chute', '真鍮のシュートで接続口へ入れる', ['AD-PASSTHROUGH', 'AD-CN-CHUTE'], (fx) => {
    chest(chute(chest(access(fx, C, 'floor', 'north'), go(C, 'down')), go(C, 'up'), ID('brass_chute')), go(C, 'up', 2))
  }, { ports: [input(go(C, 'up', 2))] }),
]

const SIDE = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 } as const
type Filter = string | null
function bridgeData(axis: Axis, filters: readonly [Filter, Filter], powered: boolean): RawNbt {
  const entry = (d: Direction, item: Filter): RawNbt =>
    nbt.compound({ Side: nbt.int(SIDE[d]), Filter: nbt.compound({ id: nbt.string(item ?? 'minecraft:air'), Count: nbt.byte(item ? 1 : 0) }), FilterAmount: nbt.int(64), UpTo: nbt.byte(1) })
  const [a, b] = ends(axis)
  return nbt.compound({ id: nbt.string(ID(BRIDGE)), Powered: nbt.byte(powered ? 1 : 0), Filters: nbt.list('compound', [entry(a, filters[0]), entry(b, filters[1])]) })
}
const link = (fx: BlueprintFixture, axis: Axis, filters: readonly [Filter, Filter], sides: readonly [boolean, boolean], powered = false): BlueprintFixture => {
  const [a, b] = ends(axis)
  if (sides[0]) chest(fx, go(C, a))
  if (sides[1]) chest(fx, go(C, b))
  return fx.place(C, ID(BRIDGE), { axis, attached_negative: String(sides[0] && !powered), attached_positive: String(sides[1] && !powered) }, bridgeData(axis, filters, powered))
}
const sideOf = (axis: Axis): Direction => (axis === 'y' ? 'up' : 'down')
const FILTERS: readonly (readonly [string, Filter, Filter])[] = [['none', null, null], ['first', STONE, null], ['second', null, STONE], ['both', STONE, STONE], ['split', DIRT, STONE], ['other', DIRT, DIRT], ['other-first', DIRT, null]]
const bridges: readonly ConnectedRig[] = [
  ...(['x', 'y', 'z'] as const).flatMap((axis) => FILTERS.map(([name, a, b]) =>
    one(`link-${axis}-${name}`, `入れ物の橋：${axis} ${name}`, ['AD-PASSTHROUGH'], (fx) => void feed(link(fx, axis, [a, b], [true, true]), C, sideOf(axis)), { ports: [input(feedAt(C, sideOf(axis)))] }),
  )),
  // 片方だけに入れ物があるとき
  ...([[true, false], [false, true]] as const).flatMap((sides) => FILTERS.map(([name, a, b]) =>
    one(`link-one-${sides[0] ? 'first' : 'second'}-${name}`, `片方だけの入れ物の橋：${name}`, ['AD-PASSTHROUGH'], (fx) => void feed(link(fx, 'x', [a, b], sides), C, 'down'), { ports: [input(feedAt(C, 'down'))] }),
  )),
  one('link-powered', '信号の入った入れ物の橋', ['AD-PASSTHROUGH'], (fx) => void feed(signal(link(fx, 'x', [null, null], [true, true], true), go(C, 'down')), C, 'down'), { ports: [input(feedAt(C, 'down'))] }),
  ...[0, 1].map((n) => one(`link-out-${n}`, `入れ物の橋の下のシュートは、両側から取り出す：${n}`, ['AD-PASSTHROUGH'], (fx) => {
    chest(chute(link(fx, 'x', [DIRT, DIRT], [true, true]), go(C, 'down')), go(C, 'down', 2))
  }, { ports: [input(go(C, ends('x')[n]!))] })),
]

interface Boiler {
  readonly id: string
  readonly axis: 'x' | 'z'
  readonly width: number
  readonly length: number
  /** 真下の熱源。長さの向きの番号ごとに、幅の全部に置く */
  readonly heats: readonly ('kindled' | 'seething' | 'magma')[]
  readonly creative?: true
  readonly engines: number
}
const BOILERS: readonly Boiler[] = [
  ...(['x', 'z'] as const).flatMap((axis): Boiler[] => [
    { id: `passive-${axis}`, axis, width: 1, length: 4, heats: ['magma'], engines: 1 },
    { id: `passive-both-${axis}`, axis, width: 1, length: 4, heats: ['magma', 'kindled'], engines: 1 },
    { id: `heat1-${axis}`, axis, width: 1, length: 8, heats: ['kindled'], engines: 1 },
    { id: `heat2-${axis}`, axis, width: 1, length: 8, heats: ['kindled', 'kindled'], engines: 1 },
    { id: `heat3-${axis}`, axis, width: 1, length: 12, heats: ['seething', 'kindled'], engines: 2 },
    { id: `wide2-${axis}`, axis, width: 2, length: 6, heats: ['seething', 'seething', 'seething'], engines: 3 },
    { id: `size-${axis}`, axis, width: 1, length: 4, heats: ['seething', 'seething', 'seething', 'seething'], engines: 2 },
    { id: `wide3-${axis}`, axis, width: 3, length: 5, heats: ['seething', 'seething', 'kindled', 'kindled', 'kindled'], engines: 4 },
  ]),
  { id: 'creative-x', axis: 'x', width: 1, length: 8, heats: ['kindled', 'kindled'], creative: true, engines: 1 },
]
const vessel = (fx: BlueprintFixture, pos: Vec3, axis: 'x' | 'z', l: number, length: number, creative = false): BlueprintFixture =>
  fx.place(pos, ID(creative ? 'creative_fluid_vessel' : 'fluid_vessel'), { axis, negative: String(l === 0), positive: String(l === length - 1), shape: 'plain' }, creative ? tankData(ID('creative_fluid_vessel'), 'minecraft:water') : undefined)

/** 横置きのボイラー。上に蒸気エンジンと軸、長さの正の端にポンプとクリエイティブのタンク */
function boiler(b: Boiler): ConnectedRig {
  const along = (l: number, y: number, w: number): Vec3 => (b.axis === 'x' ? [1 + l, y, 2 + w] : [2 + w, y, 1 + l])
  const [, end] = ends(b.axis)
  const across: Direction = b.axis === 'x' ? 'north' : 'west'
  const size: Vec3 = b.axis === 'x' ? [b.length + 8, 9, 8] : [8, 9, b.length + 8]
  return one(`vessel-boiler-${b.id}`, `横置きのボイラー：${b.id}`, ['AD-TANK'], (fx) => {
    for (let l = 0; l < b.length; l++) for (let w = 0; w < b.width; w++) {
      for (let y = 0; y < b.width; y++) vessel(fx, along(l, 1 + y, w), b.axis, l, b.length, b.creative)
      const heat = b.heats[l]
      if (heat === 'magma') fx.place(along(l, 0, w), 'minecraft:magma_block')
      else if (heat) burner(fx, along(l, 0, w), heat)
    }
    for (let e = 0; e < b.engines; e++) {
      const engine = along(e, 1 + b.width, 0)
      fx.place(engine, 'create:steam_engine', { face: 'floor', facing: b.axis === 'x' ? 'north' : 'west', ...W }).place(go(engine, 'up', 2), 'create:powered_shaft', { axis: b.axis, ...W })
    }
    const last = along(b.length - 1, 1, 0)
    const pump = go(last, end)
    fx.place(pump, 'create:mechanical_pump', { facing: oppositeDirection(end), ...W })
      .place(go(pump, across), 'create:cogwheel', { axis: b.axis, ...W })
      .place(go(go(pump, across), end), 'create:creative_motor', { facing: oppositeDirection(end) }, motor(-256))
      .place(go(pump, end), 'create:creative_fluid_tank', { bottom: 'true', top: 'true', shape: 'window' }, tankData('create:creative_fluid_tank', 'minecraft:water'))
  }, {}, size)
}

/** 空のタンクが満ちるかを、スパウトとバケツで見る。from のタンクからポンプで送り、スパウトがバケツに入れる */
function pour(id: string, axis: 'x' | 'z', creative: boolean): ConnectedRig {
  const depot: Vec3 = addVec3(C, [0, -2, 0])
  const funnel = go(depot, 'north')
  return one(`vessel-${id}-${axis}`, `横置きのタンクの水：${id} ${axis}`, ['AD-TANK'], (fx) => {
    const d = ends(axis)[0]
    const pump = go(C, d)
    fx.place(C, 'create:spout').place(depot, 'create:depot')
      .place(funnel, 'create:brass_funnel', { extracting: 'true', facing: 'north', powered: 'false', ...W }, nbt.compound({ Filter: nbt.compound({ id: nbt.string('minecraft:water_bucket'), Count: nbt.byte(1) }), FilterAmount: nbt.int(64) }))
      .place(pump, 'create:mechanical_pump', { facing: oppositeDirection(d), ...W })
      .place(go(pump, 'up'), 'create:cogwheel', { axis, ...W })
      .place(go(go(pump, 'up'), d), 'create:creative_motor', { facing: oppositeDirection(d) }, motor(-64))
    hopper(fx, go(funnel, 'down'), 'down')
    for (const l of [0, 1]) vessel(fx, go(pump, d, 2 - l), axis, l, 2, creative)
    if (creative) return
    // 空のタンクには、上からもう 1 つのポンプで入れる
    const inlet = go(go(pump, d, 2), 'down')
    fx.place(inlet, 'create:mechanical_pump', { facing: 'up', ...W })
      .place(go(inlet, d), 'create:cogwheel', { axis: 'y', ...W })
      .place(go(go(inlet, d), 'down'), 'create:creative_motor', { facing: 'up' }, motor(64))
      .place(go(inlet, 'down'), 'create:creative_fluid_tank', { bottom: 'true', top: 'true', shape: 'window' }, tankData('create:creative_fluid_tank', 'minecraft:water'))
  }, { ports: [input(depot, 'minecraft:bucket')] })
}

export const STORAGE_RIGS: readonly ConnectedRig[] = [
  ...chutes, ...silos, ...ports, ...bridges, ...BOILERS.map(boiler),
  ...(['x', 'z'] as const).flatMap((axis) => [pour('creative', axis, true), pour('through', axis, false)]),
]
