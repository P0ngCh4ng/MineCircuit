// Create Astral の Mod の、ブロックの状態を 1 つずつ変えた試験台（docs/verification.md「完了の基準」の条件 3）。
// 規則の試験台の中の 1 個のブロックを、まだ比べていない状態に替える。計算の結果が元と同じなら、ゲームの値も元と同じはずなので、元の期待値で比べる。
import type { CalcModpack, CalcPlugin } from '../../src/calc/calcPlugin'
import type { BlockState } from '../../src/domain/blockState'
import type { NbtTag } from '../../src/domain/nbt'
import type { Vec3 } from '../../src/domain/vec3'
import type { BlueprintFixture } from '../fixtures/blueprintFixture'
import { stateCombinations, type CatalogBlock } from './createBlockCatalog'

/** astralGenerators.mjs で比べる試験台 */
export interface CheckedRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
  readonly checks: readonly object[]
  /** ストラクチャーブロックでなく、コマンドで置くブロック（レゾリス） */
  readonly links?: readonly { readonly block: string }[]
  /** 置いたあとに、同じ状態で置き直すブロック */
  /** 期待値が計算と違う試験台（置いたあとに状態が直るもの）。ほかの状態の元にしない */
  readonly settles?: true
  readonly after?: readonly { readonly pos: Vec3; readonly block: string }[]
}

/** Modpack にない Mod のブロックを使う試験台を除く。ないブロックは、ゲームが置かない */
export const placeable = <R extends { readonly fixture: BlueprintFixture }>(rigs: readonly R[], pack: CalcModpack): R[] =>
  rigs.filter((r) => r.fixture.sortedBlocks().every(({ state }) => state.id.namespace === 'minecraft' || pack.hasNamespace(state.id.namespace)))

/** 組み合わせがこれより多いブロックは、プロパティを 1 つずつ変える */
const MAX_STATES = 300

function statesOf(id: string, b: CatalogBlock): BlockState[] {
  const all = [...new Map(stateCombinations(id, b).map((s) => [s.key, s])).values()]
  if (all.length <= MAX_STATES) return all
  const [first, last] = [all[0]!, all.at(-1)!]
  // 始めと終わりの 2 つの組み合わせから、1 つずつ変える
  const near = (s: BlockState, base: BlockState): boolean => Object.keys(s.properties).filter((p) => s.properties[p] !== base.properties[p]).length <= 1
  return all.filter((s) => near(s, first) || near(s, last))
}

/** 期待値が見る位置 */
function watched(checks: readonly object[]): Set<string> {
  const at = new Set<string>()
  for (const c of checks as readonly { pos?: Vec3; cells?: readonly (readonly [Vec3, string])[]; total?: readonly Vec3[]; onlyOne?: readonly Vec3[] }[]) {
    for (const pos of [...(c.pos ? [c.pos] : []), ...(c.cells ?? []).map(([p]) => p), ...(c.total ?? []), ...(c.onlyOne ?? [])]) at.add(pos.join())
  }
  return at
}

/** 生データの 1 項目。`Items[0].Count`・`Items[{Slot:2b}].Count` の形 */
function readPath(tag: NbtTag | undefined, path: string): number | string | null {
  let now = tag
  for (const part of path.match(/\[\{[^}]*\}\]|\[\d+\]|[^.[\]]+/g) ?? []) {
    if (now === undefined) return null
    const slot = /^\[\{Slot:\s*(\d+)b?\}\]$/.exec(part)
    const index = /^\[(\d+)\]$/.exec(part)
    if (slot) now = now.type === 'list' ? now.value.find((t) => t.type === 'compound' && Number(readPath(t, 'Slot') ?? 0) === Number(slot[1])) : undefined
    else if (index) now = now.type === 'list' ? now.value[Number(index[1])] : undefined
    else now = now.type === 'compound' ? now.value.get(part) : undefined
  }
  return now === undefined || typeof now.value === 'object' ? null : typeof now.value === 'bigint' ? Number(now.value) : now.value
}

/** 期待値に、始めの生データから変わるものがある。ないと、何も動かなくても合ってしまう */
export function moves(rig: CheckedRig): boolean {
  const nbts = new Map(rig.fixture.sortedBlocks().map((b) => [b.pos.join(), b.nbt ?? undefined]))
  return (rig.checks as readonly { pos?: Vec3; path?: string; value?: unknown; change?: number; total?: readonly Vec3[]; item?: string; min?: number; track?: unknown; onlyOne?: unknown }[]).some((c) => {
    if (c.track || c.onlyOne) return true
    if (c.change !== undefined) return c.change !== 0
    const start = (pos: Vec3, path: string): number | string | null => readPath(nbts.get(pos.join()), path)
    if (c.total) return c.total.reduce((n, pos) => n + Array.from({ length: 64 }, (_, i) => (start(pos, `Items[${i}].id`) === c.item ? Number(start(pos, `Items[${i}].Count`)) : 0)).reduce((a, b) => a + b, 0), 0) < c.min!
    return c.value !== start(c.pos!, c.path!)
  })
}

export interface StateVariants {
  readonly rigs: readonly CheckedRig[]
  /** 元の試験台がないブロック */
  readonly noTemplate: readonly string[]
  /** どの元の試験台でも、替えると計算の結果が変わる状態 */
  readonly changes: readonly string[]
  /** 何も動かない試験台からしか作れなかった状態 */
  readonly idle: readonly string[]
  /** 規則の試験台に、もうある状態の数 */
  readonly covered: number
}

interface Template {
  readonly rig: CheckedRig
  readonly pos: Vec3
  readonly state: BlockState
  readonly size: number
}

