// 液体のパイプと気体の管、機械とタンクの自動の搬出（docs/mekanism.md「管」）。

import type { Blueprint } from '../../domain/blueprint'
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { RawNbt } from '../../domain/nbt'
import type { Substance } from '../../io/modpack/recipes'
import { groups, solveFlow, type EnergyEdge } from '../energyFlow'
import { nbtCompound, nbtNumber } from '../nbtValues'
import { isMekanism, SIDES, type Tier } from './mkBlocks'
import { allowed, directionOf, powered, type DeviceContext, type MkDevice } from './mkDevices'
import { contentAt, contentIn, fluxTanks, matches, type Content, type TankWork } from './mkFlux'
import { chemicalPerRun } from './mkMachines'
import { CONFIG_INDEX, EJECTING, pipeSidesOf } from './mkPipeSides'
import type { MkValues } from './mkValues'

/** 面ごとのつなぎ方。番号はケーブルと同じ（MK-CABLE-SIDE） */
const [NORMAL, PUSH, PULL, NONE] = [0, 1, 2, 3]

interface Pipe {
  readonly pos: Vec3
  readonly tier: Tier
  readonly data: RawNbt | null
  readonly side: (d: Direction) => number
}

/** つながった管の網（MK-PIPE-NET） */
export interface PipeNet {
  readonly fluid: boolean
  readonly cells: readonly Vec3[]
  /** 1 tick に通る上限（mB） */
  readonly capacity: number
  /** 中を流れるもの。分からなければ null */
  readonly content: Omit<Content, 'amount'> | null
  /** 出どころが 2 種類以上ある */
  readonly mixed: boolean
  /** 量の分からない出どころがある */
  readonly outside: boolean
}

/** 機械の入れ物 1 つに、管か隣のブロックから届く量 */
export interface Feed {
  /** タンクなら null */
  readonly device: MkDevice | null
  readonly kind: Substance
  readonly id: string
  /** 1 tick に使う量と、届く量（mB） */
  readonly need: number
  /** 足りない機械が 2 台以上あるときは、合計を使う量の割合で分けた量 */
  readonly got: number
  /** 分け合う相手がいて、足りないときの組の番号 */
  readonly group: number
}

export interface PipeEvaluation {
  readonly nets: readonly PipeNet[]
  readonly feeds: readonly Feed[]
  /** 動ける割合。届く量が足りなければ 1 より小さい */
  readonly share: ReadonlyMap<MkDevice, number>
  /** 出す先の使う量より多く作る出口。いずれ詰まる */
  readonly excess: readonly { readonly device: MkDevice; readonly id: string }[]
  /** 管はつながっているが、使うものの出どころがない機械 */
  readonly dry: readonly { readonly device: MkDevice; readonly id: string }[]
  /** タンクの中身と、1 tick に自分から出す上限 */
  readonly stores: readonly { readonly pos: Vec3; readonly content: Content | null; readonly rate: number }[]
  /** 機械に送る、クリエイティブでないタンク */
  readonly stock: readonly Vec3[]
}

/** 入れ物 1 つ。機械の入れ物と、タンク */
interface Tank {
  readonly pos: Vec3
  readonly device: MkDevice | null
  readonly kind: Substance
  readonly index: number
  /** 受ける面、出す面、自分から出す面 */
  readonly into: readonly Direction[]
  readonly out: readonly Direction[]
  readonly eject: readonly Direction[]
  readonly ejectRate: number
  /** タンクの中身。機械では null */
  readonly stored: Content | null
}

const key = (p: Vec3): string => p.join(',')
export const STORE = /^(basic|advanced|elite|ultimate|creative)_(chemical|fluid)_tank$/
export const PIPE = /^(basic|advanced|elite|ultimate)_(mechanical_pipe|pressurized_tube)$/
/** ほかのブロックの、液体か気体の出どころになりうる口 */
const PORTS = /_(port|valve)$/

