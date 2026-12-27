// Custom Machinery の機械のレシピの条件を読む（docs/custom-machinery.md「レシピ」。#363）。
// io は条件を書いてあるまま渡す（ProcessingRecipe.machine）。ここで意味を決める。

import type { ProcessingRecipe } from '../../io/modpack/recipes'

/** 使うもの・できるもの1つ分。amount は1回の量（毎 tick のものは、時間を掛けたもの） */
export interface MachineFlow {
  readonly kind: 'item' | 'fluid' | 'energy'
  /** ID か `#` 付きのタグ。電気は空の文字 */
  readonly id: string
  readonly amount: number
  /** 起きる確率（0〜1） */
  readonly chance: number
}

/** 周りの形の条件。pattern[段][z] の文字が x の並び */
export interface MachineStructure {
  readonly pattern: readonly (readonly string[])[]
  readonly keys: Readonly<Record<string, string>>
}

export type Comparator = '>>' | '>=' | '==' | '<=' | '<<'

/** 置かれたブロックの数の条件 */
export interface MachineBlockCheck {
  /** 機械からの位置の範囲（両端を含む） */
  readonly min: readonly [number, number, number]
  readonly max: readonly [number, number, number]
  readonly filter: readonly string[]
  /** true はフィルターに合うもの、false は合わないものを数える */
  readonly whitelist: boolean
  readonly amount: number
  readonly comparator: Comparator
}

/** 応力の条件。stress は 1 RPM あたり（SU/RPM） */
export interface MachineStress {
  readonly speed: number
  readonly stress: number
}

/** 計算に使う形にしたレシピ */
export interface MachineRecipeSpec {
  readonly id: string
  /** 1回の時間（tick。1 以上） */
  readonly ticks: number
  readonly inputs: readonly MachineFlow[]
  readonly outputs: readonly MachineFlow[]
  readonly structures: readonly MachineStructure[]
  readonly blocks: readonly MachineBlockCheck[]
  /** 応力を使う条件（requireSU） */
  readonly requires: MachineStress | null
  /** 応力を作る（produceSU）。後に応力を使う条件があれば null */
  readonly produces: MachineStress | null
  /** 確かめない条件の名前 */
  readonly others: readonly string[]
}

type Requirement = Readonly<Record<string, unknown>>

/** 確かめない条件の、画面に出す名前 */
const OTHER_NAMES: Readonly<Record<string, string>> = {
  'custommachinery:fuel': '燃料を使う',
  'custommachinery:sky': '空が見えること',
  'custommachinery:time': '時刻',
  'custommachinery:weather': '天気',
  'custommachinery:redstone': 'レッドストーンの信号',
  'custommachinery:light': '明るさ',
  'custommachinery:position': '機械の座標',
  'custommachinery:biome': 'バイオーム',
  'custommachinery:dimension': 'ディメンション',
  'custommachinery:entity': '周りのエンティティ',
  'custommachinery:command': 'コマンドを動かす',
  'custommachinery:block': '周りのブロックを置く・壊す',
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function isOutput(r: Requirement): boolean {
  return typeof r.mode === 'string' && r.mode.toLowerCase() === 'output'
}

function record(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function readStructure(r: Requirement): MachineStructure | null {
  const keys = record(r.keys)
  if (!keys || !Array.isArray(r.pattern)) return null
  const pattern: string[][] = []
  for (const layer of r.pattern as unknown[]) {
    if (!Array.isArray(layer) || !layer.every((row) => typeof row === 'string')) return null
    pattern.push(layer)
  }
  return { pattern, keys: Object.fromEntries(Object.entries(keys).filter((e): e is [string, string] => typeof e[1] === 'string')) }
}

/** 比べ方。記号か名前（大文字・小文字によらない）。書いていなければ `>=`（CM-BLOCK） */
const COMPARATORS: Readonly<Record<string, Comparator>> = {
  '>>': '>>',
  '>=': '>=',
  '==': '==',
  '<=': '<=',
  '<<': '<<',
  GREATER: '>>',
  GREATER_OR_EQUALS: '>=',
  EQUALS: '==',
  LESSER_OR_EQUALS: '<=',
  LESSER: '<<',
}

function readBlockCheck(r: Requirement): MachineBlockCheck | null {
  const pos = Array.isArray(r.pos) ? r.pos.map((v) => Math.floor(num(v, Number.NaN))) : []
  if ((pos.length !== 6 && pos.length !== 3) || pos.some(Number.isNaN)) return null
  // 3つの数は、1マスだけ
  const [x1, y1, z1, x2, y2, z2] = (pos.length === 3 ? [...pos, ...pos] : pos) as [number, number, number, number, number, number]
  // 読めない比べ方は、省略と同じ
  const comparator = COMPARATORS[String(r.comparator).toUpperCase()] ?? '>='
  return {
    min: [Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2)],
    max: [Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2)],
    filter: Array.isArray(r.filter) ? r.filter.filter((f): f is string => typeof f === 'string') : [],
    whitelist: r.whitelist === true,
    amount: num(r.amount, 1),
    comparator,
  }
}

