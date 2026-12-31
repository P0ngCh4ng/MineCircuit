// Extended Drawers のドロワーの枠と、つながり（docs/extended-drawers.md）。
// 設計図の生データから枠を読み、隣り合うブロックをたどってネットワークに分ける。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import type { NbtCompound, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CalcModpack } from '../calcPlugin'
import { nbtBoolean, nbtCompound, nbtNumber, nbtString } from '../nbtValues'

export const ED_NAMESPACE = 'extended_drawers'
export const CONFIG_PATH = 'config/extended_drawers/common.properties'

/** ドロワーの枠の数（ED-SLOTS） */
export const DRAWER_SLOTS: Readonly<Record<string, number>> = { single_drawer: 1, double_drawer: 2, quad_drawer: 4 }
const CONNECTING = new Set([...Object.keys(DRAWER_SLOTS), 'shadow_drawer', 'connector', 'controller'])

/** 強化の部品（ED-UPGRADE）。元の容量 → 付けたあとの容量 */
const UPGRADES: Readonly<Record<string, (capacity: number) => number>> = {
  t1_upgrade: (c) => c * 2,
  t2_upgrade: (c) => c * 4,
  t3_upgrade: (c) => c * 8,
  t4_upgrade: (c) => c * 16,
  downgrade: () => 64,
  creative_upgrade: () => Infinity,
}

export interface DrawerConfig {
  readonly capacity: number
  readonly bySlots: boolean
  readonly byStack: boolean
  readonly fromPack: boolean
}

/** 設定ファイルを読む（ED-CONFIG）。書いていない項目は、Mod の初期値 */
export async function loadDrawerConfig(pack: CalcModpack | null): Promise<DrawerConfig> {
  const text = (await pack?.config(CONFIG_PATH)) ?? null
  const value = (key: string): string | undefined => new RegExp(`^\\s*${key}\\s*[=:]\\s*(\\S+)`, 'm').exec(text ?? '')?.[1]
  return {
    capacity: Number(value('defaultCapacity') ?? 1024),
    bySlots: value('slotCountAffectsCapacity') !== 'false',
    byStack: value('stackSizeAffectsCapacity') === 'true',
    fromPack: text !== null,
  }
}

export interface DrawerSlot {
  readonly pos: Vec3
  readonly index: number
  /** 入っている物、または固定した物。なければ null */
  readonly item: string | null
  /** 名前や耐久などのデータが付いた物か。同じ ID でも、データの違う物は別の物 */
  readonly tagged: boolean
  readonly amount: number
  readonly capacity: number
  readonly locked: boolean
  readonly voiding: boolean
  /** extended_drawers: を除いた強化の部品の ID */
  readonly upgrade: string | null
}

export interface ShadowDrawer {
  readonly pos: Vec3
  readonly item: string | null
  readonly tagged: boolean
}

export interface DrawerNetwork {
  readonly cells: readonly Vec3[]
  /** 入れるときに試す順（ED-ORDER） */
  readonly slots: readonly DrawerSlot[]
  readonly shadows: readonly ShadowDrawer[]
  readonly controllers: readonly Vec3[]
}

const key = (p: Vec3): string => p.join(',')

/** 生データの物（`item` と `tag`）。空気は null */
function readItem(data: NbtCompound | null): { item: string | null; tagged: boolean } {
  const id = nbtString(data, 'item')
  return { item: id === 'minecraft:air' ? null : id, tagged: nbtCompound(data, 'tag') !== null }
}

function readSlots(pos: Vec3, count: number, data: RawNbt | null, config: DrawerConfig): DrawerSlot[] {
  const saved = data?.value.get('items')
  const list = saved?.type === 'list' ? saved.value : []
  // 小数は切り捨てる（ED-CAPACITY）
  const base = Math.trunc(config.bySlots ? config.capacity / count : config.capacity)
  return Array.from({ length: count }, (_, index) => {
    const tag = list[index]
    const slot = tag?.type === 'compound' ? tag : null
    const upgrade = nbtString(slot, 'upgrade')?.replace(`${ED_NAMESPACE}:`, '') ?? ''
    const known = Object.hasOwn(UPGRADES, upgrade)
    return {
      pos,
      index,
      ...readItem(nbtCompound(slot, 'item')),
      amount: nbtNumber(slot, 'amount') ?? 0,
      capacity: known ? UPGRADES[upgrade]!(base) : base,
      locked: nbtBoolean(slot, 'locked') ?? false,
      voiding: nbtBoolean(slot, 'voiding') ?? false,
      upgrade: known ? upgrade : null,
    }
  })
}

/** 入れるときに試す順（ED-ORDER）。物のある枠、固定した枠、あふれた物を消さない枠が先 */
const order = (s: DrawerSlot): number => (s.item === null ? 4 : 0) + (s.locked ? 0 : 2) + (s.voiding ? 1 : 0)

