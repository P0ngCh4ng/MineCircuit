// 全部を試せる1つの設計図（tests/fixtures/create/plant.ts）を確かめ、データパックにして書き出す
// （docs/create-verification.md「1つの設計図で全部を試す」）。
//
//   MINECIRCUIT_PLANT_OUT      書き出すフォルダ。渡したときだけ動く。リポジトリの外にする。中身を zip にすると、データパックになる
//   MINECIRCUIT_RIGS_OUT       試験台の期待値（createTestRigsExport.test.ts が書いた expected.json）のフォルダ
//   MINECIRCUIT_FACTORIES_OUT  生産ラインの期待値（factoryRigsExport.test.ts が書いた expected.json）のフォルダ
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs
import { prepareCommands } from '../../scripts/gameCheck/prepare.mjs'
import type { CalcResult } from '../../src/calc/calcPlugin'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import type { Blueprint } from '../../src/domain/blueprint'
import { addVec3, subVec3, type Vec3 } from '../../src/domain/vec3'
import { readBlueprint } from '../../src/io/readers/readBlueprint'
import { NbtBlueprintWriter } from '../../src/io/writers/nbtBlueprintWriter'
import { copyRegion } from '../../src/edit/regionClip'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { buildPlant, type PlantPart } from '../fixtures/create/plant'
import { PLANT_AT, plantPackFiles, type PlantCheck } from './plantPack'

const OUT = process.env.MINECIRCUIT_PLANT_OUT ?? ''
const EXPECTED = [process.env.MINECIRCUIT_RIGS_OUT, process.env.MINECIRCUIT_FACTORIES_OUT]

/**
 * 計算とゲームが違うと分かっている入れ物（docs/create-verification.md の表）。計算は続けて流したときの結果で、ゲームは1個目だけを通す。
 * 物が届いても届かなくても合ったことにし、ほかの物が届いたときだけ違いにする
 */
const FIRST_ONLY: Readonly<Record<string, readonly string[]>> = { 'jam-3-spout-drain': ['minecraft:bucket'] }

const lastOf = (p: PlantPart): Vec3 => subVec3(addVec3(p.origin, p.size), [1, 1, 1])

/** 区画だけを切り出した設計図 */
function alone(bp: Blueprint, p: PlantPart): Blueprint {
  const fx = blueprintFixture({ size: p.size, dataVersion: bp.dataVersion })
  for (const { pos, cell } of copyRegion(bp, { min: p.origin, max: lastOf(p) }).cells) {
    if (cell.blockEntity) fx.place(pos, cell.state!, cell.blockEntity)
    else fx.place(pos, cell.state!)
  }
  return fx.toBlueprint()
}

/** 区画の中の回転と物の流れを、区画の中の座標で書いたもの */
function describePart(result: CalcResult, p: PlantPart, origin: Vec3): string[] {
  const at = (pos: Vec3): string => subVec3(pos, origin).join()
  const inside = (pos: Vec3): boolean => pos.every((v, k) => v >= origin[k]! && v < origin[k]! + p.size[k]!)
  return [
    ...(result.rotations ?? []).filter((r) => inside(r.pos)).map((r) => `${at(r.pos)} ${r.rpm} ${r.overloaded}`),
    ...(result.itemMoves ?? []).filter((m) => inside(m.from)).map((m) => `${at(m.from)} > ${at(m.to)} ${m.item} ${m.rate.toFixed(4)}`),
  ].sort()
}

describe('全部を試せる設計図', () => {
  it('1枚に並べて一度に計算しても、区画ごとに計算したときと同じ', { timeout: 120_000 }, async () => {
    const { bp, parts } = buildPlant()
    for (const mode of ['running', 'saved'] as const) {
      const whole = await runCreateStress(bp, { pack: null, ports: parts.flatMap((p) => [...p.ports]), mode })
      for (const p of parts.filter((x) => !x.source?.calc && (mode === 'saved') === (x.kind === 'rule'))) {
        const own = await runCreateStress(alone(bp, p), { pack: null, ports: p.ports.map((q) => ({ ...q, pos: subVec3(q.pos, p.origin) })), mode })
        expect(describePart(whole, p, p.origin), p.id).toEqual(describePart(own, p, [0, 0, 0]))
      }
    }
  })

  it.skipIf(!OUT)('データパックを書き出す', { timeout: 120_000 }, async () => {
    const { bp, parts } = buildPlant()
    const expected = new Map(EXPECTED.flatMap((dir) => JSON.parse(readFileSync(join(dir!, 'expected.json'), 'utf8')).map((r: { id: string }) => [r.id, r])))
    const checks = parts.map((p): PlantCheck => {
      const e = expected.get(p.id) as { breaks?: boolean; blocks: PlantCheck['blocks']; gone?: PlantCheck['gone']; flow?: PlantCheck['flow']; itemRuns: Pick<PlantCheck, 'drops' | 'containers'>[] } | undefined
      if (!e) throw new Error(`${p.id} の期待値がありません`)
      const move = <T extends { readonly pos: Vec3 }>(list: readonly T[] = []): T[] => list.map((x) => ({ ...x, pos: addVec3(x.pos, p.origin) }))
      return {
        number: p.number,
        id: p.id,
        title: p.title,
        origin: p.origin,
        breaks: e.breaks,
        blocks: move(e.blocks),
        gone: move(e.gone),
        drops: move(e.itemRuns[0]?.drops),
        containers: move(e.itemRuns[0]?.containers).map((c) => (FIRST_ONLY[p.id] && !c.dropped ? { ...c, items: FIRST_ONLY[p.id]!, passes: true as const } : c)),
        prepare: prepareCommands(p.id, addVec3(p.origin, PLANT_AT), false) as string[],
        ...(e.flow ? { flow: { inputs: move(e.flow.inputs), burners: move(e.flow.burners), outputs: move(e.flow.outputs) } } : {}),
      }
    })
    rmSync(join(OUT, 'pack'), { recursive: true, force: true })
    const write = (path: string, data: string | Uint8Array): void => {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), data)
    }
    const bytes = await new NbtBlueprintWriter().write(bp)
    expect((await readBlueprint('plant.nbt', bytes)).size).toEqual(bp.size)
    write('plant.nbt', bytes)
    write('pack/data/minecircuit/structures/plant.nbt', bytes)
    for (const [path, text] of Object.entries(plantPackFiles(checks, bp.size, (pos) => String(bp.get(pos)?.id)))) write(`pack/${path}`, text)
    write('plant.json', JSON.stringify(checks, null, 1))
  })
})
