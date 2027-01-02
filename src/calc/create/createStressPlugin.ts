// Create の応力の計算プラグイン（docs/create-stress.md、docs/design.md「例：Createの応力プラグイン」）。
// 輸送量と処理時間（docs/create-throughput.md）もプローブに出す。

import { BlockState } from '../../domain/blockState'
import { ResourceLocation } from '../../domain/resourceLocation'
import type { Blueprint } from '../../domain/blueprint'
import type { Vec3 } from '../../domain/vec3'
import type { ScriptRunSummary } from '../../io/modpack/kubejsScripts/scriptTypes'
import type { RecipeBook } from '../../io/modpack/recipes'
import { AssumptionLog } from '../assumptionLog'
import { dataPackAssumptions } from '../dataPackAssumptions'
import type {
  CalcContext,
  CalcIssue,
  CalcModpack,
  CalcPlugin,
  CalcProbe,
  CalcResult,
  CalcRotation,
  CalcSummaryItem,
  SpeedLevel,
} from '../calcPlugin'
import { resolved, type Provenance } from '../provenance'
import { AddonBlueprint } from './addonView'
import { loadAddonTables, settleAddons, transformAddonBlockEntity, transformAddonState, type CreateKineticAddon } from './createAddons'
import { loadCreateConfig } from './createConfig'
import { MAX_BOILER_LEVEL } from './createDefaults'
import { BoilerWaterFlow } from './createRunning'
import { CREATE_BASIC_BLOCKS } from './createBasicBlocks'
import { CREATE_BELT_TOOL } from './createBeltTool'
import { createBlockSettings } from './createBlockSettings'
import { createTags } from './createBlockTags'
import { completeCreateState } from './createDefaultStates'
import { orientForPlacement, placementHelper, placementProblem, tunnelProblem } from './createPlacement'
import { transformCreateBlockEntity, transformCreateState } from './createTransform'
import { createRulesOf } from './createVersion'
import { fluidMachineFlow, liquidBurnerHeats, type FluidRanges, type PipeExtras } from './spoutDrain'
import { MOTION_UNVERIFIED } from './createUnverified'
import { kineticThroughputValues, staticThroughputValues, TICKS_PER_SECOND, type ThroughputEnv } from './createThroughput'
import { CreateValueResolver } from './createValueResolver'
import { flowLinks, withItemPathLinks } from './flowLinks'
import { bottleneckValue, itemPathValues, lineSummary, traceItemPaths, type ItemPathRecord, type LineFlow } from './createItemPath'
import {
  CREATE_STRESS_PLUGIN_ID,
  ITEM_INPUT_PORT_KIND,
  KineticGraph,
  formatNumber,
  weakerSource,
  type KineticEvaluation,
} from './kineticGraph'

/** addons は Create のアドオンの回るブロックの表（#276。createAddons.ts）。登録の場所（calc/builtinPlugins.ts）が渡す */
export function createStressPlugin(addons: readonly CreateKineticAddon[] = []): CalcPlugin {
  return {
    id: CREATE_STRESS_PLUGIN_ID,
    label: 'Create の応力と処理',
    portKinds: [
      {
        kind: 'rotation-source',
        label: '回転の供給',
        description: '面の向こうに動力源を置きます。回転数の + / − は、面の軸の正の向きが基準です。',
        params: [
          { key: 'rpm', label: '回転数', unit: 'RPM', defaultValue: 16, min: -256, max: 256 },
          { key: 'capacity', label: '供給', unit: 'SU', defaultValue: 4096, min: 0 },
        ],
      },
      {
        kind: 'rotation-load',
        label: '回転の負荷',
        description: '面の向こうに負荷を置きます。応力（SU）か、1 RPM あたりの応力（SU/RPM）のどちらかを入れます。',
        params: [
          { key: 'stress', label: '応力', unit: 'SU', defaultValue: 256, min: 0, optional: true },
          { key: 'impact', label: '1 RPM あたりの応力', unit: 'SU/RPM', defaultValue: 4, min: 0, optional: true },
        ],
      },
      {
        kind: ITEM_INPUT_PORT_KIND,
        label: '物の入口',
        description:
          '面の向こうから物が入ってきます。物の通り道（ベルト・ファンネル・シュート・機械アームなど）をたどり、機械ごとに届く物とレシピを決めます。',
        params: [{ key: 'rate', label: '入る数', unit: '個/秒', defaultValue: 1, min: 0 }],
        itemParams: [{ key: 'item', label: 'アイテム' }],
      },
    ],
    supports: (bp: Blueprint, _pack: CalcModpack | null) => 
      bp.namespaces.has('create') || addons.some((a) => !a.passive && bp.namespaces.has(a.namespace)),
    run: (bp: Blueprint, ctx: CalcContext) => runCreateStress(bp, ctx, addons),
    orientForPlacement,
    placementProblem,
    placementHelper,
    completeState: completeCreateState,
    blockSettings: createBlockSettings,
    exportState: createExportState,
    connectTools: [CREATE_BELT_TOOL],
    basicBlocks: CREATE_BASIC_BLOCKS,
    transformState: (state, t, near) => transformCreateState(state, t, near) ?? transformAddonState(addons, state, t),
    transformBlockEntity: (state, be, t, from, to, source) => transformCreateBlockEntity(state, be, t, from, to, source) ?? transformAddonBlockEntity(addons, state, be, t),
  }
}

