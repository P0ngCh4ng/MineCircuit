// TechReborn の試験台（tests/fixtures/techreborn/trRigs.ts）の期待値。ブロック1つずつと、試験台ごとの電気の量（docs/techreborn.md「ゲームと比べる」）。
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { solveFlow } from '../../src/calc/energyFlow'
import { MACHINES } from '../../src/calc/techreborn/trBlocks'
import type { TrDevice } from '../../src/calc/techreborn/trDevices'
import { evaluateTr } from '../../src/calc/techreborn/trPower'
import type { TrValues } from '../../src/calc/techreborn/trValues'
import { DIRECTIONS } from '../../src/domain/direction'
import type { RecipeBook } from '../../src/io/modpack/recipes'
import type { TrRig } from '../fixtures/techreborn/trRigs'

/** 蓄電機が1つで受け取る量より大きい数 */
const PLENTY = 10_000_000
/** JSON に書けない Infinity の代わり */
const finite = (v: number): number | null => (Number.isFinite(v) ? v : null)

/** 空の蓄電機。届く量をここで測る */
const isSink = (d: TrDevice): boolean => d.id === 'adjustable_su' && d.stored === 0

function jobRow(d: TrDevice): object {
  if (d.kind !== 'machine') return {}
  const { use } = MACHINES[d.id]!
  if (use.kind === 'always' || use.kind === 'upTo' || use.kind === 'input') return {}
  const r = d.job?.recipe
  return {
    process: use.kind,
    job: d.job ? { recipe: use.kind === 'recipe' && use.random ? null : (r?.id ?? null), result: r?.results[0]?.item ?? null, ticks: d.job.ticks, power: d.job.power, uncertain: d.job.uncertain === true } : null,
    starved: d.job !== undefined && d.stored <= d.job.power,
  }
}

export function techRebornExpected(rig: TrRig, values: TrValues, book: RecipeBook | null) {
  const bp = rig.fixture.toBlueprint()
  const { devices, networks, graph, supply } = evaluateTr({ bp, values, book, mode: 'saved', log: new AssumptionLog(), given: new Map() })
  const sinks = devices.filter(isSink)
  const demand = Array.from({ length: graph.count }, (_, i) => (devices[i] ? (isSink(devices[i]) ? PLENTY : devices[i].use) : 0))
  // 機械だけの試験台は、足りないとき、ためた電気も使った量
  const { met } = solveFlow(graph.edges, graph.charged, demand)
  const total = (list: readonly TrDevice[]): number => list.reduce((s, d) => s + met[devices.indexOf(d)]!, 0)
  const workers = devices.filter((d) => d.use > 0)
  return {
    id: rig.id,
    title: rig.rules.join('・'),
    size: bp.size,
    runsOut: rig.runsOut === true,
    devices: devices.map((d) => ({
      pos: d.pos,
      id: d.id,
      kind: d.kind,
      capacity: finite(d.capacity),
      input: DIRECTIONS.map((f) => finite(d.input[f])),
      output: DIRECTIONS.map((f) => finite(d.output[f])),
      shape: d.shape ? d.shape.problems.length === 0 : null,
      heat: d.heat ?? null,
      use: d.use,
      /** 隣に何もない機械は、中の電気だけで動く */
      supply: supply.get(d) ?? null,
      reach: met[devices.indexOf(d)]!,
      ...jobRow(d),
    })),
    cables: networks.flatMap((n) => n.cables.flatMap((c) => c.cells)),
    /** 1 tick の量 */
    made: finite(networks.reduce((s, n) => s + n.make, 0)),
    sunk: sinks.length > 0 && workers.length === 0 ? finite(total(sinks)) : null,
    used: !rig.runsOut && workers.length > 0 && sinks.length === 0 && networks.some((n) => n.make > 0 || n.stored > 0) ? total(workers) : null,
  }
}
