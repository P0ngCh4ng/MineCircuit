// Mekanism の管と自動の搬出の試験台（docs/mekanism.md「ゲームと比べる」）。
import { DIRECTIONS, directionVector, oppositeDirection, type Direction } from '../../../src/domain/direction'
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { SIDES, type Side } from '../../../src/calc/mekanism/mkBlocks'
import { directionOf } from '../../../src/calc/mekanism/mkDevices'
import { FLUX_MACHINES } from '../../../src/calc/mekanism/mkFluxMachines'
import { CONFIG_INDEX, EJECTING, pipeSidesOf } from '../../../src/calc/mekanism/mkPipeSides'
import type { Substance } from '../../../src/io/modpack/recipes'
import { MkBuild, NONE, PULL, PUSH, TANK_KEYS, type Connections, type MkOptions, type MkTank } from './mkBuild'
import type { MkRig } from './mkRigs'

const ALL = (n: number): Partial<Record<Side, number>> => Object.fromEntries(SIDES.map((s) => [s, n]))
const MUCH = 4_000_000_000_000_000_000
const H = 'mekanism:hydrogen'
/** 減らないタンク。前（東）から出す */
const gasSource: MkOptions = { facing: 'east', tanks: [['gas', 0, H, MUCH]] }
/** 受けるだけのタンク */
const gasSink: MkOptions = { config: { 2: ALL(1) }, pumps: { 2: false } }

