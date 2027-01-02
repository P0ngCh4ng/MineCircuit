// Mekanism の物の輸送管と、物の自動の搬出の試験台（docs/mekanism.md「ゲームと比べる」）。
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { PROCESSES, PROCESS_MACHINES, SIDES, type Side } from '../../../src/calc/mekanism/mkBlocks'
import { directionOf } from '../../../src/calc/mekanism/mkDevices'
import { FLUX_MACHINES } from '../../../src/calc/mekanism/mkFluxMachines'
import { slotsOf } from '../../../src/calc/mekanism/mkMachines'
import type { MkCheck, MkTerm } from '../../verification/mekanismExpected'
import { MkBuild, NONE, PULL, PUSH, type Connections, type MkItem, type MkOptions } from './mkBuild'
import { TEST_BOOK, type MkRig } from './mkRigs'

const CHEST = { facing: 'north', type: 'single', waterlogged: 'false' }
/** チェスト。枠の番号 → 物 */
export function chest(b: MkBuild, pos: Vec3, items: Readonly<Record<number, MkItem>> = {}, props: Readonly<Record<string, string>> = {}): MkBuild {
  const list = Object.entries(items).map(([slot, [id, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), id: nbt.string(id), Count: nbt.byte(count ?? 64) }))
  b.fx.place(pos, 'minecraft:chest', { ...CHEST, ...props }, nbt.compound({ id: nbt.string('minecraft:chest'), Items: nbt.list('compound', list) }))
  return b
}
interface TubeOptions {
  readonly color?: number
  /** 信号で通す面。1 信号があるとき、2 ないとき */
  readonly modes?: Connections
}
/** 物の輸送管 */
export const tube = (b: MkBuild, pos: Vec3, tier: string, sides: Connections = {}, { color = -1, modes = {} }: TubeOptions = {}): MkBuild =>
  b.pipe(pos, /^(diversion|restrictive)$/.test(tier) ? `${tier}_transporter` : `${tier}_logistical_transporter`, sides, false, {
    ...(/^(diversion|restrictive)$/.test(tier) ? {} : { color: nbt.int(color) }),
    ...(tier === 'diversion' ? Object.fromEntries(DIRECTIONS.map((d, i) => [`mode${i}`, nbt.int(modes[d] ?? 0)])) : {}),
  })

const ITEM: MkItem = ['minecraft:stone', 3]
const [W, E] = ['west', 'east'] as const
const slots = (pos: Vec3, n = 27): MkTerm[] => Array.from({ length: n }, (_, i) => ({ k: 1, pos, path: `Items[{Slot:${i}b}].Count` }))

