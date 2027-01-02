// 回らない・物を運ばない・液体を通さないブロックの、状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// 1つの設計図に、確かめる状態を3つ置く。1つ目は軸で囲んで回し、2つ目は物を入れて取り出し、3つ目は水を送る。
// どれも、計算が値を出さないことが、ゲームでも正しいかを比べる。
import { axisDirections, clockwise, isPositive } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import { DIRECTIONS, directionAxis, directionVector, HORIZONTAL_DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag, type RawNbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, subVec3, type Vec3 } from '../../../src/domain/vec3'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { creativeWaterTank, itemStack, waterBucketFilter } from './itemStateRigs'
import { DATA_VERSION_1_20_1, itemInput, motor, W } from './rigHelpers'

export interface InertStateRig {
  /** ファイル名（.nbt を除く） */
  readonly id: string
  /** 確かめる状態（BlockState.key） */
  readonly state: string
  readonly build: () => BlueprintFixture
  /** 回す・物を入れる・水を送るところの、確かめるブロックの位置 */
  readonly turn: Vec3
  readonly item: Vec3
  readonly water: Vec3
  /** 水を送るところの、確かめるブロックから見た、水の来る面 */
  readonly waterFrom: Direction
  /** 水を送るところの、中身を1つにまとめる同じタンク（確かめるブロックを含む） */
  readonly waterGroup: readonly Vec3[]
  /** 物の入口（チェストかファンネルと、スパウトの下のデポ） */
  readonly ports: readonly VirtualPort[]
  /** ゲームで物を置く点。ports と同じ順 */
  readonly touch: readonly (Vec3 | null)[]
  /** 入口のチェストから物を受けて、確かめるブロックに入れるホッパー。ファンネルで入れるなら null */
  readonly feeder: Vec3 | null
  /** 取り出した物が入るホッパー（置く面がなければ null）と、水の入ったバケツが入るホッパー */
  readonly itemOut: Vec3 | null
  readonly waterOut: Vec3 | null
  /** 確かめるブロックの生データに、はじめから入れてある物 */
  readonly own: readonly string[]
}

/** 確かめるブロックからの、相対の位置に置くもの */
interface Mate {
  readonly at: Vec3
  readonly state: BlockState
  readonly nbt?: RawNbt
}

/** 状態をゲームに残すのに要る、まわりのブロック */
interface Around {
  /** 支えるか、つながる面。1ブロック全部の形のブロックを置く */
  readonly solid?: readonly Direction[]
  /** 信号を出すブロックを置く面。'any' は空いた面のどれか */
  readonly signal?: readonly Direction[] | 'any'
  readonly mates?: readonly Mate[]
  readonly nbt?: RawNbt
  /** 中身を1つにまとめる同じタンク（相対の位置） */
  readonly group?: readonly Vec3[]
  readonly own?: readonly string[]
}

const RPM = 16
const COBBLESTONE = 'minecraft:cobblestone'
const block = (id: string, props: Readonly<Record<string, string>> = {}): BlockState => new BlockState(ResourceLocation.parse(id), props)
const same = (s: BlockState, props: Readonly<Record<string, string>>): BlockState => new BlockState(s.id, { ...s.properties, ...props })
const vec = directionVector
const go = (p: Vec3, d: Direction, n = 1): Vec3 => addVec3(p, [vec(d)[0] * n, vec(d)[1] * n, vec(d)[2] * n])
const key = (p: Vec3): string => p.join(',')
const ZERO: Vec3 = [0, 0, 0]
/** まわりを置く計算で使う、箱の中の位置 */
const ZERO_IN_BOX: Vec3 = [3, 3, 3]
const counterclockwise = (d: Direction): Direction => oppositeDirection(clockwise(d))

const CASING = block('create:andesite_casing')
const SIGNAL = block('minecraft:redstone_block')
const HOPPER = block('minecraft:hopper', { enabled: 'true', facing: 'down' })
const CHEST = block('minecraft:chest', { facing: 'north', type: 'single', ...W })
const EMPTY_CHEST = nbt.compound({ Items: nbt.list('compound') })

/** 物の生データが components の形か（1.20.5 から） */
const modern = (dataVersion: number): boolean => dataVersion >= 3837

/** 水浸しにできるのに、一覧（blockstates）に waterlogged がないブロック。見た目が変わらないので書かれていない。2つの版のゲームに聞いて確かめた */
const HIDDEN_WATERLOGGED =
  /_(?:slab|stairs|wall|seat|scaffolding|window_pane|glass_pane|trapdoor)$|^(?:andesite|brass|copper)_bars$|^(?:copycat_panel|copycat_step|fake_track|mechanical_piston_head|metal_girder|piston_extension_pole|pulley_magnet|rope|track_station)$/

/** ゲームに置く形。一覧にない waterlogged を足す */
export function placedState(s: BlockState): BlockState {
  return HIDDEN_WATERLOGGED.test(s.id.path) ? same(s, W) : s
}

const facingOf = (s: BlockState): Direction => {
  const f = s.properties.facing
  if (!f || !isDirection(f)) throw new Error(`${s.key} に向きがない`)
  return f
}

/** 床・壁・天井に付くブロック（face と facing）の、支える面 */
function attachedFace(s: BlockState): Direction {
  const { face } = s.properties
  return face === 'floor' ? 'down' : face === 'ceiling' ? 'up' : oppositeDirection(facingOf(s))
}

/** 中身を見るブロックの、見る面（target と facing） */
function targetFace(s: BlockState): Direction {
  const { target } = s.properties
  return target === 'floor' ? 'down' : target === 'ceiling' ? 'up' : facingOf(s)
}

/** 丸石の山が stacks 個入ったチェスト */
function filledChest(stacks: number, dataVersion: number): RawNbt {
  const count: Record<string, NbtTag> = modern(dataVersion) ? { count: nbt.int(64) } : { Count: nbt.byte(64) }
  return nbt.compound({ Items: nbt.list('compound', Array.from({ length: stacks }, (_, i) => nbt.compound({ Slot: nbt.byte(i), id: nbt.string(COBBLESTONE), ...count }))) })
}

/** しきい値スイッチの level になる、27 マスのチェストの山の数 */
const STACKS_FOR_LEVEL: Readonly<Record<string, number>> = { '0': 0, '1': 3, '2': 10, '3': 17, '4': 23, '5': 27 }

const yes = (s: BlockState, p: string): boolean => s.properties[p] === 'true'

/** 塀。上に、柱のある同じ塀を置く。高い（tall）面だけ、上の塀の腕も伸ばす。上の塀の柱は、その上の松明で残す */
function wallAround(s: BlockState): Around {
  const joined = HORIZONTAL_DIRECTIONS.filter((d) => s.properties[d] !== 'none')
  const tall = HORIZONTAL_DIRECTIONS.filter((d) => s.properties[d] === 'tall')
  const arms = Object.fromEntries(HORIZONTAL_DIRECTIONS.map((d) => [d, tall.includes(d) ? 'low' : 'none']))
  // 柱のない塀の高い面は、上の鉄格子の腕で覆う。向かい合う2面が高ければ、柱は立たない（WallBlock.shouldRaisePost）
  if (s.properties.up === 'false') {
    const bars = Object.fromEntries(HORIZONTAL_DIRECTIONS.map((d) => [d, String(tall.includes(d))]))
    const above: Mate[] = [{ at: [0, 1, 0], state: block('minecraft:iron_bars', { ...bars, ...W }) }, ...tall.map((d) => ({ at: go([0, 1, 0], d), state: CASING }))]
    // 高い面がなければ、上には当たり判定のない物を置く（軸やホッパーは真ん中を覆うので、柱が立つ）
    return { solid: joined, mates: tall.length > 0 ? above : [{ at: [0, 1, 0], state: block('minecraft:cobweb') }] }
  }
  return {
    solid: joined,
    mates: [
      { at: [0, 1, 0], state: block(s.id.toString(), { ...arms, up: 'true', ...W }) },
      { at: [0, 2, 0], state: block('minecraft:torch') },
      ...tall.map((d) => ({ at: go([0, 1, 0], d), state: CASING })),
    ],
  }
}

