// 物を運ぶブロックの状態ごとの試験台（docs/create-verification.md「状態ごとにゲームと比べる」）。
// 置き方（itemLayouts.ts）の仮の動力源を、ゲームに置けるモーターに替える。
import { axisDirections, isPositive, kineticShape } from '../../../src/calc/create/kineticBlocks'
import { BlockState } from '../../../src/domain/blockState'
import type { BlockTransform } from '../../../src/domain/blockTransform'
import { transformCreateState } from '../../../src/calc/create/createTransform'
import { DIRECTIONS, directionAxis, directionVector, isDirection, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type RawNbt } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { fanLayouts } from './fanStateRigs'
import { fluidLayouts } from './fluidStateRigs'
import { cells, chest, depot, hopper, items, join, LAYOUTS, RPM, SIZE, transformLayout, type Cell, type Layout, type LayoutDef } from './itemLayouts'
import { DATA_VERSION_1_20_1, itemInput, motor, W } from './rigHelpers'
import { beltLayouts } from './stateRigs'

export interface ItemStateRig {
  readonly id: string
  readonly states: readonly string[]
  readonly title: string
  readonly build: () => BlueprintFixture
  /** 物を入れる位置（.nbt には入らない） */
  readonly ports: readonly VirtualPort[]
  /** ゲームで物を置く点（ブロックの中の 0〜1）。なければブロックの上から落とす。ports と同じ順 */
  readonly touch: readonly (Vec3 | null)[]
}

/**
 * 置き方の物を、できる物が1通りに決まる物に替える（置き方の物は、計算どうしの比較に使うテスト用のレシピのもの）。
 * 確率で出る副産物や、いくつもあるレシピは、1回動かしただけでは比べられない
 */
const GAME_ITEMS: Readonly<Record<string, readonly string[]>> = {
  'minecraft:iron_ingot': ['minecraft:sugar_cane'], // プレス → 紙
  'minecraft:wheat': ['minecraft:terracotta'], // 石臼 → 赤い砂
  'minecraft:potion': ['minecraft:water_bucket'], // アイテムドレイン → バケツ
  'minecraft:gravel': ['minecraft:terracotta'], // 粉砕ホイール → 赤い砂
  'minecraft:oak_log': ['create:andesite_alloy'], // ソー → シャフト
  'minecraft:flint': ['minecraft:sugar', 'minecraft:egg', 'create:cinder_flour'], // ベイスンとプレス → ブレイズケーキの素
  'minecraft:andesite': ['minecraft:andesite', 'minecraft:iron_nugget'], // ベイスンとミキサー → 安山岩合金
}

/** レシピがいくつも当てはまる機械に付けるフィルター（できる物。TP-BASIN-FILTER など） */
const FILTERS: Readonly<Record<string, string>> = {
  'minecraft:flint': 'create:blaze_cake_base',
  'minecraft:andesite': 'create:andesite_alloy',
  'minecraft:oak_log': 'create:shaft',
}

/** 物の生データ。1.20.5 から count（int）、それより前は Count（byte） */
export const itemStack = (id: string, dataVersion: number): RawNbt =>
  nbt.compound({ id: nbt.string(id), ...(dataVersion < INT_ARRAY_POS_DATA_VERSION ? { Count: nbt.byte(1) } : { count: nbt.int(1) }) })

/** 水 1 バケツの、タンク1つ分の生データ。0.5.1（Fabric）は 81000 が 1 バケツ */
const bucketOfWater = (dataVersion: number): RawNbt =>
  dataVersion < INT_ARRAY_POS_DATA_VERSION
    ? nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:water') }), Amount: nbt.long(81000n) })
    : nbt.compound({ Fluid: nbt.compound({ id: nbt.string('minecraft:water'), amount: nbt.int(1000) }) })

/** 水を満杯に入れたスパウトの生データ */
const spoutWater = (dataVersion: number): RawNbt => nbt.compound({ Tanks: nbt.list('compound', [nbt.compound({ TankContent: bucketOfWater(dataVersion) })]) })

