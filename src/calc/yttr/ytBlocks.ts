// Yttr のブロックと中身、物の通り道（docs/yttr.md。#466）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { directionVector, HORIZONTAL_DIRECTIONS, oppositeDirection, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

const YT = 'yttr:'
export const CHUTE = `${YT}chute`
export const LEVITATION = `${YT}levitation_chamber`
export const DSU = `${YT}dsu`

export interface YtBlock {
  readonly pos: Vec3
  readonly id: string
  readonly state: BlockState
  readonly data: RawNbt | null
}

/** names（namespace なし）のブロックを集める */
export function findYtBlocks(bp: Blueprint, names: ReadonlySet<string>): YtBlock[] {
  const found: YtBlock[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state, data) => {
      if (state.id.namespace !== 'yttr' || !names.has(state.id.path)) return
      const pos = addVec3([x, y, z], region.offset)
      // 重なる位置は、先のリージョンだけを使う
      if (bp.locate(pos)?.region === region) found.push({ pos, id: state.id.toString(), state, data })
    })
  }
  return found
}

export interface YtItem {
  readonly slot: number
  readonly id: string
  readonly count: number
  readonly tag: RawNbt | null
}

/** 生データの key の並びの物 */
export function readYtItems(data: RawNbt | null, key = 'Inventory'): YtItem[] {
  const list = data?.value.get(key)
  if (list?.type !== 'list') return []
  return list.value.flatMap((e): YtItem[] => {
    if (e.type !== 'compound') return []
    const id = nbtString(e, 'id')
    const count = nbtNumber(e, 'Count') ?? 0
    return id && count > 0 ? [{ slot: nbtNumber(e, 'Slot') ?? 0, id, count, tag: nbtCompound(e, 'tag') }] : []
  })
}

/** Minecraft の入れ物の口を持つブロック */
const VANILLA = /^(chest|trapped_chest|barrel|hopper|dispenser|dropper|furnace|blast_furnace|smoker|brewing_stand|composter|(.+_)?shulker_box)$/
/** Minecraft の入れ物の口ではなく、Fabric の口（Storage）だけを持つ Mod（YT-INVENTORY） */
const STORAGE_ONLY = new Set(['create', 'extended_drawers'])
/** Create の、物の口を持つブロック */
const CREATE_STORAGE = /^(depot|weighted_ejector|basin|item_vault|belt|deployer|mechanical_crafter|millstone|crushing_wheel_controller|mechanical_saw|item_drain|chute|smart_chute|creative_crate|(.+_)?toolbox)$/

/** ブロックに Yttr が物を出し入れできるか（YT-INVENTORY）。ほかの Mod は、生データがあれば入れ物とみなす */
export function hasInventory(bp: Blueprint, pos: Vec3): boolean {
  const state = bp.get(pos)
  if (!state || STORAGE_ONLY.has(state.id.namespace)) return false
  return state.id.namespace === 'minecraft' ? VANILLA.test(state.id.path) : bp.blockEntityAt(pos) !== null
}

/** ホッパーの仲間は、Fabric の口も使える（YT-INVENTORY） */
export function hasStorage(bp: Blueprint, pos: Vec3): boolean {
  const id = bp.get(pos)?.id
  return hasInventory(bp, pos) || id?.namespace === 'extended_drawers' || (id?.namespace === 'create' && CREATE_STORAGE.test(id.path))
}

/** 物の行き着く所。into は入れ物、drop は落ちる所、blocked は通れない所 */
export interface ChuteEnd {
  readonly kind: 'into' | 'drop' | 'blocked'
  readonly pos: Vec3
}

const OPEN = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air', 'minecraft:water', 'minecraft:lava'])
const DROPS = new Set(['drop', 'levitate_drop'])