/** 階段の角。隣の階段の向きで決まる（StairBlock.getStairsShape） */
function stairsAround(s: BlockState): Around {
  const { shape } = s.properties
  if (shape === 'straight') return {}
  const facing = facingOf(s)
  const turned = shape!.endsWith('left') ? counterclockwise(facing) : clockwise(facing)
  const at = vec(shape!.startsWith('outer') ? facing : oppositeDirection(facing))
  return { mates: [{ at, state: same(s, { facing: turned, shape: 'straight', ...W }) }] }
}

/** 溶岩 buckets 杯の、タンク1つ分の生データ（light_level のある 0.5.1 だけで使う） */
const lavaContent = (buckets: number): RawNbt => nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:lava') }), Amount: nbt.long(BigInt(81000 * buckets)) })
const isTank = (path: string): boolean => path === 'fluid_tank' || path === 'creative_fluid_tank'
/** 溶岩の明るさ（15）から決まる、溶岩のある段の light_level（15 ÷ 1.2 の整数の部分。FluidTankBlockEntity.onFluidStackChanged） */
const LAVA_LIGHT = '12'
/** 溶岩の入った組の、溶岩のない段の light_level */
const DIM_LIGHT = '1'

/** 0.5.1 の、組になった液体タンクの明るさ。中の液体で決まるので、Minecraft と Create の液体で出ない明るさは残らない */
function tankLightReason(s: BlockState): string | null {
  const { light_level: light, top, bottom, shape } = s.properties
  if (!isTank(s.id.path) || light === undefined || light === '0') return null
  if (top === 'true' && bottom === 'true' && !shape!.startsWith('window_')) return null
  if (light === LAVA_LIGHT) return null
  // 2つ以上つながったタンクは、中の液体の明るさ（15 まで）÷ 1.2 の整数の部分に直される
  if (Number(light) > Number(LAVA_LIGHT)) return `明るさ ${light} になる液体はない。液体の明るさ（15 まで）÷ 1.2 に直されるので、12 が一番明るい`
  if (light !== DIM_LIGHT) return `明るさ ${light} になる液体は、Minecraft と Create にない（光るのは溶岩の 12 だけ）。ほかの Mod の光る液体を入れたときだけの状態`
  if (s.id.path === 'creative_fluid_tank') return 'クリエイティブのタンクは、いつも満杯とみなされ、溶岩のない段（明るさ 1）ができない'
  return bottom === 'true' ? '明るさ 1 は溶岩の入った組の、溶岩のない段だけ。一番下の段には、いつも溶岩がある' : null
}

/** 窓のある 3×3 の組の、窓の位置。角と中央は、窓のある組でも plain になる */
const windowOf3 = (x: number, z: number): string => ((x === 1) !== (z === 1) ? 'window' : 'plain')

/** 液体タンク。段の数と、2×2 の角は、組の形で決まる。窓のない組は光らないので、光る plain は、窓のある 3×3 の組の角にする */
function tankAround(s: BlockState): Around {
  const { shape, light_level: light } = s.properties
  const top = yes(s, 'top')
  const bottom = yes(s, 'bottom')
  const below = bottom ? 0 : 1
  const height = below + 1 + (top ? 0 : 1)
  const corner = /^window_([ns])([we])$/.exec(shape!)
  const wide = shape === 'plain' && light !== undefined && light !== '0' && height > 1
  const width = corner ? 2 : wide ? 3 : 1
  const [cx, cz] = corner ? [corner[2] === 'w' ? 0 : 1, corner[1] === 'n' ? 0 : 1] : [0, 0]
  const single = width === 1 && height === 1
  /** 窓を閉じた組と、溶岩の入った組は、生データで決まる */
  const data = (at: Vec3): { nbt?: RawNbt } => {
    const lava = single ? false : light === LAVA_LIGHT || (light === DIM_LIGHT && at[0] === 0 && at[1] === 0 && at[2] === 0)
    const closed = shape === 'plain' && !wide
    if (!closed && !lava) return {}
    const content: Record<string, NbtTag> = lava ? { TankContent: lavaContent(light === LAVA_LIGHT ? 8 : 1) } : {}
    return { nbt: nbt.compound({ Window: nbt.byte(closed ? 0 : 1), Size: nbt.int(1), Height: nbt.int(1), Uninitialized: nbt.byte(1), ...content }) }
  }
  const mates: Mate[] = []
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let z = 0; z < width; z++) {
        const at: Vec3 = [x - cx, y - below, z - cz]
        if (key(at) === key(ZERO)) continue
        const name = corner ? `window_${z === 0 ? 'n' : 's'}${x === 0 ? 'w' : 'e'}` : wide ? windowOf3(x, z) : shape!
        mates.push({ at, state: same(s, { shape: name, top: String(y === height - 1), bottom: String(y === 0) }), ...data([x, y, z]) })
      }
    }
  }
  return { mates, ...data([cx, below, cz]), group: [ZERO, ...mates.map((m) => m.at)] }
}

/** ネザーゲートにつながる線路。ゲートがないと、線路は空気に変わる（TrackBlock.updateShape）。ゲートは枠ごと置く */
function portalAround(to: Direction): Around {
  const across = directionAxis(to) === 'x' ? 'south' : 'east'
  const mates: Mate[] = []
  for (const u of [-1, 0, 1, 2]) {
    for (const y of [-1, 0, 1, 2, 3]) {
      const frame = u === -1 || u === 2 || y === -1 || y === 3
      const state = frame ? block('minecraft:obsidian') : block('minecraft:nether_portal', { axis: directionAxis(across) })
      mates.push({ at: addVec3(go([0, y, 0], to), go(ZERO, across, u)), state })
    }
  }
  return { solid: ['down'], mates }
}
/** ネザーゲートにつながる線路の形 → ゲートの向き */
const PORTAL_TRACKS: Readonly<Record<string, Direction>> = { te: 'east', tn: 'north', ts: 'south', tw: 'west' }

/** つながる柱の、軸と、つながりの項目が指す面（ConnectedPillarBlock.connection） */
const PILLAR_FACES: Readonly<Record<string, Readonly<Record<string, Direction>>>> = {
  x: { east: 'up', north: 'north', south: 'south', west: 'down' },
  y: { east: 'east', north: 'north', south: 'south', west: 'west' },
  z: { east: 'down', north: 'east', south: 'west', west: 'up' },
}

/** つながる柱。つながる面に、同じ軸の柱を置く */
function pillarAround(s: BlockState): Around {
  const faces = Object.entries(PILLAR_FACES[s.properties.axis!]!)
  const none = Object.fromEntries(faces.map(([name]) => [name, 'false']))
  return {
    mates: faces
      .filter(([name]) => yes(s, name))
      .map(([, d]) => {
        const back = faces.find(([, to]) => to === oppositeDirection(d))![0]
        return { at: vec(d), state: same(s, { ...none, [back]: 'true' }) }
      }),
  }
}