/** 置き方を、ゲームで比べられる形に直す */
function forGame(l: Layout, dataVersion: number): Layout {
  const filter = l.items.map((i) => FILTERS[i.item]).find((f) => f !== undefined)
  const belts = new Set(l.cells.filter((c) => c.state.id.path === 'belt').map((c) => key(c.pos)))
  const basin = l.cells.find((c) => c.state.id.path === 'basin')
  // アイテムドレインの下の管は、設計図の外へ続くとみなすもの。ゲームでは、いくらでも受け取るクリエイティブの液体タンクへ、ポンプで抜く
  const outlets = l.cells.filter((c) => c.state.id.path === 'fluid_pipe')
  const basinFacing = basin?.state.properties.facing
  const basinFront = basin && basinFacing && isDirection(basinFacing) && basinFacing !== 'down' ? next(next(basin.pos, basinFacing), 'down') : null
  return {
    ...l,
    cells: l.cells
      // 横向きのベイスンは、できた物を自分で出す。取り出すファンネルを付けると、材料が先に抜かれる
      .filter((c) => !(basin && basin.state.properties.facing !== 'down' && c.state.id.path === 'andesite_funnel'))
      // 横向きのベイスンは、出せる先が2つ以上あると向きを変える。向いた先だけを残す
      .filter((c) => !(basin && basinFront && c.state.id.path === 'hopper' && key(c.pos) !== key(basinFront)))
      // ベルトの端の先のデポは1種類しか持てず、あとの物が届かない。何種類も入るホッパーに替える
      .map((c) => (c.state.id.path === 'depot' && (['east', 'west', 'north', 'south'] as const).map((d) => next(c.pos, d)).some((p) => belts.has(key(p))) ? hopper(c.pos) : c))
      .map((c) => {
        const p = c.state.id.path
        // 横向きのベイスンは、ホッパーには出さない
        if (basin && p === 'hopper' && basin.state.properties.facing !== 'down') return depot(c.pos)
        if (p === 'fluid_pipe') return { ...c, state: new BlockState(ResourceLocation.parse('create:mechanical_pump'), { facing: 'down', ...W }) }
        if (p === 'spout') return { ...c, nbt: spoutWater(dataVersion) }
        if (filter && (p === 'basin' || p === 'mechanical_saw')) return { ...c, nbt: nbt.compound({ ...(c.nbt ? Object.fromEntries(c.nbt.value) : {}), Filter: itemStack(filter, dataVersion) }) }
        return c
      })
      .concat(outlets.map((c) => ({ pos: next(c.pos, 'down'), state: new BlockState(ResourceLocation.parse('create:creative_fluid_tank'), { bottom: 'true', shape: 'window', top: 'true' }) }))),
    sources: [...l.sources, ...outlets.map((c) => ({ pos: c.pos, rpm: RPM }))],
    items: l.items.flatMap((i) => (GAME_ITEMS[i.item] ?? [i.item]).map((item) => ({ ...i, item }))),
  }
}

/** そのままではゲームに置けない置き方 → 理由 */
const SKIP_LAYOUTS: readonly (readonly [RegExp, string])[] = [
  [/^扇風機/, '6つの向きを一度に確かめる置き方で、モーターを付ける場所がなく、水も流れ出す。向きごとの置き方が要る'],
]

/** モーターを外側に足せるよう、置き方のまわりを1マス空ける */
const MARGIN: Vec3 = [1, 1, 1]
const at = (p: Vec3): Vec3 => addVec3(p, MARGIN)
const key = (p: Vec3): string => p.join(',')
const next = (p: Vec3, d: Direction): Vec3 => addVec3(p, directionVector(d))

const CHUTE = new BlockState(ResourceLocation.parse('create:chute'), { facing: 'down', shape: 'normal', ...W })

