// 「動かしたとき」の動力源（#243。docs/create-stress.md「動かしたとき」）
import { describe, expect, it } from 'vitest'
import { blueprintFixture, entityNbt, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import type { Blueprint } from '../../domain/blueprint'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcMode, CalcModpack } from '../calcPlugin'
import { createTags } from './createBlockTags'
import { readCreateServerConfig, type CreateServerConfig } from './createConfig'
import { countSails, engineAttachedDirection, glueBoxes, windmillStructure } from './createRunning'
import { runCreateStress } from './createStressPlugin'
import { CreateValueResolver } from './createValueResolver'
import { KineticGraph } from './kineticGraph'

function evaluate(bp: Blueprint, mode: CalcMode = 'running', config: CreateServerConfig | null = null) {
  const log = new AssumptionLog()
  const values = new CreateValueResolver(config)
  const graph = KineticGraph.build(bp, [], values, log, mode)
  const ev = graph.evaluate({ maxRotationSpeed: 256, disableStress: false })
  const index = (pos: Vec3): number => {
    const i = graph.nodes.findIndex((n) => n.pos.join() === pos.join())
    if (i < 0) throw new Error(`${pos.join()} にノードがありません`)
    return i
  }
  return {
    ev,
    log,
    speed: (pos: Vec3) => ev.nodes[index(pos)]!.speed,
    capacity: (pos: Vec3) => ev.networks[ev.nodes[index(pos)]!.network]!.capacity,
    notes: () => log.list().map((a) => a.message),
    issues: () => ev.issues.map((i) => i.message),
  }
}

interface BoilerOptions {
  /** 組の一番小さい角 */
  at?: Vec3
  width?: number
  height?: number
  /** 真下に置くブロック（幅 × 幅の全部）。null なら置かない */
  heater?: { id: string; props?: Record<string, string> } | null
  /** 主に Size・Height を書くか。高さの初期値は 4（大きさ 4 → 段階の上限 1） */
  controllerNbt?: boolean
  /** 一番上の段の北に、水を入れる管を付けるか（ST-RUN-BOILER-WATER）。初期値は付ける */
  pipe?: boolean
}

/** faces の面だけつながった管のプロパティ */
function pipeProps(...faces: string[]): Record<string, string> {
  const props: Record<string, string> = { waterlogged: 'false' }
  for (const d of ['north', 'south', 'east', 'west', 'up', 'down']) props[d] = String(faces.includes(d))
  return props
}

/** 管の先が設計図の外へ続く（外から水が来るとみなす）ときの仮定 */
const WATER_ASSUMED = 'ボイラーの管の先をたどれない（設計図の外・ほかの Mod のブロック）ので、水が足りるだけ入るとみなした'
/** 管がポンプを通って水に届くが、ポンプの回転数がまだ分からないときの仮定（ST-RUN-BOILER-WATER-FLOW） */
const WATER_PUMPED = 'ポンプの回転数が分からないので、ボイラーの水は足りているとみなした'

/** タンクの組と真下の熱源を置く */
function boiler(f: BlueprintFixture, o: BoilerOptions = {}): BlueprintFixture {
  const [x0, y0, z0] = o.at ?? [1, 1, 1]
  const width = o.width ?? 1
  const height = o.height ?? 4
  for (let dy = 0; dy < height; dy++) {
    for (let dx = 0; dx < width; dx++) {
      for (let dz = 0; dz < width; dz++) {
        const props = { bottom: String(dy === 0), top: String(dy === height - 1), shape: 'plain' }
        const isController = dx === 0 && dy === 0 && dz === 0 && o.controllerNbt !== false
        const be = isController ? nbt.compound({ Size: nbt.int(width), Height: nbt.int(height) }) : undefined
        f.place([x0 + dx, y0 + dy, z0 + dz], 'create:fluid_tank', props, be)
      }
    }
  }
  // 管は北へ延び、設計図の北の端の外へ続く（外から水が来るとみなす）
  if (o.pipe !== false) for (let z = z0 - 1; z >= 0; z--) f.place([x0, y0 + height - 1, z], 'create:fluid_pipe', pipeProps('north', 'south'))
  const heater = o.heater === undefined ? { id: 'create:blaze_burner', props: { blaze: 'kindled', facing: 'south' } } : o.heater
  if (heater) {
    for (let dx = 0; dx < width; dx++) {
      for (let dz = 0; dz < width; dz++) f.place([x0 + dx, y0 - 1, z0 + dz], heater.id, heater.props ?? {})
    }
  }
  return f
}

/** 壁に付けた蒸気エンジンと、その先の軸。tank の隣に、向き facing で付ける */
function engine(f: BlueprintFixture, tank: Vec3, facing: 'east' | 'west' | 'south' | 'north', shaftAxis: string, be?: RawNbt): Vec3 {
  const v: Record<string, Vec3> = { east: [1, 0, 0], west: [-1, 0, 0], south: [0, 0, 1], north: [0, 0, -1] }
  const d = v[facing]!
  const at: Vec3 = [tank[0] + d[0], tank[1] + d[1], tank[2] + d[2]]
  const shaft: Vec3 = [at[0] + 2 * d[0], at[1] + 2 * d[1], at[2] + 2 * d[2]]
  f.place(at, 'create:steam_engine', { face: 'wall', facing, waterlogged: 'false' }, be)
  f.place(shaft, 'create:powered_shaft', { axis: shaftAxis, waterlogged: 'false' })
  return shaft
}

describe('動かしたとき：見方', () => {
  it('[ST-RUN-MODE] 保存された状態では止まっているボイラーが、動かしたときは回る。ほかの動力源は同じ', () => {
    const f = blueprintFixture({ size: [8, 6, 3] })
    boiler(f)
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    f.place([6, 1, 1], 'create:creative_motor', { facing: 'up' })
    const bp = f.toBlueprint()
    expect(evaluate(bp, 'saved').speed(shaft)).toBe(0)
    expect(evaluate(bp, 'running').speed(shaft)).toBe(64)
    expect(evaluate(bp, 'saved').speed([6, 1, 1])).toBe(16)
    expect(evaluate(bp, 'running').speed([6, 1, 1])).toBe(16)
  })

  it('[ST-RUN-MODE] プラグインは見方を受け取る。省略は保存された状態', async () => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f)
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    const bp = f.toBlueprint()
    const rpm = (r: Awaited<ReturnType<typeof runCreateStress>>) => r.rotations?.find((x) => x.pos.join() === shaft.join())?.rpm
    expect(rpm(await runCreateStress(bp, { pack: null, ports: [] }))).toBe(0)
    expect(rpm(await runCreateStress(bp, { pack: null, ports: [], mode: 'running' }))).toBe(64)
  })
})

