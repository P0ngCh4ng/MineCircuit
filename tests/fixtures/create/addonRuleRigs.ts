// アドオンの、回転の値のほかの規則の試験台（docs/create-verification.md「アドオンの規則をゲームと比べる」。#237）。
// 液体の機械・離れた送信機・物を処理する機械・熱・砲台を、条件を1つずつ変えて並べる。Create Astral（1.18.2）のサーバーで比べる。
import { BlockState } from '../../../src/domain/blockState'
import { directionAxis, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { ResourceLocation } from '../../../src/domain/resourceLocation'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import type { BlueprintFixture } from '../blueprintFixture'
import { creativeTank } from './conditionRigs/boilerFlow'
import { fluidStateRigs } from './itemStateRigs'
import { itemInput, motor, rig, RIG_DATA_VERSION, W } from './rigHelpers'

export interface AddonRuleRig {
  readonly id: string
  readonly title: string
  readonly rules: readonly string[]
  readonly build: () => BlueprintFixture
  /** 計算に使う設計図。ゲームの中で操作したあとの生データを足したもの。なければ build と同じ */
  readonly saved?: () => BlueprintFixture
  readonly ports?: readonly VirtualPort[]
  /** ゲームに置いたあとの操作 */
  readonly actions?: readonly { readonly pos: Vec3; readonly block: string; readonly wait: number }[]
  /** チャンクローダーの位置と、読み込んだままにするチャンクの半径 */
  readonly loader?: { readonly pos: Vec3; readonly radius: number }
}

// ---- 試験台だけのレシピ ----

const NS = 'minecircuit_check'
const fluid = (id: string, amount: number) => ({ fluid: id, amount })
const centrifuging = (from: string, used: number, made: number) => ({
  type: 'estrogen:centrifuging',
  ingredients: [{ ...fluid(from, used), nbt: {} }],
  results: [fluid('minecraft:lava', made)],
})
const melting = (item: string, heatRequirement?: string) => ({
  type: 'createbigcannons:melting',
  ingredients: [{ item }],
  results: [fluid('minecraft:lava', 810)],
  processingTime: 20,
  ...(heatRequirement ? { heatRequirement } : {}),
})
const burning = (id: string, superheated: boolean) => ({ type: 'createaddition:liquid_burning', input: fluid(id, 81000), burnTime: 48000, superheated })

/** 熱の条件ごとの、溶かす物 */
const MELTED = { none: 'minecraft:cobblestone', heated: 'minecraft:andesite', superheated: 'minecraft:diorite' } as const
type MeltedHeat = keyof typeof MELTED

const RECIPES: Readonly<Record<string, unknown>> = {
  centrifuge_equal: centrifuging('minecraft:water', 810, 810),
  centrifuge_more: centrifuging('create:chocolate', 810, 1620),
  centrifuge_less: centrifuging('create:honey', 1620, 810),
  centrifuge_large: centrifuging('create:tea', 8100, 8100),
  rolling: { type: 'createaddition:rolling', input: { item: 'minecraft:cobblestone' }, result: { item: 'minecraft:gravel', count: 1 } },
  charging: { type: 'createaddition:charging', input: { item: 'minecraft:cobblestone' }, result: { item: 'minecraft:gravel', count: 1 }, energy: 4000 },
  burning_normal: burning('create:honey', false),
  burning_super: burning('create:chocolate', true),
  melting_none: melting(MELTED.none),
  melting_heated: melting(MELTED.heated, 'heated'),
  melting_superheated: melting(MELTED.superheated, 'superheated'),
}

/** 試験台が使うレシピ。Modpack のフォルダからの相対パス → 中身 */
export function addonRuleFiles(): Map<string, string> {
  return new Map(Object.entries(RECIPES).map(([name, json]) => [`kubejs/data/${NS}/recipes/${name}.json`, JSON.stringify(json)]))
}

// ---- 部品 ----

export const go = (pos: Vec3, d: Direction, n = 1): Vec3 => {
  const v = directionVector(d)
  return addVec3(pos, [v[0] * n, v[1] * n, v[2] * n])
}
const spin = (fx: BlueprintFixture, pos: Vec3, facing: Direction, rpm: number): BlueprintFixture => fx.place(pos, 'create:creative_motor', { facing }, motor(rpm))
const TANK = { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }

/** 1ブロックの液体タンク。中身は 8 バケツか、空 */
export function tank(fx: BlueprintFixture, pos: Vec3, content: string | null): BlueprintFixture {
  const inside: Record<string, NbtTag> = content === null ? {} : { TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(content) }), Amount: nbt.long(648000n) }) }
  return fx.place(pos, 'create:fluid_tank', TANK, nbt.compound({ id: nbt.string('create:fluid_tank'), Size: nbt.int(1), Height: nbt.int(1), ...inside }))
}

