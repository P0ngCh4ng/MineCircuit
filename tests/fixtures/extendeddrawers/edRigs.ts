// Extended Drawers の試験台（docs/extended-drawers.md「ゲームと比べる」）。
import { nbt, type NbtCompound, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { DRAWER_SLOTS, drawerNetworks, routeItem, type DrawerConfig } from '../../../src/calc/extendeddrawers/edNetwork'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 置いてから、生データを写す tick。ホッパーは 8 tick に 1 個動かすので、5 個なら動き終わる */
export const SNAPSHOTS = [200] as const

export interface EdCheck {
  readonly at: number
  readonly pos: Vec3
  readonly path: string
  readonly value: number | string | null
}
export interface EdRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly build: BlueprintFixture
  readonly checks: readonly EdCheck[]
}

/** 枠 1 つの中身。null は空き */
export interface SlotSpec {
  readonly item?: string
  readonly name?: string
  readonly amount?: number
  readonly locked?: boolean
  readonly voiding?: boolean
  readonly upgrade?: string
}

const variant = (item = 'minecraft:air', name?: string): NbtCompound =>
  nbt.compound({ item: nbt.string(item), ...(name ? { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string(`{"text":"${name}"}`) }) }) } : {}) })

/** ドロワーを置く。kind は single・double・quad */
export function drawer(fx: BlueprintFixture, pos: Vec3, kind: 'single' | 'double' | 'quad', slots: readonly (SlotSpec | null)[], facing = 'north'): BlueprintFixture {
  const list = Array.from({ length: DRAWER_SLOTS[`${kind}_drawer`]! }, (_, i) => {
    const s = slots[i] ?? {}
    return nbt.compound({
      item: variant(s.item, s.name),
      amount: nbt.long(BigInt(s.amount ?? 0)),
      locked: nbt.byte(s.locked ? 1 : 0),
      voiding: nbt.byte(s.voiding ? 1 : 0),
      hidden: nbt.byte(0),
      upgrade: nbt.string(s.upgrade ? `extended_drawers:${s.upgrade}` : 'minecraft:air'),
    })
  })
  return fx.place(pos, `extended_drawers:${kind}_drawer`, { facing }, nbt.compound({ id: nbt.string('extended_drawers:drawer'), items: nbt.list('compound', list) }))
}

export const shadow = (fx: BlueprintFixture, pos: Vec3, item?: string, name?: string, facing = 'north'): BlueprintFixture =>
  fx.place(pos, 'extended_drawers:shadow_drawer', { facing }, nbt.compound({ id: nbt.string('extended_drawers:shadow_drawer'), item: variant(item, name) }))
export const controller = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'extended_drawers:controller')
export const connector = (fx: BlueprintFixture, pos: Vec3): BlueprintFixture => fx.place(pos, 'extended_drawers:connector')

const container = (fx: BlueprintFixture, id: string, pos: Vec3, props: Record<string, string>, item?: string, count = 5): BlueprintFixture =>
  fx.place(pos, id, props, nbt.compound({ id: nbt.string(id), Items: nbt.list('compound', item ? [nbt.compound({ Slot: nbt.byte(0), id: nbt.string(item), Count: nbt.byte(count) })] : []) }))
