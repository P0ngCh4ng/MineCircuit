// 押し出し機の計算プラグイン（docs/create-mechanical-extruder.md。#494）。回転数は、先に走った Create の結果を使う。

import type { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { cycleTicks, EXTRUDER, EXTRUDER_NAMESPACE, facingOf, filterOf, findRecipe, FULL_STACK, isFilterItem, loadExtruderConfig, outputOf, sidesOf } from './extruder'

const TICKS_PER_MINUTE = 1200
const number = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

export async function runExtruders(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const found: { readonly pos: Vec3; readonly data: RawNbt | null }[] = []
  bp.forEachBlock((pos, state) => {
    if (state.id.toString() === EXTRUDER) found.push({ pos, data: bp.blockEntityAt(pos) })
  })
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const config = await loadExtruderConfig(ctx.pack)
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const rows: CalcSummaryItem[] = []
  const rotations = new Map((ctx.earlier ?? []).flatMap((e) => e.result.rotations ?? []).map((r) => [r.pos.join(), r.overloaded ? 0 : r.rpm]))
  for (const { pos, data } of found) {
    const rpm = Math.abs(rotations.get(pos.join()) ?? 0)
    const sides = sidesOf(bp, pos, facingOf(bp.get(pos)!))
    const filter = filterOf(data)
    const output = outputOf(data)
    const show = (state: string, ...more: CalcSummaryItem[]): void => {
      const value = resolved(state, 'modpack')
      probes.push({ pos, values: [{ label: '押し出し機', value }, ...more] })
      rows.push({ label: '押し出し機', value, pos })
    }
    const warn = (message: string): void => void issues.push({ pos, severity: 'warning', message })
    if (!book) {
      log.add('Modpack のレシピがないので、押し出し機で作る物は計算していない')
      show('作る物は分からない')
      continue
    }
    if (filter !== null && isFilterItem(filter)) log.add('押し出し機のフィルターの中身は読まず、どの物も通すとみなした', pos)
    const pick = findRecipe(book, sides, filter)
    if (!pick) {
      const name = (s: (typeof sides)['left']): string => s?.id.toString() ?? '空き'
      warn(`押し出し機の左右（${name(sides.left)} と ${name(sides.right)}）と下（${name(sides.below)}）に合うレシピがありません。左右の両方に、レシピの材料のブロックか液体を置いてください。`)
      show('止まっている（合うレシピがない）')
      continue
    }
    const { recipe } = pick
    const { bonks, minSpeed, world } = recipe.extruding!
    const result = recipe.results[0]!
    if (!pick.known) log.add(`押し出し機の同じ材料のレシピが 2 つ以上あり、ゲームがどれを使うか分からない。${result.item} とみなした`, pos)
    if (world.length > 0) log.add(`押し出し機のレシピの、高さかバイオームの条件（${world.join('、')}）は満たしているとみなした`, pos)
    const making: CalcSummaryItem = { label: '作る物', value: resolved(`${result.item}${result.count > 1 ? ` ${result.count} 個ずつ` : ''}`, 'modpack') }
    if (output && output.id !== result.item) {
      warn(`押し出し機に別の物（${output.id}）が残っています。取り出すまで、${result.item} は作れません。`)
      show('止まっている（別の物が残っている）', making)
      continue
    }
    if (output?.count === FULL_STACK) {
      warn(`押し出し機に ${result.item} が ${FULL_STACK} 個たまって、止まっています。ホッパーかファンネルで取り出してください。`)
      show('止まっている（いっぱい）', making)
      continue
    }
    const ticks = cycleTicks(rpm, config.cycle)
    if (ticks === null) {
      show('止まっている（回っていない）', making)
      continue
    }
    if (rpm < minSpeed) {
      warn(`押し出し機で ${result.item} を作るには ${number(minSpeed)} RPM が要ります（今は ${number(rpm)} RPM）。`)
      show('止まっている（遅い）', making)
      continue
    }
    const perMinute = (TICKS_PER_MINUTE / (ticks * Math.max(1, bonks))) * result.count * result.chance
    if ((FULL_STACK - (output?.count ?? 0)) % result.count !== 0) log.add(`押し出し機は、ちょうど ${FULL_STACK} 個のときだけ止まる。${result.count} 個ずつ増えると ${FULL_STACK} 個にならず、取り出さなくても止まらない`, pos)
    show(`${result.item} を 1 分に ${number(perMinute)} 個`, making, { label: '1 回', value: resolved(`${ticks} tick${bonks > 1 ? `（${bonks} 回押して 1 つ）` : ''}`, 'modpack') })
  }
  return { summary: rows, issues, assumptions: log.list(), probes }
}

export const extruderPlugin = (): CalcPlugin => ({
  id: 'createextruder',
  label: 'Create Mechanical Extruder の機械',
  portKinds: [],
  supports: (bp) => bp.namespaces.has(EXTRUDER_NAMESPACE),
  run: runExtruders,
})