export function itemRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rules: readonly string[], f: (b: MkBuild) => void, checks?: readonly MkCheck[]): void => {
    const b = new MkBuild()
    f(b)
    rigs.push({ id: `item-${id}`, rules, build: b, fixture: b.fx, piped: true, once: true, ...(checks ? { checks } : { items: true }) })
  }
  /** 東へ並べる：チェスト、管、チェスト */
  const row = (id: string, rules: readonly string[], n: number, tier: string, o: { sides?: readonly Connections[]; tubes?: readonly TubeOptions[]; items?: Readonly<Record<number, MkItem>>; f?: (b: MkBuild) => void; tiers?: readonly string[] } = {}, checks?: readonly MkCheck[]): void =>
    add(id, rules, (b) => {
      chest(b, [0, 1, 1], o.items ?? { 0: ITEM })
      for (let i = 0; i < n; i++) tube(b, [1 + i, 1, 1], o.tiers?.[i] ?? tier, { ...(i === 0 ? { west: PULL } : {}), ...o.sides?.[i] }, o.tubes?.[i])
      chest(b, [1 + n, 1, 1])
      o.f?.(b)
    }, checks)
  const full = Object.fromEntries(Array.from({ length: 27 }, (_, i) => [i, ['minecraft:stone', 64] as MkItem]))
  const grown = (pos: Vec3, from: number, to: number, change: number, within: number): MkCheck => ({ name: '届いた数', terms: slots(pos), from, to, change, within })
  // 11 tick に 1 回引き出す
  for (const [tier, pull] of [['basic', 1], ['advanced', 16], ['elite', 32]] as const) row(`rate-${tier}`, ['MK-ITEM-PULL'], 1, tier, { items: full }, [grown([2, 1, 1], 1, 3, (pull * 340) / 11, pull)])
  row('rate-ultimate', ['MK-ITEM-PULL'], 1, 'ultimate', { items: full }, [grown([2, 1, 1], 0, 1, (64 * 40) / 11, 64)])
  // 始めから数えるので、長い管では届く数が減る
  for (const [tier, pull, ticks] of [['basic', 1, 20], ['advanced', 16, 10], ['elite', 32, 5]] as const) {
    for (const n of [1, 6]) row(`speed-${tier}-${n}`, ['MK-ITEM-PULL'], n, tier, { items: full }, [{ name: '届いた数', terms: slots([1 + n, 1, 1]), to: 3, change: (pull * (400 - n * ticks)) / 11, within: pull * 2.5 }])
  }
  // 最後に調べる面の物に行き先がないと、間隔が延びる
  for (const [name, pos, side] of [['last', [1, 1, 2], 'south'], ['first', [1, 0, 1], 'down']] as const) {
    add(`backoff-${name}`, ['MK-ITEM-PULL'], (b) => {
      chest(b, [1, 1, 0], full)
      tube(b, [1, 1, 1], 'basic', { north: PULL, [side]: PULL })
      chest(b, pos, { 0: ['minecraft:dirt', 64] })
      b.device([2, 1, 1], 'basic_bin', { items: { 0: ['minecraft:stone', 1] } })
    }, [{ name: '届いた数', terms: [{ k: 1, pos: [2, 1, 1], path: 'Items[{Slot:0b}].Item.Count' }], from: 1, to: 3, change: 340 / (name === 'last' ? 41 : 11), within: 1.5 }])
  }

  row('plain', ['MK-ITEM-NET'], 3, 'ultimate')
  row('none', ['MK-ITEM-NET'], 3, 'ultimate', { sides: [{}, { east: NONE }] })
  row('none-end', ['MK-ITEM-NET'], 2, 'ultimate', { sides: [{}, { east: NONE }] })
  row('push-end', ['MK-ITEM-NET'], 2, 'ultimate', { sides: [{}, { east: PUSH }] })
  row('pull-end', ['MK-ITEM-NET'], 2, 'ultimate', { sides: [{}, { east: PULL }] })
  row('push-start', ['MK-ITEM-NET'], 2, 'ultimate', { sides: [{ west: PUSH }] })
  row('normal-start', ['MK-ITEM-NET'], 2, 'ultimate', { sides: [{ west: 0 }] })
  row('between', ['MK-ITEM-NET'], 3, 'ultimate', { sides: [{ east: PUSH }, { west: PUSH, east: PULL }, { west: PULL }] })
  row('mixed', ['MK-ITEM-NET'], 3, 'basic', { tiers: ['advanced', 'ultimate', 'elite'] })
  for (const [name, colors] of Object.entries({ same: [3, 3, 3], other: [3, 5, 3], plain: [-1, 5, -1], inside: [3, -1, 3], split: [3, -1, 5], first: [3, -1, -1] })) row(`color-${name}`, ['MK-ITEM-COLOR'], 3, 'ultimate', { tubes: colors.map((color) => ({ color })) })
  for (const mode of [0, 1, 2]) for (const on of [false, true]) {
    row(`gate-${mode}-${on}`, ['MK-ITEM-GATE'], 3, 'ultimate', { tiers: ['ultimate', 'diversion', 'ultimate'], tubes: [{}, { modes: { east: mode } }], f: (b) => { if (on) b.block([2, 2, 1], 'minecraft:redstone_block') } })
  }
  row('gate-end', ['MK-ITEM-GATE'], 2, 'ultimate', { tiers: ['ultimate', 'diversion'], tubes: [{}, { modes: { east: 1 } }] })
  row('gate-start', ['MK-ITEM-GATE'], 2, 'ultimate', { tiers: ['diversion', 'ultimate'], tubes: [{ modes: { west: 1 } }] })

  /** 始めの管から、北と南の 2 つの道 */
  const fork = (id: string, north: readonly string[], south: readonly string[], more: { items?: Readonly<Record<number, MkItem>>; f?: (b: MkBuild, ends: readonly [Vec3, Vec3]) => void } = {}): void =>
    add(`path-${id}`, ['MK-ITEM-PATH'], (b) => {
      const z = north.length + 1
      chest(b, [0, 0, z], more.items ?? { 0: ITEM })
      tube(b, [1, 0, z], 'ultimate', { west: PULL })
      north.forEach((t, i) => tube(b, [1, 0, z - 1 - i], t))
      south.forEach((t, i) => tube(b, [1, 0, z + 1 + i], t))
      const ends: readonly [Vec3, Vec3] = [[1, 0, 0], [1, 0, z + south.length + 1]]
      if (more.f) more.f(b, ends)
      else for (const e of ends) chest(b, e)
    })
  const U = 'ultimate'
  fork('short', [U], [U, U])
  fork('fast', ['basic'], [U, U, U])
  fork('slow', ['basic'], Array.from({ length: 11 }, () => U))
  fork('elite', ['elite'], [U, U])
  fork('elite-3', ['elite'], [U, U, U])
  fork('restrictive', ['restrictive'], [U, U, U, U, U])
  fork('diversion', ['diversion'], [U, U, U])
  fork('full', [U], [U, U], { f: (b, [n, s]) => chest(chest(b, n, full), s) })
  fork('part', [U], [U, U], { f: (b, [n, s]) => chest(chest(b, n, Object.fromEntries(Array.from({ length: 27 }, (_, i) => [i, i === 4 ? ['minecraft:stone', 10] : ['minecraft:dirt', 1]]))), s) })
  fork('bin', [U], [U, U], { f: (b, [n, s]) => chest(b.device(n, 'basic_bin', { items: { 0: ['minecraft:dirt', 5] } }), s) })
  fork('bin-same', [U], [U, U], { f: (b, [n, s]) => chest(b.device(n, 'basic_bin', { items: { 0: ['minecraft:stone', 5] } }), s) })
  const locked = (id: string): MkOptions => ({ data: { Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), lockStack: nbt.compound({ id: nbt.string(id), Count: nbt.byte(1) }) })]) } })
  fork('bin-lock', [U], [U, U], { f: (b, [n, s]) => chest(b.device(n, 'basic_bin', locked('minecraft:dirt')), s) })
  fork('bin-lock-same', [U], [U, U], { f: (b, [n, s]) => chest(b.device(n, 'basic_bin', locked('minecraft:stone')), s) })
  fork('bin-empty', [U], [U, U], { f: (b, [n, s]) => chest(b.device(n, 'basic_bin'), s) })
  fork('two-items', [U], [U, U], { items: { 0: ITEM, 5: ['minecraft:dirt', 3] }, f: (b, [n, s]) => chest(b.device(n, 'basic_bin', { items: { 0: ['minecraft:dirt', 5] } }), s) })
  // 回り道。探す範囲は、始めの管と行き先の距離で決まる
  for (const far of [3, 4, 5, 6]) {
    add(`path-detour-${far}`, ['MK-ITEM-PATH'], (b) => {
      chest(b, [0, 0, 0], { 0: ITEM })
      for (let x = 1; x <= 1 + far; x++) for (const z of [0, 2]) tube(b, [x, 0, z], U, x === 1 && z === 0 ? { west: PULL } : {})
      tube(b, [1 + far, 0, 1], U)
      chest(b, [0, 0, 2])
    })
  }
  // 大きいチェスト。引き出したチェストのもう片方には入る
  add('double', ['MK-ITEM-NET'], (b) => {
    chest(b, [0, 0, 0], { 0: ITEM }, { type: 'left' })
    chest(b, [1, 0, 0], {}, { type: 'right' })
    tube(b, [0, 0, 1], U, { north: PULL })
    tube(b, [0, 0, 2], U)
    chest(b, [0, 0, 3])
  })
  for (const id of ['barrel', 'hopper', 'dispenser', 'dropper', 'shulker_box', 'trapped_chest']) {
    row(`to-${id}`, ['MK-ITEM-SIDES'], 2, U, { f: (b) => {
      const props: Readonly<Record<string, Readonly<Record<string, string>>>> = { barrel: { facing: 'up', open: 'false' }, hopper: { facing: 'down', enabled: 'true' }, dispenser: { facing: 'up', triggered: 'false' }, dropper: { facing: 'up', triggered: 'false' }, shulker_box: { facing: 'up' }, trapped_chest: CHEST }
      b.fx.place([3, 1, 1], `minecraft:${id}`, props[id]!, nbt.compound({ id: nbt.string(`minecraft:${id}`) }))
    } })
  }
  for (const id of ['personal_barrel', 'personal_chest']) row(`to-${id}`, ['MK-ITEM-SIDES'], 2, U, { f: (b) => b.device([3, 1, 1], id) })

  // 箱は、動いている状態なら下へ出す
  const bin = (active: boolean): MkOptions => ({ props: { active: String(active) }, data: { activeState: nbt.byte(active ? 1 : 0) }, items: { 0: ITEM } })
  for (const active of [false, true]) {
    add(`bin-chest-${active}`, ['MK-ITEM-EJECT'], (b) => chest(b.device([0, 1, 0], 'basic_bin', bin(active)), [0, 0, 0]))
    add(`bin-tube-${active}`, ['MK-ITEM-EJECT'], (b) => chest(tube(b.device([0, 1, 0], 'basic_bin', bin(active)), [0, 0, 0], U, {}, { color: 4 }), [1, 0, 0]))
  }
  add('bin-rate', ['MK-ITEM-EJECT'], (b) => chest(b.device([0, 1, 0], 'basic_bin', { ...bin(true), data: { activeState: nbt.byte(1), Items: nbt.list('compound', [nbt.compound({ Slot: nbt.byte(0), SizeOverride: nbt.int(4000), Item: nbt.compound({ id: nbt.string('minecraft:stone'), Count: nbt.byte(64) }) })]) } }), [0, 0, 0]), [grown([0, 0, 0], 0, 1, (64 * 40) / 6, 64)])

  // 機械の自動の搬出と色
  const maker = (o: { on?: boolean; color?: number; control?: number } = {}): MkOptions => ({
    facing: 'north',
    control: o.control ?? 0,
    items: { 1: ['minecraft:coal', 5] },
    pumps: { 6: o.on ?? true },
    ...(o.color === undefined ? {} : { data: { componentEjector: nbt.compound({ strictInput: nbt.byte(0), color: nbt.int(o.color) }) } }),
  })
  const WEST = directionOf('right', 'north')
  const out = (id: string, o: Parameters<typeof maker>[0], f: (b: MkBuild) => void): void =>
    add(`eject-${id}`, ['MK-ITEM-EJECT'], (b) => {
      b.device([3, 0, 0], 'enrichment_chamber', maker(o))
      f(b)
    })
  if (WEST !== (W as Direction) && WEST !== (E as Direction)) throw new Error('向き')
  const at = (n: number): Vec3 => [WEST === W ? 3 - n : 3 + n, 0, 0]
  for (const on of [false, true]) {
    out(`chest-${on}`, { on }, (b) => chest(b, at(1)))
    out(`tube-${on}`, { on }, (b) => chest(tube(b, at(1), U), at(2)))
  }
  out('paused', { control: 1 }, (b) => chest(b, at(1)))
  for (const color of [3, 5]) out(`color-${color}`, { color }, (b) => chest(tube(tube(b, at(1), U), at(2), U, {}, { color: 3 }), at(3)))
  for (const type of [PUSH, PULL, NONE]) out(`tube-side-${type}`, {}, (b) => chest(tube(b, at(1), U, { [oppositeDirection(WEST)]: type }), at(2)))
  out('machine', {}, (b) => b.device(at(1), 'crusher'))

  // 受け取る色を決めた機械
  for (const [name, strict, want] of [['on', 1, 3], ['other', 1, 5], ['off', 0, 5], ['none', 1, -1]] as const) {
    row(`strict-${name}`, ['MK-ITEM-COLOR'], 2, U, { tubes: [{ color: 3 }, { color: 3 }], items: { 0: ['minecraft:echo_shard', 3] }, f: (b) => b.device([3, 1, 1], 'enrichment_chamber', { facing: 'south', data: { componentEjector: nbt.compound({ strictInput: nbt.byte(strict), ...Object.fromEntries(SIDES.map((_, i) => [`color${i}`, nbt.int(want)])) }) } }) })
  }
  // 粉砕機から鉱石選別機へ。届いた物で動く
  add('feed', ['MK-ITEM-FEED'], (b) => {
    chest(b, [0, 1, 1], { 0: ['minecraft:echo_shard', 5] })
    tube(b, [1, 1, 1], U, { west: PULL })
    b.device([2, 1, 1], 'enrichment_chamber', { facing: 'south', upgrades: { speed: 8 }, pumps: { 6: true } })
    b.device([2, 1, 0], 'ultimate_energy_cube', { facing: 'south', energy: 256_000_000 })
    chest(b, [3, 1, 1])
  }, [{ name: 'できた石炭', terms: [{ k: 1, pos: [3, 1, 1], path: 'Items[{id:"minecraft:coal"}].Count' }], to: 3, change: 10 }])
  return rigs
}