describe('動かしたとき：ボイラー', () => {
  it('[ST-RUN-BOILER-TANK][ST-RUN-BOILER-LEVEL][ST-RUN-BOILER-EFFICIENCY][ST-RUN-BOILER-WATER] 大きさ = 幅 × 幅 × 高さ。段階は大きさ ÷ 4 で抑えられる', () => {
    // 2×2×2（大きさ 8 → 上限 2）、強い熱 2 × 4 = 8 → 段階 2。エンジン 3 台 → 効率 2/3 → k = 3 → 48 RPM
    const f = blueprintFixture({ size: [8, 4, 8] })
    boiler(f, { width: 2, height: 2, heater: { id: 'create:blaze_burner', props: { blaze: 'seething', facing: 'south' } } })
    const a = engine(f, [2, 1, 1], 'east', 'y')
    const b = engine(f, [2, 2, 2], 'east', 'y')
    const c = engine(f, [1, 1, 2], 'south', 'x')
    const r = evaluate(f.toBlueprint())
    for (const p of [a, b]) expect(Math.abs(r.speed(p))).toBe(48)
    expect(Math.abs(r.speed(c))).toBe(48)
    // 容量 = 効率 × 1024 × 16
    expect(r.capacity(a)).toBeCloseTo((2 / 3) * 1024 * 16)
    expect(r.notes()).toContain(WATER_ASSUMED)
  })

  it('[ST-RUN-BOILER-TANK] 主の生データがなければ、縦の1列を幅 1 とみなす', () => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    // 1×1×4（大きさ 4 → 上限 1）
    boiler(f, { height: 4, controllerNbt: false })
    const shaft = engine(f, [1, 2, 1], 'east', 'y')
    const r = evaluate(f.toBlueprint())
    expect(r.speed(shaft)).toBe(64)
    expect(r.notes()).toContain('タンクの組の生データ（Size・Height）がないので、ゲームが置いたときに作る組（幅 1）とみなした')
  })

  it('[ST-RUN-BOILER-TANK] 主の生データのない 2×2 のタンクは、ゲームと同じく1つの組（幅 2）にする', () => {
    // 2×2×2（大きさ 8 → 上限 2）、強い熱 2 × 4 → 段階 2。エンジン 2 台 → 効率 1 → 64 RPM
    const f = blueprintFixture({ size: [8, 4, 8] })
    boiler(f, { width: 2, height: 2, controllerNbt: false, heater: { id: 'create:blaze_burner', props: { blaze: 'seething', facing: 'south' } } })
    const a = engine(f, [2, 1, 1], 'east', 'y')
    const b = engine(f, [2, 2, 2], 'east', 'y')
    const r = evaluate(f.toBlueprint())
    expect(Math.abs(r.speed(a))).toBe(64)
    expect(Math.abs(r.speed(b))).toBe(64)
    expect(r.notes()).toContain('タンクの組の生データ（Size・Height）がないので、ゲームが置いたときに作る組（幅 2）とみなした')
  })

  it('[ST-RUN-BOILER-TANK] 生データのないタンクは、幅ごとの段の数で一番多く入る幅を選ぶ。違うタンクとは組まない', () => {
    // 2×2 の1段（4 個）と、その角の上に続く 1×1 の5段（角を含め 6 個）→ 幅 1 の 6 個の組と、残り 3 個の組
    const f = blueprintFixture({ size: [5, 9, 5] })
    for (const p of [[1, 1, 1], [2, 1, 1], [1, 1, 2], [2, 1, 2]] as const) f.place(p, 'create:fluid_tank', { bottom: 'true', top: 'false', shape: 'plain' })
    for (let y = 2; y <= 6; y++) f.place([1, y, 1], 'create:fluid_tank', { bottom: 'false', top: String(y === 6), shape: 'plain' })
    // 違うブロック（クリエイティブのタンク）は組に入らない
    f.place([1, 7, 1], 'create:creative_fluid_tank', { bottom: 'true', top: 'true', shape: 'plain' })
    f.place([1, 0, 1], 'create:blaze_burner', { blaze: 'seething', facing: 'south' })
    const shaft = engine(f, [1, 3, 1], 'east', 'y')
    f.place([1, 6, 0], 'create:fluid_pipe', pipeProps('north', 'south'))
    const r = evaluate(f.toBlueprint())
    // 大きさ 6 → 上限 1、熱 2 → 段階 1 → 効率 1
    expect(r.speed(shaft)).toBe(64)
    expect(r.notes()).toContain('タンクの組の生データ（Size・Height）がないので、ゲームが置いたときに作る組（幅 1）とみなした')
  })

  it('[ST-RUN-BOILER-TANK] 組の一部が設計図の外なら、中の分だけを数え、仮定に載せる', () => {
    // 主は Size 2・Height 3 と書いてあるが、設計図の高さは 2 段分しかない → 中のタンク 4 個（上限 1）
    const f = blueprintFixture({ size: [6, 3, 3] })
    f.place([1, 1, 1], 'create:fluid_tank', { bottom: 'true', top: 'false', shape: 'plain' }, nbt.compound({ Size: nbt.int(2), Height: nbt.int(3) }))
    for (const p of [[2, 1, 1], [1, 2, 1], [2, 2, 1]] as const) f.place(p, 'create:fluid_tank', { bottom: 'false', top: 'false', shape: 'plain' })
    f.place([1, 0, 1], 'create:blaze_burner', { blaze: 'seething', facing: 'south' })
    f.place([1, 1, 0], 'create:fluid_pipe', pipeProps('north', 'south'))
    const shaft = engine(f, [2, 1, 1], 'east', 'y')
    const r = evaluate(f.toBlueprint())
    expect(r.speed(shaft)).toBe(64)
    expect(r.notes()).toContain('タンクの組の一部が設計図の外にあるので、中にある分だけをボイラーの大きさに数えた')
  })

  it('[AD-CA-BURNER] 燃料を生データに持つアドオンのバーナーも、ボイラーを熱する。燃料を持たないブロックは熱しない', () => {
    const rpm = (be?: RawNbt) => {
      const f = blueprintFixture({ size: [6, 6, 4] })
      boiler(f, { heater: null }).place([1, 0, 1], 'createaddition:liquid_blaze_burner', { blaze: 'kindled', facing: 'south' }, be)
      const shaft = engine(f, [1, 1, 1], 'east', 'y')
      return evaluate(f.toBlueprint()).speed(shaft)
    }
    expect(rpm(nbt.compound({ fuelLevel: nbt.int(1), burnTimeRemaining: nbt.int(100) }))).toBe(64)
    expect(rpm()).toBe(0)
  })

  it('[ST-RUN-BOILER-HEAT] 熱の量。燃料のないバーナーは燃料ありとみなす。弱い熱は強い熱がないときだけ', () => {
    const run = (heater: BoilerOptions['heater'], width = 1) => {
      const f = blueprintFixture({ size: [6, 6, 4] })
      boiler(f, { width, height: 4, heater })
      const shaft = engine(f, [width, 1, 1], 'east', 'y')
      return { r: evaluate(f.toBlueprint()), shaft }
    }
    const burner = (blaze: string) => ({ id: 'create:blaze_burner', props: { blaze, facing: 'south' } })
    // 1 台のエンジンは段階 1 以上で効率 1
    for (const blaze of ['seething', 'kindled', 'fading', 'smouldering']) {
      const { r, shaft } = run(burner(blaze))
      expect(r.speed(shaft)).toBe(64)
      if (blaze === 'smouldering') expect(r.notes()).toContain('燃料のないブレイズバーナーは、燃料を入れたとみなした')
    }
    // 熱がない
    for (const heater of [burner('none'), null, { id: 'minecraft:stone' }, { id: 'minecraft:campfire', props: { lit: 'false' } }]) {
      const { r, shaft } = run(heater)
      expect(r.speed(shaft)).toBe(0)
    }
    // 弱い熱（効率 1/8 → k = 1 → 16 RPM、容量 2048）
    for (const heater of [
      { id: 'minecraft:magma_block' },
      { id: 'minecraft:lava' },
      { id: 'minecraft:fire' },
      { id: 'minecraft:soul_fire' },
      { id: 'minecraft:campfire', props: { lit: 'true' } },
      { id: 'minecraft:soul_campfire', props: { lit: 'true' } },
    ]) {
      const { r, shaft } = run(heater)
      expect(r.speed(shaft)).toBe(16)
      expect(r.capacity(shaft)).toBeCloseTo(2048)
    }
  })

  it('[ST-RUN-BOILER-HEAT][ST-RUN-BOILER-EFFICIENCY] 弱い熱と強い熱が混ざれば、強い熱だけを数える', () => {
    const f = blueprintFixture({ size: [6, 4, 4] })
    // 2×2×2（上限 2）。真下は燃えるバーナー 1 つとマグマ 3 つ → 強い熱 1 → 段階 1、エンジン 2 台 → 効率 1/2 → k = 3
    boiler(f, { width: 2, height: 2, heater: { id: 'minecraft:magma_block' } })
    f.place([1, 0, 1], 'create:blaze_burner', { blaze: 'kindled', facing: 'south' })
    const a = engine(f, [2, 1, 1], 'east', 'y')
    const b = engine(f, [2, 2, 2], 'east', 'y')
    const r = evaluate(f.toBlueprint())
    expect(Math.abs(r.speed(a))).toBe(48)
    expect(Math.abs(r.speed(b))).toBe(48)
    expect(r.capacity(a)).toBeCloseTo(0.5 * 1024 * 16)
  })

  it('[ST-RUN-BOILER-EFFICIENCY] 弱い熱でも、ボイラーが小さすぎて段階の上限が 0 なら止まる', () => {
    const f = blueprintFixture({ size: [5, 3, 3] })
    // 1×1×1（大きさ 1 → 上限 0）
    boiler(f, { height: 1, heater: { id: 'minecraft:magma_block' } })
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    expect(evaluate(f.toBlueprint()).speed(shaft)).toBe(0)
  })

  it('[ST-RUN-BOILER-ENGINES] 付いている向きがタンクからの向きと違うエンジンは数えない', () => {
    expect(engineAttachedDirection(state('create:steam_engine', { face: 'floor', facing: 'east' }))).toBe('up')
    expect(engineAttachedDirection(state('create:steam_engine', { face: 'ceiling', facing: 'east' }))).toBe('down')
    expect(engineAttachedDirection(state('create:steam_engine', { face: 'wall', facing: 'west' }))).toBe('west')
    expect(engineAttachedDirection(state('create:steam_engine', { face: 'wall' }))).toBeNull()
    const f = blueprintFixture({ size: [6, 6, 3] })
    boiler(f, { height: 4 })
    // タンクの東に、西を向いて付いたエンジン（タンクに付いていない）
    f.place([2, 1, 1], 'create:steam_engine', { face: 'wall', facing: 'west', waterlogged: 'false' })
    f.place([0, 1, 1], 'create:powered_shaft', { axis: 'x', waterlogged: 'false' })
    const r = evaluate(f.toBlueprint())
    expect(r.speed([0, 1, 1])).toBe(0)
    expect(r.notes()).not.toContain(WATER_ASSUMED)
  })

  it('[ST-RUN-BOILER-ENGINES] 床と天井のエンジンも数える', () => {
    // 2×2×2（上限 2）。真下は燃えるバーナー 3 つと、天井に付けたエンジン 1 台 → 段階 2、エンジン 2 台 → 効率 1
    const f = blueprintFixture({ size: [4, 9, 4] })
    boiler(f, { at: [1, 3, 1], width: 2, height: 2 })
    f.place([2, 2, 2], 'create:steam_engine', { face: 'ceiling', facing: 'east', waterlogged: 'false' })
    f.place([2, 0, 2], 'create:powered_shaft', { axis: 'x', waterlogged: 'false' })
    f.place([1, 5, 1], 'create:steam_engine', { face: 'floor', facing: 'east', waterlogged: 'false' })
    f.place([1, 7, 1], 'create:powered_shaft', { axis: 'x', waterlogged: 'false' })
    const r = evaluate(f.toBlueprint())
    expect(r.speed([2, 0, 2])).toBe(64)
    expect(r.speed([1, 7, 1])).toBe(64)
  })
})