/** 蒸気エンジンの軸（powered_shaft）はアイテムがなく、キャノンが置けない。ふつうの軸なら置けて、エンジンが元のブロックに変える */
export function createExportState(state: BlockState): BlockState | null {
  return state.id.toString() === 'create:powered_shaft' ? new BlockState(ResourceLocation.parse('create:shaft'), state.properties) : null
}

export async function runCreateStress(bp: Blueprint, ctx: CalcContext, addons: readonly CreateKineticAddon[] = []): Promise<CalcResult> {
  const log = new AssumptionLog()
  const lookup = await loadCreateConfig(ctx.pack)
  if (!lookup.config) {
    log.add(
      ctx.pack
        ? 'Modpack に create-server.toml がないので、Create の内蔵の初期値を使った'
        : 'Modpack がないので、Create の内蔵の初期値を使った',
    )
  } else if (lookup.candidates.length > 1) {
    log.add(`create-server.toml が ${lookup.candidates.length} つあるので、${lookup.config.path} を使った`)
  }
  const values = new CreateValueResolver(lookup.config)
  const addonTables = await loadAddonTables(addons, bp, ctx.pack)
  for (const table of addonTables.values()) for (const note of table.notes) log.add(note)
  // 物・液体の通り道と熱は、アドオンのブロックの見方を付けた設計図で計算する（#364）
  const view = new AddonBlueprint(bp, addonTables)
  for (const [id, reason] of view.unhandled) log.add(`${id}：${reason}`)
  const mode = ctx.mode ?? 'saved'
  const maxRotationSpeed = values.maxRotationSpeed()
  const disableStress = values.disableStress()
  // 動かしたときのボイラーの水は、ポンプの回転数で決まる（#315。ST-RUN-BOILER-WATER-FLOW）
  const rules = createRulesOf(bp, ctx.pack?.modVersions?.().create ?? null)
  const boilerWater = new BoilerWaterFlow(values.pumpRange().value, true, values.pipesPlaceFluidSources().value, rules.cauldrons)
  // Modpack のレシピの本のブロックのタグ（#313。ST-RUN-TAGS）。回転のつながりを作る前に読む
  const recipes = await loadRecipes(ctx, log)
  const tags = createTags(recipes)
  const ranges: FluidRanges = { pumpRange: values.pumpRange().value, hosePulleyRange: values.hosePulleyRange().value }
  const fluidExtra: PipeExtras = { book: recipes, tags, placeSources: values.pipesPlaceFluidSources().value, cauldrons: rules.cauldrons, listFilterNbt: rules.listFilterNbt }
  boilerWater.liquidHeats = (speed) => liquidBurnerHeats(view, speed, ranges, fluidExtra)
  const solve = () => {
    const g = KineticGraph.build(view, ctx.ports, values, log, mode, addonTables, boilerWater, tags)
    return { graph: g, evaluation: g.evaluate({ maxRotationSpeed: maxRotationSpeed.value, disableStress: disableStress.value }) }
  }
  let { graph, evaluation } = solve()
  // アドオンの表が回転の結果で答えを変えたら、計算し直す（#286。電気が足りない Crafts & Additions のモーターを止める）
  while (settleAddons(addonTables, runningSpeeds(graph, evaluation), mode, overloadedNodes(graph, evaluation))) ({ graph, evaluation } = solve())
  // ポンプで水を送るボイラーがあれば、回転の結果のポンプの回転数で水の量を決め、段階が変わらなくなるまで計算し直す
  // 段階が下がるとエンジンの回転数も下がる（増えはしない）ので、段階は下がる一方で、組ごとに 18 回までに決まる
  let before = [...boilerWater.levels].join(';')
  // 液体を燃やすバーナーの熱も、ポンプの回転数で決まるので、もう一度計算する（AD-CA-BURNING）
  const again = boilerWater.levels.size > 0 || view.fluidMachines.some((m) => m.machine.heat)
  const rounds = MAX_BOILER_LEVEL * boilerWater.levels.size + (again ? 1 : 0)
  for (let round = 0; round < rounds; round++) {
    boilerWater.speed = runningSpeeds(graph, evaluation)
    ;({ graph, evaluation } = solve())
    const now = [...boilerWater.levels].join(';')
    if (now === before) break
    before = now
  }
  for (const n of boilerWater.notes) log.add(n.message, n.pos)
  if (disableStress.value) log.add('設定で応力が切ってある（disableStress）ので、過負荷にならない')

  const rpmAt = runningSpeeds(graph, evaluation)
  // 物の通り道（docs/create-throughput.md「物の通り道（#127）」）。届く物は、処理時間のレシピを決めるのにも使う
  const path = traceItemPaths(
    ctx.ports.filter((p) => p.kind === ITEM_INPUT_PORT_KIND),
    {
      bp: view,
      recipes,
      log,
      rpmAt,
      bulkPressing: values.bulkPressing().value,
      bulkCutting: values.bulkCutting().value,
      extractionTimer: values.extractionTimer().value,
      fluidRanges: ranges,
      pipesPlaceFluidSources: values.pipesPlaceFluidSources().value,
      rules,
      recipeSettings: values.recipeSettings(),
    },
  )
  const env: ThroughputEnv = { bp, values, recipes, log, pathItems: (pos) => path.itemsAt(pos), pathSteps: (pos) => path.stepRecipesAt(pos) }
  const flow = flowLinks(bp, graph, rpmAt)
  const fluidEnv = { log, ranges, extra: fluidExtra }
  const machines = withFluidMachines([...probes(graph, evaluation, env), ...staticProbes(bp, env)], view, rpmAt, fluidEnv)
  const allProbes = withBottleneck(withItemPath(machines, path.records), path.line)

  return {
    // 生産ラインの行は、ネットワークの行の前（まとめのすぐ後）に出す
    summary: withLine(summarize(graph, evaluation, disableStress.source), path.line),
    issues: [...evaluation.issues, ...placementIssues(bp), ...path.issues],
    assumptions: log.list(),
    probes: allProbes,
    rotations: rotations(graph, evaluation, values),
    speedLevelNote: speedLevelNote(values),
    links: withItemPathLinks(flow.links, path.records),
    itemMoves: path.moves,
    itemMovesUnverified: MOTION_UNVERIFIED,
    sources: flow.sources,
  }
}

