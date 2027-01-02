// 全部を試せる設計図の Create の区画の期待値（plantExport.test.ts と forgePlantExport.test.ts が使う）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error 型のない .mjs
import { prepareCommands } from '../../scripts/gameCheck/prepare.mjs'
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import type { PlantPart } from '../fixtures/create/plant'
import { PLANT_AT, type PlantCheck } from './plantPack'

/**
 * 計算とゲームが違うと分かっている入れ物（docs/create-verification.md の表）。計算は続けて流したときの結果で、ゲームは1個目だけを通す。
 * 物が届いても届かなくても合ったことにし、ほかの物が届いたときだけ違いにする
 */
const FIRST_ONLY: Readonly<Record<string, readonly string[]>> = { 'jam-3-spout-drain': ['minecraft:bucket'] }

/** dirs は、試験台と生産ラインの期待値（expected.json）のフォルダ。parts の origin は、PLANT_AT から見た位置 */
export function createChecks(parts: readonly PlantPart[], dirs: readonly string[], forge: boolean): PlantCheck[] {
  const expected = new Map(dirs.flatMap((dir) => JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')).map((r: { id: string }) => [r.id, r])))
  return parts.map((p): PlantCheck => {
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
      prepare: prepareCommands(p.id, addVec3(p.origin, PLANT_AT), false, forge ? 'forge' : 'fabric') as string[],
      ...(e.flow ? { flow: { inputs: move(e.flow.inputs), burners: move(e.flow.burners), outputs: move(e.flow.outputs) } } : {}),
    }
  })
}
