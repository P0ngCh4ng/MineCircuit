// TechReborn の比べる処理（scripts/gameCheck/techRebornCompare.mjs）が、違いを見落とさないこと。
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { compareTechReborn } from '../../scripts/gameCheck/techRebornCompare.mjs'

const SIX = [32, 32, 32, 32, 32, 32]
const ZERO = [0, 0, 0, 0, 0, 0]
const device = (more = {}) => ({
  pos: [0, 0, 0], id: 'grinder', kind: 'machine', capacity: 1000, input: SIX, output: ZERO, shape: true, heat: 40, use: 2, supply: 'enough',
  process: 'recipe', job: { recipe: 't:r', ticks: 100, power: 2, uncertain: false }, starved: false, ...more,
})
const rig = (more = {}, devices = [device()]) => [{ id: 'r', devices, cables: [[9, 0, 0]], runsOut: false, made: null, sunk: null, used: null, ...more }]
/** 199 tick 動いた機械の行。start と end は同じ */
const LINE = { capacity: '1000', input: SIX.join(), output: ZERO.join(), shape: 'true', heat: '40', recipe: 't:r', ticks: '100', power: '2', start: '500', end: '500', ran: '198', faces: '1,1,1,1,1,1' }
const line = (more = {}, at = '0,0,0'): string => `x: DEV ${at}|${Object.values({ ...LINE, ...more }).join('|')}`
const compare = (rigs: unknown[], lines: string[]) => compareTechReborn(rigs, lines, (_i: number, p: number[]) => p)

describe('TechReborn の比べる処理', () => {
  it('全部合えば違いはない', () => {
    expect(compare(rig({ used: 1.98, made: 1.98 }), [line(), 'CABLES 9,0,0|0|0']).differ).toEqual([])
  })

  it.each([
    ['ためられる量', { capacity: '999' }],
    ['入力の上限', { input: '32,32,32,32,32,0' }],
    ['出力の上限', { output: '1,0,0,0,0,0' }],
    ['形', { shape: 'false' }],
    ['熱', { heat: '41' }],
    ['レシピ', { recipe: 't:other' }],
    ['要る tick', { ticks: '101' }],
    ['1 tick の電気', { power: '3' }],
    ['動いた tick', { ran: '150' }],
  ])('%s の違いを出す', (text, more) => {
    expect(compare(rig(), [line(more)]).differ.join()).toContain(text)
  })

  it('行がないブロックと、読めないブロックを出す', () => {
    expect(compare(rig(), []).differ.join()).toContain('行がない')
    expect(compare(rig(), ['DEV 0,0,0|missing minecraft:air']).differ.join()).toContain('missing')
  })

  it('動かないはずの機械が動いた違いと、電気の量の違いを出す', () => {
    expect(compare(rig({}, [device({ job: null })]), [line({ recipe: '' })]).differ.join()).toContain('動いたか')
    expect(compare(rig({ made: 10 }), [line()]).differ.join()).toContain('作った量')
    expect(compare(rig({ used: 5 }), [line()]).differ.join()).toContain('使った量')
    const sink = { ...device({ id: 'adjustable_su', kind: 'storage', process: undefined, job: undefined }) }
    expect(compare(rig({ sunk: 32 }, [sink]), [line()]).differ.join()).toContain('届いた量')
  })

  it('電気が足りないときは、計算より多く使ったときだけ違いとする', () => {
    const short = [device({ supply: 'short' })]
    expect(compare(rig({ used: 1.98 }, short), [line({ ran: '50' })]).differ).toEqual([])
    expect(compare(rig({ used: 0.5 }, short), [line()]).differ.join()).toContain('使った量')
  })
})