/** 面の設定と、自分から出すかを読む（MK-PIPE-SIDES・MK-PIPE-EJECT） */
function tanksOf(ctx: DeviceContext, pos: Vec3, device: MkDevice | null): Tank[] {
  const { bp, values } = ctx
  const state = bp.get(pos)!
  const data = bp.blockEntityAt(pos)
  const { path } = state.id
  const facing = (state.properties.facing ?? 'north') as Direction
  const component = nbtCompound(data, 'componentConfig')
  const store = STORE.exec(path)
  const rate = store ? values.get(`tier.${store[2] as 'fluid' | 'chemical'}_tanks.${store[1] as Tier | 'creative'}Output`) : null
  const running = allowed(ctx, pos, data)
  return pipeSidesOf(path).flatMap((s): Tank[] => {
    const config = s.fixed ? null : nbtCompound(component, `config${CONFIG_INDEX[s.kind]}`)
    const faces = SIDES.map((side, i) => {
      const type = nbtNumber(config, `side${i}`) ?? s.initial(side)
      return { d: directionOf(side, facing), type, role: s.roles[type] }
    })
    const on = s.ejects !== null && (s.fixed === true || nbtNumber(component, `eject${CONFIG_INDEX[s.kind]}`) !== 0)
    const ids = [...new Set(Object.values(s.roles).flatMap((r) => [...(r.into ?? []), ...(r.out ?? [])]))]
    return ids.map((index): Tank => {
      const into = faces.flatMap((f) => (f.role?.into?.includes(index) ? [f.d] : []))
      const out = faces.flatMap((f) => (f.role?.out?.includes(index) ? [f.d] : []))
      const dumped = nbtNumber(data, store ? 'dumping' : index === 0 ? 'dumpLeft' : 'dumpRight') === 2 && path !== 'creative_chemical_tank'
      // 搬出の向きは下だけ。ゲームは、生データがあればその値を使う
      const active = data === null ? state.properties.active === 'true' : nbtNumber(data, 'activeState') === 1
      const down = s.fixed && store ? (active ? (['down'] as const) : []) : null
      return {
        pos,
        device,
        kind: s.kind,
        index,
        into,
        out,
        eject: !on || dumped || !s.ejects!.includes(index) ? [] : (down ?? (store && !running ? [] : faces.flatMap((f) => (EJECTING.has(f.type) && f.role?.out?.includes(index) ? [f.d] : [])))),
        ejectRate: rate ?? values.get(s.kind === 'fluid' ? 'general.auto_eject.fluid' : 'general.auto_eject.chemical'),
        stored: store ? contentIn(data, s.kind, index) : null,
      }
    })
  })
}

/** 動いている機械の、入れ物ごとの使う量と作る量 */
function workOf(bp: Blueprint, d: MkDevice, values: MkValues): { readonly uses: readonly TankWork[]; readonly makes: readonly TankWork[] } {
  const data = bp.blockEntityAt(d.pos)
  const none = { uses: [], makes: [] }
  if (d.paused) return none
  if (d.flux?.found.recipe) return fluxTanks(d.flux.machine, d.flux.found, d.flux.rates, data)
  if (d.process) {
    const { machine, rates, found } = d.process
    const recipe = found.jobs[0]?.recipe
    const each = recipe ? chemicalPerRun(machine, recipe, rates) : null
    if (each === null) return none
    const kind = machine.process === 'infusing' ? 'infusion' : 'gas'
    const inside = contentIn(data, kind, 0)?.id
    const want = recipe!.measured!.chemical!
    return { uses: [{ kind, index: 0, id: inside ?? want.id, ...(want.tag && !inside ? { tag: true } : {}), perTick: (each * found.jobs.length) / rates.ticks }], makes: [] }
  }
  const use = (kind: Substance, id: string, perTick: number) => ({ uses: [{ kind, index: 0, id: contentIn(data, kind, 0)?.id ?? id, perTick }], makes: [] })
  if (d.id === 'bio_generator') return use('fluid', 'mekanismgenerators:bioethanol', 1)
  if (d.id === 'heat_generator') return use('fluid', 'minecraft:lava', values.get('generators.heat_generator.heatGenerationFluidRate'))
  return none
}

