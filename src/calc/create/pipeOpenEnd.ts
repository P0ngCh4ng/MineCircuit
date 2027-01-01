// 管の口の先が開いた口か（docs/create-throughput.md「TP-PUMP-OPEN-END」。#322）と、開いた口が液体を受け取るか（TP-PUMP-OPEN-SINK。#332）。
// 口の先が管・ポンプ・液体を出し入れするブロックでないときに、蜂の巣と大釜、面の固さ、置き換えられるか・水浸しにできるかで決める。
// 面の固さはゲームの当たり判定（コードの中にある）を、名前とプロパティとブロックのタグの表にしたもの。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, isDirection, oppositeDirection, type Direction } from '../../domain/direction'
import type { CreateAddonContact } from './createAddons'
import type { CreateTags } from './createBlockTags'
import { CREATE_RULES, type CauldronRule, type CreateVersion } from './createVersion'
import { POTION_FLUID, stillFluid } from './fluidIds'
import { clockwise } from './kineticBlocks'

/** 置き換えられるブロック（1.18 の `Material.isReplaceable`、1.20 からの `canBeReplaced`。どちらも同じ顔ぶれ）。壊せない `light` は入れない */
const REPLACEABLE = new Set([
  'air',
  'cave_air',
  'void_air',
  'structure_void',
  'water',
  'lava',
  'bubble_column',
  'fire',
  'soul_fire',
  'snow',
  'grass',
  'short_grass',
  'tall_grass',
  'fern',
  'large_fern',
  'dead_bush',
  'vine',
  'glow_lichen',
  'hanging_roots',
  'nether_sprouts',
  'crimson_roots',
  'warped_roots',
  'seagrass',
  'tall_seagrass',
])

/** 液体を出し入れする機能がなくても管がつながる大釜。0.5.1-g からと 6.0 は3つ（`canProvideFluidWithoutCapability`）、0.5.1-f までは `minecraft:cauldrons` のタグ */
const CAULDRONS: Readonly<Record<CauldronRule, ReadonlySet<string>>> = {
  full: new Set(['cauldron', 'water_cauldron', 'lava_cauldron']),
  any: new Set(['cauldron', 'water_cauldron', 'lava_cauldron', 'powder_snow_cauldron']),
}

/** 下の面だけが固いブロック（焚き火・スカルクセンサー・スカルクシュリーカー・Create の列車の駅。Create の座席と線路は shapeOf で見る） */
const BOTTOM_SOLID = new Set(['campfire', 'soul_campfire', 'sculk_sensor', 'calibrated_sculk_sensor', 'sculk_shrieker', 'track_station'])
/** 全部の面が固い、水浸しにできるブロック（マングローブの根・バリア・Create のカートの組み立て機・台車・ローラー。銅の格子は名前で見る） */
const FULL_SOLID = new Set(['mangrove_roots', 'barrier', 'cart_assembler', 'small_bogey', 'large_bogey', 'mechanical_roller'])
/** 操縦席と、仕掛けの操作盤 */
const CONTROL_SEATS = new Set(['controls', 'contraption_controls'])
const COPPER_GRATE = /^(waxed_)?(exposed_|weathered_|oxidized_)?copper_grate$/

/** facing のプロパティの向き。なければ null */
function facingOf(state: BlockState): Direction | null {
  const f = state.properties.facing
  return f !== undefined && isDirection(f) ? f : null
}

/** 名前の終わりか、本体のブロックのタグで決まる形（#332） */
function isShape(path: string, id: string, suffix: string, tag: 'minecraft:slabs' | 'minecraft:stairs' | 'minecraft:trapdoors', tags: CreateTags | undefined): boolean {
  return path.endsWith(suffix) || tags?.block(tag, id) === true
}

/**
 * 当たり判定が覆う面（`BlockHelper.hasBlockSolidSide`。葉は固くない）。表とタグで決まらなければ null。
 * tags は本体のブロックのタグ（`minecraft:slabs` など。#332）。なければ名前の終わりだけで決める
 */