/** pos に置いて toward へ送るポンプと、side の側から回す歯車とモーター。モーターは吸う側に置く */
export function pump(fx: BlueprintFixture, pos: Vec3, toward: Direction, side: Direction, rpm = 64): BlueprintFixture {
  const cog = go(pos, side)
  const back = oppositeDirection(toward)
  const positive = toward === 'east' || toward === 'south' || toward === 'up'
  fx.place(pos, 'create:mechanical_pump', { facing: toward, ...W }).place(cog, 'create:cogwheel', { axis: directionAxis(toward), ...W })
  return spin(fx, go(cog, back), toward, positive ? rpm : -rpm)
}

export const pipe = (...open: Direction[]) => ({
  ...Object.fromEntries((['north', 'south', 'east', 'west', 'up', 'down'] as const).map((d) => [d, String(open.includes(d))])),
  ...W,
})

/** 東隣から吸い、デポの上のバケツに入れる。source に液体があれば、バケツの中身が変わる。デポの位置を返す */
function bucketTest(fx: BlueprintFixture, source: Vec3): Vec3 {
  pump(fx, go(source, 'east'), 'east', 'south')
  const bend = go(source, 'east', 2)
  const spout = go(bend, 'north')
  const depot = go(spout, 'down', 2)
  fx.place(bend, 'create:fluid_pipe', pipe('west', 'north')).place(spout, 'create:spout').place(depot, 'create:depot')
  return depot
}
const bucketAt = (source: Vec3): VirtualPort => itemInput(addVec3(source, [2, -2, -1]), 'minecraft:bucket', 1)

// ---- Copycats+ の管 ----

/** Create の管の状態ごとの試験台の、管を全部コピーの管に替えたもの */
function copycatPipes(): AddonRuleRig[] {
  const bools = ['true', 'false']
  const pipes = bools.flatMap((north) =>
    bools.flatMap((south) => bools.flatMap((east) => bools.flatMap((west) => bools.flatMap((up) => bools.map((down) => ({ north, south, east, west, up, down, ...W })))))),
  )
  const glass = (['x', 'y', 'z'] as const).flatMap((axis) => bools.map((alt) => ({ axis, alt, ...W })))
  const states = [...pipes.map((p) => ({ path: 'fluid_pipe', props: p })), ...glass.map((p) => ({ path: 'glass_fluid_pipe', props: p }))]
  return states.flatMap(({ path, props }) =>
    fluidStateRigs(new BlockState(ResourceLocation.parse(`create:${path}`), props), RIG_DATA_VERSION).rigs.map((r) => ({
      id: `cc-${r.id}`,
      title: `コピーの管：${r.title}`,
      rules: ['AD-CC-PIPE'],
      build: () => {
        const fx = r.build()
        for (const b of fx.sortedBlocks()) {
          if (b.state.id.path === 'fluid_pipe' || b.state.id.path === 'glass_fluid_pipe') fx.place(b.pos, `copycats:copycat_${b.state.id.path}`, b.state.properties)
        }
        return fx
      },
      ports: r.ports,
    })),
  )
}

// ---- Ender Transmission ----

const ET = 'createendertransmission'
/** 送信機の組。null は設定していないもの */
type Key = readonly [channel: number, password: string] | null

export function transmitter(fx: BlueprintFixture, pos: Vec3, kind: 'energy' | 'item' | 'fluid', key: Key, facing: Direction = 'east'): BlueprintFixture {
  const id = `${ET}:${kind}_transmitter`
  const data: Record<string, NbtTag> = key === null ? {} : { ForgeData: nbt.compound({ channel: nbt.int(key[0]), password: nbt.string(key[1]) }) }
  return fx.place(pos, id, kind === 'energy' ? { facing } : {}, nbt.compound({ id: nbt.string(id), ...data }))
}

/** 組の違い。合言葉は、ほかの試験台とつながらないように、試験台ごとに変える */
const KEYS: readonly { readonly name: string; readonly keys: (id: string) => readonly [Key, Key] }[] = [
  { name: 'same', keys: (id) => [[3, id], [3, id]] },
  { name: 'channel', keys: (id) => [[3, id], [4, id]] },
  { name: 'password', keys: (id) => [[3, id], [3, `${id}-2`]] },
  { name: 'one-password', keys: (id) => [[3, id], [3, '']] },
]