/** 段ごとの箱。上の管から入り、下へ出る */
export function binRigs(): MkRig[] {
  return ['basic', 'advanced', 'elite', 'ultimate', 'creative'].map((tier) => {
    const b = new MkBuild()
    chest(b, [0, 2, 0], { 0: ITEM })
    tube(b, [1, 2, 0], 'ultimate', { west: PULL })
    b.device([1, 1, 0], `${tier}_bin`)
    return { id: `ibin-${tier}`, rules: ['MK-ITEM-SIDES'], build: b, fixture: b.fx, piped: true, once: true, items: true }
  })
}

/** 機械の面ごとに、入る物と出る物を比べる */
export function itemSideRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const names = [...Object.keys(PROCESS_MACHINES).filter((n) => !/^(advanced|elite|ultimate)_/.test(n)), ...Object.keys(FLUX_MACHINES).filter((n) => FLUX_MACHINES[n]!.slots)]
  const middle: Vec3 = [3, 3, 3]
  const far = (d: Direction, n: number): Vec3 => directionVector(d).map((v, i) => middle[i]! + v * n) as unknown as Vec3
  for (const id of names) {
    const process = PROCESS_MACHINES[id]
    const recipe = process ? PROCESSES[process.process].recipe : FLUX_MACHINES[id]!.recipe
    const recipes = TEST_BOOK.recipes.filter((r) => r.type === recipe)
    const own = new Set(recipes.flatMap((r) => (r.ingredients ?? [r]).flatMap((i) => i.items.slice(0, 1))))
    const conversions = TEST_BOOK.recipes.filter((r) => /_conversion$/.test(r.type)).flatMap((r) => r.ingredients![0]!.items.slice(0, 1))
    const items = [...new Set([...own, ...conversions, 'minecraft:stone'])].slice(0, 6)
    const output = process ? slotsOf(process).lanes[0]!.output : FLUX_MACHINES[id]!.slots!.output
    const faces: readonly (readonly [string, Side, number | null])[] = [...SIDES.map((s) => [s, s, null] as const), ...[0, 1, 4, 7, 9].map((t) => [`type${t}`, 'front' as Side, t] as const)]
    for (const [name, side, type] of faces) {
      const d = directionOf(side, 'south')
      const config: MkOptions = { facing: 'south', ...(type === null ? {} : { config: { 6: { [side]: type } } }) }
      const add = (kind: string, f: (b: MkBuild) => void): void => {
        const b = new MkBuild()
        f(b)
        rigs.push({ id: `iside-${kind}-${id}-${name}`, rules: ['MK-ITEM-SIDES'], build: b, fixture: b.fx, piped: true, once: true, items: true })
      }
      items.forEach((item, n) => add(`in${n}`, (b) => chest(tube(b.device(middle, id, config), far(d, 1), 'ultimate', { [d]: PULL }), far(d, 2), { 3: [item, 2] })))
      if (output === undefined) continue
      const filled: MkOptions = { ...config, items: { [output]: ['minecraft:coal', 5] } }
      add('pull', (b) => chest(tube(b.device(middle, id, filled), far(d, 1), 'ultimate', { [oppositeDirection(d)]: PULL }), far(d, 2)))
      add('eject', (b) => chest(tube(b.device(middle, id, { ...filled, pumps: { 6: true } }), far(d, 1), 'ultimate'), far(d, 2)))
    }
  }
  return rigs
}