function shapeOf(state: BlockState, tags: CreateTags | undefined, version: CreateVersion): readonly Direction[] | null {
  const path = state.id.path
  const id = state.id.toString()
  const p = state.properties
  if (FULL_SOLID.has(path) || COPPER_GRATE.test(path)) return DIRECTIONS
  // 線路は、坂（ae・an・as・aw）だけ板の形が違う
  if (BOTTOM_SOLID.has(path) || path.endsWith('_seat') || (path === 'track' && !p.shape?.startsWith('a'))) return ['down']
  // コピーキャットのパネルは、facing の反対の面に付いた板。facing がなければゲームの初期値の上
  if (path === 'copycat_panel') return [oppositeDirection(facingOf(state) ?? 'up')]
  // 足場は、上に立てる板だけを当たり判定とみる（本体と、Create の金属の足場 `_scaffolding`）
  if (path.endsWith('scaffolding')) return ['up']
  if (path === 'snow') return Number(p.layers ?? '1') >= 2 ? ['down'] : []
  // 葉はどの面も固くない（hasBlockSolidSide は BlockTags.LEAVES を除く）
  if (tags?.block('minecraft:leaves', id)) return []
  if (isShape(path, id, '_slab', 'minecraft:slabs', tags)) return p.type === 'double' ? DIRECTIONS : p.type === 'top' ? ['up'] : ['down']
  const facing = facingOf(state)
  if (isShape(path, id, '_stairs', 'minecraft:stairs', tags)) {
    const faces: Direction[] = [p.half === 'top' ? 'up' : 'down']
    if (!facing) return faces
    const shape = p.shape ?? 'straight'
    if (shape === 'straight' || shape.startsWith('inner_')) faces.push(facing)
    if (shape === 'inner_left') faces.push(oppositeDirection(clockwise(facing)))
    if (shape === 'inner_right') faces.push(clockwise(facing))
    return faces
  }
  if (isShape(path, id, '_trapdoor', 'minecraft:trapdoors', tags)) {
    if (p.open === 'true') return facing ? [oppositeDirection(facing)] : []
    return [p.half === 'top' ? 'up' : 'down']
  }
  if (path === 'mechanical_piston_head') return facing ? [facing] : []
  // 6.0 の操縦席と操作盤は、背の高い当たり判定を別に持つ。0.5.1 は見た目の形のまま
  if (CONTROL_SEATS.has(path)) return facing && version === '6.0' ? [oppositeDirection(facing)] : []
  // ファクトリーゲージは、付いた面に板がある
  if (path === 'factory_gauge') return p.face === 'floor' ? ['down'] : p.face === 'ceiling' ? ['up'] : facing ? [oppositeDirection(facing)] : []
  if (path.endsWith('ladder')) return facing ? [oppositeDirection(facing)] : []
  return null
}

/**
 * 当たり判定が side の面をすき間なく覆うか（`BlockHelper.hasBlockSolidSide`。葉は固くない）。
 * 表にないブロックは固くないとみなす（このアプリの決めごと。開いた口になりうるのは置き換えられるか水浸しにできるブロックだけ）
 */
export function solidFaces(state: BlockState, tags?: CreateTags, version: CreateVersion = '6.0'): readonly Direction[] {
  return shapeOf(state, tags, version) ?? []
}

/**
 * Minecraft と Create でない Mod のブロックのうち、液体を出し入れしないと分かるもの（TP-PUMP-OPEN-END。#332）：
 * Mod の液体のブロック、葉（タグ `minecraft:leaves`）、ハーフブロック・階段・トラップドア（名前の終わりかタグ）。
 * ほかの Mod のブロックは、液体を出し入れするブロックとみなす（TP-PUMP-PRESSURE の 2）
 */
export function plainModBlock(state: BlockState, tags: CreateTags): boolean {
  const path = state.id.path
  const id = state.id.toString()
  return (
    tags.fluidBlock(id) ||
    tags.block('minecraft:leaves', id) ||
    isShape(path, id, '_slab', 'minecraft:slabs', tags) ||
    isShape(path, id, '_stairs', 'minecraft:stairs', tags) ||
    isShape(path, id, '_trapdoor', 'minecraft:trapdoors', tags)
  )
}

/** 置き換えられるブロックか。Mod の液体のブロック（Modpack の液体のタグに同じ ID の液体があるもの）も入る（#332） */
function replaceable(state: BlockState, tags: CreateTags): boolean {
  return (state.id.namespace === 'minecraft' && REPLACEABLE.has(state.id.path)) || tags.fluidBlock(state.id.toString())
}

/**
 * 管の口の先のブロック state が開いた口か（`isOpenEnd` の、管・ポンプ・液体を出し入れするブロックを除いた残り。TP-PUMP-OPEN-END）。
 * side は、そのブロックの、管に向いた面。contact はアドオンの表の答え（面の固さと、液体のブロックか。AD-CONTACT）
 */
export function isOpenEndBlock(
  state: BlockState,
  side: Direction,
  version: CreateVersion,
  tags: CreateTags,
  contact: CreateAddonContact | null = null,
  cauldrons: CauldronRule = CREATE_RULES[version].cauldrons,
): boolean {
  const id = state.id.toString()
  const vanilla = state.id.namespace === 'minecraft'
  // 蜂の巣（honey_level）と大釜
  if (state.properties.honey_level !== undefined || (vanilla && CAULDRONS[cauldrons].has(state.id.path))) return true
  // 面が固ければ開いた口でない。扇風機を通すブロックは固さを見ない
  if ((contact?.solid ?? solidFaces(state, tags, version)).includes(side) && !tags.block('create:fan_transparent', id)) return false
  return contact?.fluidBlock !== undefined || contact?.replaceable === true || replaceable(state, tags) || state.properties.waterlogged !== undefined
}

const WATER = 'minecraft:water'
const LAVA = 'minecraft:lava'

