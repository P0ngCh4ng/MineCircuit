// 当たり判定の表（collision.ts）を、ゲームのクラスが答えた全部の状態と照らす（TP-NO-COLLISION・TP-HOPPER-COVERED）。
// 環境変数 MINECIRCUIT_COLLISION に、scripts/gameCheck/Collision.java が書き出したファイル（コンマ区切り）を渡したときだけ動く。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isFullCube, letsMachineThrough } from '../../src/calc/create/collision'
import { BlockState } from '../../src/domain/blockState'
import { ResourceLocation } from '../../src/domain/resourceLocation'

const FILES = (process.env.MINECIRCUIT_COLLISION ?? '').split(',').filter(Boolean)
/** 動いている途中のピストン。形は、設計図に残らない動きの途中の値で決まる */
const SKIP = new Set(['minecraft:moving_piston'])

function parseLine(line: string): { shape: string; state: BlockState } {
  const m = /^([012]) Block\{(.+?)\}(?:\[(.*)\])?$/.exec(line)
  if (!m) throw new Error(`読めない行：${line}`)
  const props = (m[3] ?? '').split(',').filter(Boolean).map((p) => p.split('=') as [string, string])
  return { shape: m[1]!, state: new BlockState(ResourceLocation.parse(m[2]!), Object.fromEntries(props)) }
}

describe.skipIf(FILES.length === 0)('当たり判定をゲームと照らす', () => {
  it.each(FILES)('%s', (file) => {
    const states = readFileSync(file, 'utf8').trim().split('\n').map(parseLine).filter(({ state }) => !SKIP.has(String(state.id)))
    expect(states.length).toBeGreaterThan(20_000)
    expect(states.filter(({ shape, state }) => letsMachineThrough(state) !== (shape === '0')).map(({ state }) => state.key)).toEqual([])
    // 分からない（null）は、仮定に載せるので違いに数えない
    const wrong = states.filter(({ shape, state }) => {
      const full = isFullCube(state)
      return full !== null && full !== (shape === '2')
    })
    expect(wrong.map(({ state }) => state.key)).toEqual([])
  })
})