/**
 * シュートの形は、上から流れ込む斜めのシュートで決まる（ゲームの ChuteBlock.updateChuteState）。
 * 下向きは、流れ込むものがあれば intersection。斜めは、同じ向きのものが1つだけ流れ込むときに normal・encased で、ほかは intersection。
 * 確かめる形になるように、流れ込むシュートを置く
 */
function joiningChute(s: BlockState, c: Vec3): Cell[] {
  const { facing, shape } = s.properties
  if (!facing || !isDirection(facing) || (facing === 'down') !== (shape === 'intersection')) return []
  const from: Direction = facing === 'down' ? 'north' : facing
  return [{ pos: next(next(c, 'up'), from), state: new BlockState(CHUTE.id, { ...CHUTE.properties, facing: from }) }]
}

/** 真ん中に置く置き方の、確かめるブロックの位置 */
const CENTER: Vec3 = [4, 3, 4]

/** 受け取るファンネルは、口に触れた物を取り込む。上から落とすと口に触れないことがあるので、口の前に置く点を返す */
function touchPoint(s: BlockState): Vec3 | null {
  const facing = s.properties.facing
  if (!/^(andesite|brass)_funnel$/.test(s.id.path) || s.properties.extracting === 'true' || !facing || !isDirection(facing)) return null
  const v = directionVector(facing)
  return [0.5 + v[0] * 0.45, 0.5 + v[1] * 0.45, 0.5 + v[2] * 0.45]
}

/** 真ん中のファンネル・シュート・イジェクターの置き方 */
function centerLayout(s: BlockState): Layout | null {
  const c = CENTER
  const path = s.id.path
  const facing = s.properties.facing
  if ((path === 'andesite_funnel' || path === 'brass_funnel') && facing && isDirection(facing)) {
    const back = next(c, oppositeDirection(facing))
    const below = next(c, 'down')
    // 取り出すファンネルは後ろの入れ物に、受け取るファンネルは前に物を入れる
    const extracting = s.properties.extracting === 'true'
    const box = key(back) === key(below) || !extracting ? [] : [hopper(below)]
    const input = extracting ? back : c
    return join(cells({ pos: c, state: s }, chest(back), ...box), items('minecraft:cobblestone', input))
  }
  // 信号のブロックを横に置けるよう、スマートシュートの横は空ける
  const around = DIRECTIONS.filter((d) => d !== 'up' && (d === 'down' || path !== 'smart_chute')).map((d) => depot(next(c, d)))
  if (path === 'chute' && facing && facing !== 'down' && isDirection(facing)) {
    // 斜めのシュートは、向きの反対側の、1段下のシュートへ流す
    const lower = next(next(c, 'down'), oppositeDirection(facing))
    // 斜めのシュートの口は、交わる形でなければ閉じている。流れ込むシュートの上から入れる
    const top = joiningChute(s, c)[0]?.pos ?? c
    return join(cells({ pos: c, state: s }, { pos: lower, state: CHUTE }, depot(next(lower, 'down')), ...joiningChute(s, c)), items('minecraft:cobblestone', top))
  }
  if (path === 'chute' || path === 'smart_chute') return join(cells({ pos: c, state: s }, ...around, ...joiningChute(s, c)), items('minecraft:cobblestone', c))
  if (path === 'basin' && facing === 'down') {
    // 真下のシュートも、材料を混ぜる前に取り出す（TP-TAKE-FIRST）
    const mixer = next(next(c, 'up'), 'up')
    return join(
      cells({ pos: c, state: s }, { pos: mixer, state: new BlockState(ResourceLocation.parse('create:mechanical_mixer'), {}) }, { pos: next(c, 'down'), state: CHUTE }, hopper(next(next(c, 'down'), 'down'))),
      items('minecraft:andesite', c),
      { cells: [], items: [], sources: [{ pos: mixer, rpm: RPM }] },
    )
  }
  if (path === 'weighted_ejector') {
    return join(cells({ pos: c, state: s }, depot(next(c, 'north')), depot(next(c, 'south')), depot(next(c, 'east')), depot(next(c, 'west'))), items('minecraft:cobblestone', c), {
      cells: [],
      items: [],
      sources: [{ pos: c, rpm: RPM }],
    })
  }
  return null
}