/** その位置の回るブロックのネットワークが、応力が足りずに止まっているか */
function overloadedNodes(graph: KineticGraph, ev: KineticEvaluation): (pos: Vec3) => boolean {
  const stopped = new Set<string>()
  graph.nodes.forEach((node, i) => {
    const r = ev.nodes[i]!
    if (ev.networks[r.network]!.overloaded && r.theoreticalSpeed !== 0) stopped.add(node.pos.join(','))
  })
  return (pos) => stopped.has(pos.join(','))
}

/** 回るブロックの、動いているときの回転数（過負荷・回転数が足りないなら 0）。回るブロックでなければ null */
function runningSpeeds(graph: KineticGraph, ev: KineticEvaluation): (pos: Vec3) => number | null {
  const speeds = new Map<string, number>()
  graph.nodes.forEach((node, i) => {
    if (node.portId !== null) return
    const r = ev.nodes[i]!
    const stopped = ev.networks[r.network]!.overloaded && r.theoreticalSpeed !== 0
    const tooSlow = node.minSpeed > 0 && Math.abs(r.speed) < node.minSpeed
    speeds.set(node.pos.join(','), stopped || tooSlow ? 0 : r.speed)
  })
  /* v8 ignore next -- 物の通り道と扇風機の風が回転数を聞くのは回るブロックの位置だけ。ゲームはその向きのプロパティを必ず残すので、どれもノードになる */
  return (pos) => speeds.get(pos.join(',')) ?? null
}