export async function stateVariants(
  rigs: readonly CheckedRig[],
  blocks: Readonly<Record<string, CatalogBlock>>,
  skip: (id: string) => boolean,
  plugins: readonly CalcPlugin[],
  pack: CalcModpack | null,
  /** その状態を保つのに要るブロックを足す。足せなければ false */
  arrange: (fx: BlueprintFixture, pos: Vec3, state: BlockState) => boolean = () => true,
): Promise<StateVariants> {
  const seen = new Map<string, Set<string>>()
  const moving = new Map(rigs.map((r) => [r, moves(r)]))
  const templates = new Map<string, Template[]>()
  for (const rig of rigs) {
    for (const { block } of rig.links ?? []) {
      const id = block.split('[')[0]!
      seen.set(id, (seen.get(id) ?? new Set()).add(block))
    }
    const at = watched(rig.checks)
    const list = rig.fixture.sortedBlocks()
    for (const { pos, state } of list) {
      const id = state.id.toString()
      if (!(id in blocks)) continue
      seen.set(id, (seen.get(id) ?? new Set()).add(state.key))
      if (rig.settles) continue
      const t = { rig, pos, state, size: list.length + (at.has(pos.join()) ? 0 : 1000) + (moving.get(rig) ? 0 : 100_000) }
      templates.set(id, [...(templates.get(id) ?? []), t])
    }
  }
  const calculate = async (fx: BlueprintFixture): Promise<string> => {
    const bp = fx.toBlueprint()
    const out: unknown[] = []
    for (const p of plugins) {
      if (!p.supports(bp, pack)) continue
      const r = await p.run(bp, { pack, ports: [] })
      out.push(r.summary, r.issues, r.probes)
    }
    return JSON.stringify(out)
  }
  const bases = new Map<CheckedRig, string>()
  const baseOf = async (rig: CheckedRig): Promise<string> => {
    if (!bases.has(rig)) bases.set(rig, await calculate(rig.fixture))
    return bases.get(rig)!
  }
  const made: CheckedRig[] = []
  const noTemplate: string[] = []
  const changes: string[] = []
  const idle: string[] = []
  let covered = 0
  for (const [id, b] of Object.entries(blocks)) {
    if (skip(id)) continue
    const from = templates.get(id)
    if (!from) {
      // コマンドで置くブロックは、全部の状態が規則の試験台にあること
      const left = statesOf(id, b).filter((s) => !seen.get(id)?.has(s.key))
      if (left.length > 0) noTemplate.push(id)
      else covered += seen.get(id)!.size
      continue
    }
    // 状態の違う元を、小さい順に試す
    const order = [...new Map(from.sort((x, y) => y.size - x.size).map((t) => [t.state.key, t])).values()].sort((x, y) => x.size - y.size)
    let n = 0
    for (const state of statesOf(id, b)) {
      if (state.properties.waterlogged === 'true') continue
      if (seen.get(id)!.has(state.key)) {
        covered++
        continue
      }
      let found = false
      for (const t of order) {
        const nbt = t.rig.fixture.sortedBlocks().find((x) => x.pos.join() === t.pos.join())!.nbt
        const fx = t.rig.fixture.clone()
        fx.place(t.pos, state.id.toString(), state.properties, ...(nbt ? [nbt] : []))
        if (!arrange(fx, t.pos, state)) continue
        if ((await calculate(fx)) !== (await baseOf(t.rig))) continue
        made.push({ ...t.rig, id: `s_${id.replace(':', '_')}_${n++}`, fixture: fx, ...(t.rig.after ? { after: t.rig.after.map((a) => (a.pos.join() === t.pos.join() ? { ...a, block: state.key } : a)) } : {}) })
        if (!moving.get(t.rig)) idle.push(`${state.key} ← ${t.rig.id}`)
        found = true
        break
      }
      if (!found) changes.push(state.key)
    }
  }
  return { rigs: made, noTemplate, changes, idle, covered }
}

/** ブロックの状態が必要な試験台。期待値は、あとで計算から作る */
interface PlainRig {
  readonly id: string
  readonly rules: readonly string[]
  readonly fixture: BlueprintFixture
}

/** 規則の試験台の中の 1 個のブロックを、まだ置いていない状態に替えた試験台。期待値は、替えた設計図の計算から作る（AE2・TechReborn） */
export function savedStateRigs<T extends PlainRig>(rigs: readonly T[], blocks: Readonly<Record<string, CatalogBlock>>): { readonly rigs: T[]; readonly noTemplate: string[] } {
  const seen = new Set<string>()
  const smallest = new Map<string, { rig: T; pos: Vec3; size: number }>()
  for (const rig of rigs) {
    const list = rig.fixture.sortedBlocks()
    for (const { pos, state } of list) {
      const id = state.id.toString()
      if (!(id in blocks)) continue
      seen.add(state.key)
      if (list.length < (smallest.get(id)?.size ?? Infinity)) smallest.set(id, { rig, pos, size: list.length })
    }
  }
  const made: T[] = []
  const noTemplate: string[] = []
  for (const [id, b] of Object.entries(blocks)) {
    if (!b.blockEntityId) continue
    const from = smallest.get(id)
    if (!from) {
      noTemplate.push(id)
      continue
    }
    const nbt = from.rig.fixture.sortedBlocks().find((x) => x.pos.join() === from.pos.join())!.nbt
    for (const state of new Map(stateCombinations(id, b).map((s) => [s.key, s])).values()) {
      if (state.properties.waterlogged === 'true' || seen.has(state.key)) continue
      const fx = from.rig.fixture.clone()
      fx.place(from.pos, state.id.toString(), state.properties, ...(nbt ? [nbt] : []))
      made.push({ ...from.rig, id: `s_${id.split(':')[1]!}_${made.length}`, fixture: fx })
    }
  }
  return { rigs: made, noTemplate }
}
