// 全部を試せる1つの設計図（docs/create-verification.md「1つの設計図で全部を試す」）。
// 生産ライン（factoryRigs.ts）、機械ごとの試験台（rateRigs.ts）、動く・止まるの試験台（testRigs.ts）を、アプリの「コピー」と「貼る」で1枚に並べる。

import { createBuiltinRegistry } from '../../../src/calc/builtinPlugins'
import type { VirtualPort } from '../../../src/calc/virtualPort'
import { translation } from '../../../src/domain/blockTransform'
import type { Blueprint } from '../../../src/domain/blueprint'
import { nbt } from '../../../src/domain/nbt'
import { addVec3, type Vec3 } from '../../../src/domain/vec3'
import { EditHistory } from '../../../src/edit/editHistory'
import { copyRegion, pasteClip } from '../../../src/edit/regionClip'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'
import { FACTORY_RIGS } from './factoryRigs'
import { forgeFluids } from './forgeFluids'
import { RATE_RIGS } from './rateRigs'
import { DATA_VERSION_1_20_1 } from './rigHelpers'
import { RIG_DATA_VERSION, TEST_RIGS, type TestRig } from './testRigs'

export type PlantKind = 'factory' | 'rate' | 'rule' | 'electric' | 'machine' | 'mod'

export interface PlantPart {
  /** 1 から始まる番号。看板に書く */
  readonly number: number
  readonly id: string
  readonly title: string
  readonly kind: PlantKind
  /** 設計図の中の、区画の最小の角 */
  readonly origin: Vec3
  readonly size: Vec3
  /** 物の入口。設計図の中の位置 */
  readonly ports: readonly VirtualPort[]
  readonly source: TestRig | null
}

/** 試験台だけのレシピ（rigRecipes.ts）が要るもの。利用者のワールドにレシピを足さないときは入れない */
const OWN_RECIPES = new Set(['filter-4-respect-nbt', 'version-1-manual-only', 'version-3-basin-to-basin', 'version-5-basin-to-saw', 'version-6-smelt-polish-manual-only', 'arm-3-first-item', 'filter-3-nbt', 'recipe-13-press-order', 'recipe-14-manual-only', 'recipe-16-no-loops'])
/** 置く順や時によって結果が変わるので、1回では確かめられないもの */
const UNSTABLE = new Set(['stress-3-direction-conflict', 'ca-3-network-short'])

/** 区画の間。扇風機の風・水・電線・歯車が、隣に届かない広さ */
const GAP = 10
/** 1列の長さの目安 */
const ROW = 280

/** 看板の1行に入る文字数。4行のうち1行は番号に使う */
const SIGN_LINE = 9

function signNbt(number: number, title: string, dataVersion: number) {
  const line = (text: string) => nbt.string(JSON.stringify({ text }))
  const at = (n: number) => title.slice(n * SIGN_LINE, (n + 1) * SIGN_LINE)
  // 1.20 から、表と裏に字がある
  if (dataVersion >= DATA_VERSION_1_20_1) {
    const side = (texts: readonly string[]) => nbt.compound({ messages: nbt.list('string', texts.map(line)), color: nbt.string('black'), has_glowing_text: nbt.byte(0) })
    return nbt.compound({ id: nbt.string('minecraft:sign'), is_waxed: nbt.byte(0), front_text: side([`${number} 番`, at(0), at(1), at(2)]), back_text: side(['', '', '', '']) })
  }
  return nbt.compound({
    id: nbt.string('minecraft:sign'),
    Color: nbt.string('black'),
    GlowingText: nbt.byte(0),
    Text1: line(`${number} 番`),
    Text2: line(at(0)),
    Text3: line(at(1)),
    Text4: line(at(2)),
  })
}

export interface PlantItem extends Omit<PlantPart, 'number' | 'origin' | 'size'> {
  readonly build: () => Blueprint
  /** 前と違えば、新しい列から始める。なければ kind で決める */
  readonly group?: string
}

export interface PlantOptions {
  /** 試験台だけのレシピが要るものも入れる。渡すデータパックに、そのレシピを入れること */
  readonly ownRecipes?: boolean
  /** この名前空間のブロックと物だけを使う試験台にする。なければ全部 */
  readonly namespaces?: ReadonlySet<string>
  /** 液体の生データを、1.20.1 の Forge が保存する形にする */
  readonly forge?: boolean
}