/** 物の通り道の値をプローブに足す。同じ見出し（「レシピ」）は物の通り道の方で置き換える。プローブがない位置には足す */
function withItemPath(list: CalcProbe[], records: readonly ItemPathRecord[]): CalcProbe[] {
  const result = [...list]
  for (const record of records) {
    const values = itemPathValues(record)
    /* v8 ignore if -- 物の通り道の記録は、届く物・レシピ・溜まる物・メモのどれかを必ず持つ */
    if (values.length === 0) continue
    const i = result.findIndex((p) => p.pos.join() === record.pos.join())
    if (i < 0) {
      result.push({ pos: [record.pos[0], record.pos[1], record.pos[2]], values })
      continue
    }
    const probe = result[i]!
    const labels = new Set(values.map((v) => v.label))
    result[i] = { ...probe, values: [...probe.values.filter((v) => !labels.has(v.label)), ...values] }
  }
  return result
}

/** アドオンの液体の機械のプローブに、使う液体とできる液体の量を足す（AD-ES-FLUID・AD-CA-BURNING） */
function withFluidMachines(
  list: CalcProbe[],
  view: AddonBlueprint,
  rpmAt: (pos: Vec3) => number | null,
  env: { readonly ranges: FluidRanges; readonly extra: PipeExtras; readonly log: AssumptionLog },
): CalcProbe[] {
  const result = [...list]
  for (const m of view.fluidMachines) {
    const flow = fluidMachineFlow(view, m, rpmAt, env.ranges, env.extra)
    if (flow.assumption) env.log.add(flow.assumption, m.pos)
    const rate = (perTick: number): string => `${formatNumber(perTick * TICKS_PER_SECOND)} mB/秒`
    const made = flow.fluid !== null ? ` → ${flow.fluid} ${rate(flow.madePerTick)}` : ''
    const text = flow.stopped ?? `${flow.input} ${rate(flow.usedPerTick)}${made}`
    const value: CalcSummaryItem = { label: '液体の処理', value: resolved(text, flow.recipe ? 'modpack' : 'virtual') }
    const i = result.findIndex((p) => p.pos.join() === m.pos.join())
    if (i < 0) result.push({ pos: [m.pos[0], m.pos[1], m.pos[2]], values: [value] })
    else result[i] = { ...result[i]!, values: [...result[i]!.values, value] }
  }
  return result
}

/** まとめの次に「生産ライン」の行を入れる（#168） */
function withLine(rows: CalcSummaryItem[], line: LineFlow | null): CalcSummaryItem[] {
  if (!line) return rows
  return [...rows.slice(0, 1), lineSummary(line), ...rows.slice(1)]
}

/** 律速の機械のプローブに「律速」の値を足す（#168） */
function withBottleneck(list: CalcProbe[], line: LineFlow | null): CalcProbe[] {
  const value = line && bottleneckValue(line)
  const b = line?.bottleneck
  if (!value || !b) return list
  return list.map((p) => (p.pos.join() === b.pos.join() ? { ...p, values: [...p.values, value] } : p))
}

/** Modpack のレシピ（docs/create-throughput.md「レシピ」）。読めなければ null（初期値で計算する） */
async function loadRecipes(ctx: CalcContext, log: AssumptionLog): Promise<RecipeBook | null> {
  const pack = ctx.pack
  if (!pack?.recipeBook) return null
  try {
    const book = await pack.recipeBook()
    if (book.scripts) for (const message of scriptAssumptions(book.scripts)) log.add(message)
    // データパック（TP-RECIPE-DATAPACKS。#334）
    if (book.dataPacks) for (const message of dataPackAssumptions(book.dataPacks)) log.add(message)
    return book
  } catch {
    log.add('Modpack のレシピを読めなかったので、処理時間は Create の初期値で計算した')
    return null
  }
}

/** 仮定に載せる、ほかの項目の数 */
const LISTED = 8

function listed(items: readonly string[]): string {
  const shown = items.slice(0, LISTED).join('、')
  return items.length > LISTED ? `${shown}、ほか ${items.length - LISTED} 件` : shown
}