export function pipeRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rules: readonly string[], f: (b: MkBuild) => void, more: Partial<MkRig> = {}): void => {
    const b = new MkBuild()
    f(b)
    rigs.push({ id: `pipe-${id}`, rules, build: b, fixture: b.fx, ...more })
  }
  /** 東へ並べる：出どころ、管、受け手 */
  const row = (id: string, rules: readonly string[], n: number, tube: string, o: { source?: MkOptions; sink?: MkOptions; from?: string; sides?: readonly Connections[]; f?: (b: MkBuild) => void; redstone?: boolean; kind?: 'slurry' } = {}): void =>
    add(id, rules, (b) => {
      b.device([0, 1, 1], o.from ?? 'creative_chemical_tank', { ...gasSource, ...o.source })
      for (let i = 0; i < n; i++) b.pipe([1 + i, 1, 1], tube, o.sides?.[i] ?? {}, o.redstone)
      b.device([1 + n, 1, 1], 'ultimate_chemical_tank', { ...gasSink, ...o.sink })
      o.f?.(b)
    }, { drain: [1 + n, 1, 1], ...(o.kind ? { drainKind: o.kind } : {}) })
  const [RATE, NET, EJECT] = ['MK-PIPE-RATE', 'MK-PIPE-NET', 'MK-PIPE-EJECT']

  for (const tier of ['basic', 'advanced']) for (const n of [1, 3]) row(`tube-${tier}-${n}`, [RATE!, EJECT!], n, `${tier}_pressurized_tube`)
  row('tube-none', [NET!], 2, 'basic_pressurized_tube', { sides: [{ east: NONE }] })
  row('tube-none-back', [NET!], 2, 'basic_pressurized_tube', { sides: [{}, { west: NONE }] })
  row('tube-push-in', [NET!], 1, 'basic_pressurized_tube', { sides: [{ west: PUSH }] })
  row('tube-push-out', [NET!], 1, 'basic_pressurized_tube', { sides: [{ east: PUSH }] })
  row('tube-pull-out', [NET!], 1, 'basic_pressurized_tube', { sides: [{ east: PULL }] })
  for (const on of [false, true]) row(`tube-redstone-${on}`, [NET!], 2, 'basic_pressurized_tube', { redstone: on, f: (b) => b.block([1, 2, 1], 'minecraft:redstone_block') })
  for (const tier of ['basic', 'advanced']) {
    row(`tube-pull-${tier}`, ['MK-PIPE-PULL'], 2, `${tier}_pressurized_tube`, { sides: [{ west: PULL }], source: { pumps: { 2: false } } })
    row(`tube-pull-eject-${tier}`, ['MK-PIPE-PULL'], 2, `${tier}_pressurized_tube`, { sides: [{ west: PULL }] })
  }
  row('tube-mixed-tier', [RATE!], 1, 'basic_pressurized_tube', { f: (b) => b.pipe([1, 1, 2], 'advanced_pressurized_tube') })
  row('tank-basic', [EJECT!], 2, 'basic_pressurized_tube', { from: 'ultimate_chemical_tank', source: { tanks: [['gas', 0, H, 8_000_000]] } })
  for (const control of [1, 2]) row(`tank-control-${control}`, [EJECT!], 1, 'basic_pressurized_tube', { source: { control } })
  row('tank-dumping', [EJECT!], 1, 'basic_pressurized_tube', { from: 'ultimate_chemical_tank', source: { tanks: [['gas', 0, H, 8_000_000]], data: { dumping: nbt.int(2) } } })
  row('tank-dumping-creative', [EJECT!], 1, 'basic_pressurized_tube', { source: { data: { dumping: nbt.int(2) } } })
  row('tank-off', [EJECT!], 1, 'basic_pressurized_tube', { source: { pumps: { 2: false } } })
  for (const type of [0, 1, 4, 7]) {
    // 出すことも受けることもできる面では、出したものが半分戻る。タンクの入る量は計算しない
    if (type !== 7) row(`source-type-${type}`, ['MK-PIPE-SIDES'], 1, 'basic_pressurized_tube', { source: { config: { 2: { front: type } } } })
    row(`sink-type-${type}`, ['MK-PIPE-SIDES'], 1, 'basic_pressurized_tube', { sink: { config: { 2: ALL(type) } } })
  }
  row('sink-other', [NET!], 1, 'basic_pressurized_tube', { sink: { tanks: [['gas', 0, 'mekanism:oxygen', 5]] } })
  row('sink-kind', [NET!], 1, 'basic_pressurized_tube', { kind: 'slurry', source: { tanks: [['slurry', 0, 'mekanism:dirty_iron', MUCH]] }, sink: { config: { 5: ALL(1) }, pumps: { 5: false } } })
  const held = (id: string) => ({ boxedChemical: nbt.compound({ chemicalType: nbt.string('gas'), gasName: nbt.string(id), amount: nbt.long(5n) }) })
  for (const id of ['mekanism:hydrogen', 'mekanism:oxygen']) {
    add(`held-${id.slice(9)}`, [NET!], (b) => b.device([0, 1, 1], 'creative_chemical_tank', gasSource).pipe([1, 1, 1], 'basic_pressurized_tube', {}, false, held(H)).pipe([2, 1, 1], 'basic_pressurized_tube', {}, false, held(id)).device([3, 1, 1], 'ultimate_chemical_tank', gasSink), { drain: [3, 1, 1] })
  }
  // 段の低いタンクが、減らないタンクから受けながら出す
  for (const tier of ['basic', 'advanced', 'elite']) {
    const filled = (b: MkBuild): MkBuild => b.device([0, 1, 1], 'creative_chemical_tank', gasSource).device([1, 1, 1], `${tier}_chemical_tank`, { ...gasSource, tanks: [['gas', 0, H, 64_000]] })
    add(`tank-tank-${tier}`, [EJECT!], (b) => filled(b).device([2, 1, 1], 'ultimate_chemical_tank', gasSink), { drain: [2, 1, 1] })
    add(`tank-tube-${tier}`, [EJECT!], (b) => filled(b).pipe([2, 1, 1], `${tier === 'elite' ? 'ultimate' : 'elite'}_pressurized_tube`).device([3, 1, 1], 'ultimate_chemical_tank', gasSink), { drain: [3, 1, 1] })
  }

  // 液体。タンクは下へだけ出す
  const lava = (n: number): MkTank => ['fluid', 0, 'minecraft:lava', n]
  const fluids = (id: string, rules: readonly string[], tube: string, sides: Connections, o: { active?: boolean; from?: string; down?: boolean } = {}): void =>
    add(id, rules, (b) => {
      const { active = true, from = 'creative_fluid_tank', down = true } = o
      const on: MkOptions = { props: { active: String(active) }, data: { activeState: nbt.byte(active ? 1 : 0) } }
      const source: MkOptions = { tanks: [lava(2_147_483_647)], ...on }
      b.device(down ? [1, 2, 0] : [0, 1, 0], from, from === 'creative_fluid_tank' ? source : { tanks: [lava(32_000)], ...on })
      if (from !== 'creative_fluid_tank') b.device([1, 3, 0], 'creative_fluid_tank', source)
      b.pipe([1, 1, 0], tube, sides).device([2, 1, 0], 'ultimate_fluid_tank')
    }, { drain: [2, 1, 0] })
  fluids('fluid-down', [RATE!, EJECT!], 'basic_mechanical_pipe', {})
  fluids('fluid-off', [EJECT!], 'basic_mechanical_pipe', {}, { active: false })
  fluids('fluid-side', [EJECT!], 'basic_mechanical_pipe', {}, { down: false })
  fluids('fluid-tier', [EJECT!], 'basic_mechanical_pipe', {}, { from: 'basic_fluid_tank' })
  fluids('fluid-tier-2', [EJECT!], 'elite_mechanical_pipe', {}, { from: 'advanced_fluid_tank' })
  fluids('fluid-tier-elite', [RATE!], 'basic_mechanical_pipe', {}, { from: 'elite_fluid_tank' })
  fluids('fluid-tier-ultimate', [RATE!], 'ultimate_mechanical_pipe', {}, { from: 'basic_fluid_tank' })
  for (const tier of ['basic', 'advanced']) fluids(`fluid-pull-${tier}`, ['MK-PIPE-PULL'], `${tier}_mechanical_pipe`, { west: PULL }, { down: false, active: false })
  fluids('fluid-pull-both', ['MK-PIPE-PULL'], 'basic_mechanical_pipe', { up: PULL })

  // 届く量で速さが決まる機械
  const cube = (b: MkBuild, pos: Vec3, facing: Direction): MkBuild => b.device(pos, 'ultimate_energy_cube', { facing, energy: 256_000_000 })
  const centrifuge = (b: MkBuild, pos: Vec3, speed: number): MkBuild => b.device(pos, 'isotopic_centrifuge', { facing: 'south', tanks: [['gas', 0, H, 2]], upgrades: { speed, energy: 8 }, pumps: { 2: false } })
  for (const speed of [2, 6]) {
    add(`fed-${speed}`, ['MK-PIPE-SHARE'], (b) => {
      b.device([0, 1, 1], 'creative_chemical_tank', { ...gasSource, pumps: { 2: false } }).pipe([1, 1, 1], 'basic_pressurized_tube', { west: PULL })
      cube(centrifuge(b, [2, 1, 1], speed), [3, 1, 1], 'west')
    }, { once: true, flows: true })
    // 電気分解の水素だけで動く
    add(`chain-${speed}`, ['MK-PIPE-SHARE', 'MK-PIPE-SIDES'], (b) => {
      b.device([0, 1, 1], 'electrolytic_separator', { facing: 'north', tanks: [lava(24_000)], upgrades: { speed }, data: { dumpRight: nbt.int(2) } })
      cube(b, [0, 1, 0], 'south')
      b.pipe([1, 1, 1], 'basic_pressurized_tube')
      cube(centrifuge(b, [2, 1, 1], 7), [3, 1, 1], 'west')
    }, { once: true, flows: true })
  }
  // 量の足りない水素を 2 台で分ける
  add('split', ['MK-PIPE-SHARE'], (b) => {
    b.device([0, 1, 1], 'creative_chemical_tank', { ...gasSource, pumps: { 2: false } }).pipe([1, 1, 1], 'basic_pressurized_tube', { west: PULL }).pipe([2, 1, 1], 'basic_pressurized_tube')
    cube(centrifuge(b, [2, 1, 2], 7), [3, 1, 2], 'west')
    cube(centrifuge(b, [3, 1, 1], 7), [4, 1, 1], 'west')
  }, { once: true, flows: true })
  return [...rigs, ...sideRigs()]
}