/** 使うブロックと、物の入口の物が、どれも namespaces の中か */
function usesOnly(item: PlantItem, namespaces: ReadonlySet<string>): boolean {
  const bp = item.build()
  const ids = [...bp.regions.flatMap((v) => v.palette.map((s) => s.id.toString())), ...item.ports.flatMap((p) => Object.values(p.items ?? {}))]
  return ids.every((id) => namespaces.has(id.split(':')[0]!))
}

export function createItems(dataVersion: number, { ownRecipes = false, namespaces, forge = false }: PlantOptions = {}): PlantItem[] {
  const made = (fx: BlueprintFixture): Blueprint => (forge ? fx.mapNbt(forgeFluids) : fx).toBlueprint()
  const lines = (kind: PlantKind, rigs: typeof FACTORY_RIGS) =>
    rigs.map((r) => ({ id: r.id, title: r.title, kind, ports: r.ports, source: null, build: () => made(r.build()) }))
  const rules = TEST_RIGS.filter((r) => (!r.onlyCreate6 || dataVersion >= DATA_VERSION_1_20_1) && (ownRecipes || !OWN_RECIPES.has(r.id)) && !UNSTABLE.has(r.id)).map((r) => ({
    id: r.id,
    title: r.title,
    kind: 'rule' as const,
    ports: r.ports ?? [],
    source: r,
    build: () => made(r.build(dataVersion)),
  }))
  const all = [...lines('factory', FACTORY_RIGS), ...lines('rate', RATE_RIGS), ...rules]
  return namespaces ? all.filter((item) => usesOnly(item, namespaces)) : all
}

/** 列に詰めて並べる。種類ごとに新しい列から始める */
function layOut(items: readonly (PlantItem & { readonly size: Vec3 })[], row: number): PlantPart[] {
  const parts: PlantPart[] = []
  let [x, z, depth] = [0, 2, 0]
  items.forEach((item, i) => {
    if (x > 0 && (x + item.size[0] > row || (item.group ?? item.kind) !== (items[i - 1]!.group ?? items[i - 1]!.kind))) {
      z += depth + GAP
      ;[x, depth] = [0, 0]
    }
    parts.push({ number: i + 1, id: item.id, title: item.title, kind: item.kind, size: item.size, source: item.source, origin: [x, 0, z], ports: item.ports.map((p) => ({ ...p, id: `${item.id}-${p.id}`, pos: addVec3(p.pos, [x, 0, z]) })) })
    x += item.size[0] + GAP
    depth = Math.max(depth, item.size[2])
  })
  return parts
}

const registry = createBuiltinRegistry()

/** 区画を1枚に並べる。items を渡さなければ、Create の全部。row は1列の長さの目安。dataVersion は、書き出す設計図のデータの版 */
export function buildPlant(items: readonly PlantItem[] = createItems(RIG_DATA_VERSION), row = ROW, dataVersion = RIG_DATA_VERSION): { bp: Blueprint; parts: readonly PlantPart[] } {
  const built = items.map((item) => item.build())
  const parts = layOut(items.map((item, i) => ({ ...item, size: built[i]!.size })), row)
  const size = [0, 1, 2].map((a) => Math.max(...parts.map((p) => p.origin[a]! + p.size[a]!))) as unknown as Vec3
  const fx = blueprintFixture({ size, name: 'plant.nbt', dataVersion })
  // 看板は、区画の北西の角の手前。北から読む
  for (const p of parts) fx.place([p.origin[0], 0, p.origin[2] - 2], 'minecraft:oak_sign', { rotation: '8', waterlogged: 'false' }, signNbt(p.number, p.title, dataVersion))
  const bp = fx.toBlueprint()
  const history = new EditHistory(bp)
  parts.forEach((p, i) => {
    const clip = copyRegion(built[i]!, { min: [0, 0, 0], max: [p.size[0] - 1, p.size[1] - 1, p.size[2] - 1] })
    const r = pasteClip(bp, clip, p.origin, translation([0, 0, 0]), { overwrite: false, blockEntity: (...args) => registry.transformBlockEntity(...args) })
    if (!r.ok) throw new Error(`${p.id}：${r.reason}`)
    history.apply(r.command)
  })
  return { bp, parts }
}