/**
 * ブロックの形のない液体（`FluidHelper.hasBlockState` が false。TP-PUMP-OPEN-SINK）。薬とお茶は `virtualFluid`。
 * 6.0 は NeoForge の牛乳、0.5.1 は milk-lib の牛乳（Create は置ける形を足す `enableMilkPlacing` を呼ばない）
 */
const NO_BLOCK_FLUIDS: Readonly<Record<CreateVersion, ReadonlySet<string>>> = {
  '6.0': new Set([POTION_FLUID, 'create:tea', 'minecraft:milk']),
  '0.5.1': new Set([POTION_FLUID, 'create:tea', 'milk:still_milk']),
}
const MILK = new Set(['minecraft:milk', 'milk:still_milk'])
/** ブロックの形があると分かっている液体（本体の水・溶岩、Create のハチミツ・チョコレート。`standardFluid`） */
const BLOCK_FLUIDS = new Set([WATER, LAVA, 'create:honey', 'create:chocolate'])

/** 液体（水源の ID）がブロックの形を持たないか（TP-PUMP-OPEN-SINK。ホースプーリーは受け取らない。#332） */
export function noBlockForm(fluid: string, version: CreateVersion): boolean {
  return NO_BLOCK_FLUIDS[version].has(stillFluid(fluid))
}

/** 開いた口が 1 tick に受け取る量（mB。Infinity は限りなく）と、仮定に載せる文 */
export interface OpenEndIntake {
  readonly perTick: number
  readonly notes: readonly string[]
}

/** 開いた口の決め方：版・タグ・設定の `pipesPlaceFluidSourceBlocks` */
export interface OpenEndOptions {
  readonly version: CreateVersion
  readonly tags: CreateTags
  readonly placeSources: boolean
  /** 先のブロックについての、アドオンの表の答え（AD-CONTACT） */
  readonly contact?: CreateAddonContact | null
}

const NONE: OpenEndIntake = { perTick: 0, notes: [] }
const MILK_NOTE = '牛乳はブロックの形がないとして、開いた口で 1 tick に 1 mB ずつ消えるとした（牛乳を置けるようにする Mod があると、限りなく消える）'
const HOT_NOTE = '暑い次元（ネザーなど）ではないとした。暑い次元では、水のタグの液体は開いた口で置かれずに消え続ける'

/** ブロックの中の液体（水浸しは水の水源）。なければ null */
function fluidIn(state: BlockState, tags: CreateTags, own: string | undefined): { readonly id: string; readonly source: boolean } | null {
  const id = state.id.toString()
  if (state.properties.waterlogged === 'true' || id === 'minecraft:bubble_column') return { id: WATER, source: true }
  if (own !== undefined || tags.fluidBlock(id)) return { id: own ?? id, source: (state.properties.level ?? '0') === '0' }
  return null
}

/**
 * 開いた口の先のブロック state（null は空き）に、液体 fluid を置こうとしたとき、しばらく動かしたあとに 1 tick に受け取る量
 * （TP-PUMP-OPEN-SINK。`OpenEndedPipe.provideFluidToSpace`・`OpenEndFluidHandler.fill`）。置ける液体は水源を置くと受け取らなくなるので 0。
 * ブロックの形のない液体は 1 tick に 1 mB 消え（開いた口の効き目のある液体）、設定で水源を置かないときは限りなく消える
 */
export function openEndIntake(state: BlockState | null, fluid: string, options: OpenEndOptions): OpenEndIntake {
  const f = stillFluid(fluid)
  const { version, tags } = options
  const waterlog = state !== null && state.properties.waterlogged !== undefined
  const own = options.contact?.fluidBlock
  if (state !== null && !waterlog && own === undefined && !options.contact?.replaceable && !replaceable(state, tags)) return NONE
  // 形のない液体は置かずに消える。どれも開いた口の効き目を持つので、1回に 1 mB（Fabric は 81 droplet）
  if (NO_BLOCK_FLUIDS[version].has(f)) return { perTick: 1, notes: MILK.has(f) ? [MILK_NOTE] : [] }
  const here = state ? fluidIn(state, tags, own) : null
  // 水源・別の液体（混ざる反応だけ）には置かない。0.5.1 は ID をそのまま比べるので、流れる液体があれば置かない
  if (here && (here.source || stillFluid(here.id) !== f || version === '0.5.1')) return NONE
  if (waterlog && f !== WATER) return NONE
  // 設定で水源を置かないなら、置かずに消す（0.5.1 は水浸しにしたあとで見る）
  if (!options.placeSources && (version === '6.0' || !waterlog)) return { perTick: Infinity, notes: [] }
  const notes: string[] = []
  if (tags.fluid('minecraft:water', f)) notes.push(HOT_NOTE)
  if (!BLOCK_FLUIDS.has(f)) notes.push(`${f} はブロックの形があるとして、開いた口で置かれたあとは受け取らないとした`)
  return { perTick: 0, notes }
}