function energyRig(id: string, keys: readonly [Key, Key], facings: readonly [Direction, Direction] = ['east', 'east']): AddonRuleRig {
  return {
    id,
    title: `回転の送信機：${id}`,
    rules: ['AD-ET-CHANNEL', 'AD-ET-ENERGY'],
    build: () => {
      const [a, b]: [Vec3, Vec3] = [[3, 3, 3], [9, 3, 3]]
      const fx = rig().size([12, 7, 7])
      spin(fx, go(a, oppositeDirection(facings[0])), facings[0], 32)
      transmitter(fx, a, 'energy', keys[0], facings[0])
      transmitter(fx, b, 'energy', keys[1], facings[1])
      return fx.place(go(b, facings[1]), 'create:shaft', { axis: directionAxis(facings[1]), ...W })
    },
  }
}

const FACINGS: readonly Direction[] = ['north', 'south', 'east', 'west', 'up', 'down']

/** 3台を1組にし、3台目の先から、別の組でもう1回送る */
const ENERGY_CHAIN: AddonRuleRig = {
  id: 'et-energy-chain',
  title: '回転の送信機：3台の組から、別の組へ送る',
  rules: ['AD-ET-CHANNEL', 'AD-ET-ENERGY'],
  build: () => {
    const fx = rig().size([16, 4, 7])
    spin(fx, [1, 1, 1], 'east', 32)
    transmitter(fx, [2, 1, 1], 'energy', [1, 'chain'])
    transmitter(fx, [6, 1, 1], 'energy', [1, 'chain'])
    fx.place([7, 1, 1], 'create:shaft', { axis: 'x', ...W })
    transmitter(fx, [6, 1, 5], 'energy', [1, 'chain'])
    fx.place([7, 1, 5], 'create:shaft', { axis: 'x', ...W })
    transmitter(fx, [8, 1, 5], 'energy', [2, 'chain'])
    transmitter(fx, [13, 1, 5], 'energy', [2, 'chain'])
    return fx.place([14, 1, 5], 'create:shaft', { axis: 'x', ...W })
  },
}

const HOPPER_DOWN = { enabled: 'true', facing: 'down' }

function itemRig(id: string, keys: readonly [Key, Key]): AddonRuleRig {
  return {
    id,
    title: `物の送信機：${id}`,
    rules: ['AD-ET-CHANNEL', 'AD-ET-ITEM'],
    build: () => {
      const fx = rig().size([9, 5, 3]).place([1, 3, 1], 'minecraft:hopper', HOPPER_DOWN)
      transmitter(fx, [1, 2, 1], 'item', keys[0])
      transmitter(fx, [6, 3, 1], 'item', keys[1])
      // 組が違う試験台には、同じ組の送信機も置き、送ったことを確かめる
      if (keys[0] && keys[1] && keys[0].join() !== keys[1].join()) transmitter(fx, [3, 3, 1], 'item', keys[0]).place([3, 2, 1], 'minecraft:hopper', HOPPER_DOWN)
      return fx.place([6, 2, 1], 'minecraft:hopper', HOPPER_DOWN)
    },
    ports: [itemInput([1, 3, 1], 'minecraft:cobblestone', 1)],
  }
}

function fluidRig(id: string, keys: readonly [Key, Key], sent: readonly string[] = ['minecraft:lava']): AddonRuleRig {
  const out: Vec3 = [8, 3, 3]
  return {
    id,
    title: `液体の送信機：${id}`,
    rules: ['AD-ET-CHANNEL', 'AD-ET-FLUID'],
    build: () => {
      const fx = rig().size([13, 5, 12])
      sent.forEach((f, i) => {
        const z = 3 + i * 5
        creativeTank(fx, [1, 3, z], f)
        pump(fx, [2, 3, z], 'east', 'south')
        transmitter(fx, [3, 3, z], 'fluid', keys[0])
      })
      transmitter(fx, out, 'fluid', keys[1])
      bucketTest(fx, out)
      return fx
    },
    ports: [bucketAt(out)],
  }
}

const TRANSMITTERS: readonly AddonRuleRig[] = [
  ...KEYS.flatMap(({ name, keys }) => {
    const id = (kind: string) => `et-${kind}-${name}`
    return [energyRig(id('energy'), keys(id('energy'))), itemRig(id('item'), keys(id('item'))), fluidRig(id('fluid'), keys(id('fluid')))]
  }),
  // 設定していない送信機は、チャンネル 0・合言葉なしと同じ。ほかの試験台はどれも合言葉を持つか、チャンネルが違う
  energyRig('et-energy-default', [null, [0, '']]),
  itemRig('et-item-default', [null, [0, '']]),
  fluidRig('et-fluid-default', [null, [0, '']]),
  fluidRig('et-fluid-two', [[3, 'two'], [3, 'two']], ['minecraft:lava', 'minecraft:lava']),
  ...FACINGS.flatMap((a) => (['east', 'west', 'up', 'south'] as const).map((b) => energyRig(`et-energy-${a}-${b}`, [[5, `${a}-${b}`], [5, `${a}-${b}`]], [a, b]))),
  ENERGY_CHAIN,
]

