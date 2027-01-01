// 試験台（tests/fixtures/create/testRigs.ts）を .nbt に書き出し、手順と期待値の表を作る（docs/create-verification.md「ゲームで測る（D）」）。
// 環境変数を渡したときだけ動く。書き出し先はリポジトリの外にする。
//
//   MINECIRCUIT_RIGS_OUT  書き出すフォルダ。.nbt と「手順.md」、ゲームと比べるための expected.json を置く
//   MINECIRCUIT_MODPACK   Modpack のフォルダ（任意）。渡すと、期待値をその Modpack の設定とレシピで計算する
//   MINECIRCUIT_RIG_CONFIG  試験台の設定（rigConfig.ts）で計算し、サーバーに置く設定ファイルも書く（任意）。
//                         world はワールドの設定ファイル、pack は Modpack の設定ファイル
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { describe, it } from 'vitest'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { BROKEN_BELT_MESSAGE } from '../../src/calc/create/beltChain'
import { TUNNEL_WITHOUT_CASING } from '../../src/calc/create/createPlacement'
import { VAULT, vaultLayout } from '../../src/calc/create/itemVault'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { packLoader } from '../../src/io/modpack/loaderJar'
import type { Modpack } from '../../src/io/modpack/modpack'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { RIG_DATA_VERSION, TEST_RIGS, type TestRig } from '../fixtures/create/testRigs'
import { forgeFluids } from '../fixtures/create/forgeFluids'
import { rigConfigFiles, type RigConfigPlace } from '../fixtures/create/rigConfig'
import { rigPackFiles, RIG_PACK } from '../fixtures/create/rigRecipes'
import { expectedBlocks, type ExpectedBlock } from './expectedBlocks'
import { madeInPlace } from './madeInPlace'
import { NodeFileSource } from './nodeFileSource'
import { isForgeServer, PACK_WORLD, withSaves, writeDataPack } from './testDataPack'

const OUT = process.env.MINECIRCUIT_RIGS_OUT ?? ''
const RIG_CONFIG = process.env.MINECIRCUIT_RIG_CONFIG as RigConfigPlace | undefined
const DATA_VERSION_1_21_1 = 3955
const DATA_VERSION_1_20_1 = 3465
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