/** でたらめにつないだ輸送管。行き先が 1 つに決まる物だけを使う */
export function itemRandomRigs(count: number, usable: (rig: MkRig) => boolean): MkRig[] {
  const rigs: MkRig[] = []
  let seed = 20_270_102
  const random = (n: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff
    return Math.floor((seed / 0x80000000) * n)
  }
  const tiers = ['advanced', 'elite', 'ultimate', 'ultimate', 'restrictive', 'diversion']
  const things = ['stone', 'dirt', 'coal']
  for (let n = 0; rigs.length < count && n < count * 40; n++) {
    const b = new MkBuild()
    const cells = new Map<string, Vec3>()
    for (let x = 0; x < 5; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 5; z++) cells.set([x, y, z].join(), [x, y, z])
    const chests = new Set<string>()
    while (chests.size < 6) chests.add([...cells.keys()][random(cells.size)]!)
    const sources = [...chests].slice(0, 1 + random(3))
    const sideOf = (): number => (random(10) === 0 ? [NONE, PUSH, NONE][random(3)]! : 0)
    const near = (p: Vec3, d: Direction): string => p.map((v, i) => v + directionVector(d)[i]!).join()
    const pulled = new Set<string>()
    for (const [k, p] of cells) {
      if (chests.has(k) || random(100) < 25) continue
      const tier = tiers[random(tiers.length)]!
      const sides: Partial<Record<Direction, number>> = {}
      for (const d of DIRECTIONS) {
        const source = sources.includes(near(p, d)) ? near(p, d) : null
        // 引き出す面は、チェスト 1 つに 1 つ。ほかの管からは、引き出すチェストに入れない
        sides[d] = source === null ? sideOf() : pulled.has(source) ? NONE : PULL
        if (source !== null) pulled.add(source)
      }
      tube(b, p, tier, sides, { color: random(8) === 0 ? 2 + random(2) : -1, modes: Object.fromEntries(DIRECTIONS.map((d) => [d, random(6) === 0 ? 1 + random(2) : 0])) })
    }
    ;[...chests].forEach((k) => chest(b, cells.get(k)!, sources.includes(k) ? { 2: [`minecraft:${things[sources.indexOf(k)]!}`, 3] } : {}))
    const rig: MkRig = { id: `irandom-${n}`, rules: ['MK-ITEM-PATH', 'MK-ITEM-NET', 'MK-ITEM-COLOR', 'MK-ITEM-GATE'], build: b, fixture: b.fx, piped: true, once: true, items: true }
    if (usable(rig)) rigs.push(rig)
  }
  return rigs
}