/** チャンクローダーの試験台。まわりのチャンクの読み込みを消すので、ほかの試験台とは別に動かし、間を5チャンクより広く空ける */
export const LOADER_RIGS: readonly AddonRuleRig[] = [
  { rpm: 0, radius: 0 },
  { rpm: 16, radius: 0 },
  { rpm: 127, radius: 0 },
  { rpm: 128, radius: 1 },
  { rpm: -128, radius: 1 },
  { rpm: 255, radius: 1 },
  { rpm: 256, radius: 2 },
  { rpm: -256, radius: 2 },
].map(({ rpm, radius }) => {
  const pos: Vec3 = [40, 2, 40]
  return {
    id: `et-loader-${rpm}`,
    title: `チャンクローダー：${rpm} RPM`,
    rules: ['AD-ET-LOADER'],
    build: () => {
      const fx = rig().size([80, 4, 80]).place(pos, `${ET}:chunk_loader`)
      return rpm === 0 ? fx : spin(fx, go(pos, 'down'), 'up', rpm)
    },
    loader: { pos, radius },
  }
})

// ---- 遠心分離機 ----

const CENTRIFUGE: Vec3 = [3, 4, 3]

function centrifugeRig(id: string, title: string, o: { rpm?: number; saved?: string; piped?: string; pumpRpm?: number; creative?: string; above?: boolean }): AddonRuleRig {
  const below = go(CENTRIFUGE, 'down')
  const above = go(CENTRIFUGE, 'up')
  return {
    id: `es-${id}`,
    title: `遠心分離機：${title}`,
    rules: ['AD-ES-SPEED', 'AD-ES-FLUID'],
    build: () => {
      const fx = rig().size([8, 7, 7]).place(CENTRIFUGE, 'estrogen:centrifuge')
      fx.place([2, 4, 3], 'create:cogwheel', { axis: 'y', ...W })
      // 歯車でつなぐと向きが逆になる
      spin(fx, [2, 3, 3], 'up', -(o.rpm ?? 256))
      if (o.creative) creativeTank(fx, below, o.creative)
      else tank(fx, below, o.saved ?? null)
      if (o.piped) {
        creativeTank(fx, go(below, 'north', 2), o.piped)
        pump(fx, go(below, 'north'), 'south', 'east', o.pumpRpm)
      }
      tank(fx, above, null)
      bucketTest(fx, above)
      return fx
    },
    ports: [bucketAt(above)],
  }
}

const CENTRIFUGES: readonly AddonRuleRig[] = [
  ...[256, -256, 255, 128, 64].map((rpm) => centrifugeRig(`speed-${rpm}`, `${rpm} RPM`, { rpm, saved: 'minecraft:water' })),
  centrifugeRig('more', 'できる量が使う量より多いレシピ', { saved: 'create:chocolate' }),
  centrifugeRig('less', 'できる量が使う量より少ないレシピ', { saved: 'create:honey' }),
  centrifugeRig('no-recipe', 'レシピのない液体', { saved: 'minecraft:milk' }),
  centrifugeRig('empty', '真下のタンクが空', {}),
  centrifugeRig('piped', '真下のタンクへポンプで送る', { piped: 'minecraft:water' }),
  centrifugeRig('slow', '1回分より少ない量ずつ送る', { piped: 'create:tea', pumpRpm: 16 }),
  centrifugeRig('creative', '真下がクリエイティブの液体タンク', { creative: 'minecraft:water' }),
]

// ---- 圧延機・テスラコイル ----

const MILL: Vec3 = [3, 3, 3]

function millRig(id: string, title: string, facing: Direction, rpm: number, side: string | null, item = 'minecraft:cobblestone', below = false): AddonRuleRig {
  const sides: readonly Direction[] = directionAxis(facing) === 'x' ? ['north', 'south'] : ['east', 'west']
  const drive: Direction = directionAxis(facing) === 'x' ? 'east' : 'south'
  return {
    id: `ca-mill-${id}`,
    title: `圧延機：${title}`,
    rules: ['AD-CA-ROLLING'],
    build: () => {
      const fx = rig().size([7, 6, 7]).place(MILL, 'createaddition:rolling_mill', { facing })
      if (rpm !== 0) spin(fx, go(MILL, oppositeDirection(drive)), drive, rpm)
      if (side) for (const d of sides) fx.place(go(MILL, d), side, side === 'minecraft:chest' ? { facing: 'north', type: 'single', ...W } : {})
      // 落とした物が受け取られなければ、ここへ落ちる
      if (below) fx.place(go(MILL, 'down'), 'minecraft:hopper', HOPPER_DOWN)
      return fx
    },
    ports: [itemInput(MILL, item, 1)],
  }
}