/** 管の網を集める。つながりはケーブルと同じ（MK-PIPE-NET） */
function netsOf(ctx: DeviceContext): { readonly pipes: ReadonlyMap<string, Pipe & { net: number }>; readonly nets: readonly (readonly Pipe[])[] } {
  const all = new Map<string, Pipe & { fluid: boolean }>()
  ctx.bp.forEachBlock((pos, { id }) => {
    const m = isMekanism(id.namespace) ? PIPE.exec(id.path) : null
    if (!m) return
    const data = ctx.bp.blockEntityAt(pos)
    const cut = nbtNumber(data, 'redstone') === 1 && powered(ctx, pos)
    all.set(key(pos), { pos, tier: m[1] as Tier, data, fluid: m[2] === 'mechanical_pipe', side: (d) => (cut ? NONE : (nbtNumber(data, `connection${DIRECTIONS.indexOf(d)}`) ?? NORMAL)) })
  })
  const pipes = new Map<string, Pipe & { net: number }>()
  const nets: Pipe[][] = []
  const held = (p: Pipe & { fluid: boolean }): string => {
    const c = heldBy(p, p.fluid)
    return c ? `${c.kind} ${c.id}` : ''
  }
  for (const first of all.values()) {
    if (pipes.has(key(first.pos))) continue
    const cells: (Pipe & { fluid: boolean })[] = [first]
    let inside = held(first)
    pipes.set(key(first.pos), { ...first, net: nets.length })
    for (const c of cells) {
      for (const d of DIRECTIONS) {
        const next = all.get(key(addVec3(c.pos, directionVector(d))))
        if (!next || next.fluid !== first.fluid || pipes.has(key(next.pos)) || c.side(d) === NONE || next.side(oppositeDirection(d)) === NONE) continue
        // 違うものの入った管どうしは、つながらない
        const other = held(next)
        if (other !== '' && inside !== '' && other !== inside) continue
        inside ||= other
        pipes.set(key(next.pos), { ...next, net: nets.length })
        cells.push(next)
      }
    }
    nets.push(cells)
  }
  return { pipes, nets }
}

/** 管の中に残っているもの。液体は `fluid`、ほかは種類ごとの項目 */
function heldBy(p: Pipe, fluid: boolean): Content | null {
  if (fluid) return contentAt(nbtCompound(p.data, 'fluid'), 'fluid')
  for (const kind of ['gas', 'infusion', 'pigment', 'slurry'] as const) {
    const c = contentAt(nbtCompound(p.data, 'boxedChemical') ?? p.data, kind)
    if (c) return c
  }
  return null
}