/** 位置を int 配列で書くようになったデータの版（Minecraft 1.20.5） */
const INT_ARRAY_POS_DATA_VERSION = 3837

/** 機械アームの点の位置を、1.20.4 までの {X, Y, Z} に直す。int 配列のままだと、ゲームは点を読まない */
function oldPositions(be: RawNbt): RawNbt {
  const points = be.value.get('InteractionPoints')
  if (points?.type !== 'list') return be
  const fixed = points.value.map((p) => {
    if (p.type !== 'compound') return p
    const pos = p.value.get('Pos')
    if (pos?.type !== 'intArray') return p
    const [x, y, z] = pos.value as unknown as [number, number, number]
    return nbt.compound([...p.value, ['Pos', nbt.compound({ X: nbt.int(x), Y: nbt.int(y), Z: nbt.int(z) })] as const])
  })
  return nbt.compound([...be.value, ['InteractionPoints', nbt.list('compound', fixed)] as const])
}

/** 置き方を設計図にする。モーターを付ける場所がなければ null */
function toFixture(l: Layout, tested: string, dataVersion: number): BlueprintFixture | null {
  const size: Vec3 = [SIZE[0] + 2, SIZE[1] + 2, SIZE[2] + 2]
  const fx = blueprintFixture({ size, dataVersion })
  const used = new Map<string, BlockState>()
  const free = (p: Vec3): boolean => !used.has(key(p)) && p.every((v, i) => v >= 0 && v < size[i]!)
  const put = (p: Vec3, id: string, props: Record<string, string>, be?: ReturnType<typeof motor>): void => {
    if (be) fx.place(p, id, props, be)
    else fx.place(p, id, props)
    used.set(key(p), fx.palette[0]!)
  }
  for (const c of l.cells) {
    if (c.nbt) fx.place(at(c.pos), c.state, dataVersion < INT_ARRAY_POS_DATA_VERSION ? oldPositions(c.nbt) : c.nbt)
    else fx.place(at(c.pos), c.state)
    used.set(key(at(c.pos)), c.state)
  }
  /** 面 d の隣に、中心が rpm で回るモーターを置く */
  const drive = (p: Vec3, d: Direction, rpm: number): void => {
    const facing = oppositeDirection(d)
    put(next(p, d), 'create:creative_motor', { facing }, motor(isPositive(facing) ? rpm : -rpm))
  }
  for (const s of l.sources) {
    const p = at(s.pos)
    const block = used.get(key(p))!
    const shape = kineticShape(block.id.path, block)!
    // 空いた面がなければ、まわりに並べたデポの1つをモーターに替える（ソー・イジェクター）
    const isDepot = (q: Vec3): boolean => used.get(key(q))?.id.toString() === 'create:depot'
    const face = shape.shaftFaces.find((d) => free(next(p, d))) ?? shape.shaftFaces.find((d) => isDepot(next(p, d)))
    if (face) {
      drive(p, face, s.rpm)
      continue
    }
    if (shape.cog === 'none') return null
    const ends = axisDirections(shape.axis)
    const side = DIRECTIONS.filter((d) => directionAxis(d) !== shape.axis).find((d) => free(next(p, d)) && ends.some((e) => free(next(next(p, d), e))))
    if (!side) return null
    const cog = next(p, side)
    put(cog, 'create:cogwheel', { axis: shape.axis, ...W })
    drive(cog, ends.find((e) => free(next(cog, e)))!, -s.rpm)
  }
  // powered=true は、信号がないとゲームが false に戻す
  for (const c of l.cells) {
    if (c.state.key !== tested || c.state.properties.powered !== 'true') continue
    // シュートの上は物の入口なので空ける
    const sides: readonly Direction[] = c.state.id.path === 'smart_chute' ? ['north', 'south', 'east', 'west'] : ['up', ...DIRECTIONS]
    const side = sides.find((d) => free(next(at(c.pos), d)))
    if (!side) return null
    put(next(at(c.pos), side), 'minecraft:redstone_block', {})
  }
  return fx
}