const MILLS: readonly AddonRuleRig[] = [
  ...(['north', 'south', 'east', 'west'] as const).flatMap((f) => [64, -64].map((rpm) => millRig(`${f}-${rpm}`, `${f}・${rpm} RPM・両側にデポ`, f, rpm, 'create:depot'))),
  millRig('slow', '8 RPM（16 で割ると 0 になる）', 'east', 8, 'create:depot'),
  millRig('stopped', '止まっている', 'east', 0, 'create:depot', 'minecraft:cobblestone', true),
  millRig('no-recipe', 'レシピのない物', 'east', 64, 'create:depot', 'minecraft:stick', true),
  millRig('chest', '両側にチェスト、下にホッパー', 'east', 64, 'minecraft:chest', 'minecraft:cobblestone', true),
  millRig('alone', '両側に何もなく、下にホッパー', 'north', 64, null, 'minecraft:cobblestone', true),
]

const COIL: Vec3 = [2, 4, 2]

function coilRig(id: string, title: string, facing: Direction, item = 'minecraft:cobblestone', between?: string): AddonRuleRig {
  return {
    id: `ca-coil-${id}`,
    title: `テスラコイル：${title}`,
    rules: ['AD-CA-CHARGING'],
    build: () => {
      const be = nbt.compound({ id: nbt.string('createaddition:tesla_coil'), energy: nbt.long(40000n) })
      const fx = rig().size([5, 6, 5]).place(COIL, 'createaddition:tesla_coil', { facing, powered: 'false' }, be).place(go(COIL, 'down', 2), 'create:depot')
      return between ? fx.place(go(COIL, 'down'), between) : fx
    },
    ports: [itemInput(go(COIL, 'down', 2), item, 1)],
  }
}

const COILS: readonly AddonRuleRig[] = [
  ...FACINGS.map((f) => coilRig(f, `向きが ${f}`, f)),
  coilRig('no-recipe', 'レシピのない物', 'up', 'minecraft:stick'),
]

// ---- 熱と、溶かすふた ----

const BURNER: Vec3 = [3, 1, 3]

type Burner = { id: 'create:blaze_burner' | 'createaddition:liquid_blaze_burner' | null; blaze?: string; fuel?: 0 | 1 | 2; tank?: string; piped?: string }

function meltRig(id: string, title: string, b: Burner, heat: MeltedHeat, rules: readonly string[]): AddonRuleRig {
  const basin = go(BURNER, 'up')
  const input = go(basin, 'west')
  const item = MELTED[heat]
  return {
    id: `melt-${id}-${heat}`,
    title: `溶かすふた：${title}、${item}`,
    rules,
    build: () => {
      const fx = rig().size([7, 5, 6])
      if (b.id) {
        const data = {
          id: nbt.string(b.id === 'create:blaze_burner' ? 'create:blaze_heater' : b.id),
          fuelLevel: nbt.int(b.fuel ?? 0),
          burnTimeRemaining: nbt.int(b.fuel ? 10000 : 0),
          ...(b.tank ? { TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(b.tank) }), Amount: nbt.long(81000n) }) } : {}),
        }
        fx.place(BURNER, b.id, { blaze: b.blaze ?? 'smouldering', facing: 'south' }, nbt.compound(data))
      }
      if (b.piped) {
        creativeTank(fx, go(BURNER, 'north', 2), b.piped)
        pump(fx, go(BURNER, 'north'), 'south', 'east')
      }
      return fx
        .place(basin, 'create:basin', { facing: 'down' })
        .place(go(basin, 'up'), 'createbigcannons:basin_foundry_lid')
        .place(input, 'minecraft:hopper', { enabled: 'true', facing: 'east' })
    },
    ports: [itemInput(input, item, 1)],
  }
}

const HEATS: readonly MeltedHeat[] = ['none', 'heated', 'superheated']
const LIQUID = 'createaddition:liquid_blaze_burner'