export function evaluatePipes(ctx: DeviceContext, devices: readonly MkDevice[], drain: Vec3 | null = null): PipeEvaluation {
  const { bp, values } = ctx
  const { pipes, nets } = netsOf(ctx)
  const deviceAt = new Map(devices.map((d) => [key(d.pos), d]))
  const tanks: Tank[] = []
  bp.forEachBlock((pos, { id }) => {
    if (isMekanism(id.namespace) && pipeSidesOf(id.path).length > 0) tanks.push(...tanksOf(ctx, pos, deviceAt.get(key(pos)) ?? null))
  })
  const tanksAt = new Map<string, Tank[]>()
  for (const t of tanks) tanksAt.set(key(t.pos), [...(tanksAt.get(key(t.pos)) ?? []), t])
  const work = new Map(devices.map((d) => [d, workOf(bp, d, values)]))
  const pick = (list: readonly TankWork[], t: Tank): TankWork | undefined => list.find((a) => a.kind === t.kind && a.index === t.index)
  const made = (t: Tank): Omit<Content, 'amount'> | null => (t.device ? (pick(work.get(t.device)!.makes, t) ?? null) : t.stored)
  const isFluid = (t: Tank): boolean => t.kind === 'fluid'
  const pullOf = (p: Pipe, fluid: boolean): number => values.get(fluid ? `tier.transmitters.fluid.${p.tier}PullAmount` : `tier.transmitters.chemical.${p.tier}PullAmount`)

  // 出口から網への道。pull は、管が引き出す量の上限（MK-PIPE-PULL）
  const exits = tanks.flatMap((t) =>
    DIRECTIONS.flatMap((d) => {
      const pipe = pipes.get(key(addVec3(t.pos, directionVector(d))))
      if (!pipe || nets[pipe.net]!.length === 0 || PIPE.exec(bp.get(pipe.pos)!.id.path)![2] !== (isFluid(t) ? 'mechanical_pipe' : 'pressurized_tube')) return []
      const side = pipe.side(oppositeDirection(d))
      return [
        ...(t.eject.includes(d) && (side === NORMAL || side === PULL) ? [{ t, net: pipe.net, pull: null }] : []),
        ...(t.out.includes(d) && side === PULL ? [{ t, net: pipe.net, pull: pullOf(pipe, isFluid(t)) }] : []),
      ]
    }),
  )
  const fluidNet = (n: number): boolean => bp.get(nets[n]![0]!.pos)!.id.path.endsWith('_mechanical_pipe')
  const infos = nets.map((cells, n): PipeNet => {
    const fluid = fluidNet(n)
    const inside = cells.map((c) => heldBy(c, fluid)).find((c) => c !== null) ?? null
    const from = exits.flatMap((e) => (e.net === n ? (made(e.t) ?? []) : []))
    const kinds = new Set(from.map((c) => `${c.kind} ${c.id}`))
    const first = inside ?? from[0] ?? null
    return {
      fluid,
      cells: cells.map((c) => c.pos),
      capacity: cells.reduce((s, c) => s + values.get(fluid ? `tier.transmitters.fluid.${c.tier}Capacity` : `tier.transmitters.chemical.${c.tier}Capacity`), 0),
      content: first && { kind: first.kind, id: first.id },
      mixed: kinds.size > 1,
      outside: cells.some((c) => DIRECTIONS.some((d) => c.side(d) !== NONE && c.side(d) !== PUSH && isOutside(bp, addVec3(c.pos, directionVector(d)), c.side(d) === PULL))),
    }
  })

  // 番号：入れ物、その自動の出口、網の入口と出口
  const mouth = (i: number): number => tanks.length + i
  const inlet = (n: number): number => tanks.length * 2 + n * 2
  const count = tanks.length * 2 + nets.length * 2
  const numbers = new Map(tanks.map((t, i) => [t, i]))
  const wants = (t: Tank): { readonly kind: Substance; readonly id: string; readonly tag?: true } | null => (t.device ? (pick(work.get(t.device)!.uses, t) ?? null) : t.stored)
  const same = (a: { kind: Substance; id: string } | null, b: { kind: Substance; id: string } | null): boolean => a !== null && b !== null && a.kind === b.kind && a.id === b.id
  const accepts = (want: Parameters<typeof matches>[1] | null, c: { kind: Substance; id: string }): boolean => want !== null && matches(ctx.book, want, c)
  /** この中身を受け取れるか。空のタンクは何でも受ける */
  const takes = (t: Tank, c: { kind: Substance; id: string }): boolean => t.kind === c.kind && (t.device ? accepts(wants(t), c) : t.stored === null || t.stored.id === c.id)
  const edges: EnergyEdge[] = []
  const piped = new Set<number>()
  const link = (from: number, to: number, cap: number): void => void edges.push({ from, to, cap })
  nets.forEach((_, n) => link(inlet(n), inlet(n) + 1, infos[n]!.capacity))
  tanks.forEach((t, i) => {
    link(i, mouth(i), t.ejectRate)
    const c = made(t)
    for (const d of DIRECTIONS) {
      const at = key(addVec3(t.pos, directionVector(d)))
      const back = oppositeDirection(d)
      if (c && t.eject.includes(d)) for (const o of tanksAt.get(at) ?? []) if (o.into.includes(back) && takes(o, c)) link(mouth(i), numbers.get(o)!, Infinity)
      const pipe = t.into.includes(d) ? pipes.get(at) : undefined
      const side = pipe?.side(back)
      const content = pipe ? infos[pipe.net]!.content : null
      if (!pipe || (side !== NORMAL && side !== PUSH) || PIPE.exec(bp.get(pipe.pos)!.id.path)![2] !== (isFluid(t) ? 'mechanical_pipe' : 'pressurized_tube')) continue
      if (content && takes(t, content)) link(inlet(pipe.net) + 1, i, Infinity)
      else if (content || !infos[pipe.net]!.outside) piped.add(i)
    }
  })
  for (const { t, net, pull } of exits) if (same(made(t), infos[net]!.content)) link(pull === null ? mouth(numbers.get(t)!) : numbers.get(t)!, inlet(net), pull ?? Infinity)

  // 届く量が足りない機械は、作る量も減る。減らなくなるまで繰り返す（MK-PIPE-SHARE）
  const share = new Map(devices.map((d) => [d, 1]))
  const list = (f: (t: Tank) => number, net: (n: PipeNet) => number = () => 0): number[] => {
    const all = new Array<number>(count).fill(0)
    tanks.forEach((t, i) => (all[i] = f(t)))
    infos.forEach((n, i) => (all[inlet(i)] = net(n)))
    return all
  }
  const drained = (t: Tank): boolean => drain !== null && key(t.pos) === key(drain)
  const need = list((t) => (t.device ? (pick(work.get(t.device)!.uses, t)?.perTick ?? 0) : drained(t) ? 1e12 : 0))
  const connected = new Set(edges.filter((e) => e.to < tanks.length).map((e) => e.to))
  const group = groups(count, edges)
  /** 足りない機械では、組の合計だけが決まる。使う量の割合で分ける */
  const spread = ({ met, short }: ReturnType<typeof solveFlow>): number[] => {
    const lacking = tanks.flatMap((t, i) => (t.device && short.has(i) ? [i] : []))
    return met.map((v, i) => {
      if (!lacking.includes(i)) return v
      const mates = lacking.filter((k) => group[k] === group[i])
      return (need[i]! * mates.reduce((s, k) => s + met[k]!, 0)) / mates.reduce((s, k) => s + need[k]!, 0)
    })
  }
  let got: readonly number[] = []
  for (let turn = 0; turn <= devices.length + 1; turn++) {
    const supply = list((t) => (t.device ? (pick(work.get(t.device)!.makes, t)?.perTick ?? 0) * share.get(t.device)! : drained(t) ? 0 : t.stored ? Infinity : 0), (n) => (n.outside ? Infinity : 0))
    got = spread(solveFlow(edges, supply, need))
    let changed = false
    tanks.forEach((t, i) => {
      if (!t.device || need[i] === 0 || !connected.has(i)) return
      const next = Math.min(share.get(t.device)!, got[i]! / need[i]!)
      // 小数の誤差では繰り返さない
      if (next < share.get(t.device)! - 1e-9) {
        share.set(t.device, next)
        changed = true
      }
    })
    if (!changed) break
  }
  const feeds = tanks.flatMap((t, i): Feed[] => ((need[i]! > 0 && connected.has(i)) || drained(t) ? [{ device: t.device, kind: t.kind, id: wants(t)?.id ?? '', need: need[i]!, got: got[i]!, group: group[i]! }] : []))
  const ends = (i: number): ReadonlySet<number> => reach(edges, i)
  const isStock = (t: Tank, i: number): boolean => !t.device && t.stored !== null && !bp.get(t.pos)!.id.path.startsWith('creative_') && [...ends(i)].some((k) => tanks[k]?.device && need[k]! > 0)
  return {
    nets: infos,
    feeds,
    share,
    excess: excessOf(tanks, ends, infos, inlet, (t) => (t.device ? pick(work.get(t.device)!.makes, t) : undefined), need, share),
    dry: tanks.flatMap((t, i) => (t.device && need[i]! > 0 && piped.has(i) && !connected.has(i) ? [{ device: t.device, id: wants(t)!.id }] : [])),
    stores: tanks.flatMap((t) => (t.device === null && (t.stored || t.kind === 'fluid' || t.kind === 'gas') ? [{ pos: t.pos, content: t.stored, rate: t.eject.length > 0 ? t.ejectRate : 0 }] : [])),
    stock: tanks.flatMap((t, i) => (isStock(t, i) ? [t.pos] : [])),
  }
}

