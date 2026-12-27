// 試験台：ポンプが送る水の量で決まるボイラーの段階（#376）。画面なしのサーバーで比べる。
// 段階は、蒸気エンジン6台の効率（段階 ÷ 6）として、軸の回転数と容量に出る。熱は 8、大きさは 6 なので、段階は水の量で決まる。
// 規則は docs/create-stress.md の `ST-RUN-BOILER-WATER-FLOW`、docs/create-throughput.md の `TP-PUMP-*`。

import type { CalcContext } from '../../../../src/calc/calcPlugin'
import { runCreateStress } from '../../../../src/calc/create/createStressPlugin'
import type { Blueprint } from '../../../../src/domain/blueprint'
import { nbt, type RawNbt } from '../../../../src/domain/nbt'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { motor, rig, type TestRig, W } from '../rigHelpers'
import { burner } from './processing'

const HEIGHT = 6
/** 列の間。タンクは z・z+1 の2ブロック */
const SPACING = 7

type Side = 'north' | 'south' | 'east' | 'west' | 'up' | 'down'

const pipe = (...open: Side[]): Record<string, string> => ({
  ...Object.fromEntries((['north', 'south', 'east', 'west', 'up', 'down'] as const).map((d) => [d, String(open.includes(d))])),
  ...W,
})

/** 中身が満杯のタンク。potion は薬の液体の薬、fabricFluid は Fabric だけ違う液体の ID。Fabric（Variant・Amount）と NeoForge（Fluid）の両方の形で書き、どちらのサーバーでも読めるようにする */
export function tankData(id: string, fluid: string, potion?: string, fabricFluid = fluid): RawNbt {
  const content = {
    Variant: nbt.compound({ fluid: nbt.string(fabricFluid), ...(potion ? { tag: nbt.compound({ Potion: nbt.string(potion), Bottle: nbt.string('REGULAR') }) } : {}) }),
    Amount: nbt.long(648000n),
    Fluid: nbt.compound({
      id: nbt.string(fluid),
      amount: nbt.int(8000),
      ...(potion
        ? { components: nbt.compound({ 'minecraft:potion_contents': nbt.compound({ potion: nbt.string(potion) }), 'create:potion_fluid_bottle_type': nbt.string('regular') }) }
        : {}),
    }),
  }
  return nbt.compound({ id: nbt.string(id), Size: nbt.int(1), Height: nbt.int(1), TankContent: nbt.compound(content) })
}

export const creativeTank = (fx: BlueprintFixture, pos: Vec3, fluid = 'minecraft:water', potion?: string, fabricFluid = fluid): BlueprintFixture =>
  fx.place(pos, 'create:creative_fluid_tank', { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }, tankData('create:creative_fluid_tank', fluid, potion, fabricFluid))

/** 2×2×6 のタンク [6..7, 1..6, z..z+1]。真下に強く熱するバーナー4つ、東に蒸気エンジン6台と軸 */
function boiler(fx: BlueprintFixture, z: number): void {
  for (const x of [6, 7]) {
    for (const dz of [0, 1]) {
      burner(fx, [x, 0, z + dz], 'seething')
      for (let i = 0; i < HEIGHT; i++) {
        const corner = `window_${dz === 0 ? 'n' : 's'}${x === 6 ? 'w' : 'e'}`
        fx.place([x, 1 + i, z + dz], 'create:fluid_tank', { bottom: String(i === 0), top: String(i === HEIGHT - 1), shape: corner, light_level: '0' })
      }
    }
  }
  for (let i = 0; i < HEIGHT; i++) {
    fx.place([8, 1 + i, z], 'create:steam_engine', { face: 'wall', facing: 'east', ...W }).place([10, 1 + i, z], 'create:powered_shaft', { axis: 'z', ...W })
  }
}