const MELTS: readonly AddonRuleRig[] = [
  ...(
    [
      ['no-burner', 'バーナーなし', { id: null }],
      ['smouldering', 'くすぶるバーナー', { id: 'create:blaze_burner' }],
      ['kindled', '熱するバーナー', { id: 'create:blaze_burner', blaze: 'kindled', fuel: 1 }],
      ['seething', '強く熱するバーナー', { id: 'create:blaze_burner', blaze: 'seething', fuel: 2 }],
    ] satisfies [string, string, Burner][]
  ).flatMap(([id, title, b]) => HEATS.map((h) => meltRig(id, title, b, h, ['AD-BC-MELTING']))),
  ...(
    [
      ['liquid-empty', '液体のバーナー（液体なし）', { id: LIQUID }],
      ['liquid-kindled', '液体のバーナー（燃えている）', { id: LIQUID, blaze: 'kindled', fuel: 1 }],
      ['liquid-seething', '液体のバーナー（強く燃えている）', { id: LIQUID, blaze: 'seething', fuel: 2 }],
      ['liquid-tank-normal', '液体のバーナー（タンクにふつうの燃料）', { id: LIQUID, tank: 'create:honey' }],
      ['liquid-tank-super', '液体のバーナー（タンクに強い燃料）', { id: LIQUID, tank: 'create:chocolate' }],
      ['liquid-tank-other', '液体のバーナー（タンクに燃えない液体）', { id: LIQUID, tank: 'minecraft:water' }],
      ['liquid-piped-normal', '液体のバーナー（ふつうの燃料を送る）', { id: LIQUID, piped: 'create:honey' }],
      ['liquid-piped-super', '液体のバーナー（強い燃料を送る）', { id: LIQUID, piped: 'create:chocolate' }],
      ['liquid-seething-normal', '液体のバーナー（強く燃えていて、ふつうの燃料を送る）', { id: LIQUID, blaze: 'seething', fuel: 2, piped: 'create:honey' }],
      ['liquid-kindled-super', '液体のバーナー（燃えていて、強い燃料を送る）', { id: LIQUID, blaze: 'kindled', fuel: 1, piped: 'create:chocolate' }],
      ['liquid-piped-other', '液体のバーナー（燃えない液体を送る）', { id: LIQUID, piped: 'minecraft:water' }],
    ] satisfies [string, string, Burner][]
  ).flatMap(([id, title, b]) => HEATS.map((h) => meltRig(id, title, b, h, ['AD-CA-BURNER', 'AD-CA-BURNING']))),
]

/** 幅1・高さ8のボイラーと、エンジン2台。液体のバーナーの熱が 1 なら 32 RPM、2 なら 64 RPM */
/** 液体のバーナーで熱するボイラー。burned は燃やす液体 */
export const liquidBoiler = (name: string, burned: string | null, b: Pick<Burner, 'blaze' | 'fuel' | 'tank'> = {}): AddonRuleRig => ({
  id: `boiler-liquid-${name}`,
  title: burned ? `ボイラー：液体のバーナーに ${burned} を送る` : `ボイラー：液体のバーナー（${name}）`,
  rules: ['AD-CA-BURNER', 'AD-CA-BURNING'],
  build: () => {
    const fx = rig().size([9, 11, 6]).place(BURNER, LIQUID, { blaze: b.blaze ?? 'smouldering', facing: 'south' }, nbt.compound({
      id: nbt.string(LIQUID),
      fuelLevel: nbt.int(b.fuel ?? 0),
      burnTimeRemaining: nbt.int(b.fuel ? 10000 : 0),
      ...(b.tank ? { TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string(b.tank) }), Amount: nbt.long(81000n) }) } : {}),
    }))
    if (burned) {
      creativeTank(fx, go(BURNER, 'north', 2), burned)
      pump(fx, go(BURNER, 'north'), 'south', 'east')
    }
    for (let i = 1; i <= 8; i++) fx.place(go(BURNER, 'up', i), 'create:fluid_tank', { ...TANK, bottom: String(i === 1), top: String(i === 8) })
    const inlet = go(BURNER, 'up', 4)
    creativeTank(fx, go(inlet, 'north', 2))
    pump(fx, go(inlet, 'north'), 'south', 'west')
    for (const i of [2, 7]) {
      const engine = go(go(BURNER, 'up', i), 'east')
      fx.place(engine, 'create:steam_engine', { face: 'wall', facing: 'east', ...W }).place(go(engine, 'east', 2), 'create:powered_shaft', { axis: 'z', ...W })
    }
    return fx
  },
})
const BOILERS: readonly AddonRuleRig[] = [liquidBoiler('normal', 'create:honey'), liquidBoiler('super', 'create:chocolate')]

// ---- 砲台 ----

const MOUNT: Vec3 = [4, 2, 4]
const CBC = 'createbigcannons'

