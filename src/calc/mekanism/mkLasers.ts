// レーザー・レーザー増幅器・牽引ビーム（docs/mekanism.md「レーザー」。MK-LASER・MK-AMPLIFIER）。

import { directionVector, type Direction } from '../../domain/direction'
import type { Vec3 } from '../../domain/vec3'
import type { AssumptionLog } from '../assumptionLog'
import type { CalcIssue, CalcProbe } from '../calcPlugin'
import { nbtNumber, nbtString } from '../nbtValues'
import { resolved } from '../provenance'
import { allowed, type DeviceContext } from './mkDevices'
import { IGNITION, peakOf, type Fusing } from './mkFusion'
import type { MkValues } from './mkValues'

export const LASER = /^mekanism:laser(_amplifier|_tractor_beam)?$/
const RECEIVER = /^(mekanism:laser_(amplifier|tractor_beam)|mekanismgenerators:laser_focus_matrix)$/
/** レーザーが通り抜けるブロック */
const CLEAR = /^minecraft:(air|cave_air|void_air|water|lava|bubble_column|light|structure_void)$/
const SOLID_FOREVER = /^minecraft:(bedrock|barrier|(chain_|repeating_)?command_block|structure_block|jigsaw|end_portal_frame)$/

export interface Beam {
  readonly pos: Vec3
  readonly kind: 'laser' | 'amplifier' | 'tractor'
  /** 1 tick に受ける量と出す量の平均（J） */
  readonly received: number
  readonly fired: number
  /** 1 回に出す量と、間隔（tick） */
  readonly shot: number
  readonly period: number
  /** 当たるブロック。設計図の中になければ null */
  readonly target: { readonly pos: Vec3; readonly id: string; readonly use: 'receive' | 'ignite' | 'dig' | 'stop' } | null
  /** 出した量が、自分に戻る */
  readonly loop: boolean
}

interface Source {
  readonly pos: Vec3
  readonly kind: Beam['kind']
  readonly target: Beam['target']
  readonly next: number
  /** 受けた量の平均から、1 回の量と間隔 */
  readonly fire: (received: number) => { readonly shot: number; readonly period: number }
}

const key = (p: Vec3): string => p.join()

/** power は、レーザーが 1 tick に受け取る電気（J）。ためた電気も数える */
export function evaluateLasers(ctx: DeviceContext, power: (pos: Vec3) => number): readonly Beam[] {
  const { bp, values } = ctx
  const places: { pos: Vec3; path: string; facing: Direction }[] = []
  bp.forEachBlock((pos, { id, properties }) => {
    if (LASER.test(id.toString())) places.push({ pos, path: id.path, facing: (properties.facing ?? 'north') as Direction })
  })
  const index = new Map(places.map((p, i) => [key(p.pos), i]))
  const list = places.map(({ pos, path, facing }): Source => {
    const target = targetOf(ctx, pos, facing)
    const next = target ? (index.get(key(target.pos)) ?? -1) : -1
    // レーザー本体に当たったものは、受け取られない
    const common = { pos, target, next: target?.use === 'receive' ? next : -1 }
    if (path === 'laser') return { ...common, kind: 'laser', fire: () => ({ shot: Math.min(values.get('usage.laser'), power(pos)), period: 1 }) }
    if (path === 'laser_tractor_beam') return { ...common, kind: 'tractor', fire: (received) => ({ shot: received, period: 1 }) }
    const fire = amplifier(ctx, pos)
    return { ...common, next: fire(1).shot > 0 ? common.next : -1, kind: 'amplifier', fire }
  })
  // 上流から順に決める。受ける先が残っているものは、輪になっている
  const waiting = list.map((_, i) => list.filter((s) => s.next === i).length)
  const received = list.map(() => 0)
  const beams = new Map<number, Beam>()
  const ready = waiting.flatMap((n, i) => (n === 0 ? [i] : []))
  const settle = (i: number, loop: boolean): void => {
    const { pos, kind, target, next, fire } = list[i]!
    const { shot, period } = fire(received[i]!)
    const fired = loop ? 0 : shot / period
    beams.set(i, { pos, kind, target, received: received[i]!, shot: loop ? 0 : shot, period, fired, loop })
    if (next < 0) return
    received[next]! += fired
    if (--waiting[next]! === 0) ready.push(next)
  }
  for (const i of ready) settle(i, false)
  list.forEach((_, i) => {
    if (!beams.has(i)) settle(i, true)
  })
  return list.map((_, i) => beams.get(i)!)
}