describe('動かしたとき：ボイラーの水と燃料（#279）', () => {
  /** 管のないボイラーに、[1,4,0] に block を置いてエンジンを付ける */
  const withInlet = (block: { id: string; props?: Record<string, string> } | null) => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f, { pipe: false })
    if (block) f.place([1, 4, 0], block.id, block.props ?? {})
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    return { r: evaluate(f.toBlueprint()), shaft }
  }

  it('[ST-RUN-BOILER-WATER] 水を入れる管がなければ、エンジンは回らず、問題に出す', () => {
    const { r, shaft } = withInlet(null)
    expect(r.speed(shaft)).toBe(0)
    expect(r.issues()).toContain('ボイラーに水を入れる管がありません。タンクに管かポンプをつなぎ、水を入れ続けてください')
    // 弱い熱でも、水がなければ止まる
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f, { pipe: false, heater: { id: 'minecraft:magma_block' } })
    const shaft2 = engine(f, [1, 1, 1], 'east', 'y')
    expect(evaluate(f.toBlueprint()).speed(shaft2)).toBe(0)
  })

  it('[ST-RUN-BOILER-WATER] タンクに向いた Create の管・バルブ・ポンプは口になり、先が設計図の外なら水が来るとみなす。向きの違うものはならない', () => {
    const pipe = (...faces: string[]) => ({ id: 'create:fluid_pipe', props: pipeProps(...faces) })
    const inlets = [
      pipe('north', 'south'),
      { id: 'create:encased_fluid_pipe', props: pipeProps('north', 'south') },
      { id: 'create:glass_fluid_pipe', props: { axis: 'z' } },
      // facing が x なら、管の軸は y・z の 2 つ目（axis_along_first=true）が z
      { id: 'create:fluid_valve', props: { facing: 'east', axis_along_first: 'true', enabled: 'true' } },
      { id: 'create:mechanical_pump', props: { facing: 'south' } },
      // スマートな液体の管は、壁に付けると縦（y）、床・天井なら facing の軸（TP-SMART-FLUID-PIPE）
      { id: 'create:smart_fluid_pipe', props: { face: 'floor', facing: 'south', powered: 'false' } },
    ]
    for (const block of inlets) {
      const { r, shaft } = withInlet(block)
      expect(r.speed(shaft)).toBe(64)
      expect(r.notes()).toContain(WATER_ASSUMED)
    }
    const notInlets = [
      pipe('east'),
      { id: 'create:glass_fluid_pipe', props: { axis: 'x' } },
      { id: 'create:fluid_valve', props: { facing: 'east', axis_along_first: 'false', enabled: 'true' } },
      { id: 'create:fluid_valve', props: {} },
      { id: 'create:mechanical_pump', props: { facing: 'up' } },
      { id: 'create:mechanical_pump', props: {} },
      // 壁に付けたスマートな液体の管は縦（y）なので、北のタンクにつながらない
      { id: 'create:smart_fluid_pipe', props: { face: 'wall', facing: 'south', powered: 'false' } },
      { id: 'create:andesite_casing' },
      { id: 'minecraft:stone' },
    ]
    for (const block of notInlets) {
      const { r, shaft } = withInlet(block)
      expect(r.speed(shaft)).toBe(0)
      expect(r.issues()).toContain('ボイラーに水を入れる管がありません。タンクに管かポンプをつなぎ、水を入れ続けてください')
    }
  })

  it('[ST-RUN-BOILER-WATER] ほかの Mod のブロックが隣にあれば、水が入るとみなして仮定に載せる', () => {
    const { r, shaft } = withInlet({ id: 'othermod:pipe' })
    expect(r.speed(shaft)).toBe(64)
    expect(r.notes()).toContain(WATER_ASSUMED)
  })

  describe('[ST-RUN-BOILER-WATER] 管をたどって水に届くか', () => {
    /** ボイラー（1,1..4,2）の北（z=1）から北へ延びる管の先に、blocks を置く。管は z=1 に1本 */
    const run = (blocks: [Vec3, string, Record<string, string>][]) => {
      const f = blueprintFixture({ size: [5, 6, 5] })
      boiler(f, { at: [1, 1, 2], pipe: false })
      for (const [p, id, props] of blocks) f.place(p, id, props)
      const shaft = engine(f, [1, 1, 2], 'east', 'y')
      return { r: evaluate(f.toBlueprint()), shaft }
    }
    const pipe = pipeProps('north', 'south')

    it('ポンプを通って水源に届けば、水は足りるとみなす', () => {
      const { r, shaft } = run([
        [[1, 4, 1], 'create:mechanical_pump', { facing: 'south' }],
        [[1, 4, 0], 'minecraft:water', { level: '0' }],
      ])
      expect(r.speed(shaft)).toBe(64)
      expect(r.notes()).toContain(WATER_PUMPED)
    })

    it('ポンプを通らずに水に届く・ポンプが逆に押すなら、ポンプがないと問題に出す', () => {
      for (const first of [
        [[1, 4, 1], 'create:fluid_pipe', pipe],
        [[1, 4, 1], 'create:mechanical_pump', { facing: 'north' }],
      ] as [Vec3, string, Record<string, string>][]) {
        const { r, shaft } = run([first, [[1, 4, 0], 'minecraft:water', { level: '0' }]])
        expect(r.speed(shaft)).toBe(0)
        expect(r.issues()).toContain('ボイラーへ水を送るポンプがありません。水の管にポンプを付け、ボイラーの向きに回してください')
      }
    })

    it('管の先に水がなければ（行き止まり・溶岩）、水が届かないと問題に出す', () => {
      const cases: [Vec3, string, Record<string, string>][][] = [
        [[[1, 4, 1], 'create:fluid_pipe', pipeProps('south')]],
        [
          [[1, 4, 1], 'create:mechanical_pump', { facing: 'south' }],
          [[1, 4, 0], 'minecraft:lava', { level: '0' }],
        ],
      ]
      for (const blocks of cases) {
        const { r, shaft } = run(blocks)
        expect(r.speed(shaft)).toBe(0)
        expect(r.issues()).toContain('ボイラーに水が届きません。ボイラーにつないだ管の先を、水源か水の入ったタンクにつないでください')
      }
    })

    it('クリエイティブの流体タンクのボイラーは、管がなくても水が足りる', () => {
      const f = blueprintFixture({ size: [5, 6, 3] })
      for (let y = 1; y <= 4; y++) {
        const props = { bottom: String(y === 1), top: String(y === 4), shape: 'plain' }
        f.place([1, y, 1], 'create:creative_fluid_tank', props, y === 1 ? nbt.compound({ Size: nbt.int(1), Height: nbt.int(4) }) : undefined)
      }
      f.place([1, 0, 1], 'create:blaze_burner', { blaze: 'kindled', facing: 'south' })
      const shaft = engine(f, [1, 1, 1], 'east', 'y')
      const r = evaluate(f.toBlueprint())
      expect(r.speed(shaft)).toBe(64)
      expect(r.issues().filter((m) => m.includes('ボイラー'))).toEqual([])
      expect(r.notes().filter((m) => m.includes('ボイラーの水') || m.includes('ボイラーの管'))).toEqual([])
      // Create 6 は、クリエイティブの流体タンクに付けたエンジンを回さない（ST-RUN-BOILER-ENGINES）
      const six = evaluate(f.dataVersion(3955).toBlueprint())
      expect(six.speed(shaft)).toBe(0)
      expect(six.issues()).toContain('Create 6 では、クリエイティブの流体タンクに付けた蒸気エンジンは回りません。流体タンクに付けてください')
    })
  })

  describe('[ST-RUN-BOILER-WATER-FLOW] ポンプが送る水の量で、水による段階の上限を決める（#315）', () => {
    const ENDLESS = 'ボイラーの水の出どころは尽きないとした'
    /**
     * ボイラー（1,1..4,2）の上に、下へ押すポンプ (1,5,2) と水源 (1,6,2)。ポンプは小さい歯車でかみ合う。
     * motor があれば、ポンプの東の歯車 (2,5,2) を南のクリエイティブモーター (2,5,1) で回す。なければエンジンの軸から回す
     */
    const rig = (motor: number | null, extra: (f: BlueprintFixture) => void = () => {}) => {
      const f = blueprintFixture({ size: [6, 8, 5] })
      boiler(f, { at: [1, 1, 2], pipe: false })
      const shaft = engine(f, [1, 1, 2], 'east', 'y')
      f.place([1, 5, 2], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      f.place([1, 6, 2], 'minecraft:water', { level: '0' })
      if (motor === null) {
        // エンジンの軸 (4,1,2) から上へ軸を延ばし、歯車 (4,5,2)・(3,5,2)・(2,5,2) でポンプへ
        for (let y = 2; y <= 4; y++) f.place([4, y, 2], 'create:shaft', { axis: 'y', waterlogged: 'false' })
        for (const x of [4, 3, 2]) f.place([x, 5, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
      } else {
        f.place([2, 5, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
        f.place([2, 4, 2], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(motor) }))
      }
      extra(f)
      return { bp: f.toBlueprint(), shaft }
    }
    const solve = async (bp: Blueprint) => {
      const r = await runCreateStress(bp, { pack: null, ports: [], mode: 'running' })
      return {
        rpm: (pos: Vec3) => r.rotations?.find((x) => x.pos.join() === pos.join())?.rpm,
        notes: r.assumptions.map((a) => a.message),
        issues: r.issues.map((i) => i.message),
      }
    }

    it('ポンプが 1 tick に 10 mB 以上送れば段階 1。足りなければ 0 にして問題に出す', async () => {
      // 32 RPM は 16 mB/tick（上限 1）、16 RPM は 8 mB/tick（上限 0）
      const fast = rig(32)
      const ok = await solve(fast.bp)
      expect(ok.rpm(fast.shaft)).toBe(64)
      expect(ok.notes).toContain(ENDLESS)
      expect(ok.notes).not.toContain(WATER_PUMPED)
      expect(ok.issues.filter((m) => m.includes('ボイラー'))).toEqual([])
      const slow = rig(16)
      const ng = await solve(slow.bp)
      expect(ng.rpm(slow.shaft)).toBe(0)
      expect(ng.issues).toContain('ボイラーに入る水が足りません（8 mB/tick。段階1つに 10 mB/tick 要ります）。ポンプを速く回すか、ポンプを増やしてください')
      // 止まったポンプは送らない
      const stopped = rig(0)
      expect((await solve(stopped.bp)).issues).toContain('ボイラーに入る水が足りません（0 mB/tick。段階1つに 10 mB/tick 要ります）。ポンプを速く回すか、ポンプを増やしてください')
    })

    it('エンジンが回すポンプなら、段階が変わらなくなるまで計算し直す。仮定は最後の計算の分だけ', async () => {
      const { bp, shaft } = rig(null)
      const r = await solve(bp)
      expect(r.rpm(shaft)).toBe(64)
      expect(r.rpm([1, 5, 2])).not.toBe(0)
      expect(r.notes.filter((m) => m === ENDLESS)).toHaveLength(1)
      expect(r.notes).not.toContain(WATER_PUMPED)
    })

    it('[TP-PUMP-SHARE] 水の管の行き先がほかにもあれば、受け取り続ける行き先とは分けて仮定に載せ、満杯になるタンクの分はボイラーへ回す', async () => {
      // ポンプ (1,6,2) とボイラーの間の管 (1,5,2) が北の other (1,5,1) へも分かれる
      const run = async (other: string) => {
        const f = blueprintFixture({ size: [6, 9, 5] })
        boiler(f, { at: [1, 1, 2], pipe: false })
        const shaft = engine(f, [1, 1, 2], 'east', 'y')
        f.place([1, 5, 2], 'create:fluid_pipe', pipeProps('down', 'up', 'north'))
        f.place([1, 5, 1], other, other === 'create:fluid_tank' ? { bottom: 'true', top: 'true', shape: 'window' } : {})
        f.place([1, 6, 2], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        f.place([1, 7, 2], 'minecraft:water', { level: '0' })
        f.place([2, 6, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
        f.place([2, 5, 2], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(64) }))
        return { r: await solve(f.toBlueprint()), shaft }
      }
      const shared = '水の管の行き先が2つ以上あり、使う量が決まらない行き先（物の届くスパウト・ベイスン・ホースプーリー・ほかの Mod のブロックなど）は受け取り続けるとして、送る量を分けた'
      // 64 RPM は 32 mB/tick。ほかの Mod のブロック（受け取り続けるとする）と分けて 16 mB/tick
      const basin = await run('othermod:tank')
      expect(basin.r.rpm(basin.shaft)).toBe(64)
      expect(basin.r.notes).toContain(shared)
      // 液体を抜くポンプのないタンクは満杯になるので、32 mB/tick 全部がボイラーへ（仮定にしない）
      const tank = await run('create:fluid_tank')
      expect(tank.r.rpm(tank.shaft)).toBe(64)
      expect(tank.r.notes).not.toContain(shared)
    })

    it('[TP-PUMP-OPEN-SINK] ボイラーへの水の管の開いた口は、水源を置くと受け取らない。暑い次元でないとして仮定に載せる', async () => {
      // ポンプ (1,6,2) とボイラーの間の管 (1,5,2) が北の管 (1,5,1) へ分かれ、その先 (1,5,0) は空気（開いた口）
      const f = blueprintFixture({ size: [6, 9, 5] })
      boiler(f, { at: [1, 1, 2], pipe: false })
      const shaft = engine(f, [1, 1, 2], 'east', 'y')
      f.place([1, 5, 2], 'create:fluid_pipe', pipeProps('down', 'up', 'north'))
      f.place([1, 5, 1], 'create:fluid_pipe', pipeProps('south', 'north'))
      f.place([1, 6, 2], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
      f.place([1, 7, 2], 'minecraft:water', { level: '0' })
      f.place([2, 6, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
      f.place([2, 5, 2], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(64) }))
      const r = await solve(f.toBlueprint())
      expect(r.rpm(shaft)).toBe(64)
      expect(r.notes).toContain('暑い次元（ネザーなど）ではないとした。暑い次元では、水のタグの液体は開いた口で置かれずに消え続ける')
    })

    it('[TP-SMART-FLUID-PIPE] ボイラーへの水の管のスマートな液体の管は、フィルターが水を通すときだけ水を通す。分かれた先の管が水を通さなければ、その行き先と分けない', async () => {
      const filter = (item: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) })
      // ポンプ (1,6,2) とボイラーの間に、縦のスマートな液体の管 (1,5,2)
      const run = async (item: string) => {
        const f = blueprintFixture({ size: [6, 9, 5] })
        boiler(f, { at: [1, 1, 2], pipe: false })
        const shaft = engine(f, [1, 1, 2], 'east', 'y')
        f.place([1, 5, 2], 'create:smart_fluid_pipe', { face: 'wall', facing: 'north', powered: 'false', waterlogged: 'false' }, filter(item))
        f.place([1, 6, 2], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        f.place([1, 7, 2], 'minecraft:water', { level: '0' })
        f.place([2, 6, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
        f.place([2, 5, 2], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(64) }))
        return { r: await solve(f.toBlueprint()), shaft }
      }
      const water = await run('minecraft:water_bucket')
      expect(water.r.rpm(water.shaft)).toBe(64)
      const lava = await run('minecraft:lava_bucket')
      expect(lava.r.rpm(lava.shaft)).toBe(0)
      expect(lava.r.issues).toContain('ボイラーへの水の管にあるスマートな液体の管のフィルターが、水を通しません。フィルターを外すか、水のバケツにしてください')
      // フィルターの物から抜く液体が決まらなければ、通すとして仮定に載せる
      const jar = await run('x:jar')
      expect(jar.r.rpm(jar.shaft)).toBe(64)
      expect(jar.r.notes).toContain('スマートな液体の管のフィルター x:jar から抜く液体が決まらない（Modpack のレシピがない・レシピに液体が書いていない）ので、水を通すとした')

      // 分かれる管 (1,5,2) の北に、溶岩だけを通すスマートな液体の管 (1,5,1) とほかの Mod のタンク (1,5,0)
      const branch = async (item: string) => {
        const f = blueprintFixture({ size: [6, 9, 5] })
        boiler(f, { at: [1, 1, 2], pipe: false })
        const shaft = engine(f, [1, 1, 2], 'east', 'y')
        f.place([1, 5, 2], 'create:fluid_pipe', pipeProps('down', 'up', 'north'))
        f.place([1, 5, 1], 'create:smart_fluid_pipe', { face: 'floor', facing: 'north', powered: 'false', waterlogged: 'false' }, filter(item))
        f.place([1, 5, 0], 'othermod:tank', {})
        f.place([1, 6, 2], 'create:mechanical_pump', { facing: 'down', waterlogged: 'false' })
        f.place([1, 7, 2], 'minecraft:water', { level: '0' })
        f.place([2, 6, 2], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
        f.place([2, 5, 2], 'create:creative_motor', { facing: 'up' }, nbt.compound({ ScrollValue: nbt.int(64) }))
        const r = await solve(f.toBlueprint())
        expect(r.rpm(shaft)).toBe(64)
        return r.notes
      }
      const shared = '水の管の行き先が2つ以上あり、使う量が決まらない行き先（物の届くスパウト・ベイスン・ホースプーリー・ほかの Mod のブロックなど）は受け取り続けるとして、送る量を分けた'
      expect(await branch('minecraft:lava_bucket')).not.toContain(shared)
      expect(await branch('minecraft:water_bucket')).toContain(shared)
    })
  })

  it('[ST-RUN-BOILER-HEAT] 燃えているバーナーは燃料を入れ続けるとみなす。クリエイティブのケーキなら仮定に載せない', () => {
    const run = (blaze: string, be?: RawNbt) => {
      const f = blueprintFixture({ size: [5, 6, 3] })
      boiler(f, { heater: null })
      if (be) f.place([1, 0, 1], 'create:blaze_burner', { blaze, facing: 'south' }, be)
      else f.place([1, 0, 1], 'create:blaze_burner', { blaze, facing: 'south' })
      const shaft = engine(f, [1, 1, 1], 'east', 'y')
      return { r: evaluate(f.toBlueprint()), shaft }
    }
    const keep = 'ブレイズバーナーの燃料は、入れ続けるとみなした（切れると熱が弱くなる）'
    const cake = 'ブレイズバーナーのブレイズケーキは、入れ続けるとみなした（切れると熱が 1 に下がる）'
    for (const blaze of ['kindled', 'fading']) expect(run(blaze).r.notes()).toContain(keep)
    expect(run('seething').r.notes()).toContain(cake)
    const creative = nbt.compound({ isCreative: nbt.byte(1) })
    for (const blaze of ['kindled', 'seething']) {
      const { r, shaft } = run(blaze, creative)
      expect(r.speed(shaft)).toBe(64)
      expect(r.notes()).not.toContain(keep)
      expect(r.notes()).not.toContain(cake)
    }
  })

  it('[ST-RUN-BOILER-HEAT] 火のついたブレイズバーナー（lit_blaze_burner）は弱い熱', () => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f, { heater: { id: 'create:lit_blaze_burner', props: { flame_type: 'regular' } } })
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    const r = evaluate(f.toBlueprint())
    expect(r.speed(shaft)).toBe(16)
    expect(r.capacity(shaft)).toBeCloseTo(2048)
  })
})

describe('動かしたとき：蒸気エンジンの軸と向き', () => {
  it('[ST-RUN-STEAM-SHAFT] 軸の向きがエンジンの向きと同じ軸なら回さず、問題に出す', () => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f)
    const shaft = engine(f, [1, 1, 1], 'east', 'x')
    const r = evaluate(f.toBlueprint())
    expect(r.speed(shaft)).toBe(0)
    expect(r.issues()).toContain('蒸気エンジンの軸の向きが違います。軸を、エンジンの向きと直角に置いてください')
  })

  it('[ST-RUN-STEAM-SHAFT] アプリで置いた shaft もエンジンの軸とみなす。軸がなければ何も回さない', () => {
    const f = blueprintFixture({ size: [5, 6, 3] })
    boiler(f)
    f.place([2, 1, 1], 'create:steam_engine', { face: 'wall', facing: 'east', waterlogged: 'false' })
    f.place([4, 1, 1], 'create:shaft', { axis: 'y', waterlogged: 'false' })
    expect(evaluate(f.toBlueprint()).speed([4, 1, 1])).toBe(64)
    // ゲームでは powered_shaft に変わるので、設定で軸に付けた応力は数えない
    const config = readCreateServerConfig(['[kinetics.stressValues.v2.impact]', 'shaft = 1.0'].join('\n'), 'create-server.toml')
    expect(evaluate(f.toBlueprint(), 'running', config).ev.networks.map((n) => n.stress)).toEqual([0])
    const g = blueprintFixture({ size: [5, 6, 3] })
    boiler(g)
    g.place([2, 1, 1], 'create:steam_engine', { face: 'wall', facing: 'east', waterlogged: 'false' })
    g.place([4, 1, 1], 'create:cogwheel', { axis: 'y', waterlogged: 'false' })
    expect(evaluate(g.toBlueprint()).speed([4, 1, 1])).toBe(0)
  })

  it('[ST-RUN-STEAM-DIRECTION] 向き = エンジンの向きの符号 × 軸が z なら −1 × 反時計回りなら −1。縦の軸は +1', () => {
    const run = (facing: 'east' | 'west' | 'south' | 'north', axis: string, scroll?: number) => {
      const f = blueprintFixture({ size: [7, 6, 7] })
      boiler(f, { at: [3, 1, 3] })
      const shaft = engine(f, [3, 1, 3], facing, axis, scroll === undefined ? undefined : nbt.compound({ ScrollValue: nbt.int(scroll) }))
      return evaluate(f.toBlueprint()).speed(shaft)
    }
    expect(run('east', 'z')).toBe(-64)
    expect(run('west', 'z')).toBe(64)
    expect(run('east', 'z', 1)).toBe(64)
    expect(run('south', 'x')).toBe(64)
    expect(run('north', 'x')).toBe(-64)
    expect(run('north', 'x', 0)).toBe(-64)
    expect(run('east', 'y')).toBe(64)
    expect(run('west', 'y')).toBe(64)
    expect(run('west', 'y', 1)).toBe(-64)
  })

  it('[ST-RUN-STEAM-DIRECTION] 床のエンジンは facing の向きを使う', () => {
    const run = (facing: string) => {
      const f = blueprintFixture({ size: [3, 8, 3] })
      boiler(f, { at: [1, 1, 1], height: 4 })
      f.place([1, 5, 1], 'create:steam_engine', { face: 'floor', facing, waterlogged: 'false' })
      f.place([1, 7, 1], 'create:powered_shaft', { axis: 'x', waterlogged: 'false' })
      return evaluate(f.toBlueprint()).speed([1, 7, 1])
    }
    expect(run('east')).toBe(64)
    expect(run('west')).toBe(-64)
    expect(run('up')).toBe(64)
  })

  it('[ST-RUN-STEAM-FLIP] ほかの動力源と向きがぶつかるエンジンは裏返す', () => {
    const f = blueprintFixture({ size: [7, 6, 3] })
    boiler(f)
    const shaft = engine(f, [1, 1, 1], 'east', 'y')
    // 軸の続き（上）に、逆向き（−16）のクリエイティブモーター
    f.place([4, 2, 1], 'create:shaft', { axis: 'y', waterlogged: 'false' })
    f.place([4, 3, 1], 'create:creative_motor', { facing: 'down' })
    const r = evaluate(f.toBlueprint())
    expect(r.speed(shaft)).toBe(-64)
    expect(r.issues().filter((m) => m.includes('ぶつかって'))).toEqual([])
    expect(r.notes()).toContain('蒸気エンジンの向きを、つながるほかの動力源に合わせて裏返した')
    // 保存された状態の向きは裏返さない（生データの Direction のまま。ぶつかれば問題に出す）
    const g = blueprintFixture({ size: [3, 1, 1] })
      .place([0, 0, 0], 'create:powered_shaft', { axis: 'x' }, nbt.compound({ EnginePower: nbt.float(1), Direction: nbt.int(1) }))
      .place([1, 0, 0], 'create:shaft', { axis: 'x' })
      .place([2, 0, 0], 'create:creative_motor', { facing: 'west' })
    expect(evaluate(g.toBlueprint(), 'saved').issues().some((m) => m.includes('ぶつかって'))).toBe(true)
  })

  it('[ST-RUN-STEAM-FLIP] エンジンどうしは、先のエンジンに合わせる', () => {
    // 東向き（−1）のエンジンの軸 [4,1,1] と、西向き（+1）のエンジンの軸 [4,1,2] が、z 軸どうしでつながる
    const f = blueprintFixture({ size: [9, 6, 4] })
    boiler(f, { at: [1, 1, 1] })
    boiler(f, { at: [7, 1, 2] })
    engine(f, [1, 1, 1], 'east', 'z')
    engine(f, [7, 1, 2], 'west', 'z')
    const r = evaluate(f.toBlueprint())
    expect(Math.abs(r.speed([4, 1, 1]))).toBe(64)
    expect(r.speed([4, 1, 2])).toBe(r.speed([4, 1, 1]))
    expect(r.issues().filter((m) => m.includes('ぶつかって'))).toEqual([])
    expect(r.notes()).toContain('蒸気エンジンの向きを、つながるほかの動力源に合わせて裏返した')
  })

  it('[ST-RUN-STEAM-ONE-PER-SHAFT] 1本の軸に2台なら1台。EnginePos が指すエンジン、なければ位置の小さい方', () => {
    const build = (enginePos?: Vec3) => {
      const f = blueprintFixture({ size: [9, 6, 3] })
      boiler(f, { at: [1, 1, 1] })
      boiler(f, { at: [7, 1, 1] })
      f.place([2, 1, 1], 'create:steam_engine', { face: 'wall', facing: 'east', waterlogged: 'false' })
      f.place([6, 1, 1], 'create:steam_engine', { face: 'wall', facing: 'west', waterlogged: 'false' })
      const be = enginePos
        ? nbt.compound({ EnginePos: nbt.compound({ X: nbt.int(enginePos[0]), Y: nbt.int(enginePos[1]), Z: nbt.int(enginePos[2]) }) })
        : undefined
      f.place([4, 1, 1], 'create:powered_shaft', { axis: 'z', waterlogged: 'false' }, be)
      return evaluate(f.toBlueprint())
    }
    // 東向きのエンジンは −64、西向きは +64（軸が z）
    const first = build()
    expect(first.speed([4, 1, 1])).toBe(-64)
    expect(first.notes()).toContain('1本の軸に蒸気エンジンが2台以上向いているので、1台だけを使った')
    // EnginePos は軸からエンジンを引いた相対位置（4 − 6 = −2）
    expect(build([-2, 0, 0]).speed([4, 1, 1])).toBe(64)
    // 指す先にエンジンがなければ、位置の小さい方
    expect(build([5, 0, 0]).speed([4, 1, 1])).toBe(-64)
  })

  it('[ST-RUN-STEAM-ONE-PER-SHAFT] 位置の小さい方は x・y・z の順に比べる（x と y が同じなら z）', () => {
    // 南北のボイラーのエンジンが、間の x 軸のシャフトに向く。北のエンジン（z = 2）を使う
    const build = (enginePos?: Vec3) => {
      const f = blueprintFixture({ size: [3, 6, 9] })
      boiler(f, { at: [1, 1, 1] })
      // 南のボイラーの管は、南の端の外へ続く
      boiler(f, { at: [1, 1, 7], pipe: false })
      f.place([1, 4, 8], 'create:fluid_pipe', pipeProps('north', 'south'))
      f.place([1, 1, 2], 'create:steam_engine', { face: 'wall', facing: 'south', waterlogged: 'false' })
      f.place([1, 1, 6], 'create:steam_engine', { face: 'wall', facing: 'north', waterlogged: 'false' })
      const be = enginePos
        ? nbt.compound({ EnginePos: nbt.compound({ X: nbt.int(enginePos[0]), Y: nbt.int(enginePos[1]), Z: nbt.int(enginePos[2]) }) })
        : undefined
      f.place([1, 1, 4], 'create:powered_shaft', { axis: 'x', waterlogged: 'false' }, be)
      return evaluate(f.toBlueprint())
    }
    const smaller = build()
    expect(smaller.notes()).toContain('1本の軸に蒸気エンジンが2台以上向いているので、1台だけを使った')
    // EnginePos で北のエンジン（4 − 2 = 2）を指したときと同じ、南のエンジン（4 − 6 = −2）とは逆
    expect(smaller.speed([1, 1, 4])).toBe(build([0, 0, 2]).speed([1, 1, 4]))
    expect(smaller.speed([1, 1, 4])).toBe(-build([0, 0, -2]).speed([1, 1, 4]))
    expect(Math.abs(smaller.speed([1, 1, 4]))).toBe(64)
  })
})

