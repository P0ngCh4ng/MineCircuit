// 誘導マトリクスとダイナミックタンクの試験台（docs/mekanism.md「組み立てる形」）。
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { MkBuild, PULL, type MkOptions } from './mkBuild'
import { ready, rig, sink, source, type MkRig } from './mkRigs'

const TIERS = ['basic', 'advanced', 'elite', 'ultimate'] as const
export type Blocks = Readonly<Record<string, string | readonly [id: string, o: MkOptions]>>
interface Box {
  readonly size?: Vec3
  /** 箱の一番小さい角からの位置（x,y,z）→ 壁のブロックの代わりに置くもの。空の文字は、何も置かない */
  readonly with?: Blocks
  readonly faces?: string
}

/** 壁だけの箱。中は with で置く */
export function box(b: MkBuild, at: Vec3, frame: string, { size = [4, 3, 3], with: blocks = {}, faces = frame }: Box = {}): MkBuild {
  for (let x = 0; x < size[0]; x++) {
    for (let y = 0; y < size[1]; y++) {
      for (let z = 0; z < size[2]; z++) {
        const edges = [x, y, z].filter((v, a) => v === 0 || v === size[a]! - 1).length
        const own = blocks[`${x},${y},${z}`]
        const put = own ?? (edges === 0 ? '' : edges === 1 ? faces : frame)
        if (put === '') continue
        const [id, o] = typeof put === 'string' ? [put, {}] : put
        const pos = addVec3(at, [x, y, z])
        if (id.includes(':')) b.block(pos, id)
        else b.device(pos, id, o)
      }
    }
  }
  return b
}

const OUT: MkOptions = { props: { active: 'true' }, data: { activeState: { type: 'byte', value: 1 } } }
const IN_PORT: Blocks = { '0,1,1': 'induction_port' }
const inside = (cell = 'basic', provider = 'basic', energy = 0): Blocks => ({ '1,1,1': [`${cell}_induction_cell`, { energy }], '2,1,1': `${provider}_induction_provider` })

