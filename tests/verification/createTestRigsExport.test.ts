// 試験台（tests/fixtures/create/testRigs.ts）を .nbt に書き出し、手順と期待値の表を作る（docs/create-verification.md「ゲームで測る（D）」）。
// 環境変数を渡したときだけ動く。書き出し先はリポジトリの外にする。
//
//   MINECIRCUIT_RIGS_OUT  書き出すフォルダ。.nbt と「手順.md」、ゲームと比べるための expected.json を置く
//   MINECIRCUIT_MODPACK   Modpack のフォルダ（任意）。渡すと、期待値をその Modpack の設定とレシピで計算する
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, it } from 'vitest'
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import type { VirtualPort } from '../../src/calc/virtualPort'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import { inlineScriptRunner } from '../../src/io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../src/io/modpack/modpackLoader'
import { TEST_RIGS, type TestRig } from '../fixtures/create/testRigs'
import { NodeFileSource } from './nodeFileSource'

const OUT = process.env.MINECIRCUIT_RIGS_OUT ?? ''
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
  readonly blocks: readonly { pos: Vec3; id: string; rpm: number; overloaded: boolean }[]
  /** 物を落として比べる回。同じ位置に2種類の物を入れる試験台は、先の物が後の物をふさがないように回を分ける */
  readonly itemRuns: readonly ItemRun[]
}

interface ItemRun {
  readonly drops: readonly { pos: Vec3; item: string }[]
  /** 物を入れる位置を除いた、入れ物のブロックと、そこに届くと計算した物 */
  readonly containers: readonly { pos: Vec3; id: string; items: readonly string[] }[]
}

/** ゲームの生データから中身を読める入れ物 */
const CONTAINERS = new Set(['minecraft:chest', 'minecraft:barrel', 'minecraft:hopper', 'create:depot', 'create:item_vault'])

/** 物の入口を、同じ位置に1種類だけになるように回に分ける */
function splitPorts(ports: readonly VirtualPort[]): VirtualPort[][] {
  const runs: VirtualPort[][] = []
  for (const p of ports) {
    const at = runs.find((r) => r.every((q) => q.pos.join() !== p.pos.join()))
    if (at) at.push(p)
    else runs.push([p])
  }
  return runs
}

async function itemRuns(rig: TestRig, bp: Blueprint, pack: CalcModpack | null): Promise<ItemRun[]> {
  const runs: ItemRun[] = []
  for (const ports of splitPorts(rig.ports?.filter((p) => p.items?.item) ?? [])) {
    const result = await (rig.calc ?? runCreateStress)(bp, { pack, ports, mode: 'saved' })
    const containers: { pos: Vec3; id: string; items: string[] }[] = []
    for (let y = 0; y < bp.size[1]; y++) {
      bp.forEachInLayer(y, (pos, state) => {
        const at = pos.join()
        if (!CONTAINERS.has(String(state.id)) || ports.some((p) => p.pos.join() === at)) return
        const items = (result.itemMoves ?? []).filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
        containers.push({ pos: [...pos], id: String(state.id), items: [...new Set(items)].sort() })
      })
    }
    runs.push({ drops: ports.map((p) => ({ pos: p.pos, item: p.items!.item! })), containers })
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
    blocks: (result.rotations ?? []).map((r) => ({ pos: r.pos, id: String(bp.get(r.pos)?.id), rpm: r.rpm, overloaded: r.overloaded })),
    itemRuns: runs,
  }
}

describe.skipIf(!OUT)('試験台の書き出し', () => {
  it('.nbt と手順を書き出す', { timeout: 600_000 }, async () => {
    mkdirSync(OUT, { recursive: true })
    let pack: CalcModpack | null = null
    if (MODPACK_DIR) pack = await new ModpackLoader(new NodeFileSource(MODPACK_DIR), { scripts: inlineScriptRunner }).load()
    const sections = [
      `# ゲームで測る試験台（${MODPACK_DIR ? basename(MODPACK_DIR.replace(/[\\/]+$/, '')) : 'Modpack なし'}）`,
      '',
      '設計図（.nbt）を `schematics` フォルダに入れ、クリエイティブのワールドで置く。期待値は' +
        (MODPACK_DIR ? 'Modpack の設定とレシピで計算したもの。' : 'Create の内蔵の初期値で計算したもの（Modpack なし）。'),
      '測った値を「ゲームで測った値」の列に書く。',
      '',
    ]
    const expected: ExpectedRig[] = []
    for (const rig of TEST_RIGS) {
      const fx = rig.build()
      writeFileSync(join(OUT, `${rig.id}.nbt`), await fx.toNbtBytes())
      const result = await (rig.calc ?? runCreateStress)(fx.toBlueprint(), { pack, ports: [...(rig.ports ?? [])], mode: 'saved' })
      sections.push(section(rig, result))
      expected.push(expectedRig(rig, fx.toBlueprint(), result, await itemRuns(rig, fx.toBlueprint(), pack)))
    }
    writeFileSync(join(OUT, '手順.md'), sections.join('\n'), 'utf8')
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify(expected, null, 1), 'utf8')
  })
})