describe('動かしたとき：風車', () => {
  /** 軸受（北向き）と、その前の面に並べた帆 */
  function windmill(sails: number, opts: { sailId?: string; scroll?: number; be?: RawNbt } = {}): BlueprintFixture {
    const f = blueprintFixture({ size: [8, 8, 3] })
    const be = opts.be ?? (opts.scroll === undefined ? undefined : nbt.compound({ ScrollValue: nbt.int(opts.scroll) }))
    f.place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' }, be)
    for (let i = 0; i < sails; i++) f.place([i % 8, Math.floor(i / 8), 1], opts.sailId ?? 'create:white_sail', { facing: 'north' })
    return f
  }

  it('[ST-RUN-WINDMILL-SPEED] 帆 8 枚ごとに 1 RPM（1〜16）。反時計回りなら負', () => {
    expect(evaluate(windmill(8).toBlueprint()).speed([0, 0, 2])).toBe(1)
    expect(evaluate(windmill(23).toBlueprint()).speed([0, 0, 2])).toBe(2)
    expect(evaluate(windmill(16, { scroll: 1 }).toBlueprint()).speed([0, 0, 2])).toBe(-2)
    expect(evaluate(windmill(16, { scroll: 0 }).toBlueprint()).speed([0, 0, 2])).toBe(2)
    const r = evaluate(windmill(8).toBlueprint())
    expect(r.notes()).toContain('風車は組み立てて回しているとみなした（帆 8 枚）')
    expect(r.capacity([0, 0, 2])).toBe(512)
  })

  it('[ST-RUN-WINDMILL-SPEED] 帆が足りなければ組み立てられない。下限と比は設定ファイルから読む', () => {
    const r = evaluate(windmill(7).toBlueprint())
    expect(r.speed([0, 0, 2])).toBe(0)
    expect(r.issues()).toContain('帆が足りません（7 枚。8 枚以上が必要）。風車を組み立てられません。')
    const config = readCreateServerConfig('[kinetics]\nminimumWindmillSails = 2\nwindmillSailsPerRPM = 2\n', 'create-server.toml')
    expect(evaluate(windmill(7).toBlueprint(), 'running', config).speed([0, 0, 2])).toBe(3)
    // 最大 16
    expect(evaluate(windmill(40).toBlueprint(), 'running', config).speed([0, 0, 2])).toBe(16)
  })

  it('[ST-RUN-WINDMILL-SAVED] 回したまま保存した風車は、保存された回転数', () => {
    const be = nbt.compound({ Running: nbt.byte(1), LastGenerated: nbt.float(-3) })
    const r = evaluate(windmill(0, { be }).toBlueprint())
    expect(r.speed([0, 0, 2])).toBe(-3)
    expect(r.issues()).toEqual([])
  })

  it('[ST-RUN-WINDMILL-SAILS] 帆は facing の軸と違う向きの隣とつながる。羊毛は接着剤でつながる', () => {
    const glue = (bp: Blueprint) => glueBoxes(bp)
    // 帆どうしは面の中でつながる
    const sails = windmill(8).toBlueprint()
    expect(countSails(sails, [0, 0, 2], 'north', glue(sails))).toBe(8)
    // 帆の向きの軸（z）にある後ろの帆はつながらない
    const behind = windmill(8).place([0, 0, 0], 'create:white_sail', { facing: 'north' }).toBlueprint()
    expect(countSails(behind, [0, 0, 2], 'north', glue(behind))).toBe(8)
    // 羊毛は、接着剤がなければ前の1枚だけ
    const wool = windmill(8, { sailId: 'minecraft:white_wool' }).toBlueprint()
    expect(countSails(wool, [0, 0, 2], 'north', glue(wool))).toBe(1)
    const glued = windmill(8, { sailId: 'minecraft:white_wool' })
      .entity(
        entityNbt([0, 0, 1], 'create:super_glue', nbt.compound({
          From: nbt.list('double', [-0.5, -0.5, -0.5].map((n) => nbt.double(n))),
          To: nbt.list('double', [7.5, 0.5, 0.5].map((n) => nbt.double(n))),
        })),
      )
      .toBlueprint()
    expect(countSails(glued, [0, 0, 2], 'north', glue(glued))).toBe(8)
    // 帆の枠と色付きの帆も数える
    const frames = windmill(4, { sailId: 'create:sail_frame' }).place([4, 0, 1], 'create:red_sail', { facing: 'north' }).toBlueprint()
    expect(countSails(frames, [0, 0, 2], 'north', glue(frames))).toBe(5)
  })

  it('[ST-RUN-WINDMILL-SAILS] スライム・ハチミツは隣とつながる。スライムとハチミツどうしはつながらない', () => {
    const f = blueprintFixture({ size: [4, 1, 3] })
      .place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 1], 'minecraft:slime_block')
      .place([1, 0, 1], 'minecraft:white_wool')
      .place([0, 0, 0], 'minecraft:honey_block')
      .place([1, 0, 0], 'minecraft:red_wool')
    const bp = f.toBlueprint()
    // スライムの隣の羊毛は動く。ハチミツはスライムとつながらないので、その先の羊毛も動かない
    expect(countSails(bp, [0, 0, 2], 'north', [])).toBe(1)
    // 前が空き・空気なら 0
    const empty = blueprintFixture({ size: [1, 1, 3] }).place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' }).toBlueprint()
    expect(countSails(empty, [0, 0, 2], 'north', [])).toBe(0)
    const air = blueprintFixture({ size: [1, 1, 3] })
      .place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 1], 'minecraft:air')
      .toBlueprint()
    expect(countSails(air, [0, 0, 2], 'north', [])).toBe(0)
  })

  it('[ST-RUN-WINDMILL-SAILS] スライムは帆の表と裏、じゅうたんの上の面には付かない', () => {
    // 軸受 [0,0,2]（北向き）の前のスライム [0,0,1]。北の帆 [0,0,0] は表の面なので付かない。東の帆 [1,0,1] は横の面なので付く
    const bp = blueprintFixture({ size: [2, 2, 3] })
      .place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 1], 'minecraft:slime_block')
      .place([0, 0, 0], 'create:white_sail', { facing: 'north' })
      .place([1, 0, 1], 'create:white_sail', { facing: 'north' })
      .toBlueprint()
    expect(countSails(bp, [0, 0, 2], 'north', [])).toBe(1)
    // じゅうたんの上の面にはスライムが付かない。下の面には付く
    const carpet = blueprintFixture({ size: [1, 3, 2] })
      .place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 0], 'minecraft:slime_block')
      .place([0, 1, 0], 'minecraft:red_carpet')
      .place([0, 2, 0], 'minecraft:slime_block')
      .toBlueprint()
    expect(windmillStructure(carpet, [0, 0, 1], 'north', []).blocks).toBe(2)
  })

  it('[ST-RUN-WINDMILL-ASSEMBLE] 正面が動かせないブロックなら組み立てられない。ほかの動かせないブロックはつながらない', () => {
    const front = blueprintFixture({ size: [1, 1, 2] })
      .place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 0], 'minecraft:obsidian')
      .toBlueprint()
    const r = evaluate(front)
    expect(r.speed([0, 0, 1])).toBe(0)
    expect(r.issues()).toContain('風車の軸受の正面に、動かせないブロックがあります。風車を組み立てられません。')
    // スライムの隣の岩盤は一緒に動かない
    const side = blueprintFixture({ size: [2, 1, 2] })
      .place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 0], 'minecraft:slime_block')
      .place([1, 0, 0], 'minecraft:bedrock')
      .toBlueprint()
    expect(windmillStructure(side, [0, 0, 1], 'north', [])).toEqual({ sails: 0, blocks: 1, blocked: false, otherMods: false })
  })

  it('[ST-RUN-WINDMILL-ASSEMBLE] 金床・磁石石・線路・create:non_movable のタグのブロックは動かせない', () => {
    for (const id of ['minecraft:anvil', 'minecraft:lodestone', 'minecraft:spawner', 'create:track', 'railways:track_oak', 'immersiveengineering:connector_lv']) {
      const bp = blueprintFixture({ size: [1, 1, 2] }).place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' }).place([0, 0, 0], id).toBlueprint()
      // spawner は初期値（NO_PICKUP）では動かせる
      expect(windmillStructure(bp, [0, 0, 1], 'north', []).blocked).toBe(id !== 'minecraft:spawner')
    }
  })

  it('[ST-RUN-WINDMILL-ASSEMBLE] 黒曜石・スポナー・芽生えたアメジストは、設定（kinetics.contraptions）が UNMOVABLE なら動かせない', () => {
    const front = (id: string) =>
      blueprintFixture({ size: [1, 1, 2] }).place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' }).place([0, 0, 0], id).toBlueprint()
    const issue = '風車の軸受の正面に、動かせないブロックがあります。風車を組み立てられません。'
    // 初期値：黒曜石は UNMOVABLE、スポナーとアメジストは NO_PICKUP
    expect(evaluate(front('minecraft:crying_obsidian')).issues()).toContain(issue)
    expect(evaluate(front('minecraft:budding_amethyst')).issues()).not.toContain(issue)
    const config = readCreateServerConfig(
      '[kinetics]\n\t[kinetics.contraptions]\n\t\tmovableObsidian = "MOVABLE"\n\t\tmovableSpawners = "UNMOVABLE"\n\t\tamethystMovement = "UNMOVABLE"\n\t\tmaxBlocksMoved = 4\n',
      'create-server.toml',
    )
    expect(config.maxBlocksMoved).toBe(4)
    expect(config.movement).toEqual({ movableObsidian: 'MOVABLE', movableSpawners: 'UNMOVABLE', amethystMovement: 'UNMOVABLE' })
    expect(evaluate(front('minecraft:obsidian'), 'running', config).issues()).not.toContain(issue)
    expect(evaluate(front('minecraft:spawner'), 'running', config).issues()).toContain(issue)
    expect(evaluate(front('minecraft:budding_amethyst'), 'running', config).issues()).toContain(issue)
    // 値が文字でなければ使わない
    expect(readCreateServerConfig('[kinetics.contraptions]\nmovableObsidian = 1\n', 'a').movement.movableObsidian).toBeNull()
  })

  it('[ST-RUN-WINDMILL-SAILS] ほかの Mod のブロックは動かせて、帆ではないとみなし、仮定に載せる', () => {
    const bp = blueprintFixture({ size: [2, 1, 2] })
      .place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 0], 'minecraft:slime_block')
      .place([1, 0, 0], 'chipped:white_wool_1')
      .toBlueprint()
    expect(windmillStructure(bp, [0, 0, 1], 'north', [])).toEqual({ sails: 0, blocks: 2, blocked: false, otherMods: true })
    expect(evaluate(bp).notes()).toContain('風車につながるほかの Mod のブロックは、動かせないブロックのタグになければ動かせるとみなした')
  })

  it('[ST-RUN-WINDMILL-SAILS] コピーキャットのパネルは、中身（Material）が帆か羊毛なら帆に数える', () => {
    const panel = (material: string | null) =>
      material === null ? undefined : nbt.compound({ Material: nbt.compound({ Name: nbt.string(material) }) })
    // 軸受の前に東へ並べたスライムの上に、パネルを1枚ずつ置く
    const f = blueprintFixture({ size: [5, 2, 2] }).place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
    const materials = ['minecraft:white_wool', 'create:white_sail', 'minecraft:stone', 'wool', null]
    materials.forEach((m, i) => {
      f.place([i, 0, 0], 'minecraft:slime_block')
      f.place([i, 1, 0], 'create:copycat_panel', { facing: 'up', waterlogged: 'false' }, panel(m))
    })
    expect(windmillStructure(f.toBlueprint(), [0, 0, 1], 'north', []).blocks).toBe(10)
    expect(countSails(f.toBlueprint(), [0, 0, 1], 'north', [])).toBe(2)
  })

  it('[ST-RUN-WINDMILL-ASSEMBLE] 一緒に動くブロックが maxBlocksMoved より多ければ組み立てられない', () => {
    const config = readCreateServerConfig('[kinetics]\nmaxBlocksMoved = 8\n', 'create-server.toml')
    expect(evaluate(windmill(8).toBlueprint(), 'running', config).speed([0, 0, 2])).toBe(1)
    const r = evaluate(windmill(9).toBlueprint(), 'running', config)
    expect(r.speed([0, 0, 2])).toBe(0)
    expect(r.issues()).toContain('風車につながるブロックが多すぎます（9 個。8 個まで）。風車を組み立てられません。')
  })

  it('[ST-RUN-WINDMILL-SAILS] 接着剤の箱は、形の崩れたエンティティを読み飛ばす', () => {
    const bp = blueprintFixture({ size: [2, 1, 2] })
      .entity(entityNbt([0, 0, 0], 'minecraft:item_frame'))
      .entity(entityNbt([0, 0, 0], 'create:super_glue'))
      .entity(nbt.compound({ pos: nbt.list('double', []) }))
      .entity(entityNbt([0, 0, 0], 'create:super_glue', nbt.compound({
        From: nbt.list('int', [0, 0, 0].map((n) => nbt.int(n))),
        To: nbt.list('double', [1, 1, 1].map((n) => nbt.double(n))),
      })))
      .toBlueprint()
    expect(glueBoxes(bp)).toEqual([])
  })

  it('[ST-RUN-WINDMILL-SPEED] 前が設計図の外の軸受は、帆が 0 枚で回らない', () => {
    const bp = blueprintFixture({ size: [1, 1, 1] }).place([0, 0, 0], 'create:windmill_bearing', { facing: 'up' }).toBlueprint()
    const r = evaluate(bp)
    expect(r.speed([0, 0, 0])).toBe(0)
    expect(r.issues()).toContain('帆が足りません（0 枚。8 枚以上が必要）。風車を組み立てられません。')
  })
})