/** 量の多い段。すぐにいっぱいになるので、早い tick で比べる（組 pipes-fast） */
export function pipeTierRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, drain: Vec3, f: (b: MkBuild) => void): void => {
    const b = new MkBuild()
    f(b)
    rigs.push({ id: `pipe-${id}`, rules: ['MK-PIPE-PULL', 'MK-PIPE-EJECT'], build: b, fixture: b.fx, drain })
  }
  const full = (tank: string, kind: 'gas' | 'fluid'): MkOptions => ({ ...(kind === 'gas' ? gasSource : { data: { activeState: nbt.byte(1) } }), tanks: [[kind, 0, kind === 'gas' ? H : 'minecraft:lava', tank === 'ultimate_chemical_tank' ? 8_000_000 : tank === 'elite_fluid_tank' ? 128_000 : kind === 'gas' ? MUCH : 2_147_483_647]] })
  for (const tier of ['elite', 'ultimate']) {
    add(`pull-tube-${tier}`, [2, 1, 1], (b) => b.device([0, 1, 1], 'creative_chemical_tank', { ...gasSource, pumps: { 2: false } }).pipe([1, 1, 1], `${tier}_pressurized_tube`, { west: PULL }).device([2, 1, 1], 'ultimate_chemical_tank', gasSink))
    add(`pull-pipe-${tier}`, [2, 1, 1], (b) => b.device([0, 1, 1], 'creative_fluid_tank', { tanks: [['fluid', 0, 'minecraft:lava', 2_147_483_647]] }).pipe([1, 1, 1], `${tier}_mechanical_pipe`, { west: PULL }).device([2, 1, 1], 'ultimate_fluid_tank'))
  }
  add('tank-ultimate', [1, 1, 1], (b) => b.device([0, 1, 1], 'ultimate_chemical_tank', full('ultimate_chemical_tank', 'gas')).device([1, 1, 1], 'ultimate_chemical_tank', gasSink))
  add('fluid-tank-elite', [1, 1, 1], (b) => b.device([1, 2, 1], 'elite_fluid_tank', full('elite_fluid_tank', 'fluid')).device([1, 1, 1], 'ultimate_fluid_tank'))
  return rigs
}

