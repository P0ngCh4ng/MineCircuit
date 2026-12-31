// Hephaestus のブロックの仲間分けと、中身の読み方（docs/hephaestus.md「ブロック」）。

import type { Blueprint } from '../../domain/blueprint'
import type { NbtCompound, NbtTag, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import type { RecipeBook } from '../../io/modpack/recipes'
import { nbtCompound, nbtNumber, nbtString } from '../nbtValues'

export const HP = 'tconstruct:'

const tanks = (stone: string): string[] => ['fuel_tank', 'fuel_gauge', 'ingot_tank', 'ingot_gauge'].map((t) => `${stone}_${t}`)
const ports = (stone: string): string[] => ['drain', 'chute', 'duct'].map((t) => `${stone}_${t}`)
const SEARED = ['seared_stone', 'seared_cracked_bricks', 'seared_cobble', 'seared_paver', 'seared_bricks', 'seared_fancy_bricks', 'seared_triangle_bricks']
const SCORCHED = ['scorched_stone', 'polished_scorched_stone', 'scorched_bricks', 'scorched_road', 'chiseled_scorched_bricks']

/** 仲間分けに使うタグ（`tconstruct:` を外した名前）と、jar にある中身。Modpack のタグが読めれば、そちらを使う（HP-TAGS） */
const TAGS = {
  'smeltery/floor': [...SEARED, ...ports('seared')],
  'smeltery/wall': [...SEARED, ...tanks('seared'), 'seared_glass', 'seared_ladder', ...ports('seared')],
  'smeltery/tanks': tanks('seared'),
  'foundry/floor': [...SCORCHED, ...ports('scorched')],
  'foundry/wall': [...SCORCHED, ...tanks('scorched'), 'scorched_glass', 'scorched_ladder', ...ports('scorched')],
  'foundry/tanks': tanks('scorched'),
  alloyer_tanks: ['scorched_alloyer', 'seared_melter', ...tanks('seared'), ...tanks('scorched')],
  fuel_tanks: ['seared_heater', ...tanks('seared'), ...tanks('scorched')],
} as const

export type HpTag = keyof typeof TAGS

/** 液体をためる、1 マスのタンクか */
export const isTank = (name: string): boolean => [...tanks('seared'), ...tanks('scorched')].includes(name)

/** 液体と量（droplet） */
export interface Fluid {
  readonly id: string
  readonly amount: number
}

export interface Stack {
  readonly slot: number
  readonly id: string
  readonly count: number
  /** NBT が付いている */
  readonly tagged: boolean
  /** 傷んでいる */
  readonly damaged: boolean
}

/** 物1つ（`{ id, Count, tag }`）。空なら null */
export function readStack(tag: NbtCompound | null): Stack | null {
  const id = nbtString(tag, 'id')
  if (id === null) return null
  const more = nbtCompound(tag, 'tag')
  return { slot: nbtNumber(tag, 'Slot') ?? 0, id, count: nbtNumber(tag, 'Count') ?? 1, tagged: more !== null, damaged: (nbtNumber(more, 'Damage') ?? 0) > 0 }
}

export function compounds(tag: NbtTag | undefined): NbtCompound[] {
  return tag?.type === 'list' ? tag.value.filter((t): t is NbtCompound => t.type === 'compound') : []
}

/** 液体1つ（`{ Variant: { fluid }, Amount }`）。空なら null */
export function readFluid(tag: NbtCompound | null): Fluid | null {
  const id = nbtString(nbtCompound(tag, 'Variant'), 'fluid')
  const amount = nbtNumber(tag, 'Amount') ?? 0
  return id !== null && amount > 0 ? { id, amount } : null
}

/** 位置とブロック */
export interface HpNode {
  readonly pos: Vec3
  /** `tconstruct:` を外した名前。ほかの Mod のブロックなら空の文字 */
  readonly name: string
  readonly data: RawNbt | null
}

const AIR = ['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']

/** 設計図のブロックを、位置から調べる。設計図の外は空気とみなす */
export class HpWorld {
  constructor(
    readonly bp: Blueprint,
    private readonly book: RecipeBook | null,
  ) {}

  id(pos: Vec3): string {
    return this.bp.get(pos)?.id.toString() ?? AIR[0]!
  }

  isAir(pos: Vec3): boolean {
    return AIR.includes(this.id(pos))
  }

  /** ブロックが `tconstruct:<tag>` のタグに入るか */
  is(pos: Vec3, tag: HpTag): boolean {
    const id = this.id(pos)
    const owned = this.book?.tagOwners?.includes('tconstruct') ? this.book.blockTags?.[HP + tag] : undefined
    return owned ? owned.includes(id) : (TAGS[tag] as readonly string[]).includes(id.slice(HP.length)) && id.startsWith(HP)
  }

  node(pos: Vec3): HpNode {
    const id = this.id(pos)
    return { pos, name: id.startsWith(HP) ? id.slice(HP.length) : '', data: this.bp.blockEntityAt(pos) }
  }
}