/** 流れているハチミツ・チョコレート。水源から確かめる段まで、まわりをふさいだ溝でつなぐ */
function flowAround(s: BlockState): Around {
  const level = Number(s.properties.level)
  // 水源から近い順に並ぶ段は 0（水源）・2・4・6。落ちる流れ（8）は、真上に水源を置く
  const path: Vec3[] = level === 8 ? [[0, 1, 0]] : ([[0, 0, -1], [-1, 0, -1], [-2, 0, -1]] as Vec3[]).slice(0, level / 2)
  if (path.length === 0) return {}
  const fluid = path.map((at, i): Mate => ({ at, state: same(s, { level: level === 8 ? '0' : String(level - 2 * (i + 1)) }) }))
  const inside = new Set([ZERO, ...path].map(key))
  const walls = new Map(path.flatMap((p) => DIRECTIONS.map((d) => go(p, d))).filter((p) => !inside.has(key(p))).map((p) => [key(p), p]))
  return { mates: [...fluid, ...[...walls.values()].map((at): Mate => ({ at, state: CASING }))] }
}

/**
 * コントローラーレール。隣のブロックの下に、信号の強さを決められるアナログレバーを付ける。
 * レールの隣に直に置くと、水浸しになったレールから流れ出た水がレバーを壊す
 */
function controllerRailAround(s: BlockState): Around {
  const to = /^ascending_(\w+)$/.exec(s.properties.shape!)?.[1]
  const up = to && isDirection(to) ? to : null
  const solid: Direction[] = up ? ['down', up] : ['down']
  if (s.properties.power === '0') return { solid }
  const side = HORIZONTAL_DIRECTIONS.find((d) => d !== up)!
  return {
    solid,
    mates: [
      { at: vec(side), state: CASING },
      { at: go(vec(side), 'down'), state: block('create:analog_lever', { face: 'ceiling', facing: 'north' }), nbt: nbt.compound({ State: nbt.int(Number(s.properties.power)), ChangeTimer: nbt.int(0) }) },
    ],
  }
}

/** 大きな水車のまわりのブロック。水車を中心に、8つのブロックが輪になる。向きは、ゲームが置くとおり（LargeWaterWheelBlock.tick） */
function wheelRing(s: BlockState): Around {
  const facing = facingOf(s)
  const wheel = vec(facing)
  // 水車の軸は、向きに垂直なもの。輪は、軸のまわりに回した順
  const axis = directionAxis(facing) === 'z' ? 'x' : 'z'
  const around: readonly Direction[] = axis === 'z' ? ['up', 'east', 'down', 'west'] : ['up', 'north', 'down', 'south']
  const ring = around.flatMap((side, i): Mate[] => {
    const next = around[(i + 1) % around.length]!
    return [
      { at: go(wheel, side), state: same(s, { facing: oppositeDirection(side) }) },
      { at: go(go(wheel, side), next), state: same(s, { facing: oppositeDirection(next) }) },
    ]
  })
  return {
    mates: [{ at: wheel, state: block('create:large_water_wheel', { axis, extension: 'false' }) }, ...ring.filter((m) => key(m.at) !== key(ZERO))],
  }
}

/** コントローラーの載った書見台。中身がないと、0.5.1 のサーバーが保存のときに落ちる */
function lecternAround(dataVersion: number): Around {
  const [controller, inside] = ['create:linked_controller', 'minecraft:oak_planks']
  if (!modern(dataVersion)) return { nbt: nbt.compound({ Controller: itemStack(controller!, dataVersion) }), own: [controller!] }
  const slot = nbt.compound({ slot: nbt.int(0), item: itemStack(inside!, dataVersion) })
  return { nbt: nbt.compound({ ControllerData: nbt.list('compound', [slot]) }), own: [inside!] }
}

/** 書き込みのあるクリップボード */
function writtenClipboard(dataVersion: number): RawNbt {
  if (!modern(dataVersion)) {
    const item = itemStack('create:clipboard', dataVersion)
    return nbt.compound({ Item: nbt.compound([...item.value, ['tag', nbt.compound({ PreviouslyOpenedPage: nbt.int(0) })] as const]) })
  }
  const content = nbt.compound({ type: nbt.string('written'), pages: nbt.list('end'), read_only: nbt.byte(0), previously_opened_page: nbt.int(0) })
  return nbt.compound({ components: nbt.compound({ 'create:clipboard_content': content }) })
}

/** レッドストーンリンクの周波数。ほかの試験台の信号を受けないように、送る側・受ける組・受けない側で分ける */
const linkFrequency = (item: string, dataVersion: number): RawNbt => nbt.compound({ FrequencyFirst: itemStack(item, dataVersion), FrequencyLast: itemStack(item, dataVersion) })

function linkAround(s: BlockState, dataVersion: number): Around {
  const solid = [oppositeDirection(facingOf(s))]
  const [sending, silent, paired] = ['minecraft:oak_planks', 'minecraft:birch_planks', 'minecraft:spruce_planks']
  if (!yes(s, 'receiver')) return { solid, nbt: linkFrequency(sending!, dataVersion), own: [sending!], ...(yes(s, 'powered') ? { signal: 'any' } : {}) }
  if (!yes(s, 'powered')) return { solid, nbt: linkFrequency(silent!, dataVersion), own: [silent!] }
  // 受ける側は、2つ下に置いた、信号の入った送る側の信号で光る
  const at: Vec3 = facingOf(s) === 'down' ? [0, 2, 0] : [0, -2, 0]
  const sender = block('create:redstone_link', { facing: facingOf(s) === 'down' ? 'up' : 'down', powered: 'true', receiver: 'false' })
  const power: Vec3 = facingOf(s) === 'down' ? [1, 2, 0] : [1, -2, 0]
  const base: Vec3 = facingOf(s) === 'down' ? [0, 1, 0] : [0, -1, 0]
  return {
    solid,
    nbt: linkFrequency(paired!, dataVersion),
    own: [paired!],
    mates: [
      { at: base, state: CASING },
      { at, state: sender, nbt: linkFrequency(paired!, dataVersion) },
      { at: power, state: SIGNAL },
    ],
  }
}

/** 横の面のうち、つながっている（true の）面 */
const connected = (s: BlockState): Direction[] => HORIZONTAL_DIRECTIONS.filter((d) => yes(s, d))

/** 電線1本の生データ。to は相手の相対の位置 */
const wireTo = (to: Vec3): RawNbt =>
  nbt.compound({ nodes: nbt.list('compound', [nbt.compound({ id: nbt.int(0), other: nbt.int(0), type: nbt.int(0), x: nbt.int(to[0]), y: nbt.int(to[1]), z: nbt.int(to[2]) })]) })
/** 明かり付きの接続を光らせる：離れた所の、電気を出し続けるブロックに付けた接続と、電線でつなぐ */
const LIT: Pick<Around, 'nbt' | 'mates'> = {
  nbt: wireTo([2, 3, 2]),
  mates: [
    { at: [2, 3, 2], state: block('createaddition:connector', { facing: 'down', mode: 'pull', rotation: 'none', variant: 'default' }), nbt: wireTo([-2, -3, -2]) },
    { at: [2, 2, 2], state: block('createaddition:creative_energy', { facing: 'north' }) },
  ],
}

