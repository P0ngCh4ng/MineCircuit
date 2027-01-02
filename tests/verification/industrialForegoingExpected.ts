// Industrial Foregoing の試験台の、ゲームと比べる値。アプリの計算（evaluateIf）から作る（docs/industrial-foregoing.md「ゲームと比べる」）。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { evaluateIf, type IfEvaluation } from '../../src/calc/industrialforegoing/ifPower'
import type { IfDevice } from '../../src/calc/industrialforegoing/ifDevices'
import { readAddons } from '../../src/calc/industrialforegoing/ifStores'
import { worksPerTick } from '../../src/calc/industrialforegoing/ifLaser'
import type { IfValues } from '../../src/calc/industrialforegoing/ifValues'
import { nbtCompound, nbtNumber } from '../../src/calc/nbtValues'
import type { Blueprint } from '../../src/domain/blueprint'
import type { RawNbt } from '../../src/domain/nbt'
import type { Vec3 } from '../../src/domain/vec3'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { IfRig, Watch } from '../fixtures/industrialforegoing/ifRigs'

/** 置いてから、生データを写す tick */
export const SNAPSHOTS = [100, 300, 700] as const

interface IfTerm {
  readonly k: number
  readonly pos: Vec3
  readonly path: string
}
export type IfCheck =
  | { readonly name: string; readonly terms: readonly IfTerm[]; readonly from?: number; readonly to: number; readonly change: number; readonly within?: number }
  | { readonly at: number; readonly pos: Vec3; readonly block: string }
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: string | number }
  | { readonly total: readonly Vec3[]; readonly list: string; readonly item: string; readonly from: number; readonly to: number; readonly min: number; readonly max: number }

export const evaluateRig = (bp: Blueprint, values: IfValues, book: RecipeBook | null): IfEvaluation => evaluateIf({ bp, values, book, mode: 'saved', log: new AssumptionLog() }, new Map())

/** 生データの、始めの数。`output.Items[{Slot:0}].Count`・`water.Amount` の形 */
function startOf(data: RawNbt | null, path: string): number {
  const slot = /^(.*)\.Items\[\{Slot:(\d+)\}\]\.Count$/.exec(path)
  const own = (slot ? slot[1]! : path.replace('.Amount', '')).split('.').reduce<RawNbt | null>((t, k) => nbtCompound(t, k), data)
  if (!slot) return nbtNumber(own, 'Amount') ?? 0
  const items = own?.value.get('Items')
  const found = items?.type === 'list' ? items.value.find((i) => i.type === 'compound' && nbtNumber(i, 'Slot') === Number(slot[2])) : undefined
  return found?.type === 'compound' ? nbtNumber(found, 'Count')! : 0
}

/** t tick までに終わった回数（端数も）。working の始めの 1 回は置いた次の tick で、電気がまだ来ていなければ、何もせずに待つ */
/** 始めの 1 回に、置いてから maxProgress かかる機械。ほかは、置いた次の tick に動く */
const LATE = ['mob_crusher', 'simulated_hydroponic_bed', 'mob_duplicator', 'wither_builder', 'hydroponic_bed', 'mechanical_dirt', 'laser_drill']
function turns(d: IfDevice, cycle: number, fed: boolean, t: number, raw: number): number {
  const first = d.spec!.type === 'processing' ? cycle : LATE.includes(d.id) ? raw : fed ? 1 + (d.slowCycle ?? cycle / (d.spec!.wait ?? 1)) : 1
  return Math.max(0, 1 + (t - 1 - first) / cycle)
}

