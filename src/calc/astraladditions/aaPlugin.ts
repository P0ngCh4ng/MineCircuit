// Astral Additions の計算プラグイン（docs/astral-additions.md。#464）。
// 出すのは、圧縮装置（desizer）が組み上がっているかと、正面のブロックからできる物。ホッパーと扇風機の加工は Create の計算が出す（aaTransport.ts）。

import type { Blueprint } from '../../domain/blueprint'
import { HORIZONTAL_DIRECTIONS, type Direction } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AssumptionLog } from '../assumptionLog'
import type { CalcContext, CalcIssue, CalcPlugin, CalcProbe, CalcResult, CalcSummaryItem } from '../calcPlugin'
import { resolved } from '../provenance'
import { orderChoiceText } from '../recipeOrder'
import { cellItem, desizerCells, desizerRecipes, wrongCasings } from './aaDesizer'

export const AA_PLUGIN_ID = 'astraladditions'
const CONTROLLER = 'astraladditions:desizer_controller'

export function astralAdditionsPlugin(): CalcPlugin {
  return { id: AA_PLUGIN_ID, label: 'Astral Additions', portKinds: [], supports: (bp) => bp.namespaces.has('astraladditions') && controllers(bp).length > 0, run: runAstralAdditions }
}

function controllers(bp: Blueprint): { pos: Vec3; facing: Direction }[] {
  const list: { pos: Vec3; facing: Direction }[] = []
  for (const region of bp.regions) {
    region.forEachBlock((x, y, z, state) => {
      const pos = addVec3([x, y, z], region.offset)
      const facing = HORIZONTAL_DIRECTIONS.find((d) => d === state.properties.facing)
      // 重なる位置は、先のリージョンだけを使う
      if (state.id.toString() === CONTROLLER && facing && bp.locate(pos)?.region === region) list.push({ pos, facing })
    })
  }
  return list
}

export async function runAstralAdditions(bp: Blueprint, ctx: CalcContext): Promise<CalcResult> {
  const book = (await ctx.pack?.recipeBook?.()) ?? null
  const log = new AssumptionLog()
  const issues: CalcIssue[] = []
  const probes: CalcProbe[] = []
  const value = (label: string, text: string): CalcSummaryItem => ({ label, value: resolved(text, 'modpack') })
  const list = controllers(bp)
  if (!book) log.add('Modpack のレシピがないので、圧縮装置でできる物は計算していない')
  let built = 0
  for (const { pos, facing } of list) {
    const wrong = wrongCasings(bp, pos, facing)
    if (wrong.length > 0) {
      issues.push({ pos, severity: 'warning', message: `圧縮装置が組み上がっていません。周りの 8 つの枠のうち ${wrong.length} つがないか、形が合いません。枠を置いてから、制御装置を置き直してください。` })
      probes.push({ pos, values: [value('圧縮装置', '組み上がっていない')] })
      continue
    }
    built++
    const items = desizerCells(pos, facing).map((p) => cellItem(bp, p))
    const blocks = items.filter((i) => i !== null).length
    const values = [value('圧縮装置', '組み上がっている'), value('正面のブロック', `${blocks} / 27`)]
    probes.push({ pos, values })
    if (!book || blocks === 0) continue
    const order = desizerRecipes(book, items)
    const recipe = order.recipes[0]
    if (!recipe) {
      values.push(value('できる物', 'なし（合うレシピがない）'))
      issues.push({ pos, severity: 'warning', message: '圧縮装置の正面のブロックに合うレシピがありません。このまま信号を送ると、正面のブロックが壊れて落ちます。' })
      continue
    }
    if (order.recipes.length > 1) log.add(`圧縮装置の正面のブロックに合うレシピが ${order.recipes.length} つあるので、${orderChoiceText(order)}`, pos)
    values.push(value('できる物', `${recipe.results[0]!.item} 1 個（信号を送るたびに 1 回）`))
  }
  return { summary: [value('圧縮装置', `${built} / ${list.length} 台が組み上がっている`)], issues, probes, assumptions: log.list() }
}