/** 大砲のブロックの、隣とつながっている向き。つながっていないと組み立てられない */
const joined = (...to: Direction[]) => nbt.compound({ Connections: nbt.list('string', to.map((d) => nbt.string(d))) })

/**
 * 砲台と、2段上の大砲（砲尾の側の端と砲身）。weight は大砲1ブロックの重さ。
 * until は操作をどこまで行うか。組み立てただけでは、ネットワークの応力は変わらない。モーターを置き直すと、重さが数えられる
 */
function mountRig(material: string, weight: number, length: number, facing: Direction, until: 'idle' | 'assembled' | 'counted' = 'counted'): AddonRuleRig {
  const drive: Direction = directionAxis(facing) === 'x' ? 'south' : 'east'
  const motors: readonly { pos: Vec3; facing: Direction; rpm: number }[] = [
    { pos: go(MOUNT, oppositeDirection(drive)), facing: drive, rpm: 16 },
    { pos: go(MOUNT, 'down', 2), facing: 'up', rpm: 8 },
  ]
  const place = (saved: boolean) => (): BlueprintFixture => {
    const data: Record<string, NbtTag> = !saved || until === 'idle' ? {} : { Running: nbt.byte(1), ...(until === 'counted' ? { Network: nbt.compound({ AddedStress: nbt.float(weight * length) }) } : {}) }
    const fx = rig().size([9, 6, 9]).place(MOUNT, `${CBC}:cannon_mount`, { facing, assembly_powered: 'false', fire_powered: 'false' }, nbt.compound({ id: nbt.string(`${CBC}:cannon_mount`), ...data }))
    fx.place(go(MOUNT, 'down'), `${CBC}:yaw_controller`)
    for (const m of motors) spin(fx, m.pos, m.facing, m.rpm)
    const pivot = go(MOUNT, 'up', 2)
    fx.place(go(pivot, oppositeDirection(facing)), `${CBC}:${material}_cannon_end`, { facing: oppositeDirection(facing) }, joined(facing))
    for (let i = 0; i < length - 1; i++) fx.place(go(pivot, facing, i), `${CBC}:${material}_cannon_barrel`, { facing }, joined(...(i < length - 2 ? [facing, oppositeDirection(facing)] : [oppositeDirection(facing)])))
    return fx
  }
  return {
    id: `bc-mount-${material}-${length}-${facing}${until === 'counted' ? '' : `-${until}`}`,
    title: `砲台：${material} の大砲 ${length} ブロック、${facing} 向き${{ idle: '、組み立てない', assembled: '、組み立てただけ', counted: '' }[until]}`,
    rules: ['AD-BC-MOUNT', 'AD-BC-YAW'],
    build: place(false),
    saved: place(true),
    actions: [
      ...(until === 'idle' ? [] : [{ pos: go(MOUNT, oppositeDirection(facing)), block: 'minecraft:redstone_block', wait: 3 }]),
      ...(until === 'counted'
        ? ['minecraft:air', null].flatMap((block) =>
            motors.map((m) => ({ pos: m.pos, block: block ?? `create:creative_motor[facing=${m.facing}]{ScrollValue:${m.rpm}}`, wait: 1 })),
          )
        : []),
    ],
  }
}

const MOUNTS: readonly AddonRuleRig[] = [
  ...(['north', 'south', 'east', 'west'] as const).map((f) => mountRig('cast_iron', 3, 3, f)),
  mountRig('cast_iron', 3, 2, 'south'),
  mountRig('bronze', 2, 3, 'south'),
  mountRig('cast_iron', 3, 3, 'south', 'idle'),
  mountRig('cast_iron', 3, 3, 'south', 'assembled'),
]

// ---- 大砲のドリル ----

const DRILL: Vec3 = [4, 1, 3]
/** ドリルと、大砲を回すベアリングの速さ。遅くして、比べる間に穴が開き終わらないようにする */
const DRILL_RPM = 4

/**
 * 大砲のドリル：ベアリングで回る大砲のブロック1つに、1マス離れたドリルが穴を開ける。weight は、その材料の1ブロックの重さ。
 * 穴を開けている間に足される応力は、ドリルが別のネットワークに入り直したときに数えられる。
 * join は、穴を開けている間に、同じ速さで回っているモーターを軸でつなぐ向き。北につなぐとドリルが相手のネットワークに入り直し、
 * 南につなぐと相手がドリルのネットワークに入る（ゲームで見た動き）。null ならつながない
 */
