// 電線を張るときの規則（CA-WIRE-LENGTH・CA-WIRE-LARGE）を、ゲームと比べるための書き出し（docs/create-verification.md「電気をゲームと比べる」。#237）。
// 1つ目の接続を選んだ記録を付けた電線のスプールを、デプロイヤーに2つ目の接続へ使わせる。
// 環境変数 MINECIRCUIT_WIRES_OUT を渡したときだけ、版ごとの .json を書き出す。比べるのは scripts/gameCheck/place.mjs。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runCreateAdditionPower } from '../../src/calc/createaddition/createAdditionPowerPlugin'
import type { Vec3 } from '../../src/domain/vec3'
import { nbt } from '../../src/domain/nbt'
import { blueprintFixture, state } from '../fixtures/blueprintFixture'

const OUT = process.env.MINECIRCUIT_WIRES_OUT ?? ''
const VERSIONS = [
  { name: 'fabric-1.18', dataVersion: 2975, connectors: ['connector'], spools: ['copper', 'gold', 'festive'] },
  { name: '1.20.1', dataVersion: 3465, connectors: ['connector', 'small_light_connector', 'large_connector'], spools: ['copper', 'gold', 'electrum', 'festive'] },
  { name: '1.7', dataVersion: 3955, connectors: ['connector', 'small_light_connector', 'large_connector'], spools: ['copper', 'gold', 'electrum', 'festive'] },
] as const
/** 生データの電線の種類 */
const WIRE_TYPES = { copper: 0, gold: 1, electrum: 2, festive: 3 } as const
/** 長さの上限（小さい接続と大きい接続）をまたぐ、2つの接続の差 */
const OFFSETS: readonly Vec3[] = [
  [3, 0, 0],
  ...[12, 16, 32].flatMap((n): Vec3[] => [
    [n, 0, 0], [n + 1, 0, 0], [0, 0, n], [0, 0, n + 1], [0, -n, 0], [0, -n - 1, 0],
    // 斜め。上限と同じ長さの整数の組はないので、すぐ内側とすぐ外側
    [n, 0, 1], [n / 2, -n / 2, Math.floor((n * 11) / 16)], [n / 2, -n / 2, Math.floor((n * 11) / 16) + 1],
  ]),
]
const FROM_Y = 34

const wire = (offset: Vec3, type: number) =>
  nbt.compound({ nodes: nbt.list('compound', [nbt.compound({ x: nbt.int(offset[0]), y: nbt.int(offset[1]), z: nbt.int(offset[2]), type: nbt.int(type), id: nbt.int(0), other: nbt.int(0) })]) })

async function wireCases({ dataVersion, connectors, spools }: (typeof VERSIONS)[number]) {
  const cases = []
  for (const from of connectors) {
    for (const to of connectors) {
      for (const spool of spools) {
        for (const offset of OFFSETS) {
          const target: Vec3 = [0, FROM_Y, 0]
          const first: Vec3 = [offset[0], FROM_Y + offset[1], offset[2]]
          const connector = (id: string) => state(`createaddition:${id}`, id === 'small_light_connector' ? { facing: 'down', mode: 'none', powered: 'false' } : { facing: 'down', mode: 'none' })
          const back: Vec3 = [-offset[0], -offset[1], -offset[2]]
          const bp = blueprintFixture({ dataVersion })
            .place(first, `createaddition:${from}`, { facing: 'down', mode: 'none' }, wire(back, WIRE_TYPES[spool]))
            .place(target, `createaddition:${to}`, { facing: 'down', mode: 'none' }, wire(offset, WIRE_TYPES[spool]))
            .toBlueprint()
          const { issues } = await runCreateAdditionPower(bp, { pack: null, ports: [] })
          const problems = issues.filter((i) => i.severity === undefined && /張れません|つなげません/.test(i.message))
          const under = ([x, y, z]: Vec3): Vec3 => [x, y - 1, z]
          cases.push({
            id: `wire ${from} ${to} ${spool} ${offset.join(',')}`,
            cells: [
              { pos: under(first), state: 'minecraft:stone' },
              { pos: under(target), state: 'minecraft:stone' },
              { pos: first, state: connector(from).key },
              { pos: target, state: connector(to).key },
              { pos: [1, FROM_Y + 2, 0], state: 'create:creative_motor[facing=west]', rpm: 256 },
            ],
            deployer: { pos: [0, FROM_Y + 2, 0], state: 'create:deployer[axis_along_first=true,facing=down]' },
            item: `createaddition:${spool}_spool`,
            wireFrom: first,
            expected: [],
            placed: problems.length === 0,
          })
        }
      }
    }
  }
  return cases
}

describe('電線の張り方の書き出し', () => {
  it.each(VERSIONS)('$name：張れるものと張れないものの両方がある', async (v) => {
    const cases = await wireCases(v)
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length)
    expect(new Set(cases.map((c) => c.placed))).toEqual(new Set([true, false]))
    if (!OUT) return
    mkdirSync(OUT, { recursive: true })
    writeFileSync(join(OUT, `${v.name}.json`), JSON.stringify(cases))
  })
})