/** アドオンのブロックの、まわりのブロック。Create・本体と同じ決まりのブロックは null（aroundOf の続きで決める） */
/** 縦の階段の角。横にある、同じ向きの階段の上下で決まる（CopycatVerticalStairBlock.getStairsShape） */
function verticalStairsAround(s: BlockState): Around {
  const shape = s.properties.vertical_stair_shape!
  if (shape === 'straight') return {}
  const facing = facingOf(s)
  const right = s.properties.side === 'right'
  const side = shape.startsWith('inner') === right ? counterclockwise(facing) : clockwise(facing)
  const low = shape === 'inner_top' || shape === 'outer_bottom'
  return { mates: [{ at: vec(side), state: block('minecraft:stone_stairs', { facing, half: low === right ? 'top' : 'bottom', shape: 'straight', ...W }) }] }
}

/** 横置きのタンク。窓の形は、組の幅と、窓の種類と、断面の中の場所で決まる（FluidVesselBlockEntity.setWindows） */
function vesselAround(s: BlockState): Around {
  const { shape, axis } = s.properties
  const high = shape!.includes('_top') || shape!.includes('_bottom') ? 2 : shape!.includes('_middle') ? 3 : 1
  const row = shape!.includes('_top') ? 0 : shape!.includes('_bottom') || shape!.includes('_middle') ? 1 : 0
  const before = yes(s, 'negative') ? 0 : 1
  const length = before + 1 + (yes(s, 'positive') ? 0 : 1)
  // 細い窓は、両端か、真ん中の寄り（長さ 3 なら真ん中）にできる
  const type = !shape!.endsWith('_single') ? 'SIDE_WIDE' : length === 3 ? 'SIDE_NARROW_THIRDS' : 'SIDE_NARROW_ENDS'
  // 窓の種類は、組の角のタンクの生データで決まる
  const data = (at: Vec3): { nbt?: RawNbt } =>
    at.every((v) => v === 0)
      ? { nbt: nbt.compound({ Window: nbt.byte(shape === 'plain' ? 0 : 1), WindowType: nbt.string(type), Size: nbt.int(1), Height: nbt.int(1), Uninitialized: nbt.byte(1) }) }
      : {}
  const shapeAt = (y: number, l: number, w: number): string => {
    if (shape === 'plain' || (w !== 0 && w !== high - 1)) return 'plain'
    if (type === 'SIDE_NARROW_THIRDS' && l !== 1) return 'plain'
    const part = high === 1 ? '' : y === 0 ? '_top' : y === high - 1 ? '_bottom' : '_middle'
    return `window${part}${type !== 'SIDE_WIDE' ? '_single' : ''}`
  }
  const mates: Mate[] = []
  for (let y = 0; y < high; y++) for (let l = 0; l < length; l++) for (let w = 0; w < high; w++) {
    const at: Vec3 = axis === 'x' ? [l - before, y - row, w] : [w, y - row, l - before]
    if (key(at) === key(ZERO)) continue
    mates.push({ at, state: same(s, { shape: shapeAt(y, l, w), negative: String(l === 0), positive: String(l === length - 1) }), ...data([l, y, w]) })
  }
  return { mates, ...data([before, row, 0]), group: [ZERO, ...mates.map((m) => m.at)] }
}

/** Create: Connected のブロックの、まわりのブロック。ほかと同じ決まりなら null */
function connectedAroundOf(s: BlockState): Around | null {
  const { path } = s.id
  if (/^linked_.*(?:button|lever)$/.test(path)) return { solid: [attachedFace(s)] }
  switch (path) {
    case 'fluid_vessel':
    case 'creative_fluid_vessel':
      return vesselAround(s)
    case 'inventory_access_port':
      // 入口のホッパーにつながらないように、先を入れ物でないブロックでふさぐ
      return { solid: [targetFace(s)] }
    case 'inventory_bridge':
      return { solid: axisDirections(s.properties.axis as 'x' | 'y' | 'z') }
    case 'item_silo': {
      if (!yes(s, 'large')) return {}
      const mates: Mate[] = []
      // 中身は、組の角の保管庫が持つ
      for (const x of [0, 1, 2]) for (const z of [0, 1, 2]) if (x !== 0 || z !== 0) mates.push({ at: [x, 0, z], state: s })
      return { mates }
    }
    case 'sequenced_pulse_generator': {
      const facing = facingOf(s)
      const signal = [...(yes(s, 'powered') ? [facing] : []), ...(yes(s, 'powered_side') ? [clockwise(facing)] : [])]
      if (!yes(s, 'powering')) return { solid: ['down'], signal }
      // 長く出し続ける命令の途中にする
      const output = nbt.compound({ ID: nbt.string('output'), Signal: nbt.int(15), Value: nbt.int(1_000_000), Progress: nbt.int(0) })
      const input = yes(s, 'powered') ? 15 : 0
      return { solid: ['down'], signal, nbt: nbt.compound({ InstructionIndex: nbt.int(0), PrevInput: nbt.int(input), CurrentInput: nbt.int(input), CurrentSignal: nbt.int(15), Instructions: nbt.list('compound', [output]) }) }
    }
    default:
      return null
  }
}

function addonAroundOf(s: BlockState): Around | null {
  const { path } = s.id
  const p = s.properties
  const powered: Around = yes(s, 'powered') ? { signal: 'any' } : {}
  switch (s.id.toString()) {
    case 'copycats:copycat_vertical_stairs':
      return verticalStairsAround(s)
    case 'copycats:copycat_flat_pane':
      return {}
    case 'createbigcannons:built_up_cannon':
      // 層が1つもないと、ゲームが消す
      return {
        nbt: nbt.compound({
          Material: nbt.string('createbigcannons:steel'),
          Facing: nbt.string(facingOf(s)),
          Layers: nbt.list('compound', [nbt.compound({ Shape: nbt.string('createbigcannons:medium'), Block: nbt.string('createbigcannons:medium_steel_cannon_layer') })]),
        }),
      }
    case 'copycats:copycat_fence':
    case 'create_connected:copycat_fence':
    case 'create_connected:wrapped_copycat_fence':
      return { solid: connected(s) }
    case 'copycats:copycat_fence_gate':
    case 'create_connected:copycat_fence_gate':
    case 'create_connected:wrapped_copycat_fence_gate':
      // in_wall は、横に塀があるときに立つ
      return { ...powered, mates: yes(s, 'in_wall') ? [{ at: vec(clockwise(facingOf(s))), state: block('minecraft:cobblestone_wall', { east: 'none', north: 'none', south: 'none', west: 'none', up: 'true', ...W }) }] : [] }
    case 'copycats:copycat_door':
    case 'copycats:copycat_iron_door':
    case 'copycats:copycat_folding_door':
    case 'copycats:copycat_sliding_door': {
      const lower = p.half === 'lower'
      const mate: Mate = { at: [0, lower ? 1 : -1, 0], state: same(s, { half: lower ? 'upper' : 'lower' }) }
      return { ...powered, ...(lower ? { solid: ['down'], mates: [mate] } : { mates: [mate, { at: [0, -2, 0], state: CASING }] }) }
    }
    case 'copycats:copycat_trapdoor':
    case 'copycats:copycat_iron_trapdoor':
      return powered
    case 'copycats:copycat_stone_button':
    case 'copycats:copycat_wooden_button':
      return { solid: [attachedFace(s)] }
    case 'createbigcannons:casting_sand':
    case 'createaddition:chocolate_cake':
    case 'createaddition:honey_cake':
      return { solid: ['down'] }
    case 'createaddition:connector':
    case 'createaddition:large_connector':
      return { solid: [facingOf(s)] }
    case 'createaddition:small_light_connector':
      return { solid: [facingOf(s)], ...(yes(s, 'powered') ? LIT : {}) }
    case 'createaddition:redstone_relay':
      // 信号を見るのは、立てた形では上下、寝かせた形では左右だけ
      return { solid: [yes(s, 'vertical') ? facingOf(s) : 'down'], signal: yes(s, 'powered') ? [yes(s, 'vertical') ? 'down' : clockwise(facingOf(s))] : [] }
    case 'createaddition:servo_motor':
      return powered
    case 'createaddition:liquid_blaze_burner':
      // 熱は、燃えている間に弱まる。クリエイティブの燃料の印を付けて、変わらないようにする
      return { nbt: nbt.compound({ isCreative: nbt.byte(1), fuelLevel: nbt.int(p.blaze === 'seething' ? 2 : p.blaze === 'kindled' || p.blaze === 'fading' ? 1 : 0), burnTimeRemaining: nbt.int(9000) }) }
    case 'createaddition:modular_accumulator': {
      const mates: Mate[] = []
      if (p.top !== 'true') mates.push({ at: [0, 1, 0], state: same(s, { top: 'true', bottom: 'false' }) })
      if (p.bottom !== 'true') mates.push({ at: [0, -1, 0], state: same(s, { top: 'false', bottom: 'true' }) })
      return { mates }
    }
  }
  if (s.id.namespace === 'create_connected') return connectedAroundOf(s)
  if (s.id.namespace === 'copycats' && /_pressure_plate$/.test(path)) return { solid: ['down'] }
  return null
}