const slug = (s: string): string => s.replace(/^create:/, '').replace(/[^a-z0-9_]+/g, '-').replace(/-+$/, '')

const turn = (quarterTurns: 1 | 3): BlockTransform => ({ translate: [0, 0, 0], quarterTurns, mirror: 'none', pivot: [4, 0, 4] })

/**
 * 粉砕ホイールの中心の、下向きでない状態の置き方。
 * valid=true の向きは、2つのホイールの並びと回る向きで決まる（CrushingWheelBlock.updateControllers）。
 * 水平の向きは、計算が物の行き先を扱わない（TP-CRUSHING-FACING）ので、物は入れず、回転と状態だけを比べる。
 * valid=false は、両側にホイールがあると下向きに直される。ホイールのない中心だけを置く
 */
function crushingCenter(s: BlockState): Layout {
  const facing = s.properties.facing as Direction
  const [c, below]: Vec3[] = [[4, 2, 4], [4, 1, 4]]
  if (s.properties.valid === 'false') return join(cells({ pos: c!, state: s }, depot(below!)), items('minecraft:gravel', c!))
  const wheel = (axis: string): BlockState => new BlockState(ResourceLocation.parse('create:crushing_wheel'), { axis })
  const pair = (axis: string, side: Direction, sign: 1 | -1): Layout => ({
    cells: [
      { pos: next(c!, oppositeDirection(side)), state: wheel(axis) },
      { pos: next(c!, side), state: wheel(axis) },
      { pos: c!, state: s },
    ],
    items: [],
    sources: [
      { pos: next(c!, oppositeDirection(side)), rpm: sign * RPM },
      { pos: next(c!, side), rpm: -sign * RPM },
    ],
  })
  if (facing === 'up') return join(pair('z', 'east', 1), cells(depot(below!)), items('minecraft:gravel', c!))
  return directionAxis(facing) === 'x' ? pair('y', 'south', facing === 'east' ? 1 : -1) : pair('y', 'east', facing === 'north' ? 1 : -1)
}

/** 熱の強さが変わらないように、クリエイティブの燃料の印を付けたブレイズバーナーの生データ（BlazeBurnerBlockEntity.tick） */
const HELD_HEAT = nbt.compound({ isCreative: nbt.byte(1) })

/**
 * 状態がゲームでそのまま残る向きに、置き方を組む。
 * ベルトのファンネルは、pushing・pulling がベルトの進む向きに垂直なときだけ、extended・retracted が平行なときだけ残る。
 * トンネルの axis は、下のベルトの向きになる。置き方のベルトは x の向きなので、合わない状態は置き方ごとまわす。
 * 置き方ではその状態が残らないなら、理由
 */