/** 東へ押すポンプ (4,1,z) と、その南の小歯車とモーター */
function pump(fx: BlueprintFixture, z: number, rpm: number): void {
  fx.place([4, 1, z], 'create:mechanical_pump', { facing: 'east', ...W })
    .place([4, 1, z + 1], 'create:cogwheel', { axis: 'x', ...W })
    .place([3, 1, z + 1], 'create:creative_motor', { facing: 'east' }, motor(rpm))
}

interface Column {
  readonly label: string
  readonly rpm: number
  readonly fluid?: string
  /** 吸う側の管 (3,1,z) を T 字にして、北 (3,1,z-1) にも出どころを置く */
  readonly twoSources?: true
  /** 押す側の管 (5,1,z) を T 字にして、北 (5,1,z-1) に置く行き先 */
  readonly branch?: (fx: BlueprintFixture, pos: Vec3) => void
}

const COLUMNS: readonly Column[] = [
  { label: '128 RPM（64 mB）', rpm: 128 },
  { label: '64 RPM（32 mB）', rpm: 64 },
  { label: '16 RPM（8 mB）では足りない', rpm: 16 },
  { label: '吸う側が2つに分かれると、圧力も分かれる', rpm: 64, twoSources: true },
  { label: '押す側をクリエイティブの流体タンクと分ける', rpm: 128, branch: (fx, pos) => void creativeTank(fx, pos) },
  {
    label: '押す側を、満杯になる流体タンクと分ける',
    rpm: 128,
    branch: (fx, pos) => void fx.place(pos, 'create:fluid_tank', { bottom: 'true', top: 'true', shape: 'window', light_level: '0' }, tankData('create:fluid_tank', 'minecraft:water')),
  },
  { label: '押す側を、下に何もないスパウトと分ける（満杯になると受け取らない）', rpm: 128, branch: (fx, pos) => void fx.place(pos, 'create:spout', {}) },
  { label: '押す側を、上に機械のないベイスンと分ける（満杯になると受け取らない）', rpm: 128, branch: (fx, pos) => void fx.place(pos, 'create:basin', { facing: 'down' }) },
  { label: '溶岩は受け取らない', rpm: 128, fluid: 'minecraft:lava' },
]

const zOf = (i: number): number => 1 + i * SPACING

function build(): BlueprintFixture {
  const fx = rig().size([11, 8, 1 + COLUMNS.length * SPACING])
  COLUMNS.forEach((c, i) => {
    const z = zOf(i)
    boiler(fx, z)
    pump(fx, z, c.rpm)
    creativeTank(fx, [2, 1, z], c.fluid).place([3, 1, z], 'create:fluid_pipe', pipe('east', 'west', ...(c.twoSources ? (['north'] as const) : [])))
    if (c.twoSources) creativeTank(fx, [3, 1, z - 1])
    fx.place([5, 1, z], 'create:fluid_pipe', pipe('east', 'west', ...(c.branch ? (['north'] as const) : [])))
    c.branch?.(fx, [5, 1, z - 1])
  })
  return fx
}

export const BOILER_FLOW_RIGS: readonly TestRig[] = [
  {
    id: 'power-6-boiler-flow',
    issue: 376,
    title: 'ボイラー：ポンプが送る水の量で段階が決まる。管の分かれ方と、行き先の分け合い',
    rules: ['ST-RUN-BOILER-WATER-FLOW', 'TP-PUMP-FLOW', 'TP-PUMP-PRESSURE', 'TP-PUMP-SHARE', 'TP-PUMP-DEMAND', 'TP-PUMP-BOILER-SINK'],
    build,
    calc: (bp: Blueprint, ctx: CalcContext) => runCreateStress(bp, { ...ctx, mode: 'running' }),
    steps: ['蒸気エンジンの東の軸が回るかを見る。ゴーグルでボイラーの水の段階と、軸の回転数・容量を読む'],
    watch: COLUMNS.map(({ label }, i) => ({ pos: [10, 1, zOf(i)] as Vec3, label })),
    check: () => [],
  },
]