/** 状態を残すのに要る、まわりのブロック。文字列は、ゲームに残せない理由 */
function aroundOf(s: BlockState, dataVersion: number): Around {
  const addon = addonAroundOf(s)
  if (addon) return addon
  const { path } = s.id
  const p = s.properties
  const powered: Around = yes(s, 'powered') ? { signal: 'any' } : {}
  if (/_wall$/.test(path)) return wallAround(s)
  if (/_stairs$/.test(path)) return stairsAround(s)
  if (/(?:_pane|_bars)$/.test(path) && path !== 'copycat_bars') return { solid: HORIZONTAL_DIRECTIONS.filter((d) => p[d] === 'true') }
  if (/_door$/.test(path)) {
    const lower = p.half === 'lower'
    const mate: Mate = { at: [0, lower ? 1 : -1, 0], state: same(s, { half: lower ? 'upper' : 'lower' }) }
    return { ...powered, ...(lower ? { solid: ['down'], mates: [mate] } : { mates: [mate, { at: [0, -2, 0], state: CASING }] }) }
  }
  if (/_trapdoor$/.test(path)) return powered
  if (/_pillar$/.test(path)) return pillarAround(s)
  if (/_ladder$/.test(path)) return { solid: [oppositeDirection(facingOf(s))] }
  // bottom は、下に支えも同じ足場もないときに true。distance は、金属の足場では計算し直されない（MetalScaffoldingBlock.tick が空）
  if (/_scaffolding$/.test(path)) return p.bottom === 'false' ? { solid: ['down'] } : {}
  switch (path) {
    case 'fluid_tank':
    case 'creative_fluid_tank':
      return tankAround(s)
    case 'item_vault': {
      if (p.large !== 'true') return {}
      const mates: Mate[] = []
      for (const a of [-1, 0, 1]) for (const y of [-1, 0, 1]) if (a !== 0 || y !== 0) mates.push({ at: p.axis === 'x' ? [0, y, a] : [a, y, 0], state: s })
      return { mates }
    }
    case 'water_wheel_structure':
      return wheelRing(s)
    case 'lectern_controller':
      return lecternAround(dataVersion)
    case 'clipboard':
      return { solid: [attachedFace(s)], own: ['create:clipboard'], ...(yes(s, 'written') ? { nbt: writtenClipboard(dataVersion) } : {}) }
    case 'analog_lever':
    case 'steam_engine':
      return { solid: [attachedFace(s)] }
    case 'placard':
    case 'stock_link':
      return { solid: [attachedFace(s)], ...powered }
    case 'factory_gauge': {
      // 計器が1つも付いていないと、ゲームが空気に替える（FactoryPanelBlockEntity.lazyTick）
      const panel = nbt.compound({ Timer: nbt.int(0), Freq: nbt.intArray([1, 2, 3, 4]) })
      return { solid: [attachedFace(s)], ...powered, nbt: nbt.compound({ top_left: panel }) }
    }
    case 'controller_rail':
      return controllerRailAround(s)
    case 'honey':
    case 'chocolate':
      return flowAround(s)
    case 'cart_assembler':
    case 'redstone_requester':
    case 'track_signal':
      return { solid: ['down'], ...powered }
    case 'track': {
      const to = PORTAL_TRACKS[p.shape!]
      return to ? portalAround(to) : { solid: ['down'] }
    }
    case 'fake_track':
    case 'track_station':
    case 'track_observer':
      return { solid: ['down'] }
    case 'mechanical_harvester':
    case 'mechanical_plough':
    case 'mechanical_roller':
      return { solid: [oppositeDirection(facingOf(s))] }
    case 'display_link':
    case 'desk_bell':
    case 'item_hatch':
      return { solid: [oppositeDirection(facingOf(s))], ...powered }
    case 'content_observer':
      return yes(s, 'powered') ? { mates: [{ at: vec(targetFace(s)), state: CHEST, nbt: filledChest(1, dataVersion) }] } : {}
    case 'stockpile_switch':
      return { mates: [{ at: vec(targetFace(s)), state: CHEST, nbt: filledChest(STACKS_FOR_LEVEL[p.level!]!, dataVersion) }] }
    case 'haunted_bell':
    case 'peculiar_bell': {
      const facing = facingOf(s)
      const solid: Direction[] = p.attachment === 'floor' ? ['down'] : p.attachment === 'ceiling' ? ['up'] : p.attachment === 'single_wall' ? [facing] : [facing, oppositeDirection(facing)]
      return { solid, ...powered }
    }
    case 'nozzle':
      return { mates: [{ at: vec(oppositeDirection(facingOf(s))), state: block('create:encased_fan', { facing: facingOf(s) }) }] }
    case 'steam_whistle':
      return { mates: [{ at: vec(yes(s, 'wall') ? facingOf(s) : 'down'), state: singleTank(dataVersion) }], ...powered }
    case 'steam_whistle_extension': {
      const whistle = block('create:steam_whistle', { facing: 'north', powered: 'false', size: p.size!, wall: 'false', ...W })
      const mates: Mate[] = [
        { at: [0, -1, 0], state: whistle },
        { at: [0, -2, 0], state: singleTank(dataVersion) },
      ]
      if (p.shape === 'double_connected') mates.push({ at: [0, 1, 0], state: same(s, { shape: 'single' }) })
      return { mates }
    }
    case 'metal_girder':
      // 軸でない向きの x・z と top・bottom は、その向きに面のそろったブロックがなければ false に戻る（GirderBlock.updateShape）
      return {
        solid: [
          ...(yes(s, 'x') && p.axis !== 'x' ? (['east'] as const) : []),
          ...(yes(s, 'z') && p.axis !== 'z' ? (['south'] as const) : []),
          ...(yes(s, 'top') && p.axis !== 'y' ? (['up'] as const) : []),
          ...(yes(s, 'bottom') && p.axis !== 'y' ? (['down'] as const) : []),
        ],
      }
    case 'elevator_contact': {
      // powering は、向かい合う接点があるときに立つ。powered は、隣の信号
      const facing = facingOf(s)
      const contact: Mate = { at: vec(facing), state: block('create:redstone_contact', { facing: oppositeDirection(facing), powered: 'true' }) }
      return { ...powered, mates: yes(s, 'powering') ? [contact] : [] }
    }
    case 'redstone_contact': {
      const facing = facingOf(s)
      return yes(s, 'powered') ? { mates: [{ at: vec(facing), state: block('create:redstone_contact', { facing: oppositeDirection(facing), powered: 'true' }) }] } : {}
    }
    case 'redstone_link':
      return linkAround(s, dataVersion)
    case 'powered_latch': {
      const facing = facingOf(s)
      return { solid: ['down'], signal: [...(yes(s, 'powered') ? [facing] : []), ...(yes(s, 'powered_side') ? [clockwise(facing)] : [])] }
    }
    case 'powered_toggle_latch':
      return { solid: ['down'], signal: yes(s, 'powered') ? [facingOf(s)] : [] }
    case 'pulse_repeater':
    case 'pulse_extender':
    case 'pulse_timer':
      // タイマーは、間隔が 1 なら、毎 tick 出し続ける（PulseTimerBlockEntity.updateState）
      if (path === 'pulse_timer' && yes(s, 'powering')) return { solid: ['down'], nbt: nbt.compound({ ScrollValue: nbt.int(1), State: nbt.int(0) }) }
      // 72000 tick かけて数える設定の途中にして、比べる間に状態が進まないようにする
      return { solid: ['down'], signal: yes(s, 'powered') ? [facingOf(s)] : [], nbt: nbt.compound({ ScrollValue: nbt.int(72000), State: nbt.int(yes(s, 'powering') || path === 'pulse_timer' ? 36000 : 0) }) }
    case 'packager': {
      const link: Mate[] = yes(s, 'linked') ? [{ at: [0, 1, 0], state: block('create:stock_link', { face: 'floor', facing: 'north', powered: 'false', ...W }) }] : []
      return { ...powered, mates: link }
    }
    case 'repackager':
    case 'rose_quartz_lamp':
    case 'sticker':
      return powered
    default:
      return {}
  }
}