export function ifChecks(rig: IfRig, values: IfValues, book: RecipeBook): readonly IfCheck[] {
  const bp = rig.fixture.toBlueprint()
  const e = evaluateRig(bp, values, book)
  const made: IfCheck[] = []
  /** 効率のアドオンを使わないときの 1 回の長さ。始めの 1 回だけに使う */
  const rawOf = (d: IfDevice): number => Math.ceil(values.get(d.spec!, 'maxProgress') / readAddons(bp.blockEntityAt(d.pos)).speed)
  for (const d of e.devices) {
    const data = bp.blockEntityAt(d.pos)
    const watch = rig.watch?.[d.pos.join()]
    if (!watch || !d.plan) continue
    const fed = e.supply.get(d) === 'outside' || e.supply.get(d) === 'enough'
    const running = d.use > 0
    // 電気がなくても動く機械は、そのときの量と長さで比べる
    const weak = e.supply.get(d) === 'noSource' ? d.plan.unpowered : undefined
    const plan = { ...d.plan, ...(weak ? { makes: weak.makes } : {}) }
    const cycle = weak ? d.slowCycle! : d.cycle!
    SNAPSHOTS.forEach((t, k) => {
      const need = d.use * t * 1.05
      // 始めの電気だけで動く機械は、電気がある間だけ比べる
      if (running && !fed && !weak && (need > d.stored || k > 0)) return
      const done = running ? turns(d, cycle, fed, t, rawOf(d)) * d.operations! : 0
      const whole = running ? d.operations! : 0
      // 電気が来る前の 1 回
      const early = fed && d.plan!.unpowered ? d.plan!.unpowered.makes[0]!.amount * d.operations! : 0
      const at = (path: string, each: number): IfCheck => {
        // 1 回の終わりの前と後の、どちらに写したかは、数 tick の差で変わる
        const [low, high] = [done - whole - (3 * whole) / cycle, done + (3 * whole) / cycle].map((n) => Math.max(0, Math.min(n, plan.runs)) * each) as [number, number]
        const most = path === 'water.Amount' && each > 0 ? values.get(d.spec!, 'maxWaterTankSize') : Infinity
        const change = Math.min(most, startOf(data, path) + (low + high) / 2 + early)
        // 枠の名前だけなら、その中の全部の枠の合計
        const paths = /[.[]/.test(path) ? [path] : [0, 1, 2].map((i) => `${path}.Items[{Slot:${i}}].Count`)
        return { name: `${d.id} の ${path}`, terms: paths.map((p) => ({ k: 1, pos: d.pos, path: p })), to: k, change, within: Math.abs(high - low) / 2 + 0.001 }
      }
      for (const [path, of, index] of watch satisfies readonly Watch[]) made.push(at(path, plan[of][index]!.amount * (of === 'uses' ? -1 : 1)))
      const base = d.id === 'laser_drill' && e.bases.find((b) => b.drills.some((p) => p === d.pos))
      // 基部が 1 回を終える前だけ、ドリルの仕事の数を比べる
      if (base && done < base.works * 0.9) made.push({ name: '基部の進み', terms: [{ k: 1, pos: base.pos, path: 'work.Tick' }], to: k, change: done - whole / 2, within: whole * 0.55 + (3 * whole) / cycle + 0.001 })
      if (!fed && !weak && running && done < plan.runs) {
        const used = d.spec!.type === 'processing' ? d.use * (t - 1) : (done - whole / 2) * d.use * (d.cycle! / d.operations!)
        made.push({ name: `${d.id} の電気`, terms: [{ k: 1, pos: d.pos, path: 'energyStorage' }], to: k, change: d.stored - used, within: d.spec!.type === 'processing' ? d.use * 3 : d.use * d.cycle! * 0.6 + d.use * 3 })
      }
      if (!running && d.spec!.type === 'processing') made.push({ name: `止まった ${d.id} の進み`, terms: [{ k: 1, pos: d.pos, path: 'progressBar.Tick' }], to: k, change: 0 })
    })
  }
  for (const [at, watch] of Object.entries(rig.steady ?? {})) {
    const d = e.devices.find((x) => x.pos.join() === at)!
    const supply = e.supply.get(d)
    const span = SNAPSHOTS[2] - SNAPSHOTS[1]
    // 精製機は、始めの電気を 250 tick で使い切る。バイオリアクターは使い切らないので、足りるときだけ比べる
    const still = supply === 'noSource' && d.spec!.type === 'processing' && d.stored < d.use * SNAPSHOTS[1]
    if (supply !== 'enough' && !still) continue
    const [turn, whole] = still ? [0, 0] : [Math.min(span / d.cycle!, d.plan!.runs - SNAPSHOTS[1] / d.cycle!), 1]
    for (const [path, of, index] of watch) {
      const each = d.plan![of][index]!.amount * (of === 'uses' ? -1 : 1)
      made.push({ name: `${d.id} の ${path}（${supply}）`, terms: [{ k: 1, pos: d.pos, path }], from: 1, to: 2, change: turn * each, within: whole * Math.abs(each) + 0.001 })
    }
  }
  if (rig.busy) {
    const { pos, path, each } = rig.busy
    const d = e.devices.find((x) => x.pos.join() === pos.join())!
    const to = LATE.includes(d.id) ? 1 : 0
    const done = turns(d, d.cycle!, d.stored === 0, SNAPSHOTS[to], rawOf(d))
    const [low, high] = [Math.max(0, done - 1 - 3 / d.cycle!), done + 3 / d.cycle!]
    made.push({ name: `${d.id} の仕事`, terms: [{ k: 1, pos, path }], to, change: (path === 'energyStorage' ? d.stored : startOf(bp.blockEntityAt(pos), path)) + ((low + high) / 2) * each, within: (Math.abs(each) * (high - low)) / 2 + 0.001 })
  }
  if (rig.base) {
    const b = e.bases.find((x) => x.pos.join() === rig.base!.join())!
    const drills = e.devices.filter((d) => b.drills.some((p) => p === d.pos))
    // 基部は、1 tick に 1 回まで
    const turn = Math.max(1, Math.ceil(b.works / worksPerTick(drills)))
    const times = (SNAPSHOTS[1] - SNAPSHOTS[0]) / turn
    if (b.amount !== undefined) made.push({ name: '基部にたまった液体', terms: [{ k: 1, pos: b.pos, path: 'output.Amount' }], from: 0, to: 1, change: times * b.amount, within: b.amount * (turn === 1 ? 3 : 1.1) })
    else for (const { what, share } of b.finds ?? []) {
      if (what.startsWith('#')) continue
      const [mean, wide] = [times * share, 5 * Math.sqrt(times * share * (1 - share)) + 2]
      made.push({ total: [b.pos], list: 'output.Items', item: what, from: 0, to: 1, min: Math.floor(mean - wide), max: Math.ceil(mean + wide) })
    }
  }
  if (rig.crafts) {
    const d = e.devices.find((x) => x.plan)!
    const [out, wet] = [d.plan!.makes[0]!, d.plan!.makes[1]]
    made.push({ at: 2, pos: d.pos, path: 'output.Items[{Slot:0}].id', value: out.what }, { at: 2, pos: d.pos, path: 'output.Items[{Slot:0}].Count', value: out.amount }, { at: 0, pos: d.pos, path: 'progressBar.MaxProgress', value: d.cycle! })
    if (wet) made.push({ at: 2, pos: d.pos, path: 'outputFluid.Amount', value: wet.amount })
  }
  if (rig.stages !== undefined) {
    const d = e.devices.find((x) => x.plan)!
    const key = ['inventoryGenerator', 'inventoryFirst', 'inventorySecond', 'inventoryThird', 'inventoryFourth'][rig.stages]!
    const out = d.plan!.makes[0]!
    // 水か溶岩が先になくなるなら、できる数は決まる
    const all = d.plan!.runs * out.amount
    if (all < 20) return [...['water', 'lava'].map((t) => ({ name: `残りの ${t}`, terms: [{ k: 1, pos: d.pos, path: `${t}.Amount` }], to: 2, change: t === 'water' ? 0 : 400 })), { at: 2, pos: d.pos, path: `${key}.Items[{Slot:0}].Count`, value: all }]
    const change = ((SNAPSHOTS[1] - SNAPSHOTS[0]) / d.cycle!) * out.amount
    made.push({ total: [d.pos], list: `${key}.Items`, item: out.what, from: 0, to: 1, min: Math.floor(change * 0.9) - 4, max: Math.ceil(change * 1.1) + 4 })
  }
  for (const pos of rig.gains ?? []) {
    const d = e.devices.find((x) => x.pos.join() === pos.join())!
    SNAPSHOTS.forEach((t, to) => made.push({ name: `${d.id} の電気`, terms: [{ k: 1, pos, path: 'energyStorage' }], to, change: Math.min(d.capacity, d.stored + d.make * Math.min(t, d.burning!.lasts)), within: d.make * 3 }))
  }
  return [...made, ...(rig.checks ?? [])]
}