/** 決めた量がたまり、間隔が空くと、上限までを 1 回で出す */
function amplifier(ctx: DeviceContext, pos: Vec3): Source['fire'] {
  const data = ctx.bp.blockEntityAt(pos)
  const storage = ctx.values.get('storage.laserAmplifier')
  const threshold = (name: string, initial: number): number => Math.min(Number(nbtString(data, name) ?? initial), storage)
  const min = threshold('min', 0)
  const max = Math.max(min, threshold('max', storage))
  const delay = nbtNumber(data, 'time') ?? 0
  const on = allowed(ctx, pos, data)
  return (received) => {
    if (!on || received === 0 || max === 0) return { shot: 0, period: 1 }
    const turn = delay + 1
    const period = Math.ceil(Math.max(1, min / received) / turn) * turn
    return { shot: Math.min(max, received * period), period }
  }
}

function targetOf({ bp, values }: DeviceContext, pos: Vec3, facing: Direction): Beam['target'] {
  const v = directionVector(facing)
  const range = values.get('general.laser.range')
  for (let n = 1; n <= range; n++) {
    const at: Vec3 = [pos[0] + v[0] * n, pos[1] + v[1] * n, pos[2] + v[2] * n]
    if (at.some((c, a) => c < 0 || c >= bp.size[a]!)) return null
    const id = bp.get(at)?.id.toString()
    if (id === undefined || CLEAR.test(id)) continue
    return { pos: at, id, use: id === 'mekanismgenerators:laser_focus_matrix' ? 'ignite' : RECEIVER.test(id) ? 'receive' : SOLID_FOREVER.test(id) ? 'stop' : 'dig' }
  }
  return null
}

const number = (v: number): string => v.toLocaleString('ja-JP', { maximumFractionDigits: 2 })
const NAMES: Readonly<Record<Beam['kind'], string>> = { laser: 'レーザー', amplifier: 'レーザー増幅器', tractor: '牽引ビーム' }
export function laserAssumptions(beams: readonly Beam[], log: AssumptionLog): void {
  for (const b of beams) if (b.target && b.target.use !== 'receive') log.add('レーザーは、形の欠けたブロックにも当たるとみなした', b.pos)
}

export function laserIssues(beams: readonly Beam[], fusions: readonly Fusing[]): CalcIssue[] {
  const own = beams.flatMap((b): CalcIssue[] => {
    const warn = (message: string): CalcIssue[] => [{ pos: b.pos, message, severity: 'warning' }]
    if (b.loop) return warn(`${NAMES[b.kind]}の光が、回って自分に戻っています。出す量は計算していません。`)
    return b.fired > 0 && b.target?.use === 'dig' ? warn(`${NAMES[b.kind]}が、(${b.target.pos.join(', ')}) の ${b.target.id} を壊します。向きを変えるか、間に受けるブロックを置いてください。`) : []
  })
  return [...own, ...fusions.flatMap((f): CalcIssue[] => {
    const walls = new Set(f.walls.map(key))
    const into = beams.filter((b) => b.fired > 0 && b.target?.use === 'ignite' && walls.has(key(b.target.pos)))
    if (into.length === 0) return []
    const peak = into.reduce((n, b) => n + peakOf(b.shot, b.period, f.out), 0)
    return peak >= IGNITION ? [] : [{ pos: into[0]!.target!.pos, message: `レーザーだけでは、核融合炉に点火できません。プラズマは約 ${number(Math.round(peak))} K までです。${number(IGNITION)} K 要ります。増幅器に 1,000,000,000 J ためて、1 回で撃ってください。`, severity: 'warning' }]
  })]
}

const USES = { receive: 'が受け取る', ignite: 'が核融合炉へ渡す', dig: 'を壊す', stop: 'で止まる' } as const

export const laserProbes = (beams: readonly Beam[], { source }: MkValues): CalcProbe[] =>
  beams.map((b) => ({
    pos: b.pos,
    values: [
      ...(b.kind === 'laser' ? [] : [{ label: '受けるレーザー', value: resolved(`${number(b.received)} J/t`, source) }]),
      { label: '出すレーザー', value: resolved(b.period > 1 ? `${number(b.period)} tick に 1 回、${number(b.shot)} J` : `${number(b.fired)} J/t`, source) },
      { label: '当たる所', value: resolved(b.target ? `(${b.target.pos.join(', ')}) の ${b.target.id} ${USES[b.target.use]}` : '設計図の中では、何にも当たらない', 'blueprint') },
    ],
  }))