/** 試験台のレシピで受けるもの */
const FEED: Readonly<Record<string, Readonly<Partial<Record<Substance, readonly string[]>>>>> = {
  electrolytic_separator: { fluid: ['minecraft:lava'] },
  chemical_infuser: { gas: [H, 'mekanism:sodium'] },
  pigment_mixer: { pigment: ['mekanism:brown', 'mekanism:cyan'] },
  chemical_washer: { fluid: ['minecraft:lava'], slurry: ['mekanism:dirty_iron'] },
  rotary_condensentrator: { fluid: ['minecraft:lava'], gas: ['mekanism:antimatter'] },
  isotopic_centrifuge: { gas: [H] },
  solar_neutron_activator: { gas: [H] },
  chemical_dissolution_chamber: { gas: [H] },
  chemical_crystallizer: { gas: [H], infusion: ['mekanism:redstone'], pigment: ['mekanism:red'], slurry: ['mekanism:dirty_iron'] },
  painting_machine: { pigment: ['mekanism:red'] },
  pressurized_reaction_chamber: { fluid: ['minecraft:lava'], gas: [H] },
  antiprotonic_nucleosynthesizer: { gas: [H] },
}

/** 機械の 6 つの面の 1 つに、減らないタンクか空のタンクをつなぎ、入るか、出るかを見る */
function sideRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const middle: Vec3 = [2, 2, 2]
  const put = (d: Direction): Vec3 => middle.map((v, a) => v + directionVector(d)[a]!) as unknown as Vec3
  /** 管を 1 つはさんだ先 */
  const far = (d: Direction): Vec3 => middle.map((v, a) => v + directionVector(d)[a]! * 2) as unknown as Vec3
  const path = (kind: Substance, i: number): string => `${TANK_KEYS[kind][0]}[{Tank:${i}b}].stored.${TANK_KEYS[kind][2]}`
  for (const [id, m] of Object.entries(FLUX_MACHINES)) {
    for (const s of pipeSidesOf(id)) {
      const types = new Set([...Object.keys(s.roles).map(Number), 0])
      const configs: readonly (MkOptions & { readonly name: string })[] = [{ name: 'default' }, ...[...types].map((t) => ({ name: `type-${t}`, config: { [CONFIG_INDEX[s.kind]]: ALL(t) } }))]
      for (const d of DIRECTIONS) {
        // 太陽中性子活性化機の上には外枠がある
        if (id === 'solar_neutron_activator' && d === 'up') continue
        for (const { name, ...config } of configs) {
          if (name !== 'default' && d !== 'east') continue
          const side = SIDES.find((x) => directionOf(x, 'south') === d)!
          const type = config.config ? Object.values(config.config)[0]!.front! : s.initial(side)
          const top = side === 'top' && s.initial('top') === 0
          const role = top ? undefined : s.roles[type]
          const tube = s.kind === 'fluid' ? 'elite_mechanical_pipe' : 'elite_pressurized_tube'
          const back = id === 'rotary_condensentrator' && s.kind === 'gas'
          const feeds = FEED[id]?.[s.kind] ?? []
          const common: MkOptions = { facing: 'south', control: 1, ...config }
          const receives = Object.values(s.roles).some((r) => r.into)
          for (const [n, feed] of feeds.entries()) {
            if (!receives) continue
            const b = new MkBuild()
            b.device(middle, id, { ...common, pumps: { [CONFIG_INDEX[s.kind]]: false }, ...(m.twoWay ? { data: { mode: nbt.byte(back ? 0 : 1) } } : {}) })
            b.pipe(put(d), tube, { [oppositeDirection(d)]: 0, [d]: PULL })
            b.device(far(d), s.kind === 'fluid' ? 'creative_fluid_tank' : 'creative_chemical_tank', { config: { [CONFIG_INDEX[s.kind]]: ALL(4) }, tanks: [[s.kind, 0, feed, s.kind === 'fluid' ? 2_147_483_647 : MUCH]] })
            const inputs = m.inputs.concat(m.twoWay ? m.outputs : []).filter((t) => t.at[s.kind] !== undefined)
            rigs.push({
              id: `side-in-${id}-${s.kind}-${n}-${d}-${name}`,
              rules: ['MK-PIPE-SIDES'],
              build: b,
              fixture: b.fx,
              once: true,
              piped: true,
              // 混ぜる機械は、先の番号の入れ物から入る
              checks: inputs.map((t) => {
                const index = t.at[s.kind]!
                return { name: `${s.kind} ${index} に入った量`, terms: [{ k: 1, pos: middle, path: path(s.kind, index) }], to: 3, change: role?.into?.[0] === index ? t.capacity : 0 }
              }),
            })
          }
          const outputs = m.outputs.concat(m.twoWay ? m.inputs : []).filter((t) => t.at[s.kind] !== undefined)
          for (const t of outputs) {
            const index = t.at[s.kind]!
            const b = new MkBuild()
            const content: Record<Substance, string> = { fluid: 'minecraft:lava', gas: m.twoWay ? 'mekanism:antimatter' : H, infusion: 'mekanism:redstone', pigment: 'mekanism:red', slurry: 'mekanism:dirty_iron' }
            b.device(middle, id, { ...common, tanks: [[s.kind, index, content[s.kind], 1000]], ...(m.twoWay ? { data: { mode: nbt.byte(s.kind === 'gas' ? 1 : 0) } } : {}) })
            b.pipe(put(d), tube)
            b.device(far(d), s.kind === 'fluid' ? 'ultimate_fluid_tank' : 'ultimate_chemical_tank', { config: { [CONFIG_INDEX[s.kind]]: ALL(1) } })
            rigs.push({
              id: `side-out-${id}-${s.kind}-${index}-${d}-${name}`,
              rules: ['MK-PIPE-SIDES', 'MK-PIPE-EJECT'],
              build: b,
              fixture: b.fx,
              once: true,
              piped: true,
              checks: [{ name: '出た量', terms: [{ k: 1, pos: far(d), path: path(s.kind, 0) }], to: 3, // 受けることもできる面では、半分が材料の入れ物に戻る
                change: !role?.out?.includes(index) || !EJECTING.has(type) ? 0 : role.into && !m.twoWay ? 500 : 1000 }],
            })
          }
        }
      }
    }
  }
  return rigs
}