/** 使うもの・できるもの。ほかの種類の条件なら null */
function readFlow(r: Requirement, ticks: number): MachineFlow | null {
  const chance = Math.min(Math.max(num(r.chance, 1), 0), 1)
  switch (r.type) {
    case 'custommachinery:item':
      return typeof r.item === 'string' ? { kind: 'item', id: r.item, amount: num(r.amount, 1), chance } : null
    case 'custommachinery:fluid':
    case 'custommachinery:fluid_per_tick':
      return typeof r.fluid === 'string'
        ? { kind: 'fluid', id: r.fluid, amount: num(r.amount, 0) * (r.type === 'custommachinery:fluid' ? 1 : ticks), chance }
        : null
    case 'custommachinery:energy':
      return { kind: 'energy', id: '', amount: num(r.amount, 0), chance }
    case 'custommachinery:energy_per_tick':
      return { kind: 'energy', id: '', amount: num(r.amount, 0) * ticks, chance }
    default:
      return null
  }
}

/** 機械のレシピを計算に使う形にする。機械のレシピでなければ null */
export function readMachineRecipe(recipe: ProcessingRecipe): MachineRecipeSpec | null {
  if (!recipe.machine) return null
  const ticks = Math.max(1, recipe.duration)
  const inputs: MachineFlow[] = []
  const outputs: MachineFlow[] = []
  const structures: MachineStructure[] = []
  const blocks: MachineBlockCheck[] = []
  const others: string[] = []
  let requires: MachineStress | null = null
  let produces: MachineStress | null = null
  for (const r of recipe.machine.requirements) {
    const type = String(r.type)
    const flow = readFlow(r, ticks)
    if (flow) {
      ;(isOutput(r) ? outputs : inputs).push(flow)
      continue
    }
    if (type === 'custommachinery:contraption') {
      const stress = { speed: num(r.speed, 0), stress: num(r.stress, 0) }
      // 使う条件と作る条件が両方あれば、後に書いたものだけが回転に効く。使う条件の回転数は、どちらでも要る
      produces = isOutput(r) ? stress : null
      requires = isOutput(r) ? requires : stress
      continue
    }
    const structure = type === 'custommachinery:structure' ? readStructure(r) : null
    if (structure) {
      structures.push(structure)
      continue
    }
    const check = type === 'custommachinery:block' && String(r.action).toLowerCase() === 'check' ? readBlockCheck(r) : null
    if (check) {
      blocks.push(check)
      continue
    }
    const name = OTHER_NAMES[type] ?? type
    if (!others.includes(name)) others.push(name)
  }
  return { id: recipe.id, ticks, inputs, outputs, structures, blocks, requires, produces, others }
}
