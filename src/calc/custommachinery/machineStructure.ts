// 機械の周りの形とブロックの条件を調べる（docs/custom-machinery.md「周りの形」「ブロックの条件」。#363）。

import type { BlockState } from '../../domain/blockState'
import type { Blueprint } from '../../domain/blueprint'
import { HORIZONTAL_DIRECTIONS, type Direction } from '../../domain/direction'
import type { NbtTag, RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { formatSnbt, parseSnbtCompound } from '../../io/nbt/snbt'
import type { MachineBlockCheck, MachineStructure } from './machineRecipe'

/** 書かれた向き（南）から、機械の向きまで回す回数（上から見て時計回りに 90° ずつ。CM-FACING） */
const TURNS: Readonly<Partial<Record<Direction, number>>> = { south: 0, west: 1, north: 2, east: 3 }

function turnsOf(facing: Direction): number {
  return TURNS[facing] ?? 0
}

/** 機械からの位置を、時計回りに turns 回まわす */
export function turnOffset([x, y, z]: Vec3, turns: number): Vec3 {
  let p: Vec3 = [x, y, z]
  for (let i = 0; i < turns; i++) p = [p[2] === 0 ? 0 : -p[2], p[1], p[0]]
  return p
}

/** ブロックのタグの表（`#` なしのタグ → ブロックの ID） */
export type BlockTags = Readonly<Record<string, readonly string[]>>

/** ブロック1つの書き方（`id`・`id[a=b]`・`id{nbt}`・タグ） */
export interface BlockIngredient {
  readonly text: string
  readonly id: string
  /** タグならそのタグのブロック。タグでなければ null */
  readonly tagged: ReadonlySet<string> | null
  readonly properties: Readonly<Record<string, string>>
  readonly nbt: RawNbt | null
}

function withNamespace(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`
}

/**
 * ブロックの書き方を読む（CM-INGREDIENT）。`#` のない ID も、ブロックにその ID がなければタグとして読む。
 * アプリはブロックの一覧を持たないので、どれかのタグに入っている ID か、設計図にある ID をブロックとみなす
 */
export function parseIngredient(text: string, tags: BlockTags, isBlock: (id: string) => boolean): BlockIngredient {
  const m = /^(#?)([^[{]+)(?:\[([^\]]*)\])?(\{.*\})?$/s.exec(text.trim())
  const id = withNamespace((m?.[2] ?? text).trim())
  const tagged = Object.hasOwn(tags, id) && (m?.[1] === '#' || !isBlock(id)) ? tags[id]! : m?.[1] === '#' ? [] : null
  const properties: Record<string, string> = {}
  for (const part of (m?.[3] ?? '').split(',')) {
    const [name, value] = part.split('=')
    if (name && value !== undefined) properties[name.trim()] = value.trim()
  }
  return { text, id, tagged: tagged ? new Set(tagged) : null, properties, nbt: m?.[4] ? parseSnbtCompound(m[4]) : null }
}

/** wanted の項目が、どれも actual にあって同じか（NbtUtils.compareNbt。CM-INGREDIENT） */
export function nbtIncludes(wanted: NbtTag, actual: NbtTag | undefined): boolean {
  if (!actual || wanted.type !== actual.type) return false
  if (wanted.type === 'compound' && actual.type === 'compound') {
    return [...wanted.value].every(([key, tag]) => nbtIncludes(tag, actual.value.get(key)))
  }
  if (wanted.type === 'list' && actual.type === 'list') {
    if (wanted.value.length === 0) return actual.value.length === 0
    return wanted.value.every((w) => actual.value.some((a) => nbtIncludes(w, a)))
  }
  return formatSnbt(wanted) === formatSnbt(actual)
}

/** 水平の向きを時計回りに turns 回まわす。水平でなければそのまま */
function turnFacing(facing: string, turns: number): string {
  const i = (HORIZONTAL_DIRECTIONS as readonly string[]).indexOf(facing)
  return i < 0 ? facing : HORIZONTAL_DIRECTIONS[(i + turns) % 4]!
}

/** 置かれたブロックが書き方に合うか。turns はブロックの向き（`facing`）を回す回数。回らないブロックには 0 を渡す */
export function matchesIngredient(want: BlockIngredient, state: BlockState | null, be: RawNbt | null, turns: number): boolean {
  const id = state?.id.toString() ?? 'minecraft:air'
  if (want.tagged) return want.tagged.has(id)
  if (want.id !== id) return false
  for (const [name, value] of Object.entries(want.properties)) {
    if (state?.properties[name] !== (name === 'facing' ? turnFacing(value, turns) : value)) return false
  }
  return want.nbt === null || nbtIncludes(want.nbt, be ?? undefined)
}

/** 形と違うマス1つ */
export interface StructureMismatch {
  readonly pos: Vec3
  /** 要るブロック（書いてあるまま） */
  readonly expected: string
  /** 置いてあるブロックの ID。なければ null */
  readonly actual: string | null
  /** 設計図の外 */
  readonly outside: boolean
}

/** 周りを調べるのに使うもの */
export interface MachineSurroundings {
  readonly bp: Blueprint
  readonly pos: Vec3
  readonly facing: Direction
  readonly parse: (text: string) => BlockIngredient
  /** その ID のブロックの `facing` が、形と一緒に回るか */
  readonly turnsFacing: (id: string) => boolean
}

/** 形の中の機械（`m`）の位置。なければ null */
function machineCell(structure: MachineStructure): Vec3 | null {
  for (const [y, layer] of structure.pattern.entries()) {
    for (const [z, row] of layer.entries()) {
      const x = row.indexOf('m')
      if (x >= 0) return [x, y, z]
    }
  }
  return null
}

/** 形と違うマスの一覧（CM-STRUCTURE）。空なら形ができている。機械（`m`）のない形は読めないので null */
export function structureMismatches(structure: MachineStructure, around: MachineSurroundings): StructureMismatch[] | null {
  const center = machineCell(structure)
  if (!center) return null
  const turns = turnsOf(around.facing)
  const parsed = new Map(Object.entries(structure.keys).map(([c, text]) => [c, around.parse(text)]))
  const out: StructureMismatch[] = []
  structure.pattern.forEach((layer, y) =>
    layer.forEach((row, z) =>
      [...row].forEach((c, x) => {
        // 空きはどのブロックでもよい。`m` は機械
        if (c === ' ' || c === 'm') return
        const pos = addVec3(around.pos, turnOffset([x - center[0], y - center[1], z - center[2]], turns))
        const want = parsed.get(c)
        const state = around.bp.get(pos)
        if (want && matchesIngredient(want, state, around.bp.blockEntityAt(pos), around.turnsFacing(want.id) ? turns : 0)) return
        out.push({ pos, expected: want?.text ?? c, actual: state?.id.toString() ?? null, outside: around.bp.locate(pos) === null })
      }),
    ),
  )
  return out
}

function compare(count: number, check: MachineBlockCheck): boolean {
  switch (check.comparator) {
    case '>>':
      return count > check.amount
    case '>=':
      return count >= check.amount
    case '==':
      return count === check.amount
    case '<=':
      return count <= check.amount
    case '<<':
      return count < check.amount
  }
}

/** ブロックの数の条件（CM-BLOCK）。範囲は機械の向きに合わせて回す */
export function countBlocks(check: MachineBlockCheck, around: MachineSurroundings): { count: number; ok: boolean; positions: Vec3[] } {
  const turns = turnsOf(around.facing)
  const filter = check.filter.map(around.parse)
  const positions: Vec3[] = []
  let count = 0
  for (let y = check.min[1]; y <= check.max[1]; y++) {
    for (let z = check.min[2]; z <= check.max[2]; z++) {
      for (let x = check.min[0]; x <= check.max[0]; x++) {
        const pos = addVec3(around.pos, turnOffset([x, y, z], turns))
        positions.push(pos)
        const state = around.bp.get(pos)
        const be = around.bp.blockEntityAt(pos)
        // フィルターのブロックの向きは回さない（BlockRequirement は書いたまま比べる）
        if (filter.some((f) => matchesIngredient(f, state, be, 0)) === check.whitelist) count++
      }
    }
  }
  return { count, ok: compare(count, check), positions }
}
