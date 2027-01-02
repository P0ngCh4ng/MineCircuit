// Create の外の Mod（Create Astral に入っているもの）の試験台を 1 枚に並べた設計図の中身。
// 実際に使う規模の設計図と、規則の試験台から選んだもの。期待値とデータパックは tests/verification/modPlantExport.test.ts が作る。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { Ae2Version } from '../../../src/calc/ae2/ae2Version'
import { AE2_PLANTS } from '../ae2/ae2Plants'
import { Ae2Build, inventory, item } from '../ae2/ae2Build'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import type { ModCheck } from './modFactoryRigs'

/** 1 つの設計図に入れる試験台を、規則ごとに most 個ずつ選ぶ。並びの中から同じ間隔で取る */
export function perRule<T extends { readonly id: string; readonly rules: readonly string[] }>(rigs: readonly T[], most: number): T[] {
  const chosen = new Set<string>()
  for (const rule of new Set(rigs.flatMap((r) => r.rules))) {
    const same = rigs.filter((r) => r.rules.includes(rule))
    const count = Math.min(most, same.length)
    for (let i = 0; i < count; i++) chosen.add(same[Math.floor((i * same.length) / count)]!.id)
  }
  return rigs.filter((r) => chosen.has(r.id))
}

export interface Ae2Section {
  readonly id: string
  readonly title: string
  readonly build: BlueprintFixture
  readonly checks: readonly ModCheck[]
}

/** 置いてから値を読む tick。AE2 はつながりを調べ終えてから動き始める */
export const AE2_SNAPSHOTS = [600] as const

/**
 * AE2 の設計図 5 つ。つながりとチャンネルは生データに出ないので、搬入の部品に樽を付け、物が運ばれたかで見る。
 * 物を入れるドライブは、コントローラーに直接つなぐ（ほかの装置とチャンネルを取り合わない）。
 */
export function ae2Sections(version: Ae2Version = '11'): Ae2Section[] {
  const DIRT = 'minecraft:dirt'
  // 15 のドライブは、正面ではつながらない。コントローラーは北か西にある
  const drive = (b: Ae2Build, pos: Vec3): void => void b.turned(pos, 'drive', 'south', inventory(item('ae2:item_storage_cell_64k')))
  const is = (pos: Vec3, block: string): ModCheck => ({ at: 0, pos, block: `ae2:${block}` })
  /** 樽に残る物の数。運ばれた樽は空になる */
  const left = (barrels: readonly Vec3[], count: number): ModCheck => ({ at: 0, total: barrels, item: DIRT, min: count, max: count })
  const extras: Readonly<Record<string, (b: Ae2Build) => readonly ModCheck[]>> = {
    plant_storage: () => [0, 1, 2].map((y) => is([0, y, 1], 'controller[state=online]')),
    plant_crafting: () => [
      is([0, 1, 4], 'controller[state=online]'),
      ...[1, 2, 3].flatMap((x) => [3, 4, 5].map((z) => is([x, 2, z], '64k_crafting_storage[formed=true,powered=true]'))),
      is([5, 2, 4], '4k_crafting_storage[formed=true,powered=true]'),
      ...[9, 11, 13].map((x) => is([x, 2, 4], 'molecular_assembler[powered=true]')),
      ...[8, 10, 12, 14].map((x) => is([x, 1, 5], 'molecular_assembler[powered=true]')),
    ],
    plant_buses: (b) => {
      const at = Array.from({ length: 9 }, (_, i) => [1, 2, 3, 4].map((y): Vec3 => [1 + i, y, -1])).flat()
      drive(b, [0, 0, 1])
      return [left(at, 4)]
    },
    plant_p2p: (b) => {
      const at: Vec3[] = []
      for (const x of [6, 16, 26]) for (let i = 0; i < 2; i++) for (let k = 1; k <= 5; k++) {
        b.bus([x + i, k, 2], `${i % 2 ? 'red' : 'blue'}_glass`, { north: 'import_bus' })
        at.push([x + i, k, 1])
      }
      drive(b, [2, 0, 2])
      return [left(at, 0)]
    },
    plant_remote: (b) => {
      const at = Array.from({ length: 8 }, (_, i) => [1, 2].map((z): Vec3 => [14 + i, 1, z])).flat()
      drive(b, [2, 0, 0])
      return [...[0, 12].map((x) => is([x, 2, 0], 'quantum_ring[formed=true]')), left(at, 0)]
    },
  }
  return AE2_PLANTS.map((p) => {
    const b = new Ae2Build(version)
    p.build(b)
    const checks = extras[p.id]!(b)
    return { id: p.id, title: `AE2：${p.title}`, ...shifted(b.fx, checks) }
  })
}