/** KubeJS のスクリプトを動かした結果の仮定（docs/create-throughput.md「KubeJS のスクリプトのレシピ」） */
export function scriptAssumptions(summary: ScriptRunSummary): string[] {
  if (summary.failed !== null) return [`KubeJS のスクリプトを使えなかった（${summary.failed}）。スクリプトのレシピは入っていない`]
  const messages: string[] = []
  if (summary.added + summary.removed + summary.replaced > 0) {
    messages.push(
      `KubeJS のスクリプトのレシピは、アプリの中で作り物の KubeJS を使って集めた。ゲームと違うことがある（足す ${summary.added}・消す ${summary.removed}・置き換える ${summary.replaced}）`,
    )
  }
  if (summary.unsupported.length > 0) {
    messages.push(`KubeJS のスクリプトの呼び出しのうち、アプリで再現しないもの：${listed(summary.unsupported.map((u) => `${u.name}（${u.count} 回）`))}`)
  }
  if (summary.errors.length > 0) {
    messages.push(`KubeJS のスクリプトでエラーが起きた所は、その残りを飛ばした：${listed(summary.errors.map((e) => `${e.path}（${e.message}）`))}`)
  }
  return messages
}

/** 回らないブロック（ファンネル・シュート）のプローブ。回転のネットワークはない */
function staticProbes(bp: Blueprint, env: ThroughputEnv): CalcProbe[] {
  const result: CalcProbe[] = []
  bp.regions.forEach((region) => {
    const [ox, oy, oz] = region.offset
    region.forEachBlock((x, y, z, state) => {
      if (state.id.namespace !== 'create') return
      const pos: [number, number, number] = [x + ox, y + oy, z + oz]
      const values = staticThroughputValues(pos, state.id.toString(), env)
      if (values) result.push({ pos, values })
    })
  })
  return result
}

/** 設置の規則に合わないブロック。歯車（#121）とトンネル（TP-TUNNEL-CASING、#285） */
function placementIssues(bp: Blueprint): CalcIssue[] {
  const issues: CalcIssue[] = []
  bp.regions.forEach((region) => {
    const [ox, oy, oz] = region.offset
    region.forEachBlock((x, y, z, state) => {
      const pos: [number, number, number] = [x + ox, y + oy, z + oz]
      const problem = placementProblem(bp, pos, state) ?? tunnelProblem(bp, pos, state)
      if (problem) issues.push({ pos, message: `この位置は設置の規則に合いません。${problem}` })
    })
  })
  return issues
}

/**
 * ネット一覧（docs/create-stress.md「結果の形」、#152）。先頭に集計、続けてネットワークごとに1行。
 * 別々のネットワークの使用と供給は足さない（過負荷が合計の余裕に隠れるため）
 */
function summarize(graph: KineticGraph, ev: KineticEvaluation, settingSource: Provenance): CalcSummaryItem[] {
  const rows: CalcSummaryItem[] = []
  let overloaded = 0
  let stopped = 0
  let source: Provenance = settingSource
  for (const net of ev.networks) {
    const blocks = net.nodes.filter((i) => graph.nodes[i]!.portId === null)
    // 仮の入出力だけのネットワークはない（つなぐ先のブロックと同じネットワークになる）が、念のため除く
    /* v8 ignore if -- 仮の入出力は、つなぐ先のブロックと同じネットワークに入る */
    if (blocks.length === 0) continue
    if (net.overloaded) overloaded++
    else if (net.maxSpeed === 0) stopped++
    source = weakerSource(source, net.source)
    const sources = net.nodes.filter((i) => graph.nodes[i]!.source !== null).length
    const loads = net.nodes.filter((i) => ev.nodes[i]!.stress !== 0 || graph.nodes[i]!.fixedStress !== null).length
    const margin = net.capacity - net.stress
    const marginText = margin >= 0 ? `余裕 ${formatNumber(margin)} SU` : `足りない ${formatNumber(-margin)} SU`
    const speeds =
      net.maxSpeed === 0
        ? '止まっている'
        : net.minSpeed === net.maxSpeed
          ? `${formatNumber(net.maxSpeed)} RPM`
          : `${formatNumber(net.minSpeed)}〜${formatNumber(net.maxSpeed)} RPM`
    const state = net.overloaded ? '（過負荷）' : ''
    const pos = graph.nodes[blocks[0]!]!.pos
    rows.push({
      label: `ネットワーク ${rows.length + 1}`,
      value: resolved(
        `使用 ${formatNumber(net.stress)} SU / 供給 ${formatNumber(net.capacity)} SU（${marginText}）、${speeds}${state}。` +
          `動力源 ${sources}・負荷 ${loads}・ブロック ${formatNumber(blocks.length)}`,
        net.source,
      ),
      pos: [pos[0], pos[1], pos[2]],
      network: true,
    })
  }
  rows.unshift({
    label: 'まとめ',
    value: resolved(`ネットワーク ${rows.length}／過負荷 ${overloaded}／止まっている ${stopped}`, source),
  })
  return rows
}

