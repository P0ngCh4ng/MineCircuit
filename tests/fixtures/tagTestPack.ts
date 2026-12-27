// タグとレシピの読み方を確かめるデータパック（docs/create-verification.md「タグとレシピの一覧をゲームと比べる」）。
// どの版でも読めるように、1.18 のフォルダ（tags/blocks・recipes）と 1.21 のフォルダ（tags/block・recipe）の両方に置く。

/** データパックのフォルダの名前 */
export const TEST_PACK = 'tagtest'

const nested = {
  // 前のファイルの中身を捨てる。入れ子は2段。ない ID と、ないタグは、なくてもよいと書いてあるので飛ばす
  replaced: { replace: true, values: ['minecraft:stone', '#rigs:nested', { id: 'nomod:missing', required: false }, { id: '#nomod:missing', required: false }] },
  // 前のファイルに足す
  added: { values: ['minecraft:glass'] },
  nested: { values: ['minecraft:dirt', '#rigs:deep'] },
  // namespace を書かない ID は minecraft:
  deep: { values: ['gravel'] },
  // ない ID・ないタグが必須。ゲームはタグごと捨てる
  brokenId: { values: ['minecraft:dirt', 'minecraft:no_such_thing'] },
  brokenTag: { values: ['minecraft:dirt', '#rigs:no_such_tag'] },
  // 捨てられたタグを指すタグ
  overBroken: { values: ['minecraft:sand', '#rigs:broken_tag'] },
  loopA: { values: ['minecraft:clay', '#rigs:loop_b'] },
  loopB: { values: ['minecraft:sand', '#rigs:loop_a'] },
}

/** パスと JSON */
export function testPackFiles(): Record<string, unknown> {
  const files: Record<string, unknown> = { 'pack.mcmeta': { pack: { pack_format: 9, supported_formats: [9, 48], description: 'MineCircuit' } } }
  for (const kind of ['block', 'blocks', 'item', 'items']) {
    const put = (id: string, json: unknown) => {
      const [ns, path] = id.split(':')
      files[`data/${ns}/tags/${kind}/${path}.json`] = json
    }
    const block = kind.startsWith('block')
    put(block ? 'create:windmill_sails' : 'minecraft:coals', nested.replaced)
    put(block ? 'create:fan_transparent' : 'minecraft:planks', nested.added)
    put('rigs:nested', nested.nested)
    put('rigs:deep', nested.deep)
    put('rigs:broken_id', nested.brokenId)
    put('rigs:broken_tag', nested.brokenTag)
    put('rigs:over_broken', nested.overBroken)
    put('rigs:loop_a', nested.loopA)
    put('rigs:loop_b', nested.loopB)
  }
  for (const kind of ['fluid', 'fluids']) files[`data/create/tags/${kind}/fan_processing_catalysts/splashing.json`] = { replace: true, values: ['minecraft:lava'] }
  for (const kind of ['recipe', 'recipes']) {
    const milling = (item: string) => ({ type: 'create:milling', ingredients: [{ item }], results: [{ item: 'minecraft:stick', id: 'minecraft:stick' }], processingTime: 50, processing_time: 50 })
    // 新しいレシピと、Create の粉砕のレシピを石臼のレシピに替えるもの
    files[`data/rigs/${kind}/folder/new.json`] = milling('minecraft:stone')
    files[`data/create/${kind}/crushing/gravel.json`] = milling('minecraft:gravel')
  }
  return files
}