export function shapeRigs(): MkRig[] {
  const rigs: MkRig[] = []
  const add = (id: string, rules: readonly string[], f: (b: MkBuild) => void, more: Partial<MkRig> = { shapes: true }): void => void rigs.push(rig(`shape-${id}`, rules, f, more))
  const AT: Vec3 = [1, 0, 0]
  /** 左のキューブから、左の口へ入れる */
  const charge = (id: string, rules: readonly string[], o: Box, f: (b: MkBuild) => void = () => {}): void =>
    add(id, rules, (b) => {
      box(source(b, [0, 1, 1], 'east'), AT, 'induction_casing', { ...o, with: { ...inside('basic', 'advanced'), ...IN_PORT, ...o.with } })
      f(b)
    })

  for (const tier of TIERS) {
    charge(`cell-${tier}`, ['MK-MATRIX'], { with: inside(tier, 'advanced') })
    charge(`provider-${tier}`, ['MK-MATRIX'], { with: inside('basic', tier) })
  }
  const nearly = { basic: 8e9, advanced: 64e9, elite: 512e9, ultimate: 4e12 }
  for (const tier of ['basic', 'elite', 'ultimate'] as const) charge(`full-${tier}`, ['MK-MATRIX'], { with: inside(tier, 'advanced', nearly[tier] - 1000) })
  charge('cells-two', ['MK-MATRIX'], { size: [5, 3, 3], with: { ...inside(), '3,1,1': 'basic_induction_cell' } })
  charge('providers-two', ['MK-MATRIX'], { size: [5, 3, 3], with: { ...inside(), '3,1,1': 'basic_induction_provider' } })
  charge('no-cell', ['MK-MATRIX'], { with: { '1,1,1': '' } }, (b) => void b.device([6, 0, 0], 'basic_induction_cell'))
  charge('no-provider', ['MK-MATRIX'], { with: { '2,1,1': '' } })
  charge('port-out', ['MK-MATRIX'], { with: { '0,1,1': ['induction_port', OUT] } })
  charge('two-in', ['MK-MATRIX'], { with: { ...inside(), '1,1,2': 'induction_port' } }, (b) => void source(b, [2, 1, 3], 'north'))

  // 大きさと形（MK-SHAPE）
  const SHAPE = ['MK-SHAPE']
  charge('glass', SHAPE, { faces: 'structural_glass' })
  charge('long-18', SHAPE, { size: [18, 3, 3] })
  charge('long-19', SHAPE, { size: [19, 3, 3] })
  charge('tall', SHAPE, { size: [4, 5, 4] })
  charge('hole-face', SHAPE, { with: { '1,2,1': '' } })
  charge('hole-edge', SHAPE, { with: { '1,2,2': '' } })
  charge('hole-corner', SHAPE, { with: { '3,2,2': '' } })
  charge('edge-glass', SHAPE, { with: { '1,2,2': 'structural_glass' } })
  charge('edge-port', SHAPE, { with: { '1,2,2': 'induction_port' } })
  charge('corner-glass', SHAPE, { with: { '3,2,2': 'structural_glass' } })
  charge('inner-stone', SHAPE, { size: [5, 3, 3], with: { '3,1,1': 'minecraft:stone' } })
  charge('inner-casing', SHAPE, { size: [5, 3, 3], with: { '3,1,1': 'induction_casing' } })
  charge('inner-glass', SHAPE, { size: [5, 3, 3], with: { '3,1,1': 'structural_glass' } })
  charge('wall-stone', SHAPE, { with: { '1,2,1': 'minecraft:stone' } })
  charge('wall-other', SHAPE, { with: { '1,2,1': 'dynamic_tank' } })
  charge('out-casing', SHAPE, {}, (b) => void b.device([5, 1, 1], 'induction_casing'))
  charge('out-port', SHAPE, {}, (b) => void b.device([5, 1, 1], 'induction_port'))
  charge('out-glass', SHAPE, {}, (b) => void b.device([5, 1, 1], 'structural_glass'))
  charge('out-stone', SHAPE, {}, (b) => void b.block([5, 1, 1], 'minecraft:stone'))
  charge('out-tank', SHAPE, {}, (b) => void b.device([5, 1, 1], 'dynamic_tank'))
  charge('beside', SHAPE, {}, (b) => void box(b, [5, 0, 0], 'induction_casing'))
  charge('apart', SHAPE, {}, (b) => void box(b, [6, 0, 0], 'induction_casing'))
  charge('bridge', SHAPE, {}, (b) => void box(b.device([5, 1, 1], 'structural_glass'), [6, 0, 0], 'induction_casing'))
  charge('beside-tank', SHAPE, {}, (b) => void box(b, [5, 0, 0], 'dynamic_tank'))

  // 口から出す
  const give = (id: string, to: Vec3, f: (b: MkBuild) => void, o: Box = {}): void =>
    add(id, ['MK-MATRIX'], (b) => f(sink(box(b, AT, 'induction_casing', { ...o, with: { ...inside('basic', 'basic', 4e9), '3,1,1': ['induction_port', OUT], ...o.with } }), to)), { sink: to })
  give('give', [5, 1, 1], () => {})
  give('give-off', [5, 1, 1], () => {}, { with: { '3,1,1': 'induction_port' } })
  give('give-cable', [6, 1, 1], (b) => void b.cable([5, 1, 1], 'ultimate'))
  give('give-pull', [6, 1, 1], (b) => void b.cable([5, 1, 1], 'ultimate', { west: PULL }))
  give('give-pull-basic', [6, 1, 1], (b) => void b.cable([5, 1, 1], 'basic', { west: PULL }))
  give('give-providers', [6, 1, 1], () => {}, { size: [5, 3, 3], with: { '3,1,1': 'basic_induction_provider', '4,1,1': ['induction_port', OUT] } })
  give('give-two', [6, 1, 1], (b) => void b.cable([5, 1, 1], 'ultimate').cable([5, 2, 1], 'ultimate').cable([5, 3, 1], 'ultimate').cable([4, 3, 1], 'ultimate').cable([3, 3, 1], 'ultimate'), { with: { '2,2,1': ['induction_port', OUT] } })
  give('give-broken', [5, 1, 1], () => {}, { with: { '0,0,0': '' } })
  give('give-through', [5, 1, 1], (b) => void source(b, [0, 1, 1], 'east'), { with: { ...inside('basic', 'basic'), ...IN_PORT } })
  for (const on of [true, false]) {
    add(`machine-${on}`, ['MK-MATRIX'], (b) => box(b, AT, 'induction_casing', { with: { ...inside('basic', 'basic', 1e9), '3,1,1': ['induction_port', on ? OUT : {}] } }).device([5, 1, 1], 'enrichment_chamber', { ...ready('enrichment_chamber'), energy: 20_000 }), { full: true })
  }

  // ダイナミックタンク（MK-DYNAMIC）
  const tank = (id: string, rules: readonly string[], o: Box = {}, kind: 'fluid' | 'gas' = 'fluid'): void =>
    add(`tank-${id}`, rules, (b) => {
      box(b, [0, 0, 0], 'dynamic_tank', { size: [3, 3, 3], ...o, with: { '1,2,1': 'dynamic_valve', ...o.with } })
      if (kind === 'fluid') b.device([1, 3, 1], 'basic_fluid_tank', { fluid: ['minecraft:water', 30_000], props: { active: 'true' }, data: { activeState: { type: 'byte', value: 1 } } })
      else b.device([1, 3, 1], 'basic_chemical_tank', { gas: ['mekanism:hydrogen', 60_000], config: { 2: { bottom: 4, front: 1 } } })
    })
  tank('fluid', ['MK-DYNAMIC'])
  tank('gas', ['MK-DYNAMIC'], {}, 'gas')
  tank('glass', ['MK-DYNAMIC', 'MK-SHAPE'], { faces: 'structural_glass' })
  tank('big', ['MK-DYNAMIC'], { size: [3, 3, 4] })
  tank('no-valve', ['MK-DYNAMIC'], { with: { '1,2,1': 'dynamic_tank' } })
  tank('hole', ['MK-DYNAMIC', 'MK-SHAPE'], { with: { '0,0,0': '' } })
  tank('inner', ['MK-DYNAMIC', 'MK-SHAPE'], { with: { '1,1,1': 'basic_induction_cell' } })
  return rigs
}