/**
 * 回るブロックごとの回転（表示部分の色分け用）。仮の入出力のノードは含めない。
 * 速さの段階の境目は、設定の中速・高速（初期値 30・100 RPM）。過負荷なら止まる前の回転数で段階を決め、overloaded を立てる
 */
function rotations(graph: KineticGraph, ev: KineticEvaluation, values: CreateValueResolver): CalcRotation[] {
  const medium = values.mediumSpeed().value
  const fast = values.fastSpeed().value
  const result: CalcRotation[] = []
  graph.nodes.forEach((node, i) => {
    if (node.portId !== null) return
    const r = ev.nodes[i]!
    const overloaded = ev.networks[r.network]!.overloaded && r.theoreticalSpeed !== 0
    const rpm = overloaded ? r.theoreticalSpeed : r.speed
    const speed = Math.abs(rpm)
    const level: SpeedLevel = speed === 0 ? 'stopped' : speed >= fast ? 'fast' : speed >= medium ? 'medium' : 'slow'
    result.push({ pos: [node.pos[0], node.pos[1], node.pos[2]], axis: node.axis, rpm, level, overloaded, ...(speed > 0 && speed < node.minSpeed ? { tooSlow: true } : {}) })
  })
  return result
}

/** 回転の凡例に出す、速さの段階の境目の説明（#267） */
function speedLevelNote(values: CreateValueResolver): string {
  return `中速・高速の境目は Create の設定（中速 ${formatNumber(values.mediumSpeed().value)}・高速 ${formatNumber(values.fastSpeed().value)} RPM）`
}

/** ブロックごとの値（プローブ用）。仮の入出力のノードは含めない */
function probes(graph: KineticGraph, ev: KineticEvaluation, env: ThroughputEnv): CalcProbe[] {
  const numbers = new Map<number, number>()
  ev.networks.forEach((net, i) => {
    if (net.active) numbers.set(i, numbers.size + 1)
  })
  const result: CalcProbe[] = []
  graph.nodes.forEach((node, i) => {
    if (node.portId !== null) return
    const r = ev.nodes[i]
    const net = ev.networks[r.network]
    const speedText =
      net.overloaded && r.theoreticalSpeed !== 0
        ? `0 RPM（過負荷で止まる。止まる前は ${formatNumber(r.theoreticalSpeed)} RPM）`
        : `${formatNumber(r.speed)} RPM`
    const values: CalcSummaryItem[] = [{ label: '回転数', value: resolved(speedText, r.speedSource) }]
    if (node.impact.value !== 0) {
      values.push({
        label: '応力',
        value: resolved(
          `${formatNumber(r.stress)} SU（${formatNumber(node.impact.value)} SU/RPM）`,
          weakerSource(node.impact.source, r.speedSource),
        ),
      })
    }
    if (node.source) {
      const cap = node.source.capacity.value * Math.abs(node.source.speed.value)
      values.push({
        label: '供給',
        value: resolved(
          `${formatNumber(cap)} SU（${formatNumber(node.source.speed.value)} RPM で）`,
          weakerSource(node.source.capacity.source, node.source.speed.source),
        ),
      })
    }
    // 輸送量・処理時間（docs/create-throughput.md）。過負荷なら止まっている
    const stopped = net.overloaded && r.theoreticalSpeed !== 0
    values.push(
      ...kineticThroughputValues(
        node.pos,
        node.id,
        { rpm: stopped ? 0 : r.speed, source: r.speedSource, minSpeed: node.minSpeed },
        env,
      ),
    )
    const number = numbers.get(r.network)
    if (number !== undefined) {
      values.push({
        label: 'ネットワーク',
        value: resolved(
          `ネットワーク ${number}（使用 ${formatNumber(net.stress)} SU / 供給 ${formatNumber(net.capacity)} SU）`,
          net.source,
        ),
      })
    }
    result.push({ pos: [node.pos[0], node.pos[1], node.pos[2]], values, network: r.network })
  })
  return result
}