function layoutsFor(def: LayoutDef, s: BlockState, dataVersion: number): Layout[] | string {
  const path = s.id.path
  const { axis, facing, shape } = s.properties
  let alongZ = false
  if (/_belt_funnel$/.test(path)) {
    const across = shape === 'pushing' || shape === 'pulling'
    if (/^デポの上/.test(def.name)) return across ? def.build(s) : 'ベルトの上でだけ残る形'
    if (shape === 'extended' && dataVersion < DATA_VERSION_1_20_1) return 'ゲームに置くと retracted に変わった（2026-12-27、0.5.1-f）。残る条件をまだ調べていない'
    alongZ = (facing === 'north' || facing === 'south') !== across
  }
  if (/_tunnel$/.test(path)) {
    if (shape !== 'straight') return '見た目だけの形で、まわりのベルトとトンネルからゲームが決める。計算は読まない'
    alongZ = axis === 'z'
  }
  if (path === 'blaze_burner' && s.properties.blaze !== 'none') {
    return def.build(s).map((l) => ({ ...l, cells: l.cells.map((c) => (c.state === s ? { ...c, nbt: HELD_HEAT } : c)) }))
  }
  if (path === 'crushing_wheel_controller' && s.properties.facing !== 'down') return [crushingCenter(s)]
  if (path === 'crushing_wheel_controller' && s.properties.valid === 'false') {
    // 2つのホイールが同じ向きに回るか、止まっているときの状態（ゲームの CrushingWheelBlock.updateControllers）
    return def.build(s).map((l) => ({ ...l, sources: l.sources.map((x) => ({ ...x, rpm: Math.abs(x.rpm) })) }))
  }
  if (!alongZ) return def.build(s)
  return def.build(transformCreateState(s, turn(3)) ?? s).map((l) => transformLayout(l, turn(1)))
}

/** 状態1つの試験台。作れなければ理由 */
export function itemStateRigs(state: BlockState, dataVersion: number): { readonly rigs: ItemStateRig[]; readonly reason: string } {
  const id = state.id.toString()
  const sources: { name: string; layouts: Layout[] }[] = []
  if (id === 'create:chute' && state.properties.facing !== 'down' && state.properties.shape === 'window') {
    return { rigs: [], reason: '斜めのシュートは窓にならない。まわりが変わると、ゲームが normal に直す（ChuteBlock.updateChuteState）' }
  }
  const center = centerLayout(state)
  if (center) sources.push({ name: '真ん中に置く', layouts: [center] })
  let reason = '置き方がない'
  for (const def of LAYOUTS) {
    if (!def.ids.includes(id)) continue
    const skip = SKIP_LAYOUTS.find(([p]) => p.test(def.name))
    if (skip) reason = skip[1]
    else {
      const layouts = layoutsFor(def, state, dataVersion)
      if (typeof layouts === 'string') reason = layouts
      else sources.push({ name: def.name, layouts })
    }
  }
  const rigs = sources.flatMap(({ name, layouts }, d) =>
    layouts.map((l) => forGame(l, dataVersion)).flatMap((l, i): ItemStateRig[] => {
      if (!toFixture(l, state.key, dataVersion)) {
        reason = 'モーターか信号を付ける場所がない'
        return []
      }
      return [
        {
          id: `item-${slug(state.key)}--${d}-${i}`,
          states: [...new Set([state.key, ...l.cells.filter((c) => c.state.id.path === 'depot').map((c) => c.state.key)])],
          title: `${state.key}：${name}（${i + 1}）`,
          build: () => toFixture(l, state.key, dataVersion)!,
          ports: l.items.map((p, n) => ({ ...itemInput(at(p.pos), p.item, 1), id: `input-${n}` })),
          touch: l.items.map((p) => (key(p.pos) === key(CENTER) ? touchPoint(state) : null)),
        },
      ]
    }),
  )
  return { rigs, reason: rigs.length ? '' : reason }
}

/** 水を入れたクリエイティブの液体タンクの生データ */
export const creativeWaterTank = (dataVersion: number): RawNbt => nbt.compound({ TankContent: bucketOfWater(dataVersion), Size: nbt.int(1), Height: nbt.int(1) })

/** 水入りバケツだけを通す、真鍮のファンネルの生データ */
export const waterBucketFilter = (dataVersion: number): RawNbt =>
  nbt.compound({ Filter: itemStack('minecraft:water_bucket', dataVersion), FilterAmount: nbt.int(64), UpTo: nbt.byte(1) })