function section(rig: TestRig, result: CalcResult): string {
  const rows = rig.watch.flatMap((w) => {
    const probe = result.probes?.find((p) => p.pos.join() === w.pos.join())
    return (probe?.values ?? []).map((v) => `| ${w.label}（${w.pos.join(', ')}） | ${v.label} | ${v.value.value} |  |`)
  })
  const issues = [...new Set(result.issues.map((i) => i.message))]
  return [
    `## ${rig.title}`,
    '',
    `- ファイル：\`${rig.id}.nbt\`（Issue #${rig.issue}。規則 ${rig.rules.map((r) => `\`${r}\``).join('・')}）`,
    ...(rig.ports?.length ? [`- アプリで同じ値を見るときは、物の入口を ${rig.ports.map((p) => `(${p.pos.join(', ')}) に ${p.items?.item}`).join('、')} で付ける（.nbt には入らない）`] : []),
    '',
    '手順：',
    '',
    ...rig.steps.map((s, i) => `${i + 1}. ${s}`),
    '',
    ...(rig.appChecks?.length ? ['MineCircuit で開いて見ること：', '', ...rig.appChecks.map((s) => `- ${s}`), ''] : []),
    '| ブロック | 項目 | アプリの期待値 | ゲームで測った値 |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    ...(issues.length ? ['アプリが出す問題：', '', ...issues.map((m) => `- ${m}`), ''] : []),
  ].join('\n')
}

/** scripts/gameCheck/run.mjs がゲームの値と比べる期待値 */
interface ExpectedRig {
  readonly id: string
  readonly title: string
  readonly size: Vec3
  /** 設計図にあるブロックの ID */
  readonly palette: readonly string[]
  /** ゲームでブロックが壊れると計算が出したか */
  readonly breaks: boolean
  /** 動力源どうしがぶつかり、置く順で結果が変わると計算が出したか */
  readonly orderDependent: boolean
  /** 電気が足りず、モーターが回ったり止まったりを繰り返すと計算が出したか */
  readonly intermittent: boolean
  readonly blocks: readonly ExpectedBlock[]
  /** 物を落として比べる回。同じ位置に2種類の物を入れる試験台は、先の物が後の物をふさがないように回を分ける */
  readonly itemRuns: readonly ItemRun[]
  /** ゲームでは壊れて残らないと計算が出したベルトの区間とトンネル */
  readonly gone: readonly { readonly pos: Vec3; readonly id: string }[]
}

interface ItemRun {
  readonly drops: readonly { pos: Vec3; item: string; count?: number }[]
  /**
   * 入れ物のブロックと、そこに届くと計算した物。
   * dropped があるのは、物を入れて、その場で処理する入れ物（デポ・ベイスン）。items は処理してできる物と、ベイスンの出口のタンクの液体（'液体 minecraft:lava'）で、入れた物（dropped）を含まない。
   * passes があるのは、入った物を先へ出す入れ物。読んだときに空のことがある
   */
  readonly containers: readonly { pos: Vec3; id: string; items: readonly string[]; dropped?: readonly string[]; passes?: true }[]
}

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:barrel', 'minecraft:hopper', 'create:depot', 'create:item_vault'])

/** 入れた物をその場で処理し、できた物も同じブロックに残す入れ物 */
const IN_PLACE = new Set(['create:depot', 'create:basin'])

/** 物の入口を、同じ位置に1種類だけになるように回に分ける。ベイスンは2種類以上の材料を混ぜるので分けない */
function splitPorts(ports: readonly VirtualPort[], bp: Blueprint): VirtualPort[][] {
  const basins = new Set<string>()
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (pos, state) => void (String(state.id) === 'create:basin' && basins.add(pos.join())))
  const mixes = (p: VirtualPort) => basins.has(p.pos.join())
  const runs: VirtualPort[][] = []
  for (const p of ports) {
    const at = runs.find((r) => r.every((q) => mixes(p) || q.pos.join() !== p.pos.join()))
    if (at) at.push(p)
    else runs.push([p])
  }
  return runs
}

/** 物が溜まる所か（プローブの「溜まる物」）。ラージチェストと金庫は、もう片方から出ていくこともある */
function stays(result: CalcResult, pos: Vec3): boolean {
  return result.probes?.find((p) => p.pos.join() === pos.join())?.values.some((v) => v.label === '溜まる物') ?? false
}

/** ゲームは、つながった金庫の中身を組の1つ目（座標の一番小さい金庫）だけに書く。計算が挙げた物も、そこへまとめる */
function mergeVaults(bp: Blueprint, containers: { pos: Vec3; id: string; items: string[]; passes?: true }[]): void {
  const sum = (p: Vec3) => p[0] + p[1] + p[2]
  for (const c of containers) {
    if (c.id !== VAULT) continue
    const group = vaultLayout(bp, c.pos).groups.get(c.pos.join(','))!
    const head = group.reduce((a, b) => (sum(b) < sum(a) ? b : a))
    if (head.join() === c.pos.join()) continue
    const to = containers.find((x) => x.pos.join() === head.join())!
    to.items = [...new Set([...to.items, ...c.items])].sort()
    c.items = []
    if (c.passes) to.passes = true
    delete c.passes
  }
}

/**
 * ラージチェストは2つで1つの入れ物（TP-BLOCK-DOUBLE-CHEST）で、物は片方の枠から入る。計算は入れた側に届くとするので、
 * 先へ出ていく物は、もう片方で見つかってもよいとする
 */
function mergeDoubleChests(bp: Blueprint, containers: { pos: Vec3; id: string; items: string[]; passes?: true }[]): void {
  const half = (pos: Vec3) => ['left', 'right'].includes(bp.get(pos)?.properties.type ?? '')
  for (const c of containers.filter((x) => x.passes && half(x.pos))) {
    const other = containers.find((x) => !x.passes && half(x.pos) && x.pos[1] === c.pos[1] && Math.abs(x.pos[0] - c.pos[0]) + Math.abs(x.pos[2] - c.pos[2]) === 1)
    if (other) Object.assign(other, { items: c.items, passes: true })
  }
}

async function itemRuns(rig: TestRig, bp: Blueprint, pack: CalcModpack | null): Promise<ItemRun[]> {
  const runs: ItemRun[] = []
  for (const ports of splitPorts(rig.ports?.filter((p) => p.items?.item) ?? [], bp)) {
    const result = await (rig.calc ?? runCreateStress)(bp, { pack, ports, mode: 'saved' })
    const containers: { pos: Vec3; id: string; items: string[]; dropped?: string[]; passes?: true }[] = []
    for (let y = 0; y < bp.size[1]; y++) {
      bp.forEachInLayer(y, (pos, state) => {
        const at = pos.join()
        const id = String(state.id)
        const dropped = [...new Set(ports.filter((p) => p.pos.join() === at).map((p) => p.items!.item!))]
        if (dropped.length > 0) {
          // 入れた物が先へ出ていくなら、残る物は読む時によって変わるので比べない
          const leaves = (result.itemMoves ?? []).some((m) => m.from.join() === at && m.to.join() !== at)
          if (IN_PLACE.has(id) && !leaves) containers.push({ pos: [...pos], id, items: madeInPlace(result, pos, dropped), dropped })
          return
        }
        if (!CONTAINERS.has(id)) return
        const items = (result.itemMoves ?? []).filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
        items.push(...(rig.beforeJam ?? []).filter((b) => b.pos.join() === at).map((b) => b.item))
        const passes = items.length > 0 && !stays(result, pos)
        containers.push({ pos: [...pos], id, items: [...new Set(items)].sort(), ...(passes ? { passes: true as const } : {}) })
      })
    }
    mergeVaults(bp, containers)
    mergeDoubleChests(bp, containers)
    runs.push({ drops: ports.map((p) => ({ pos: p.pos, item: p.items!.item!, ...(rig.dropCount ? { count: rig.dropCount } : {}) })), containers })
  }
  return runs
}

function paletteOf(bp: Blueprint): string[] {
  const ids = new Set<string>()
  for (let y = 0; y < bp.size[1]; y++) bp.forEachInLayer(y, (_, state) => ids.add(String(state.id)))
  return [...ids].sort()
}

function expectedRig(rig: TestRig, bp: Blueprint, result: CalcResult, runs: ItemRun[]): ExpectedRig {
  return {
    id: rig.id,
    title: rig.title,
    size: bp.size,
    palette: paletteOf(bp),
    orderDependent: [...result.issues, ...result.assumptions].some((i) => i.message.includes('置く順によって')),
    intermittent: result.issues.some((i) => i.message.includes('回ったり止まったりを繰り返します')),
    breaks: result.issues.some((i) => /ゲームではブロックが壊れます|は壊れます/.test(i.message)),
    blocks: expectedBlocks(bp, result),
    itemRuns: runs,
    gone: result.issues
      .filter((i) => i.message === BROKEN_BELT_MESSAGE || i.message.includes(TUNNEL_WITHOUT_CASING))
      .flatMap((i) => (i.positions ?? (i.pos ? [i.pos] : [])).map((pos) => ({ pos, id: String(bp.get(pos)?.id) })))
      .filter(({ pos }) => !result.rotations?.some((r) => r.pos.join() === pos.join())),
  }
}

describe.skipIf(!OUT)('試験台の書き出し', () => {
  it('.nbt と手順を書き出す', { timeout: 600_000 }, async () => {
    mkdirSync(OUT, { recursive: true })
    let pack: Modpack | null = null
    writeDataPack(OUT, RIG_PACK, rigPackFiles(isForgeServer(MODPACK_DIR)))
    const configs = RIG_CONFIG ? rigConfigFiles(RIG_CONFIG, PACK_WORLD) : {}
    for (const [path, text] of Object.entries(configs)) {
      mkdirSync(dirname(join(OUT, path)), { recursive: true })
      writeFileSync(join(OUT, path), text)
    }
    const source = withSaves(new NodeFileSource(MODPACK_DIR), new NodeFileSource(OUT), Object.keys(configs))
    if (MODPACK_DIR) pack = await new ModpackLoader(source, { scripts: inlineScriptRunner, world: PACK_WORLD }).load()
    const sections = [
      `# ゲームで測る試験台（${MODPACK_DIR ? basename(MODPACK_DIR.replace(/[\\/]+$/, '')) : 'Modpack なし'}）`,
      '',
      '設計図（.nbt）を `schematics` フォルダに入れ、クリエイティブのワールドで置く。期待値は' +
        (MODPACK_DIR ? 'Modpack の設定とレシピで計算したもの。' : 'Create の内蔵の初期値で計算したもの（Modpack なし）。'),
      '測った値を「ゲームで測った値」の列に書く。',
      '',
    ]
    // 試験台は 1.18.2 の形で書く。サーバーは読み込むときに自分の版の形へ直すので、計算もその版の規則で行う（TP-VERSION）
    const create = pack?.mods.find((m) => m.modId === 'create')?.version ?? null
    const dataVersion = !create?.startsWith('6.') ? RIG_DATA_VERSION : pack?.vanilla?.version === '1.20.1' ? DATA_VERSION_1_20_1 : DATA_VERSION_1_21_1
    const expected: ExpectedRig[] = []
    for (const rig of TEST_RIGS) {
      const fx = rig.build(dataVersion)
      if (dataVersion === DATA_VERSION_1_20_1 && packLoader(pack?.mods ?? []) === 'forge') fx.mapNbt(forgeFluids)
      writeFileSync(join(OUT, `${rig.id}.nbt`), await fx.toNbtBytes())
      const bp = fx.dataVersion(dataVersion).toBlueprint()
      const result = await (rig.calc ?? runCreateStress)(bp, { pack, ports: [...(rig.ports ?? [])], mode: 'saved' })
      sections.push(section(rig, result))
      expected.push(expectedRig(rig, bp, result, await itemRuns(rig, bp, pack)))
    }
    writeFileSync(join(OUT, '手順.md'), sections.join('\n'), 'utf8')
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 1), 'utf8')
  })
})