function singleTank(dataVersion: number): BlockState {
  return block('create:fluid_tank', { bottom: 'true', shape: 'window', top: 'true', ...(dataVersion >= DATA_VERSION_1_20_1 ? {} : { light_level: '0' }) })
}

/** 回す・物・水の、確かめるブロックの位置 */
const TURN: Vec3 = [3, 12, 3]
const ITEM: Vec3 = [11, 5, 3]
const WATER: Vec3 = [3, 5, 3]
const SIZE: Vec3 = [14, 16, 7]

/** 置くもの。同じ位置に2つ置こうとしたら、この置き方は使えない */
class Cells {
  readonly map = new Map<string, Mate>()
  constructor(before?: Cells) {
    if (before) for (const [k, m] of before.map) this.map.set(k, m)
  }
  /** 置けたら true */
  put(at: Vec3, state: BlockState, data?: RawNbt): boolean {
    if (this.map.has(key(at)) || at.some((v, i) => v < 0 || v >= SIZE[i]!)) return false
    this.map.set(key(at), { at, state, ...(data ? { nbt: data } : {}) })
    return true
  }
}

/** 確かめるブロックの6つの面 */
interface Faces {
  /** 何も置いていない面 */
  readonly open: readonly Direction[]
  /** 1ブロック全部の形のブロックを置く面 */
  readonly solid: readonly Direction[]
}

/** 確かめるブロックと、まわりのブロックを置く。支える面には、まだ何も置かない */
function base(at: Vec3, s: BlockState, a: Around): { cells: Cells; faces: Faces } {
  const cells = new Cells()
  cells.put(at, s, a.nbt)
  const taken = new Set((a.mates ?? []).map((m) => key(m.at)))
  for (const m of a.mates ?? []) cells.put(addVec3(at, m.at), m.state, m.nbt)
  const solid = (a.solid ?? []).filter((d) => !taken.has(key(vec(d))))
  const free = DIRECTIONS.filter((d) => !solid.includes(d) && !taken.has(key(vec(d))))
  // 信号は下か横に置き、上を空ける
  const signals = a.signal === 'any' ? free.slice(0, 1) : (a.signal ?? [])
  for (const d of signals) cells.put(go(at, d), SIGNAL)
  return { cells, faces: { open: free.filter((d) => !signals.includes(d)), solid } }
}

const first = <T, R>(list: readonly T[], make: (t: T) => R | null): R | null => {
  for (const t of list) {
    const r = make(t)
    if (r !== null) return r
  }
  return null
}
/** 並びを n 個ずらす。似た状態で、違う面を使うため */
const rotated = <T>(list: readonly T[], n: number): T[] => list.map((_, i) => list[(i + n) % list.length]!)

/** 回す：1つの面をモーターで回す軸に向け、残りの面にも軸を置く。支える面は、ケース入りの軸 */
function turnPart(s: BlockState, a: Around, n: number): Cells | null {
  const { cells, faces } = base(TURN, s, a)
  const usable = DIRECTIONS.filter((d) => faces.open.includes(d) || faces.solid.includes(d))
  for (const d of usable) {
    const axis = directionAxis(d)
    if (!cells.put(go(TURN, d), faces.solid.includes(d) ? block('create:andesite_encased_shaft', { axis }) : block('create:shaft', { axis, ...W }))) return null
  }
  return first(rotated(usable, n), (d) => {
    const made = new Cells(cells)
    return made.put(go(TURN, d, 2), block('create:creative_motor', { facing: oppositeDirection(d) }), motor(RPM)) ? made : null
  })
}

interface ItemPart {
  readonly cells: Cells
  readonly input: Vec3
  readonly touch: Vec3 | null
  readonly feeder: Vec3 | null
  readonly out: Vec3 | null
}

/**
 * 物：上のチェストから、下向きのホッパーで入れる。上がふさがっていれば横向きのホッパー、横もふさがっていれば下のファンネルを使う。
 * シュートと取り出すファンネルは、入れ物でないブロックの所に物を放り出し、こぼれた物が隣のホッパーに入るので使わない。
 * 空いた横の面には、取り出すファンネルとホッパーを付ける
 */
