// QIO の試験台（docs/mekanism.md「QIO」）。西のチェストから吸い込み、東のチェストへ出す。
import type { Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import { nbtCompound, nbtString } from '../../../src/calc/nbtValues'
import type { Vec3 } from '../../../src/domain/vec3'
import type { MkCheck } from '../../verification/mekanismExpected'
import { MkBuild, type MkItem, type MkOptions } from './mkBuild'
import { chest, slots } from './mkItemRigs'
import type { MkRig } from './mkRigs'

const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black']
/** 144 種類 */
const KINDS = ['wool', 'carpet', 'concrete', 'concrete_powder', 'terracotta', 'stained_glass', 'stained_glass_pane', 'candle', 'bed'].flatMap((k) => COLORS.map((c) => `minecraft:${c}_${k}`))

export const qioFilter = (by: { readonly id?: string; readonly modID?: string; readonly tagName?: string }, off?: true): NbtTag =>
  nbt.compound({
    type: nbt.int(by.id !== undefined ? 7 : by.modID !== undefined ? 8 : 9),
    enabled: nbt.byte(off ? 0 : 1),
    ...Object.fromEntries(Object.entries(by).map(([k, v]) => [k, nbt.string(v)])),
    ...(by.id === undefined ? {} : { Count: nbt.byte(1), fuzzyMode: nbt.byte(0) }),
  })
export interface QioOptions {
  readonly facing?: Direction
  /** 周波数の名前。null なら選ばない */
  readonly name?: string | null
  readonly owner?: number
  readonly secret?: true
  readonly filters?: readonly NbtTag[]
  readonly auto?: boolean
  readonly control?: number
  readonly speed?: number
  readonly data?: MkOptions['data']
  readonly items?: MkOptions['items']
}
export const qio = (b: MkBuild, pos: Vec3, kind: string, o: QioOptions = {}): MkBuild =>
  b.device(pos, `qio_${kind}`, {
    ...(o.facing ? { facing: o.facing } : {}), control: o.control ?? 0, ...(o.speed ? { upgrades: { speed: o.speed } } : {}), ...(o.items ? { items: o.items } : {}),
    data: {
      ...(o.name === null ? {} : { componentFrequency: nbt.compound({ QIO: nbt.compound({ name: nbt.string(o.name ?? 'rig'), owner: nbt.intArray([0, 0, 0, o.owner ?? 1]), publicFreq: nbt.byte(o.secret ? 0 : 1) }) }) }),
      ...(o.auto === undefined ? {} : { auto: nbt.byte(o.auto ? 1 : 0) }),
      ...(o.filters ? { filters: nbt.list('compound', [...o.filters]) } : {}),
      ...o.data,
    },
  })
const drive = (b: MkBuild, pos: Vec3, name: string, tiers: readonly string[] = ['base'], o: QioOptions = {}): MkBuild => qio(b, pos, 'drive_array', { name, items: Object.fromEntries(tiers.map((t, i) => [i, [`mekanism:qio_drive_${t}`, 1] as MkItem])), ...o })

/** 同じ試験台から作った写しどうしがつながらないように、周波数の名前に試験台の ID を足す */
export function ownFrequency(rig: MkRig): MkRig {
  const fixture = rig.fixture.clone()
  for (const { pos, state, nbt: data } of rig.fixture.sortedBlocks()) {
    const old = nbtCompound(nbtCompound(data ?? null, 'componentFrequency'), 'QIO')
    if (!data || !old) continue
    const frequency = nbt.compound({ ...Object.fromEntries(old.value), name: nbt.string(`${nbtString(old, 'name')!} ${rig.id}`) })
    fixture.place(pos, state.id.toString(), state.properties, nbt.compound({ ...Object.fromEntries(data.value), componentFrequency: nbt.compound({ QIO: frequency }) }))
  }
  return { ...rig, fixture }
}

export function qioRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rule: string, f: (b: MkBuild, name: string) => void, checks?: readonly MkCheck[]): void => {
    const b = new MkBuild()
    f(b, `rig-${id}`)
    rigs.push({ id: `qio-${id}`, rules: [rule], build: b, fixture: b.fx, piped: true, once: true, ...(checks ? { checks } : { items: true }) })
  }
  const MIXED: Readonly<Record<number, MkItem>> = { 0: ['minecraft:stone', 20], 3: ['minecraft:coal', 5], 9: ['mekanism:ingot_osmium', 4] }
  /** チェスト → 搬入機 → 搬出機 → チェスト */
  const through = (id: string, into: QioOptions, out: QioOptions = {}, f: (b: MkBuild, name: string) => void = () => {}): void =>
    add(id, 'MK-QIO', (b, name) => {
      qio(chest(b, [0, 0, 0], MIXED), [1, 0, 0], 'importer', { facing: 'east', name, ...into })
      qio(chest(b, [4, 0, 0]), [3, 0, 0], 'exporter', { facing: 'west', name, auto: true, ...out })
      drive(b, [2, 0, 0], name, ['base'], out.secret && into.secret ? { secret: true } : {})
      f(b, name)
    })
  const coal = qioFilter({ id: 'minecraft:coal' })
  through('plain', {})
  through('import-off', { auto: false })
  through('export-off', {}, { auto: false })
  through('import-filter', { filters: [coal] })
  through('import-filter-off', { auto: false, filters: [qioFilter({ id: 'minecraft:coal' }, true)] })
  through('export-filter', {}, { auto: false, filters: [coal] })
  through('mod', { filters: [qioFilter({ modID: 'mek*' })] })
  through('tag', {}, { filters: [qioFilter({ tagName: '*:coal?' })] })
  through('two-filters', { filters: [coal, qioFilter({ modID: 'mekanism' })] })
  for (const control of [1, 2]) through(`control-${control}`, { control })
  through('out-control', {}, { control: 1 })
  through('powered', { control: 1 }, {}, (b) => b.block([1, 1, 0], 'minecraft:redstone_block'))
  through('other', {}, { name: 'rig-elsewhere' })
  through('none', { name: null })
  through('secret', { secret: true }, { secret: true })
  through('owners', { secret: true }, { secret: true, owner: 2 })
  through('public-owners', {}, { owner: 2 })
  through('turned', { facing: 'up' })
  through('dashboard', {}, {}, (b, name) => qio(b, [2, 1, 0], 'dashboard', { name }))
  through('two-out', {}, { filters: [coal] }, (b, name) => qio(chest(b, [4, 0, 2]), [3, 0, 2], 'exporter', { facing: 'west', name, filters: [qioFilter({ modID: 'mekanism' })] }))
  add('machine', 'MK-QIO', (b, name) => {
    drive(qio(chest(b, [0, 0, 0], { 0: ['minecraft:echo_shard', 2], 1: ['minecraft:dirt', 2] }), [1, 0, 0], 'importer', { facing: 'east', name }), [2, 0, 0], name)
    qio(b.device([4, 0, 0], 'enrichment_chamber', { facing: 'south' }), [3, 0, 0], 'exporter', { facing: 'west', name, auto: true })
  })

  // 11 tick に 1 回。搬入機も搬出機も、数で比べる
  const full = (id: string): Record<number, MkItem> => Object.fromEntries(Array.from({ length: 27 }, (_, i) => [i, [id, 64] as MkItem]))
  for (const speed of [0, 1, 8]) {
    const n = 64 + 32 * speed
    add(`rate-${speed}`, 'MK-QIO', (b, name) => drive(qio(chest(b, [0, 0, 0], full('minecraft:stone')), [1, 0, 0], 'importer', { facing: 'east', name, speed }), [2, 0, 0], name), [{ name: '残った数', terms: slots([0, 0, 0]), from: 0, to: 1, change: (-n * 40) / 11, within: n }])
  }
  // 1 回に動かす種類は、速さの強化で増える
  const kinds = Object.fromEntries(KINDS.slice(0, 27).map((k, i) => [i, [k, 1] as MkItem]))
  for (const speed of [0, 4]) {
    const n = Math.round(1 + speed / 2)
    add(`types-${speed}`, 'MK-QIO', (b, name) => drive(qio(chest(b, [0, 0, 0], kinds), [1, 0, 0], 'importer', { facing: 'east', name, speed }), [2, 0, 0], name), [{ name: '残った数', terms: slots([0, 0, 0]), from: 0, to: 1, change: (-n * 40) / 11, within: n }])
  }

  // 入る種類と数。入らない分が、チェストに残る
  const crowd = (id: string, tiers: readonly string[], chests: readonly Readonly<Record<number, MkItem>>[], left: number): void =>
    add(id, 'MK-QIO-DRIVE', (b, name) => {
      chests.forEach((items, i) => qio(chest(b, [0, 0, i * 2], items), [1, 0, i * 2], 'importer', { facing: 'east', name, speed: 8 }))
      drive(b, [2, 0, 0], name, tiers)
    }, [{ name: '入らなかった数', terms: chests.flatMap((_, i) => slots([0, 0, i * 2])), to: 3, change: left }])
  const many = Array.from({ length: 5 }, (_, c) => Object.fromEntries(KINDS.slice(c * 27, c * 27 + 27).map((k, i) => [i, [k, 1] as MkItem])))
  crowd('types-full', ['base'], many, 135 - 128)
  crowd('types-two', ['base', 'base'], many, 0)
  crowd('types-dense', ['hyper_dense'], many, 0)
  const heap = Array.from({ length: 10 }, () => full('minecraft:stone'))
  crowd('count-full', ['base'], heap, 17_280 - 16_000)
  crowd('count-two', ['base', 'base'], heap, 0)
  crowd('no-drive', [], many.slice(0, 1), 27)

  // 20 個入った QIO の信号
  for (const count of [0, 20, 21]) {
    const at: Vec3 = [3, 0, 0]
    add(`signal-${count}`, 'MK-QIO-SIGNAL', (b, name) => {
      drive(qio(chest(b, [0, 0, 0], MIXED), [1, 0, 0], 'importer', { facing: 'east', name }), [2, 0, 0], name)
      qio(b, at, 'redstone_adapter', { name, data: { singleItem: nbt.compound({ id: nbt.string('minecraft:stone'), Count: nbt.byte(1) }), amount: nbt.long(BigInt(count)), fuzzyMode: nbt.byte(0) } })
    }, [{ name: '信号', terms: [], to: 3, change: 0, block: `mekanism:qio_redstone_adapter[active=${count <= 20}]`, at: 3, pos: at }])
  }
  return rigs
}