/** ここから流れていく先。自分も入る */
function reach(edges: readonly EnergyEdge[], from: number): ReadonlySet<number> {
  const seen = new Set([from])
  for (const at of seen) for (const e of edges) if (e.from === at) seen.add(e.to)
  return seen
}

/** 作る量が、つながった機械の使う量より多い出口。タンクか、ほかの Mod につながっていれば数えない（MK-PIPE-FULL） */
function excessOf(tanks: readonly Tank[], reachOf: (i: number) => ReadonlySet<number>, nets: readonly PipeNet[], inlet: (n: number) => number, makes: (t: Tank) => TankWork | undefined, need: readonly number[], share: ReadonlyMap<MkDevice, number>): PipeEvaluation['excess'] {
  return tanks.flatMap((t, i) => {
    const out = makes(t)
    if (!out) return []
    const seen = reachOf(i)
    const ends = tanks.filter((_, k) => k !== i && seen.has(k))
    if (ends.length === 0 || ends.some((o) => !o.device) || nets.some((n, k) => n.outside && seen.has(inlet(k)))) return []
    const used = tanks.reduce((s, o, k) => s + (ends.includes(o) ? need[k]! * share.get(o.device!)! : 0), 0)
    return out.perTick * share.get(t.device!)! > used * (1 + 1e-9) ? [{ device: t.device!, id: out.id }] : []
  })
}

/** 計算しないブロックの、液体か気体の口（MK-PIPE-OUTSIDE） */
function isOutside(bp: Blueprint, pos: Vec3, pulling: boolean): boolean {
  const state = bp.get(pos)
  if (!state) return false
  const { namespace, path } = state.id
  if (!isMekanism(namespace)) return pulling && bp.blockEntityAt(pos) !== null
  return path === 'electric_pump' || PORTS.test(path)
}