function itemPart(s: BlockState, a: Around): ItemPart | null {
  const { cells, faces } = base(ITEM, s, a)
  for (const d of faces.solid) if (!cells.put(go(ITEM, d), CASING)) return null
  const sides = HORIZONTAL_DIRECTIONS.filter((d) => faces.open.includes(d))
  const extract = (before: Cells, not: Direction | null, input: Vec3): ItemPart => {
    const feeder = go(input, 'down')
    const order = not ? [oppositeDirection(not), ...sides] : sides
    const made = first(
      order.filter((d) => sides.includes(d) && d !== not),
      (d) => {
        const c = new Cells(before)
        const mouth = go(ITEM, d)
        const funnel = block('create:andesite_funnel', { extracting: 'true', facing: d, powered: 'false', ...W })
        return c.put(mouth, funnel) && c.put(go(mouth, 'down'), HOPPER) ? { cells: c, input, touch: null, feeder, out: go(mouth, 'down') } : null
      },
    )
    return made ?? { cells: before, input, touch: null, feeder, out: null }
  }
  if (faces.open.includes('up')) {
    const c = new Cells(cells)
    if (c.put(go(ITEM, 'up'), HOPPER) && c.put(go(ITEM, 'up', 2), CHEST, EMPTY_CHEST)) return extract(c, null, go(ITEM, 'up', 2))
  }
  const side = first(sides, (d) => {
    const c = new Cells(cells)
    const beside = go(ITEM, d)
    if (!c.put(beside, block('minecraft:hopper', { enabled: 'true', facing: oppositeDirection(d) }))) return null
    return c.put(go(beside, 'up'), CHEST, EMPTY_CHEST) ? extract(c, d, go(beside, 'up')) : null
  })
  if (side) return side
  if (!faces.open.includes('down')) return null
  const mouth = go(ITEM, 'down')
  const funnel = block('create:andesite_funnel', { extracting: 'false', facing: 'down', powered: 'false', ...W })
  return cells.put(mouth, funnel) ? { cells, input: mouth, touch: [0.5, 0.05, 0.5], feeder: null, out: null } : null
}

interface WaterPart {
  readonly cells: Cells
  readonly from: Direction
  readonly depot: Vec3 | null
  readonly out: Vec3 | null
}

/** まっすぐな管。支える面は、1ブロック全部の形の囲った管 */
function straightPipe(axis: 'x' | 'y' | 'z', solid: boolean): BlockState {
  if (!solid) return block('create:glass_fluid_pipe', { alt: 'false', axis, ...W })
  return block('create:encased_fluid_pipe', Object.fromEntries(DIRECTIONS.map((d) => [d, String(directionAxis(d) === axis)])))
}

/** 水：クリエイティブのタンクの水を、ポンプで確かめるブロックへ送る。別の面の先の管をスパウトにつなぎ、バケツに水が入るかを見る */
function waterPart(s: BlockState, a: Around, n: number, dataVersion: number): WaterPart | null {
  const { cells, faces } = base(WATER, s, a)
  const usable = DIRECTIONS.filter((d) => faces.open.includes(d) || faces.solid.includes(d))
  const isSolid = (d: Direction): boolean => faces.solid.includes(d)
  const entries = rotated(usable, n)
  const send = (from: Direction): Cells | null => {
    const c = new Cells(cells)
    const pump = go(WATER, from, 2)
    if (!c.put(go(WATER, from), straightPipe(directionAxis(from), isSolid(from)))) return null
    if (!c.put(pump, block('create:mechanical_pump', { facing: oppositeDirection(from), ...W }))) return null
    const tank = { ...singleTank(dataVersion).properties }
    if (!c.put(go(WATER, from, 3), block('create:creative_fluid_tank', tank), creativeWaterTank(dataVersion))) return null
    const axis = directionAxis(from)
    return first(
      DIRECTIONS.filter((d) => directionAxis(d) !== axis),
      (side) =>
        first(axisDirections(axis), (end) => {
          const made = new Cells(c)
          const cog = go(pump, side)
          // モーターは、確かめるブロックから遠い側に置く
          if (end !== from) return null
          const facing = oppositeDirection(end)
          return made.put(cog, block('create:cogwheel', { axis, ...W })) && made.put(go(cog, end), block('create:creative_motor', { facing }), motor(isPositive(facing) ? RPM : -RPM)) ? made : null
        }),
    )
  }
  const receive = (before: Cells, to: Direction): WaterPart | null => {
    const c = new Cells(before)
    if (!c.put(go(WATER, to), straightPipe(directionAxis(to), isSolid(to)))) return null
    const finish = (made: Cells, spout: Vec3, side: Direction): Omit<WaterPart, 'from'> | null => {
      const depot = go(spout, 'down', 2)
      const mouth = go(depot, side)
      const funnel = block('create:brass_funnel', { extracting: 'true', facing: side, powered: 'false', ...W })
      const ok = made.put(spout, block('create:spout')) && made.put(depot, block('create:depot')) && made.put(mouth, funnel, waterBucketFilter(dataVersion)) && made.put(go(mouth, 'down'), HOPPER)
      return ok ? { cells: made, depot, out: go(mouth, 'down') } : null
    }
    const part =
      to === 'down'
        ? first(HORIZONTAL_DIRECTIONS, (side) => {
            const made = new Cells(c)
            const elbow = go(WATER, 'down', 2)
            const pipe = block('create:fluid_pipe', { ...Object.fromEntries(DIRECTIONS.map((d) => [d, String(d === 'up' || d === side)])), ...W })
            return made.put(elbow, pipe) ? finish(made, go(elbow, side), side) : null
          })
        : first([to, clockwise(to), counterclockwise(to)], (side) => finish(new Cells(c), go(WATER, to, 2), side))
    return part ? { ...part, from: 'up' } : null
  }
  const closeSolid = (part: WaterPart, from: Direction): WaterPart | null => {
    for (const d of faces.solid) if (!part.cells.map.has(key(go(WATER, d))) && !part.cells.put(go(WATER, d), CASING)) return null
    return { ...part, from }
  }
  // まっすぐ通り抜ける向きを先に試す
  const outlets = (from: Direction): Direction[] => [oppositeDirection(from), ...usable].filter((to) => usable.includes(to) && to !== 'up' && to !== from)
  const pairs = entries.flatMap((from) => outlets(from).map((to) => ({ from, to })))
  const both = first(pairs, ({ from, to }) => {
    const c = send(from)
    const part = c && receive(c, to)
    return part && closeSolid(part, from)
  })
  if (both) return both
  // 空いた面が1つだけなら、水を受け取るかだけを見る
  return first(entries, (from) => {
    const c = send(from)
    return c && closeSolid({ cells: c, from, depot: null, out: null }, from)
  })
}

/** 比べ方を確かめるために、確かめるブロックだけを、回る・物を持つ・液体を通すブロックに替える。期待値は替える前のまま使い、違いが出ることを見る */
export function swapInert(rig: InertStateRig, fx: BlueprintFixture): void {
  const motorAt = DIRECTIONS.find((d) => fx.toBlueprint().get(go(rig.turn, d, 2))?.id.path === 'creative_motor')!
  fx.place(rig.turn, block('create:gearbox', { axis: directionAxis(motorAt) === 'y' ? 'x' : 'y' }))
  fx.place(rig.item, CHEST, EMPTY_CHEST)
  fx.place(rig.water, block('create:fluid_pipe', { ...Object.fromEntries(DIRECTIONS.map((d) => [d, 'true'])), ...W }))
}

const slug = (s: string): string => s.replace(/^create:/, '').replace(/[^a-z0-9_]+/g, '-').replace(/-+$/, '')

