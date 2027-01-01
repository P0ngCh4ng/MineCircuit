// アドオンの全部を試せる1つの設計図（docs/create-verification.md「1つの設計図で全部を試す」）。Create Astral（1.18.2）用。
// 実際に使う規模の設計図・規則の試験台・電気の試験台・Custom Machinery の機械を1枚に並べる。並べ方は plant.ts。
import type { Blueprint } from '../../../src/domain/blueprint'
import { electricRigs } from '../createaddition/electricRigs'
import { machineRigFiles, MACHINE_RIGS } from '../custommachinery/machineRigs'
import { ADDON_FACTORY_RIGS, ADDON_RATE_RIGS, addonFactoryFiles } from './addonFactoryRigs'
import { ADDON_RULE_RIGS, addonRuleFiles, liquidBoiler } from './addonRuleRigs'
import { buildPlant, type PlantItem, type PlantKind, type PlantPart } from './plant'

/** 置いたあとに手で操作するもの（砲台の組み立て・ドリルの後付け）は、データパックでは確かめない */
export const PLANT_RULE_RIGS = [
  ...ADDON_RULE_RIGS.filter((r) => !r.actions && !r.saved && !r.id.startsWith('boiler-liquid-')),
  // Create Astral のスクリプトは、液体を燃やすレシピを全部消して、自分のものだけを足す。データパックのレシピも消えるので、残る液体を燃やす
  liquidBoiler('normal', 'minecraft:lava'),
  liquidBoiler('super', 'kubejs:hellfire'),
]
/**
 * 名前の始まり（words 個の語）が同じ組ごとに、間を空けて most 個まで選ぶ。
 * 全部はサーバーで比べてある。1つの設計図は各辺 512 までなので、組ごとの代表だけを入れる
 */
export function sampled<T extends { readonly id: string }>(rigs: readonly T[], words: number, most: number): T[] {
  const groups = new Map<string, T[]>()
  for (const r of rigs) {
    const key = r.id.split('-').slice(0, words).join('-')
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups.values()].flatMap((g) => (g.length <= most ? g : Array.from({ length: most }, (_, i) => g[Math.floor((i * g.length) / most)]!)))
}

export const PLANT_ELECTRIC_RIGS = sampled(electricRigs('fabric-1.18').filter((r) => !r.limited), 2, 8)
/** レシピを KubeJS のスクリプトで足すものは、データパックでは足せないので入れない */
export const PLANT_MACHINE_RIGS = sampled(MACHINE_RIGS.filter((r) => r.scripts.length === 0), 1, 16)

/** keep は、期待値を見て、1回動かせば比べられるものを選ぶ */
export function addonPlantItems(keep: (id: string) => boolean = () => true): PlantItem[] {
  const item = (kind: PlantKind, id: string, title: string, build: () => Blueprint, ports: PlantItem['ports'] = []): PlantItem => ({ id, title, kind, ports, source: null, build })
  return [
    ...ADDON_FACTORY_RIGS.map((r) => item('factory', r.id, r.title, () => r.build().toBlueprint(), r.ports)),
    ...ADDON_RATE_RIGS.map((r) => item('rate', r.id, r.title, () => r.build().toBlueprint(), r.ports)),
    ...PLANT_RULE_RIGS.map((r) => item('rule', r.id, r.title, () => r.build().toBlueprint(), r.ports)),
    ...PLANT_ELECTRIC_RIGS.map((r) => item('electric', r.id, `電気：${r.id.replace(/^el-/, '')}`, () => r.fixture.toBlueprint())),
    ...PLANT_MACHINE_RIGS.map((r) => item('machine', r.id, `機械：${r.id}`, () => r.build().toBlueprint())),
  ].filter((i) => keep(i.id))
}

export const buildAddonPlant = (keep?: (id: string) => boolean): { bp: Blueprint; parts: readonly PlantPart[] } => buildPlant(addonPlantItems(keep), 420)

/** 試験台だけのレシピ・タグ・機械の定義。データパックの中のパス → 中身 */
export function addonPlantFiles(): Record<string, unknown> {
  const own = [...addonRuleFiles(), ...machineRigFiles(PLANT_MACHINE_RIGS)]
    // 安山岩を溶かすレシピは、設計図のもの（addonFactoryFiles）と重なる。できる量が違うので、片方だけにする。
    // 液体を燃やすレシピは、入れても消される（PLANT_RULE_RIGS）
    .filter(([path]) => path.startsWith('kubejs/data/') && !/\/(melting_heated|burning_\w+)\.json$/.test(path))
    .map(([path, text]) => [path.slice('kubejs/'.length), JSON.parse(text) as unknown])
  // 凝灰岩の石臼のレシピは、Create Astral にもある。2つあると、どちらになるかが決まらないので足さない
  const factory = Object.entries(addonFactoryFiles()).filter(([path]) => !path.endsWith('/milling_tuff.json'))
  return Object.fromEntries([...own, ...factory]) as Record<string, unknown>
}
