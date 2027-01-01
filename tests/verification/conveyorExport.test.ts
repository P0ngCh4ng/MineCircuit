// チェーンコンベアのつながりと、組み立てた仕掛けを、ゲームと比べるための書き出し（docs/create-verification.md「チェーンコンベアと仕掛けをゲームと比べる」）。
// 環境変数 MINECIRCUIT_CONVEYOR_OUT を渡したときだけ、conveyor.json を書き出す。比べるのは scripts/gameCheck/conveyor.mjs。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { AssumptionLog } from '../../src/calc/assumptionLog'
import { transformCreateBlockEntity, transformCreateState } from '../../src/calc/create/createTransform'
import { CreateValueResolver } from '../../src/calc/create/createValueResolver'
import { CHAIN_CONVEYOR_ONE_SIDED, KineticGraph } from '../../src/calc/create/kineticGraph'
import type { Blueprint } from '../../src/domain/blueprint'
import { transformVector, type BlockTransform, type QuarterTurns } from '../../src/domain/blockTransform'
import { nbtNumber } from '../../src/calc/nbtValues'
import { nbt } from '../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import { EditHistory } from '../../src/edit/editHistory'
import { transformRegion } from '../../src/edit/regionTransform'
import { transformVanillaState } from '../../src/edit/stateTransform'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { motor, W } from '../fixtures/create/rigHelpers'

const OUT = process.env.MINECIRCUIT_CONVEYOR_OUT ?? ''
/** 1.21.1 と、Forge 1.20.1。位置の書き方が違う（int の配列と {X, Y, Z}） */
const VERSIONS = [3955, 3465] as const
type Version = (typeof VERSIONS)[number]
/** 仕掛けを回す軸の位置 */
const CENTER: Vec3 = [6, 0, 6]
const SIZE: Vec3 = [13, 5, 13]

const connections = (to: readonly Vec3[], version: Version) =>
  nbt.compound({
    id: nbt.string('create:chain_conveyor'),
    Connections:
      version === 3955
        ? nbt.list('intArray', to.map((v) => nbt.intArray([...v])))
        : nbt.list('compound', to.map(([x, y, z]) => nbt.compound({ X: nbt.int(x), Y: nbt.int(y), Z: nbt.int(z) }))),
  })
/** 仕掛けに載せるコンベア。軸からの位置と、つながる先。どの向きに回しても重ならない所に置く */
const CONVEYORS: readonly { readonly pos: Vec3; readonly to: readonly Vec3[] }[] = [
  { pos: [0, 3, 0], to: [[3, 0, 2], [-2, 1, 3]] },
  { pos: [3, 3, 2], to: [[-3, 0, -2]] },
  { pos: [-2, 4, 3], to: [[2, -1, -3]] },
]

const connectionsAt = (bp: Blueprint, pos: Vec3): string[] => {
  const tag = bp.blockEntityAt(pos)?.value.get('Connections')
  return tag?.type === 'list' ? tag.value.map((v) => (v.type === 'intArray' ? [...v.value].join() : v.type === 'compound' ? ['X', 'Y', 'Z'].map((k) => nbtNumber(v, k)).join() : '')).sort() : []
}

/** アプリで回したときの、コンベアの位置（軸から）と、つながる先 */
function turned(q: QuarterTurns, version: Version) {
  const fx = blueprintFixture({ size: SIZE, dataVersion: version })
  for (const c of CONVEYORS) fx.place(addVec3(CENTER, c.pos), 'create:chain_conveyor', W, connections(c.to, version))
  const bp = fx.toBlueprint()
  const t: BlockTransform = { translate: [0, 0, 0], quarterTurns: q, mirror: 'none', pivot: [...CENTER] }
  const r = transformRegion(bp, { min: [0, 0, 0], max: [SIZE[0] - 1, SIZE[1] - 1, SIZE[2] - 1] }, t, {
    overwrite: false,
    states: (s, tr) => transformCreateState(s, tr) ?? transformVanillaState(s, tr),
    blockEntity: transformCreateBlockEntity,
  })
  if (!r.ok) throw new Error(r.reason)
  new EditHistory(bp).apply(r.command)
  return CONVEYORS.map((c) => {
    const pos = transformVector(t, c.pos)
    return { pos, connections: connectionsAt(bp, addVec3(CENTER, pos)) }
  })
}

/** モーターで回すコンベアと、その相手。back は、相手の一覧にもつながりを書くか */
function pair(back: boolean, version: Version) {
  const bp = blueprintFixture({ size: [6, 2, 1], dataVersion: version })
    .place([0, 0, 0], 'create:creative_motor', { facing: 'up' }, motor(16))
    .place([0, 1, 0], 'create:chain_conveyor', W, connections([[5, 0, 0]], version))
    .place([5, 1, 0], 'create:chain_conveyor', W, connections(back ? [[-5, 0, 0]] : [], version))
    .toBlueprint()
  const log = new AssumptionLog()
  const graph = KineticGraph.build(bp, [], new CreateValueResolver(null), log)
  return { linked: graph.edges.some((e) => e.kind === 'chain-conveyor'), noted: log.list().some((a) => a.message === CHAIN_CONVEYOR_ONE_SIDED) }
}

it.each(VERSIONS)('チェーンコンベアの書き出し：回したつながりと、片側だけのつながり（DataVersion %i）', (version) => {
  const turns = ([0, 1, 2, 3] as const).map((q) => turned(q, version))
  expect(turns[0]!.map((c) => c.connections)).toEqual(CONVEYORS.map((c) => c.to.map((v) => v.join()).sort()))
  for (const t of turns) expect(t.map((c) => c.connections.length)).toEqual([2, 1, 1])
  const [mutual, oneSided] = [pair(true, version), pair(false, version)]
  expect([mutual, oneSided]).toEqual([{ linked: true, noted: false }, { linked: false, noted: true }])
  // 書く中身は、どちらの版でも同じ。位置の書き方は conveyor.mjs が版に合わせる
  if (!OUT || version !== 3955) return
  expect(([0, 1, 2, 3] as const).map((q) => turned(q, 3465))).toEqual(turns)
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, 'conveyor.json'), JSON.stringify({ conveyors: CONVEYORS, turns, mutual, oneSided }, null, 1))
})