/** Create・Copycats+・Create: Connected の状態が、置いたあとも残るまわりのブロック（相対の位置）。回転・反転の比べで使う（transformHolds.ts） */
export function heldBy(s: BlockState, dataVersion: number): readonly { readonly offset: Vec3; readonly state: BlockState }[] {
  const { namespace, path } = s.id
  if (namespace !== 'create' && ((namespace !== 'copycats' && namespace !== 'create_connected') || addonStateReason(s) !== null)) return []
  if (path === 'copycat_fluid_pipe') {
    return DIRECTIONS.filter((d) => yes(s, d)).map((d) => ({ offset: vec(d), state: block('create:glass_fluid_pipe', { axis: directionAxis(d), alt: 'false', ...W }) }))
  }
  const { cells, faces } = base(ZERO_IN_BOX, s, aroundOf(s, dataVersion))
  for (const d of faces.solid) cells.put(go(ZERO_IN_BOX, d), CASING)
  return [...cells.map.values()].filter((c) => key(c.at) !== key(ZERO_IN_BOX)).map((c) => ({ offset: subVec3(c.at, ZERO_IN_BOX), state: c.state }))
}

/** 状態1つの試験台。作れなければ理由。n は、似た状態で違う面を使うための番号 */
export function inertStateRig(state: BlockState, dataVersion: number, n: number): InertStateRig | string {
  const reason = inertStateReason(state)
  if (reason !== null) return reason
  const around = aroundOf(state, dataVersion)
  const s = placedState(state)
  const turn = turnPart(s, around, n)
  const item = itemPart(s, around)
  const water = waterPart(s, around, n, dataVersion)
  if (!turn || !item || !water) throw new Error(`${state.key} の${!turn ? '軸' : !item ? '物の入口' : 'ポンプ'}を置く面がない`)
  const ports = [{ ...itemInput(item.input, COBBLESTONE, 1), id: 'input-0' }]
  const touch: (Vec3 | null)[] = [item.touch]
  if (water.depot) {
    ports.push({ ...itemInput(water.depot, 'minecraft:bucket', 1), id: 'input-1' })
    touch.push(null)
  }
  return {
    id: `inert-${slug(state.key)}`,
    state: state.key,
    build: () => {
      const fx = blueprintFixture({ size: SIZE, dataVersion })
      for (const part of [turn, item.cells, water.cells]) {
        for (const m of part.map.values()) {
          if (m.nbt) fx.place(m.at, m.state, m.nbt)
          else fx.place(m.at, m.state)
        }
      }
      return fx
    },
    turn: TURN,
    item: ITEM,
    water: WATER,
    waterFrom: water.from,
    waterGroup: (around.group ?? [ZERO]).map((p) => addVec3(WATER, p)),
    ports,
    touch,
    feeder: item.feeder,
    itemOut: item.out,
    waterOut: water.out,
    own: around.own ?? [],
  }
}

/** 柱のない形（up=false）が残らない塀の理由。残るなら null。塀はどれも WallBlock の決まり */
function wallPostReason(s: BlockState): string | null {
  const { up, north, east, south, west } = s.properties
  if (up !== 'false') return null
  const straight = (a?: string, b?: string): boolean => (a === 'none') === (b === 'none')
  if (!straight(north, south) || !straight(east, west) || [north, east, south, west].every((v) => v === 'none')) {
    return '向かい合う面のつながりがそろわない塀と、つながりのない塀には、必ず柱が立つ（WallBlock.shouldRaisePost）'
  }
  if ([north, east, south, west].includes('tall') && !(north === 'tall' && south === 'tall') && !(east === 'tall' && west === 'tall')) {
    return '面を高くするブロックは真ん中も覆うので、向かい合う2面が高くなければ柱が立つ（WallBlock.shouldRaisePost）'
  }
  return null
}

/** 鉄骨の、残らない状態の理由。残るなら null（GirderBlock.updateShape・updateVerticalProperty） */
function girderReason(s: BlockState): string | null {
  const { axis, top, bottom } = s.properties
  if (axis === 'y') return top === 'true' && bottom === 'true' ? null : '縦の鉄骨（axis=y）は、まわりが変わると top と bottom が true になる（GirderBlock.updateVerticalProperty）'
  return s.properties[axis!] === 'true' ? null : '横の鉄骨は、まわりが変わると、axis と同じ名前の項目（x か z）が true になる（GirderBlock.updateState）'
}

/** ハチミツとチョコレートの、置いても残らない段の理由。残るなら null（FlowingFluid.getNewLiquid） */
function flowReason(s: BlockState): string | null {
  const level = Number(s.properties.level)
  if (level > 8) return '落ちる流れは、いつも 8 になる。9〜15 はゲームが作らず、置いても次の計算で変わる（FlowingFluid.getNewLiquid）'
  return level % 2 === 1 ? '1ブロック流れるごとに2段ずつ減る液体なので、水源から流れる段は 2・4・6 だけ。奇数の段は、置いても次の計算で変わる（FlowingFluid.getNewLiquid）' : null
}

/** アドオンの、ゲームに残せない状態か、計算で扱わないブロックの理由。残せるなら null */
function addonStateReason(s: BlockState): string | null {
  const p = s.properties
  if (s.id.toString() === 'createaddition:electric_pump') return '電動ポンプは計算で扱わない（画面に理由を出す）'
  if (s.id.toString() === 'createaddition:tesla_coil' && yes(s, 'powered')) {
    return '物を充電している間だけ true。残り時間（poweredTimer）は保存されないので、読み込むと false に戻る（TeslaCoilBlockEntity）'
  }
  if (/^(?:copycats|create_connected):(?:wrapped_)?copycat_wall$/.test(s.id.toString())) return wallPostReason(s)
  if (s.id.namespace === 'create_connected' && [p.attached, p.attached_negative, p.attached_positive].includes('true')) {
    return 'attached は、隣の入れ物から知らせが来たときだけ決め直される。設計図を置いただけでは false のまま。物の通り道は attached によらない。通り道は ccStorageRigs.ts で比べる'
  }
  if (/^create_connected:(?:creative_)?fluid_vessel$/.test(s.id.toString()) && p.shape!.endsWith('_single') && yes(s, 'negative') && yes(s, 'positive')) {
    return '長さ 1 のタンクの窓は、いつも広い窓になる（FluidVesselBlockEntity.setWindows）'
  }
  if (p.level !== undefined && p.level !== '0') return '流れている液体の段（1〜15）。水源との位置で決まる。計算は、水源（0）かどうかだけを見る'
  return null
}

/** ゲームに残せない状態の理由。残せるなら null */
function inertStateReason(s: BlockState): string | null {
  const { path } = s.id
  if (s.id.namespace !== 'create') return addonStateReason(s)
  if ((path === 'controls' || path === 'contraption_controls') && yes(s, 'open')) {
    return 'open は、動いている仕掛けの中だけで true。まわりが変わると、ゲームが false に直す（ControlsBlock.updateShape）'
  }
  if (path === 'track_observer' && yes(s, 'powered')) return '見張る列車が上にいる間だけ true。列車は設計図に入らない'
  if (path === 'pulse_extender' && yes(s, 'powered') && !yes(s, 'powering')) {
    return '信号が入ると、次の tick に powering=true になる（PulseExtenderBlockEntity.updateState）。信号が入った1 tick だけの状態'
  }
  if (path === 'pulse_timer' && yes(s, 'powered') && yes(s, 'powering')) {
    return '信号が入ると、次の tick に powering=false になる（PulseTimerBlockEntity.updateState）'
  }
  if (/_wall$/.test(path)) return wallPostReason(s)
  if (path === 'metal_girder') return girderReason(s)
  if (path === 'honey' || path === 'chocolate') return flowReason(s)
  return tankLightReason(s)
}