describe('動かしたとき：ブロックのタグ（#313）', () => {
  /** ブロックのタグを持つ Modpack。tagOwners はタグを読んだ jar の Mod（本体の jar を読めたら minecraft） */
  const pack = (blockTags: Record<string, string[]>, tagOwners = ['create', 'minecraft']): CalcModpack => ({
    hasNamespace: (ns) => ns === 'create',
    config: async () => null,
    recipeBook: async () => ({ recipes: [], scriptsChangeRecipes: false, itemTags: {}, blockTags, tagOwners }),
  })
  const run = async (bp: Blueprint, p: CalcModpack | null) => {
    const r = await runCreateStress(bp, { pack: p, ports: [], mode: 'running' })
    return { rpm: (pos: Vec3) => r.rotations?.find((x) => x.pos.join() === pos.join())?.rpm, issues: r.issues.map((i) => i.message) }
  }
  const front = (id: string) =>
    blueprintFixture({ size: [1, 1, 2] }).place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' }).place([0, 0, 0], id).toBlueprint()
  const BLOCKED = '風車の軸受の正面に、動かせないブロックがあります。風車を組み立てられません。'
  const NO_SAILS = '帆が足りません（0 枚。8 枚以上が必要）。風車を組み立てられません。'

  it('[ST-RUN-TAGS][ST-RUN-BOILER-HEAT] 弱い熱は Modpack のタグ create:passive_boiler_heaters で決める。火の消えたもの（blaze=none）は除く', async () => {
    const heated = (heater: BoilerOptions['heater']) => {
      const f = blueprintFixture({ size: [6, 6, 4] })
      boiler(f, { heater })
      const shaft = engine(f, [1, 1, 1], 'east', 'y')
      return { bp: f.toBlueprint(), shaft }
    }
    const liquid = { id: 'createaddition:liquid_blaze_burner', props: { blaze: 'kindled', facing: 'north' } }
    const tags = pack({
      'create:passive_boiler_heaters': ['createaddition:liquid_blaze_burner', 'minecraft:magma_block', 'minecraft:campfire'],
      'minecraft:campfires': ['minecraft:campfire', 'minecraft:soul_campfire'],
    })
    // Modpack が足した液体のブレイズバーナーは弱い熱（効率 1/8 → 16 RPM）。Modpack がなければ熱なし
    let b = heated(liquid)
    expect((await run(b.bp, tags)).rpm(b.shaft)).toBe(16)
    expect((await run(b.bp, null)).rpm(b.shaft)).toBe(0)
    b = heated({ ...liquid, props: { blaze: 'none', facing: 'north' } })
    expect((await run(b.bp, tags)).rpm(b.shaft)).toBe(0)
    // Create の jar を読めたので、Modpack がタグから外した溶岩は熱なし。火の消えた焚き火も熱なし
    b = heated({ id: 'minecraft:lava' })
    expect((await run(b.bp, tags)).rpm(b.shaft)).toBe(0)
    expect((await run(b.bp, null)).rpm(b.shaft)).toBe(16)
    b = heated({ id: 'minecraft:campfire', props: { lit: 'false' } })
    expect((await run(b.bp, tags)).rpm(b.shaft)).toBe(0)
    b = heated({ id: 'minecraft:campfire', props: { lit: 'true' } })
    expect((await run(b.bp, tags)).rpm(b.shaft)).toBe(16)
  })

  it('[ST-RUN-TAGS][ST-RUN-WINDMILL-SAILS] 帆は Modpack のタグ create:windmill_sails で決める（ほかの Mod の羊毛・コピーキャットの中身も）', async () => {
    // 接着剤でつないだ羊毛 8 枚
    const glued = (id: string) => {
      const f = blueprintFixture({ size: [8, 1, 3] }).place([0, 0, 2], 'create:windmill_bearing', { facing: 'north' })
      for (let i = 0; i < 8; i++) f.place([i, 0, 1], id)
      return f
        .entity(
          entityNbt([0, 0, 1], 'create:super_glue', nbt.compound({
            From: nbt.list('double', [-0.5, -0.5, -0.5].map((n) => nbt.double(n))),
            To: nbt.list('double', [7.5, 0.5, 0.5].map((n) => nbt.double(n))),
          })),
        )
        .toBlueprint()
    }
    const sails = ['create:sail_frame', 'create:white_sail', 'minecraft:white_wool', 'chipped:white_wool_1']
    const tags = pack({ 'create:windmill_sails': sails, 'minecraft:wool': ['minecraft:white_wool', 'chipped:white_wool_1'] })
    expect((await run(glued('chipped:white_wool_1'), tags)).rpm([0, 0, 2])).toBe(1)
    expect((await run(glued('chipped:white_wool_1'), null)).issues).toContain(NO_SAILS)
    // Modpack がタグから外した羊毛は帆ではない
    expect((await run(glued('minecraft:white_wool'), pack({ 'create:windmill_sails': ['create:white_sail'] }))).issues).toContain(NO_SAILS)
    // コピーキャットのパネルの中身も、タグで決める
    const material = nbt.compound({ Material: nbt.compound({ Name: nbt.string('chipped:white_wool_1') }) })
    const bp = blueprintFixture({ size: [1, 2, 2] })
      .place([0, 0, 1], 'create:windmill_bearing', { facing: 'north' })
      .place([0, 0, 0], 'minecraft:slime_block')
      .place([0, 1, 0], 'create:copycat_panel', { facing: 'up', waterlogged: 'false' }, material)
      .toBlueprint()
    expect(windmillStructure(bp, [0, 0, 1], 'north', [], undefined, createTags(await tags.recipeBook!())).sails).toBe(1)
    expect(windmillStructure(bp, [0, 0, 1], 'north', []).sails).toBe(0)
  })

  it('[ST-RUN-TAGS][ST-RUN-WINDMILL-ASSEMBLE] 動かせないブロックは Modpack のタグ create:non_movable・c:relocation_not_supported で決める', async () => {
    const tags = pack({ 'create:non_movable': ['pack:anchor'], 'c:relocation_not_supported': ['pack:rail'] })
    expect((await run(front('pack:anchor'), tags)).issues).toContain(BLOCKED)
    expect((await run(front('pack:rail'), tags)).issues).toContain(BLOCKED)
    expect((await run(front('pack:anchor'), null)).issues).not.toContain(BLOCKED)
    // Create の jar を読めたら、Modpack のタグにない Immersive Engineering のコネクタは動かせる。読めなければ内蔵の表で補う
    expect((await run(front('immersiveengineering:connector_lv'), tags)).issues).not.toContain(BLOCKED)
    expect((await run(front('immersiveengineering:connector_lv'), pack({}, []))).issues).toContain(BLOCKED)
    // c は Mod ではないので、内蔵の表（create:track）でもいつも補う
    const book = createTags(await tags.recipeBook!())
    expect(book.block('c:relocation_not_supported', 'create:track')).toBe(true)
    expect(book.block('create:non_movable', 'bitsandchisels:bits_block')).toBe(false)
  })
})