/** 設計図のドロワーを、つながったまとまりに分ける（ED-NETWORK）。6 方向の隣とつながり、向きは関係しない */
export function drawerNetworks(bp: Blueprint, config: DrawerConfig): DrawerNetwork[] {
  const cells = new Map<string, { pos: Vec3; id: string; data: RawNbt | null }>()
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (state.id.namespace === ED_NAMESPACE && CONNECTING.has(state.id.path) && bp.locate(pos)?.region === region) cells.set(key(pos), { pos, id: state.id.path, data })
    })
  }
  const networks: DrawerNetwork[] = []
  const seen = new Set<string>()
  for (const [start, first] of cells) {
    if (seen.has(start)) continue
    seen.add(start)
    const group = [first]
    for (const cell of group) {
      for (const d of DIRECTIONS) {
        const k = key(addVec3(cell.pos, directionVector(d)))
        const next = cells.get(k)
        if (!next || seen.has(k)) continue
        seen.add(k)
        group.push(next)
      }
    }
    networks.push({
      cells: group.map((c) => c.pos),
      slots: group.flatMap((c) => readSlots(c.pos, DRAWER_SLOTS[c.id] ?? 0, c.data, config)).sort((a, b) => order(a) - order(b)),
      shadows: group.filter((c) => c.id === 'shadow_drawer').map((c) => ({ pos: c.pos, ...readItem(nbtCompound(c.data, 'item')) })),
      controllers: group.filter((c) => c.id === 'controller').map((c) => c.pos),
    })
  }
  return networks
}

/** ドロワーに入れられない物（ED-NEST）。シュルカーボックスと、ドロワー */
export const isNested = (item: string): boolean => /^minecraft:(\w+_)?shulker_box$/.test(item) || /^extended_drawers:(\w+_)?drawer$/.test(item)

/** 物が入る先と、取り出せる所 */
export interface DrawerRoute {
  readonly outlets: readonly Vec3[]
  /** 入らない理由 */
  readonly refused?: string
  /** pos から、フィルターのないファンネル・シュートでは取り出せない理由 */
  readonly needsFilter?: string
  /** 仮定に載せること */
  readonly notes: readonly string[]
}

const shows = (s: { item: string | null; tagged: boolean }, item: string): boolean => s.item === item && !s.tagged

/**
 * つながった枠の中で、最初にある物が item か（ED-FIRST）。Create のファンネル・シュートは、最初にある物だけを取ろうとする。
 * 順の同じ枠がいくつものドロワーにあれば、どれが最初か決まらないので null
 */
function comesFirst(network: DrawerNetwork, item: string): boolean | null {
  const filled = network.slots.filter((s) => s.item !== null && s.amount > 0)
  const first = filled.filter((s) => order(s) === order(filled[0]!))
  if (first.every((s) => shows(s, item))) return true
  if (!first.some((s) => shows(s, item))) return false
  return new Set(first.map((s) => key(s.pos))).size === 1 ? shows(first[0]!, item) : null
}

/**
 * pos に入れたデータのない item を、どこから取り出せるか（ED-ACCESS・ED-SHADOW・ED-ORDER）。
 * 入れる先は、同じ物の枠。なければ空いた枠。取り出せるのは、入った枠のあるドロワーと、つながった口
 */
export function routeItem(network: DrawerNetwork, pos: Vec3, item: string): DrawerRoute {
  const at = key(pos)
  const refuse = (refused: string): DrawerRoute => ({ outlets: [], refused, notes: [] })
  if (isNested(item)) return refuse(`${item} はドロワーに入らない`)
  const shadow = network.shadows.find((s) => key(s.pos) === at)
  if (shadow && !shows(shadow, item)) return refuse(shadow.item === null ? 'シャドウドロワーは物を決めていないので、物を受け取らない' : `シャドウドロワーは ${shadow.item} だけを受け取る`)
  const own = network.slots.filter((s) => key(s.pos) === at)
  const reach = own.length > 0 ? own : network.slots
  const same = reach.filter((s) => shows(s, item))
  const slots = same.length > 0 ? same : reach.filter((s) => s.item === null)
  if (slots.length === 0) return refuse(reach.length === 0 ? 'つながったドロワーがないので、物を受け取らない' : `${item} の入った枠も、空いた枠もないので、物を受け取らない`)
  const drawers = new Map(slots.map((s) => [key(s.pos), s.pos]))
  const shadows = network.shadows.filter((s) => shows(s, item))
  const first = comesFirst(network, item)
  return {
    outlets: [...drawers.values(), ...network.controllers, ...shadows.map((s) => s.pos)],
    ...(shadow && first === false ? { needsFilter: `つながったドロワーに ${item} より先に別の物があるので、フィルターのないファンネル・シュートは、シャドウドロワーから何も取り出せない。${item} のフィルターを付けると取り出せる` } : {}),
    notes: [
      ...(same.length === 0 && drawers.size > 1 ? [`${item} の入った枠がない。空いた枠のある ${drawers.size} 台のどれに入るかは決まらないので、どれからも取り出せるとみなした`] : []),
      ...(shadows.length > 0 && first === null ? [`シャドウドロワーから ${item} を取り出すとき、つながったドロワーのどの物が最初になるか決まらない。フィルターのないファンネル・シュートでも取り出せるとみなした`] : []),
    ],
  }
}