function drillRig(block: string, weight: number, join: 'north' | 'south' | null): AddonRuleRig {
  const side = join ?? 'north'
  const other = oppositeDirection(side)
  const counted = join === 'north'
  const place = (saved: boolean) => (): BlueprintFixture => {
    const water: Record<string, NbtTag> = { FluidContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:water') }), Amount: nbt.long(81000n) }) }
    const network: Record<string, NbtTag> = saved && counted ? { Network: nbt.compound({ AddedStress: nbt.float(8 + weight) }) } : {}
    const fx = rig()
      .size([9, 4, 7])
      .place(DRILL, `${CBC}:cannon_drill`, { facing: 'west', axis_along_first: 'false', state: saved ? 'moving' : 'retracted' }, nbt.compound({ id: nbt.string(`${CBC}:cannon_drill`), ...water, ...network }))
    for (let i = 1; i <= 3; i++) fx.place(go(DRILL, 'east', i), 'create:piston_extension_pole', { facing: 'west', ...W })
    fx.place(go(DRILL, 'west', 2), `${CBC}:${block}`, { facing: 'west' }).place(go(DRILL, 'west', 3), 'create:mechanical_bearing', { facing: 'east' })
    spin(fx, go(DRILL, 'west', 4), 'east', DRILL_RPM)
    // モーターの回転数は、向きが北なら符号が逆になる
    const turn = (pos: Vec3, facing: Direction) => spin(fx, pos, facing, facing === 'north' ? -DRILL_RPM : DRILL_RPM)
    turn(go(DRILL, other), side)
    if (join) turn(go(DRILL, side, 2), other)
    if (join && saved) fx.place(go(DRILL, side), 'create:shaft', { axis: 'z', ...W })
    return fx
  }
  return {
    id: `bc-drill-${block}-${join ?? 'alone'}`,
    title: `大砲のドリル：${block} に穴を開けている間${join ? `、${join} に別のネットワークをつなぐ` : ''}`,
    rules: ['AD-BC-DRILL'],
    build: place(false),
    saved: place(true),
    actions: join ? [{ pos: go(DRILL, side), block: 'create:shaft[axis=z]', wait: 1 }] : [],
  }
}

const DRILLS: readonly AddonRuleRig[] = [
  drillRig('unbored_cast_iron_cannon_barrel', 3, 'north'),
  drillRig('unbored_bronze_cannon_barrel', 2, 'north'),
  drillRig('unbored_cast_iron_cannon_barrel', 3, 'south'),
  drillRig('unbored_cast_iron_cannon_barrel', 3, null),
]

export const ADDON_RULE_RIGS: readonly AddonRuleRig[] = [...TRANSMITTERS, ...CENTRIFUGES, ...MILLS, ...COILS, ...MELTS, ...BOILERS, ...MOUNTS, ...DRILLS, ...copycatPipes()]

// ---- Crafts & Additions だけの組（Forge 1.20.1。大砲の Mod のふたがないので、熱はボイラーで見る。
// 燃料のないバーナーは、計算が「燃料を入れた」とみなすので入れない） ----

const HOT = { kindled: { blaze: 'kindled', fuel: 1 }, seething: { blaze: 'seething', fuel: 2 } } as const

export const CRAFTS_RULE_RIGS: readonly AddonRuleRig[] = [
  ...MILLS,
  ...COILS,
  coilRig('own-rate', 'レシピに 1 tick の上限がある', 'up', 'minecraft:andesite'),
  ...BOILERS,
  liquidBoiler('kindled', null, HOT.kindled),
  liquidBoiler('seething', null, HOT.seething),
  liquidBoiler('tank-normal', null, { tank: 'create:honey' }),
  liquidBoiler('tank-super', null, { tank: 'create:chocolate' }),
  liquidBoiler('seething-normal', 'create:honey', HOT.seething),
  liquidBoiler('kindled-super', 'create:chocolate', HOT.kindled),
]

/** その組が使うレシピ。液体の量は mB で書く */
export function craftsRuleFiles(): Map<string, string> {
  const mb = (r: ReturnType<typeof burning>) => ({ ...r, input: { ...r.input, amount: 1000 } })
  const recipes: Readonly<Record<string, unknown>> = {
    rolling: RECIPES.rolling,
    charging: RECIPES.charging,
    charging_own_rate: { type: 'createaddition:charging', input: { item: 'minecraft:andesite' }, result: { item: 'minecraft:diorite', count: 1 }, energy: 4000, maxChargeRate: 100 },
    burning_normal: mb(burning('create:honey', false)),
    burning_super: mb(burning('create:chocolate', true)),
  }
  return new Map(Object.entries(recipes).map(([name, json]) => [`kubejs/data/${NS}/recipes/${name}.json`, JSON.stringify(json)]))
}