const hopper = (fx: BlueprintFixture, pos: Vec3, item?: string, count = 5): BlueprintFixture => container(fx, 'minecraft:hopper', pos, { enabled: 'true', facing: 'down' }, item, count)
const barrel = (fx: BlueprintFixture, pos: Vec3, item?: string, count = 5): BlueprintFixture => container(fx, 'minecraft:barrel', pos, { facing: 'up', open: 'false' }, item, count)
const chute = (fx: BlueprintFixture, pos: Vec3, _filter?: string): BlueprintFixture => fx.place(pos, 'create:chute', { facing: 'down', shape: 'normal', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:chute') }))
/** 取り出すファンネル。filter があれば、フィルターを付けた真鍮のファンネル */
const funnel = (fx: BlueprintFixture, pos: Vec3, facing: string, filter?: string): BlueprintFixture =>
  fx.place(pos, filter ? 'create:brass_funnel' : 'create:andesite_funnel', { facing, extracting: 'true', powered: 'false', waterlogged: 'false' }, nbt.compound({ id: nbt.string('create:funnel'), ...filterData(filter) }))
const filterData = (filter?: string): Record<string, NbtTag> => (filter ? { Filter: nbt.compound({ id: nbt.string(filter), Count: nbt.byte(1) }), FilterAmount: nbt.int(64), UpTo: nbt.byte(1) } : {})
/** フィルターを付けたスマートシュート */
const smartChute = (fx: BlueprintFixture, pos: Vec3, filter: string): BlueprintFixture =>
  fx.place(pos, 'create:smart_chute', { powered: 'false' }, nbt.compound({ id: nbt.string('create:smart_chute'), ...filterData(filter) }))

const STONE = 'minecraft:stone'
const DIRT = 'minecraft:dirt'
const SAND = 'minecraft:sand'
const AT: Vec3 = [0, 1, 0]
const UP: Vec3 = [0, 2, 0]
const DOWN: Vec3 = [0, 0, 0]
const KINDS = ['single', 'double', 'quad'] as const
const UPGRADE_IDS = [undefined, 't1_upgrade', 't2_upgrade', 't3_upgrade', 't4_upgrade', 'downgrade', 'creative_upgrade'] as const
const HUGE = 1_000_000_000

const check = (pos: Vec3, path: string, value: number | string | null): EdCheck => ({ at: 0, pos, path, value })
const slotIs = (pos: Vec3, index: number, item: string, amount: number): EdCheck[] => [check(pos, `items[${index}].item.item`, item), check(pos, `items[${index}].amount`, amount)]
/** 入れ物の最初の枠。0 個なら空 */
const holds = (pos: Vec3, count: number): EdCheck => check(pos, 'Items[0].Count', count === 0 ? null : count)

/** ほかの枠を、別の物で埋める */
const fill = (kind: (typeof KINDS)[number], first: SlotSpec): SlotSpec[] => [first, { item: DIRT, amount: 1 }, { item: SAND, amount: 1 }, { item: 'minecraft:gravel', amount: 1 }].slice(0, DRAWER_SLOTS[`${kind}_drawer`])

/** 強化ごとの、枠に入る数（ED-CAPACITY・ED-UPGRADE）。入る数より 2 つ少なく入れておき、5 個を足す */
function capacityRigs(config: DrawerConfig): EdRig[] {
  return KINDS.flatMap((kind) =>
    UPGRADE_IDS.map((upgrade): EdRig => {
      const probe = drawer(blueprintFixture(), AT, kind, [upgrade ? { upgrade } : {}])
      const capacity = drawerNetworks(probe.toBlueprint(), config)[0]!.slots.find((s) => s.index === 0)!.capacity
      const amount = capacity === Infinity ? HUGE : capacity - 2
      const added = capacity === Infinity ? 5 : 2
      const build = hopper(drawer(blueprintFixture(), AT, kind, fill(kind, { item: STONE, amount, ...(upgrade ? { upgrade } : {}) })), UP, STONE)
      return { id: `capacity-${kind}-${upgrade ?? 'none'}`, rules: ['ED-SLOTS', 'ED-CAPACITY', 'ED-UPGRADE', 'ED-CONFIG'], build, checks: [...slotIs(AT, 0, STONE, amount + added), holds(UP, 5 - added)] }
    }),
  )
}

function slotRigs(config: DrawerConfig): EdRig[] {
  const full = Math.trunc(config.bySlots ? config.capacity / 4 : config.capacity)
  const rig = (id: string, rules: readonly string[], build: BlueprintFixture, ...checks: readonly (EdCheck | readonly EdCheck[])[]): EdRig => ({ id, rules, build, checks: checks.flat() })
  const insert = (slots: readonly (SlotSpec | null)[], item = STONE) => hopper(drawer(blueprintFixture(), AT, 'quad', slots), UP, item)
  const take = (slots: readonly (SlotSpec | null)[]) => hopper(drawer(blueprintFixture(), AT, 'quad', slots), DOWN)
  const s = (amount: number, more: SlotSpec = {}): SlotSpec => ({ item: STONE, amount, ...more })
  const d: SlotSpec = { item: DIRT, amount: 1 }
  return [
    rig('void', ['ED-VOID'], insert([s(full - 1, { voiding: true }), d, d, d]), slotIs(AT, 0, STONE, full), holds(UP, 0)),
    rig('lock-empty', ['ED-LOCK'], take([s(3, { locked: true }), null, null, null]), slotIs(AT, 0, STONE, 0), holds(DOWN, 3)),
    rig('unlock-empty', ['ED-LOCK'], take([s(3), null, null, null]), slotIs(AT, 0, 'minecraft:air', 0), holds(DOWN, 3)),
    rig('lock-zero', ['ED-LOCK'], insert([s(0, { locked: true }), d, d, d]), slotIs(AT, 0, STONE, 5), holds(UP, 0)),
    rig('lock-zero-other', ['ED-LOCK'], insert([s(0, { locked: true }), d, d, d], SAND), slotIs(AT, 0, STONE, 0), holds(UP, 5)),
    rig('lock-blank', ['ED-LOCK', 'ED-ORDER'], insert([d, null, { locked: true }, null]), slotIs(AT, 2, STONE, 5), slotIs(AT, 1, 'minecraft:air', 0)),
    rig('same-first', ['ED-ORDER'], insert([null, null, null, s(1)]), slotIs(AT, 3, STONE, 6), slotIs(AT, 0, 'minecraft:air', 0)),
    rig('locked-first', ['ED-ORDER'], insert([s(1), s(1), s(1, { locked: true }), d]), slotIs(AT, 2, STONE, 6), slotIs(AT, 0, STONE, 1)),
    rig('void-last', ['ED-ORDER', 'ED-VOID'], insert([s(1, { voiding: true }), s(1), d, d]), slotIs(AT, 1, STONE, 6), slotIs(AT, 0, STONE, 1)),
    rig('locked-void-first', ['ED-ORDER', 'ED-VOID'], insert([s(1), s(1, { locked: true, voiding: true }), d, d]), slotIs(AT, 1, STONE, 6), slotIs(AT, 0, STONE, 1)),
    rig('spill', ['ED-ORDER'], insert([null, s(full - 2), d, d]), slotIs(AT, 1, STONE, full), slotIs(AT, 0, STONE, 3)),
    rig('refuse', ['ED-ORDER'], insert([d, d, d, d]), holds(UP, 5)),
    rig('named', ['ED-ORDER'], insert([s(1, { name: 'x' }), d, d, null]), slotIs(AT, 0, STONE, 1), slotIs(AT, 3, STONE, 5)),
    rig('nest-shulker', ['ED-NEST'], insert([null], 'minecraft:shulker_box'), holds(UP, 5)),
    rig('nest-shulker-color', ['ED-NEST'], insert([null], 'minecraft:red_shulker_box'), holds(UP, 5)),
    ...['single_drawer', 'double_drawer', 'quad_drawer', 'shadow_drawer'].map((id) => rig(`nest-${id}`, ['ED-NEST'], insert([null], `extended_drawers:${id}`), holds(UP, 5))),
    ...['connector', 'controller', 'lock'].map((id) => rig(`nest-not-${id}`, ['ED-NEST'], insert([null, d, d, d], `extended_drawers:${id}`), slotIs(AT, 0, `extended_drawers:${id}`, 5))),
    ...['north', 'south', 'east', 'west'].map((facing) => rig(`facing-${facing}`, ['ED-SLOTS', 'ED-NETWORK'], hopper(controller(drawer(blueprintFixture(), DOWN, 'double', [d, s(1)], facing), AT), UP, STONE), slotIs(DOWN, 1, STONE, 6))),
  ]
}

function networkRigs(): EdRig[] {
  const rig = (id: string, rules: readonly string[], build: BlueprintFixture, ...checks: readonly (EdCheck | readonly EdCheck[])[]): EdRig => ({ id, rules, build, checks: checks.flat() })
  const has = (item: string, amount = 1): SlotSpec[] => [{ item, amount }]
  /** 口の上から入れる。far は離れたドロワー */
  const mid: Vec3 = [1, 1, 1]
  const above: Vec3 = [1, 2, 1]
  const sides = ([['west', [0, 1, 1]], ['east', [2, 1, 1]], ['north', [1, 1, 0]], ['south', [1, 1, 2]], ['down', [1, 0, 1]]] as const).map(([name, pos]) =>
    rig(`side-${name}`, ['ED-NETWORK', 'ED-ACCESS'], hopper(drawer(controller(blueprintFixture(), mid), pos, 'single', has(STONE)), above, STONE), slotIs(pos, 0, STONE, 6), holds(above, 0)),
  )
  const line = (middle: (fx: BlueprintFixture, pos: Vec3) => BlueprintFixture) => hopper(drawer(middle(controller(blueprintFixture(), AT), [1, 1, 0]), [2, 1, 0], 'single', has(STONE)), UP, STONE)
  const far: Vec3 = [2, 1, 0]
  const next: Vec3 = [1, 1, 0]
  const shadowOver = (fx: BlueprintFixture) => drawer(fx, next, 'double', [{ item: DIRT, amount: 9 }, { item: STONE, amount: 9 }])
  return [
    ...sides,
    rig('through-connector', ['ED-NETWORK'], line(connector), slotIs(far, 0, STONE, 6)),
    rig('through-controller', ['ED-NETWORK'], line(controller), slotIs(far, 0, STONE, 6)),
    rig('through-shadow', ['ED-NETWORK'], line((fx, p) => shadow(fx, p, DIRT)), slotIs(far, 0, STONE, 6)),
    rig('through-drawer', ['ED-NETWORK'], line((fx, p) => drawer(fx, p, 'single', has(DIRT))), slotIs(far, 0, STONE, 6)),
    rig('through-chest', ['ED-NETWORK'], line((fx, p) => barrel(fx, p)), slotIs(far, 0, STONE, 1), holds(UP, 5)),
    rig('diagonal', ['ED-NETWORK'], hopper(drawer(connector(controller(blueprintFixture(), AT), [0, 1, 1]), next.map((v, i) => (i === 1 ? 0 : v)) as unknown as Vec3, 'single', has(STONE)), UP, STONE), slotIs([1, 0, 0], 0, STONE, 1), holds(UP, 5)),
    rig('own-only', ['ED-ACCESS'], hopper(drawer(drawer(blueprintFixture(), AT, 'single', has(DIRT)), next, 'single', has(STONE)), UP, STONE), slotIs(next, 0, STONE, 1), holds(UP, 5)),
    rig('same-far', ['ED-ORDER'], hopper(drawer(drawer(controller(blueprintFixture(), AT), next, 'single', [null]), far, 'single', has(STONE)), UP, STONE), slotIs(far, 0, STONE, 6), slotIs(next, 0, 'minecraft:air', 0)),
    rig('controller-take', ['ED-ACCESS'], hopper(drawer(controller(blueprintFixture(), AT), next, 'single', has(STONE, 3)), DOWN), slotIs(next, 0, 'minecraft:air', 0), holds(DOWN, 3)),
    rig('connector-none', ['ED-PORTS'], hopper(hopper(drawer(connector(blueprintFixture(), AT), next, 'single', has(STONE)), UP, STONE), DOWN), slotIs(next, 0, STONE, 1), holds(UP, 5), holds(DOWN, 0)),
    rig('shadow-in', ['ED-SHADOW'], hopper(shadowOver(shadow(blueprintFixture(), AT, STONE)), UP, STONE), slotIs(next, 1, STONE, 14), holds(UP, 0)),
    rig('shadow-in-other', ['ED-SHADOW'], hopper(shadowOver(shadow(blueprintFixture(), AT, STONE)), UP, DIRT), slotIs(next, 0, DIRT, 9), holds(UP, 5)),
    rig('shadow-take', ['ED-SHADOW'], hopper(shadowOver(shadow(blueprintFixture(), AT, STONE)), DOWN), slotIs(next, 0, DIRT, 9), slotIs(next, 1, 'minecraft:air', 0), holds(DOWN, 9), check(DOWN, 'Items[1].id', null)),
    rig('shadow-blank', ['ED-SHADOW'], hopper(hopper(shadowOver(shadow(blueprintFixture(), AT)), UP, STONE), DOWN), slotIs(next, 1, STONE, 9), holds(UP, 5), holds(DOWN, 0)),
    rig('shadow-named', ['ED-SHADOW'], hopper(shadowOver(shadow(blueprintFixture(), AT, STONE, 'x')), UP, STONE), slotIs(next, 1, STONE, 9), holds(UP, 5)),
    rig('shadow-spare', ['ED-SHADOW', 'ED-ORDER'], hopper(drawer(shadow(blueprintFixture(), AT, STONE), next, 'double', [{ item: DIRT, amount: 9 }, null]), UP, STONE), slotIs(next, 1, STONE, 5)),
    ...(['controller', 'shadow'] as const).map((port) => {
      const put = (fx: BlueprintFixture) => shadowOver(port === 'controller' ? controller(fx, AT) : shadow(fx, AT, STONE))
      return rig(`chute-in-${port}`, ['ED-PORTS'], barrel(chute(put(blueprintFixture()), UP), [0, 3, 0], STONE), slotIs(next, 1, STONE, 14), holds([0, 3, 0], 0))
    }),
    ...OUT_CASES.map(([id, port, slots, moves, filter]) => {
      const side: Vec3 = [1, 2, 0]
      const build = barrel((filter ? smartChute : chute)(drawer(port === 'controller' ? controller(blueprintFixture(), UP) : shadow(blueprintFixture(), UP, STONE), side, 'double', slots), AT, STONE), DOWN)
      const i = slots.findIndex((x) => x.item === STONE)
      return rig(`chute-out-${id}`, ['ED-PORTS', 'ED-FIRST'], build, slotIs(side, i, moves && !slots[i]!.locked ? 'minecraft:air' : STONE, moves ? 0 : 9), holds(DOWN, moves ? 9 : 0))
    }),
    ...OUT_CASES.map(([id, port, slots, moves, filter]) => {
      const build = hopper(funnel(drawer(port === 'controller' ? controller(blueprintFixture(), AT) : shadow(blueprintFixture(), AT, STONE), next, 'double', slots), [0, 1, 1], 'south', filter ? STONE : undefined), [0, 0, 1])
      const i = slots.findIndex((x) => x.item === STONE)
      return rig(`funnel-out-${id}`, ['ED-PORTS', 'ED-FIRST'], build, slotIs(next, i, moves && !slots[i]!.locked ? 'minecraft:air' : STONE, moves ? 0 : 9), holds([0, 0, 1], moves ? 9 : 0))
    }),
    // 取り出すファンネルは、前のホッパーの上へ落とす。入れるファンネルは、上のホッパーから落ちる物を拾えないので、シュートで確かめる
    rig('funnel-out', ['ED-PORTS'], hopper(funnel(drawer(controller(blueprintFixture(), AT), next, 'single', has(STONE, 3)), [0, 1, 1], 'south'), [0, 0, 1]), slotIs(next, 0, 'minecraft:air', 0), holds([0, 0, 1], 3)),
    rig('funnel-connector', ['ED-PORTS'], hopper(funnel(drawer(connector(blueprintFixture(), AT), next, 'single', has(STONE, 3)), [0, 1, 1], 'south'), [0, 0, 1]), slotIs(next, 0, STONE, 3), holds([0, 0, 1], 0)),
  ]
}

/** 取り出すシュートとファンネル。シャドウドロワーは、つながった枠の順で、ほかの物が先にあるかで分ける */
const OUT_CASES: readonly (readonly [string, 'controller' | 'shadow', readonly SlotSpec[], boolean, boolean?])[] = [
  ['controller', 'controller', [{ item: STONE, amount: 9 }], true],
  ['shadow-alone', 'shadow', [{ item: STONE, amount: 9 }], true],
  ['shadow-first', 'shadow', [{ item: STONE, amount: 9 }, { item: DIRT, amount: 9 }], true],
  ['shadow-second', 'shadow', [{ item: DIRT, amount: 9 }, { item: STONE, amount: 9 }], false],
  ['shadow-second-filter', 'shadow', [{ item: DIRT, amount: 9 }, { item: STONE, amount: 9 }], true, true],
  ['shadow-second-zero', 'shadow', [{ item: DIRT, amount: 0, locked: true }, { item: STONE, amount: 9 }], true],
  ['shadow-second-locked', 'shadow', [{ item: DIRT, amount: 9 }, { item: STONE, amount: 9, locked: true }], true],
  ['controller-second-filter', 'controller', [{ item: DIRT, amount: 9 }, { item: STONE, amount: 9 }], true, true],
]

const ITEMS = ['stone', 'dirt', 'sand', 'gravel', 'cobblestone', 'oak_log', 'coal', 'diamond', 'emerald', 'clay', 'ice', 'glass', 'bricks', 'paper', 'book', 'stick', 'string', 'feather', 'flint', 'bone', 'sugar', 'wheat', 'apple', 'bread', 'arrow', 'bowl', 'slime_ball', 'egg', 'leather', 'brick', 'charcoal', 'quartz', 'redstone', 'glowstone_dust', 'gunpowder', 'spider_eye', 'melon_slice', 'carrot', 'potato', 'beetroot', 'cookie', 'torch', 'ladder', 'chain', 'lantern', 'obsidian', 'andesite', 'diorite', 'granite', 'tuff', 'calcite', 'netherrack', 'basalt', 'blackstone', 'end_stone', 'purpur_block', 'terracotta', 'prismarine', 'sponge', 'cactus', 'kelp', 'bamboo', 'vine', 'lily_pad', 'cobweb', 'dead_bush', 'fern', 'poppy', 'dandelion', 'allium', 'cornflower', 'moss_block', ...['white', 'red', 'blue', 'lime', 'black', 'pink', 'gray', 'cyan'].flatMap((c) => ['wool', 'concrete', 'dye', 'carpet'].map((k) => `${c}_${k}`))].map((i) => `minecraft:${i}`)

/** でたらめに並べたつながり（ED-NETWORK）。枠の物は全部違うので、入る枠が 1 つに決まる */
function randomRigs(config: DrawerConfig): EdRig[] {
  return Array.from({ length: 60 }, (_, n): EdRig => {
    let seed = n * 7919 + 17
    const roll = (max: number): number => {
      seed = (seed * 48271) % 2147483647
      return seed % max
    }
    let used = 0
    const build = blueprintFixture()
    const top = new Map<string, Vec3>()
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 4; x++) {
        for (let z = 0; z < 3; z++) {
          const pos: Vec3 = [x, y, z]
          const kind = roll(10)
          // 下の段の口には、上からしか入れないので、上が空いた所だけにホッパーを置く
          if (kind < 4) continue
          top.set(`${x},${z}`, pos)
          const facing = ['north', 'south', 'east', 'west'][roll(4)]!
          if (kind === 4) connector(build, pos)
          else if (kind === 5) controller(build, pos)
          else if (kind === 6) shadow(build, pos, ITEMS[roll(40)], undefined, facing)
          else {
            const size = KINDS[kind - 7]!
            drawer(build, pos, size, Array.from({ length: DRAWER_SLOTS[`${size}_drawer`]! }, () => ({ item: ITEMS[used++ % ITEMS.length]!, amount: 1, locked: roll(3) === 0 })), facing)
          }
        }
      }
    }
    const networks = drawerNetworks(build.toBlueprint(), config)
    const checks: EdCheck[] = []
    const inserted = new Map<string, number>()
    const taken = new Set<string>()
    for (const pos of top.values()) {
      const item = ITEMS[roll(Math.max(1, used))]!
      // 同じ物を 2 つのホッパーで入れない
      if (taken.has(item)) continue
      taken.add(item)
      const network = networks.find((c) => c.cells.some((p) => p.join() === pos.join()))!
      const isPort = build.toBlueprint().get(pos)!.id.path !== 'connector'
      const goes = isPort && routeItem(network, pos, item).refused === undefined
      const above: Vec3 = [pos[0], pos[1] + 1, pos[2]]
      hopper(build, above, item, 3)
      checks.push(holds(above, goes ? 0 : 3))
      if (goes) for (const s of network.slots) if (s.item === item) inserted.set(`${s.pos.join()}|${s.index}`, 3)
    }
    for (const net of networks) for (const s of net.slots) checks.push(...slotIs(s.pos, s.index, s.item!, s.amount + (inserted.get(`${s.pos.join()}|${s.index}`) ?? 0)))
    return { id: `random-${n}`, rules: ['ED-NETWORK', 'ED-ACCESS', 'ED-SHADOW'], build, checks }
  }).filter((r) => r.checks.length > 0)
}

export const extendedDrawersRigs = (config: DrawerConfig): EdRig[] => [...capacityRigs(config), ...slotRigs(config), ...networkRigs(), ...randomRigs(config)]