/** 液体を通すブロックの、状態1つの試験台。作れなければ理由 */
export function fluidStateRigs(state: BlockState, dataVersion: number): { readonly rigs: ItemStateRig[]; readonly reason: string } {
  const layouts = fluidLayouts(state, creativeWaterTank(dataVersion), waterBucketFilter(dataVersion))
  if (typeof layouts === 'string') return { rigs: [], reason: layouts }
  const rigs = layouts.map(({ name, layout }, i): ItemStateRig => ({
    id: `fluid-${slug(state.key)}--${i}`,
    states: [state.key],
    title: `${state.key}：${name}`,
    build: () => toFixture(layout, state.key, dataVersion)!,
    ports: layout.items.map((p, n) => ({ ...itemInput(at(p.pos), p.item, 1), id: `input-${n}` })),
    touch: layout.items.map(() => null),
  }))
  return { rigs, reason: '' }
}

/** ベルトに物を載せる試験台。回転の試験台（stateRigs.ts）と同じ掛け方で、両端の先にデポを置き、両方の向きに回す */
export function beltItemRigs(dataVersion: number): ItemStateRig[] {
  return [RPM, -RPM].flatMap((rpm) =>
    beltLayouts(dataVersion, rpm, true).map((b) => ({
      id: `item-belt--${b.name}-${rpm > 0 ? 'p' : 'm'}`,
      states: b.states,
      title: `ベルトに物を載せる：${b.title}、モーター ${rpm} RPM`,
      build: b.build,
      ports: [{ ...itemInput(b.middle, 'minecraft:cobblestone', 1), id: 'input-0' }],
      touch: [null],
    })),
  )
}

/** 真鍮のファンネルのフィルターの数（TP-EXACT-AMOUNT）。デポの物を、下のホッパーへ取り出すか。upTo が null なら UpTo を書かない */
export function filterAmountRigs(dataVersion: number): ItemStateRig[] {
  const cases: readonly { readonly amount: number; readonly upTo: 0 | 1 | null; readonly item: string }[] = [
    { amount: 64, upTo: 0, item: 'minecraft:water_bucket' },
    { amount: 64, upTo: null, item: 'minecraft:water_bucket' },
    { amount: 64, upTo: 1, item: 'minecraft:water_bucket' },
    { amount: 1, upTo: 0, item: 'minecraft:cobblestone' },
    { amount: 0, upTo: 0, item: 'minecraft:cobblestone' },
  ]
  const funnel = new BlockState(ResourceLocation.parse('create:brass_funnel'), { extracting: 'true', facing: 'east', powered: 'false', waterlogged: 'false' })
  const beside = next(CENTER, 'east')
  return cases.map(({ amount, upTo, item }) => {
    const filter = nbt.compound({ FilterAmount: nbt.int(amount), ...(upTo === null ? {} : { UpTo: nbt.byte(upTo) }) })
    const layout = join(cells(depot(CENTER), { pos: beside, state: funnel, nbt: filter }, hopper(next(beside, 'down'))), items(item, CENTER))
    return {
      id: `amount-${amount}-${upTo ?? 'none'}-${slug(item).replace('minecraft-', '')}`,
      states: [funnel.key],
      title: `真鍮のファンネルの数 ${amount}、UpTo ${upTo ?? 'なし'}：${item}`,
      build: () => toFixture(layout, funnel.key, dataVersion)!,
      ports: [{ ...itemInput(at(CENTER), item, 1), id: 'input-0' }],
      touch: [null],
    }
  })
}

/** 扇風機の風で加工する試験台 */
export function fanStateRigs(dataVersion: number): ItemStateRig[] {
  const only = (item: string): RawNbt => nbt.compound({ Filter: itemStack(item, dataVersion), FilterAmount: nbt.int(64), UpTo: nbt.byte(1) })
  return fanLayouts(only).map((l) => ({
    id: `fan-${l.name}`,
    states: l.states,
    title: `扇風機：${l.name}`,
    build: () => toFixture(l.layout, '', dataVersion)!,
    ports: l.layout.items.map((p, n) => ({ ...itemInput(at(p.pos), p.item, 1), id: `input-${n}` })),
    touch: l.layout.items.map(() => l.touch),
  }))
}