/** 物の数を見る位置に樽を置く。樽は負の位置にもなるので、全体を z の正の向きに 1 つ動かす */
function shifted(fx: BlueprintFixture, checks: readonly ModCheck[]): Pick<Ae2Section, 'build' | 'checks'> {
  const move = ([x, y, z]: Vec3): Vec3 => [x, y, z + 1]
  const build = blueprintFixture()
  for (const b of fx.sortedBlocks()) build.place(move(b.pos), b.state, {}, b.nbt ?? undefined)
  const moved = checks.map((c) => ('total' in c ? { ...c, total: c.total.map(move) } : { ...c, pos: move(c.pos) }))
  for (const c of moved) {
    if (!('total' in c)) continue
    const dirt = nbt.compound({ Slot: nbt.byte(0), id: nbt.string(c.item), Count: nbt.byte(1) })
    for (const pos of c.total) build.place(pos, 'minecraft:barrel', { facing: 'up', open: 'false' }, nbt.compound({ id: nbt.string('minecraft:barrel'), Items: nbt.list('compound', [dirt]) }))
  }
  return { build, checks: moved }
}

/** 置いてから値を読む tick。電線と機械に電気がたまってから、30 秒の間に動いた量を数える */
export const TR_SNAPSHOTS = [600, 1200] as const

/** TechReborn の機械 1 台の、計算の値 */
export interface TrMachine {
  readonly pos: Vec3
  /** 1 tick に要る電気と、届く電気 */
  readonly use: number
  readonly reach: number
  readonly job?: { readonly ticks: number; readonly power: number; readonly uncertain?: boolean; readonly recipe: { readonly results: readonly { readonly item: string; readonly count: number }[] } }
}

/** TechReborn の設計図の、比べる値。できた物を数える */
export function trChecks(machines: readonly TrMachine[]): ModCheck[] {
  const ticks = TR_SNAPSHOTS[1] - TR_SNAPSHOTS[0]
  // 読み終えるまでにできた物の枠（64 個）が埋まる機械は、途中で止まるので比べない
  const sure = machines.filter((m) => m.job && !m.job.uncertain && m.job.recipe.results[0] && (TR_SNAPSHOTS[1] / (m.job.ticks + 1)) * m.job.recipe.results[0].count < 64)
  const made = (m: TrMachine): number => (ticks / (m.job!.ticks + 1)) * m.job!.recipe.results[0]!.count
  const check = (group: readonly TrMachine[], count: number, slack: number): ModCheck => ({ from: 0, to: 1, total: group.map((m) => m.pos), item: group[0]!.job!.recipe.results[0]!.item, list: 'Items.Items', min: count - slack, max: count + slack })
  // 足りないときの分け方は決まっていないので、全部の機械の合計で比べる
  if (sure.some((m) => m.reach < m.use - 1e-6)) {
    const share = sure.reduce((n, m) => n + m.reach, 0) / sure.reduce((n, m) => n + m.use, 0)
    return [check(sure, sure.reduce((n, m) => n + made(m), 0) * share, sure.length / 2)]
  }
  return sure.map((m) => check([m], made(m), m.job!.recipe.results[0]!.count))
}