/** pos から dir（up か down）へ、つながったシュートをたどった先（YT-CHUTE-PATH） */
export function chuteEnd(bp: Blueprint, pos: Vec3, dir: 'up' | 'down'): ChuteEnd {
  let last = bp.get(pos)
  for (let at = addVec3(pos, directionVector(dir)); ; at = addVec3(at, directionVector(dir))) {
    const state = bp.get(at)
    const id = state?.id.toString() ?? 'minecraft:air'
    if (id === CHUTE) {
      if (state!.properties.mode?.endsWith('clogged')) return { kind: 'blocked', pos: at }
      last = state
      continue
    }
    if (hasInventory(bp, at)) return { kind: 'into', pos: at }
    // 当たり判定のないブロックと、向きの合う階段からは外へ出る。シュートの mode がそれを覚えている
    return { kind: OPEN.has(id) || DROPS.has(last?.properties.mode ?? '') ? 'drop' : 'blocked', pos: at }
  }
}

/** シュートが物を運ぶ向き（YT-CHUTE-MODE）。詰まっていれば null。上へ運ぶシュートは、浮上室からの物だけを通す */
export function chuteDirection(state: BlockState): 'up' | 'down' | null {
  const mode = state.properties.mode ?? ''
  if (mode.endsWith('clogged')) return null
  return mode.startsWith('levitate') ? 'up' : 'down'
}

/** dsu の、中身を持つ角のブロックの位置（YT-DSU） */
export function dsuOrigin(pos: Vec3, state: BlockState): Vec3 {
  const at = (key: string): number => Number(state.properties[key] ?? 0)
  return [pos[0] - at('x'), pos[1] - at('y'), pos[2] - at('z')]
}

/** dsu の 8 つの位置 */
export const dsuCells = (origin: Vec3): Vec3[] => Array.from({ length: 8 }, (_, i) => addVec3(origin, [i & 1, (i >> 1) & 1, i >> 2]))

export const horizontal = (state: BlockState): Direction | null => HORIZONTAL_DIRECTIONS.find((d) => d === state.properties.facing) ?? null
export const clockwiseOf = (d: Direction): Direction => HORIZONTAL_DIRECTIONS[(HORIZONTAL_DIRECTIONS.indexOf(d) + 1) % 4]!

/** ホッパー 2 種の、吸い込む所と送る所（YT-FLOPPER・YT-DOPPER） */
export function hopperPorts(id: string, pos: Vec3, facing: Direction): { readonly from: Vec3; readonly to: readonly Vec3[] } {
  const at = (d: Direction): Vec3 => addVec3(pos, directionVector(d))
  return id === `${YT}flopper` ? { from: at(facing), to: [at('down')] } : { from: at('up'), to: [at(facing), at(oppositeDirection(facing))] }
}

/** 3 つの数の並びの、ブロックの位置 */
function position(tag: NbtTag | undefined): Vec3 | null {
  if (tag?.type !== 'list' || tag.value.length !== 3) return null
  const [x, y, z] = tag.value.map((n) => (n.type === 'int' || n.type === 'double' ? Math.floor(n.value) : 0)) as [number, number, number]
  return [x, y, z]
}

/** 仕分け屋の前の額縁の物（YT-SORTER-FRAME）。なければ null */
export function sorterFrame(bp: Blueprint, pos: Vec3, facing: Direction): string | null {
  const cells = [0, 1, 2].map((n) => addVec3(addVec3(pos, [0, 1, 0]), directionVector(facing).map((v) => v * n) as unknown as Vec3).join())
  for (const region of bp.regions) {
    for (const entity of region.entities) {
      // 構造物の形式は、エンティティの生データを nbt に包む
      const data = nbtCompound(entity, 'nbt') ?? entity
      const id = nbtString(data, 'id')
      const at = position(entity.value.get('blockPos') ?? data.value.get('Pos'))
      if (!id?.endsWith('item_frame') || !at || !cells.includes(addVec3(at, region.offset).join())) continue
      const item = nbtString(nbtCompound(data, 'Item'), 'id')
      if (item) return item
    }
  }
  return null
}
