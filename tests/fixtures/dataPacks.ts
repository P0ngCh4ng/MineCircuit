// ゲームと比べるデータパック（TP-RECIPE-DATAPACKS。docs/create-verification.md「スクリプトのレシピをゲームと比べる」）。
// どのパックを読むか・どれが上になるかを、粉砕のレシピのできる物で見分ける。
import { strToU8, zipSync } from 'fflate'
import type { ScriptLine } from './kubejsScripts'

/** データパックを置くワールドの名前 */
export const CHECK_WORLD = 'check'
/** スクリプトとデータパックを置くフォルダ */
export const CHECK_DIRS = ['kubejs', 'datapacks', 'extra_packs', 'config/openloader', 'saves']

type Files = Record<string, Uint8Array>

const json = (v: unknown) => strToU8(JSON.stringify(v))

/** パック1つの中身を作るもの */
function packs(line: ScriptLine) {
  const old = line !== '2101'
  const meta = { 'pack.mcmeta': json({ pack: { pack_format: line === '1802' ? 9 : line === '2001' ? 15 : 48, description: 'check' } }) }
  const milling = (ingredient: unknown, result: string) => json({ type: 'create:milling', ingredients: [ingredient], processing_time: 100, processingTime: 100, results: [old ? { item: result } : { id: result }] })
  /** recipes は「ID → できる物」。tags は「タグ → 中身」 */
  const data = (recipes: Record<string, string>, tags: Record<string, unknown> = {}): Files => ({
    ...Object.fromEntries(
      Object.entries(recipes).map(([id, result]) => [`data/${id.replace(':', old ? '/recipes/' : '/recipe/')}.json`, milling(id === 'check:ol/tag' ? { tag: 'check:ol' } : { item: 'minecraft:dirt' }, result)]),
    ),
    ...Object.fromEntries(Object.entries(tags).map(([id, tag]) => [`data/${id.replace(':', old ? '/tags/items/' : '/tags/item/')}.json`, json(tag)])),
  })
  return { meta, data }
}

const under = (dir: string, files: Files): Files => Object.fromEntries(Object.entries(files).map(([path, bytes]) => [`${dir}/${path}`, bytes]))

/** 試すデータパック。Modpack のフォルダからのパス → 中身 */
export function checkDataPacks(line: ScriptLine): Files {
  const { meta, data } = packs(line)
  const old = line !== '2101'
  const root = old ? 'config/openloader/data' : 'config/openloader/packs'
  const zip = (files: Files) => zipSync(files)
  return {
    ...(old
      ? { 'config/openloader/advanced_options.json': json({ resourcePacks: { enabled: true, additionalFolders: [] }, dataPacks: { enabled: true, additionalFolders: ['extra_packs'] } }) }
      : { 'config/openloader/options.json': json({ additional_locations: { value: ['extra_packs', 'extra_packs/group/file.zip', 'missing'] } }) }),
    // フォルダのパック。jar のレシピとタグも書き換える
    ...under(`${root}/a_folder`, {
      ...meta,
      ...data(
        { 'check:ol/folder': 'minecraft:diamond', 'check:ol/order': 'minecraft:diamond', 'check:ol/world_order': 'minecraft:diamond', 'check:ol/kubejs_order': 'minecraft:diamond', 'check:ol/tag': 'minecraft:diamond', 'create:milling/andesite': 'minecraft:diamond' },
        { 'check:ol': { values: ['minecraft:dirt'] } },
      ),
    }),
    // zip と jar
    [`${root}/b.zip`]: zip({ ...meta, ...data({ 'check:ol/zip': 'minecraft:emerald', 'check:ol/order': 'minecraft:emerald', 'check:ol/kubejs_zip_order': 'minecraft:emerald' }, { 'check:ol': { replace: true, values: ['minecraft:sand'] } }) }),
    [`${root}/C.JAR`]: zip({ ...meta, ...data({ 'check:ol/jar': 'minecraft:emerald', 'check:ol/order': 'minecraft:gold_ingot' }) }),
    // z は b.zip より後
    ...under(`${root}/z_folder`, { ...meta, ...data({ 'check:ol/kubejs_last_order': 'minecraft:diamond' }) }),
    // 使われないもの
    [`${root}/no_meta.zip`]: zip(data({ 'check:ol/no_meta_zip': 'minecraft:diamond' })),
    ...under(`${root}/no_meta`, data({ 'check:ol/no_meta_folder': 'minecraft:diamond' })),
    ...under(`${root}/no_data`, meta),
    ...under(`${root}/data/inner`, { ...meta, ...data({ 'check:ol/in_data': 'minecraft:diamond' }) }),
    // 中のフォルダと、追加の場所、datapacks/
    ...under(`${root}/group/inner`, { ...meta, ...data({ 'check:ol/nested': 'minecraft:diamond' }) }),
    ...under('extra_packs/e', { ...meta, ...data({ 'check:ol/extra': 'minecraft:diamond' }) }),
    'extra_packs/group/file.zip': zip({ ...meta, ...data({ 'check:ol/extra_file': 'minecraft:diamond' }) }),
    ...under('datapacks/d', { ...meta, ...data({ 'check:ol/datapacks': 'minecraft:diamond', 'check:ol/order': 'minecraft:stick' }) }),
    // ワールドのデータパック。jar のレシピも書き換える
    ...under(`saves/${CHECK_WORLD}/datapacks/w`, {
      ...meta,
      ...data({ 'check:ol/world': 'minecraft:diamond', 'check:ol/world_order': 'minecraft:emerald', 'create:milling/granite': 'minecraft:diamond' }, { 'check:ol': { values: ['minecraft:stick'] } }),
    }),
    // kubejs/data/
    ...under('kubejs', data({ 'check:ol/kubejs_order': 'minecraft:stick', 'check:ol/kubejs_zip_order': 'minecraft:stick', 'check:ol/kubejs_last_order': 'minecraft:stick' })),
  }
}
