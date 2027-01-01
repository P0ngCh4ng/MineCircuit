// ブロックの一覧（docs/create-verification.md「1. ブロックの一覧」）を読む。
// 一覧は scripts/extractBlockIds.mjs と scripts/extractCreateSource.mjs で、利用者の jar と Create のソースから作る。
// blockstates に出てこないプロパティと値は、ゲームに聞いて足す（scripts/mergeBlockStates.mjs）。waterlogged は足していない。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BlockState } from '../../src/domain/blockState'
import { ResourceLocation } from '../../src/domain/resourceLocation'

export interface CatalogBlockEntity {
  readonly type: string
  readonly class: string
  /** KineticBlockEntity を継ぐ（回るブロック） */
  readonly kinetic: boolean
}

export interface CatalogBlock {
  /** blockstates の形 */
  readonly kind?: 'variants' | 'multipart'
  /** プロパティ → とりうる値 */
  readonly properties: Readonly<Record<string, readonly string[]>>
  readonly blockEntity?: readonly CatalogBlockEntity[]
  /** 下の4つは、ゲームに聞いた一覧（scripts/gameCheck/blockDump.mjs。アドオン）だけにある。生データを持つブロックなら、その種類 */
  readonly blockEntityId?: string
  /** 置き換えられるか */
  readonly replaceable?: boolean
  /** 物・液体・電気の口がある面（頭文字 d・u・n・s・w・e）。全部の状態で同じなら1つ、違えば waterlogged=false の状態の順にコンマでつなぐ */
  readonly ports?: { readonly item?: string; readonly fluid?: string; readonly energy?: string }
  /** 当たり判定がすき間なく覆う面。書き方は ports と同じ */
  readonly solid?: string
  /** 応力の初期値（AllBlocks.java の setImpact・setCapacity）。ないものは 0 */
  readonly stress?: { readonly impact?: number; readonly capacity?: number }
}

export interface Catalog {
  /** 'create-6.0.10' など */
  readonly name: string
  readonly source: string
  readonly createSource: string
  /** プロパティと値を聞いたゲームに入れた jar */
  readonly statesSource?: string
  readonly blocks: Readonly<Record<string, CatalogBlock>>
}

export const CATALOG_NAMES = ['create-0.5.1-fabric', 'create-6.0.10'] as const

export function loadCatalog(name: (typeof CATALOG_NAMES)[number]): Catalog {
  // テストはリポジトリの根から動く
  const path = join(process.cwd(), 'tests', 'verification', 'blocks', `${name}.json`)
  return { name, ...JSON.parse(readFileSync(path, 'utf8')) }
}

export const CATALOGS: readonly Catalog[] = CATALOG_NAMES.map(loadCatalog)

/** Forge 1.20.1 の Create 6.0.8。ゲームに聞いたブロック・プロパティ・値が 6.0.10 と全部同じなので（2027-01-01）、一覧は 6.0.10 のものを使う */
export const FORGE_1_20_1: Catalog = { ...loadCatalog('create-6.0.10'), name: 'create-6.0.8-forge' }

/** どれかの版にある ID */
export const ALL_BLOCK_IDS: ReadonlySet<string> = new Set(CATALOGS.flatMap((c) => Object.keys(c.blocks)))

/** どれかの版にあるブロックエンティティの種類 → その種類を持つ ID */
export function blockEntityTypes(): Map<string, Set<string>> {
  const types = new Map<string, Set<string>>()
  for (const c of CATALOGS) {
    for (const [id, b] of Object.entries(c.blocks)) {
      for (const e of b.blockEntity ?? []) {
        const ids = types.get(e.type) ?? new Set<string>()
        ids.add(id)
        types.set(e.type, ids)
      }
    }
  }
  return types
}

/** 全組み合わせがこれより多いブロックは、プロパティを1つずつ変える（ほかは最初の値） */
const MAX_COMBINATIONS = 4096

/** プロパティの値の組み合わせ */
export function stateCombinations(id: string, block: CatalogBlock): BlockState[] {
  const rl = ResourceLocation.parse(id)
  const names = Object.keys(block.properties)
  const total = names.reduce((n, p) => n * block.properties[p]!.length, 1)
  if (total <= MAX_COMBINATIONS) {
    let combos: Record<string, string>[] = [{}]
    for (const p of names) combos = combos.flatMap((c) => block.properties[p]!.map((v) => ({ ...c, [p]: v })))
    return combos.map((c) => new BlockState(rl, c))
  }
  const base = Object.fromEntries(names.map((p) => [p, block.properties[p]![0]!]))
  return names.flatMap((p) => block.properties[p]!.map((v) => new BlockState(rl, { ...base, [p]: v })))
}

/** ports・solid の書き方を、状態（statesWithoutWater の順）ごとの面にする。ない項目は、どの状態も面なし */
export function facesPerState(value: string | undefined, count: number): string[] {
  const list = (value ?? '').split(',')
  return list.length === 1 ? Array.from({ length: count }, () => list[0]!) : list
}
