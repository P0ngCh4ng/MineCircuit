import { describe, expect, it } from 'vitest'
import { strToU8 } from 'fflate'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { foldersForVersion } from './dataFolders'
import { readDataFolder } from './dataPacks'
import { scanJar, type JarSummary } from './jarScanner'
import { MemoryFileSource } from '../memoryFileSource'
import { baseRecipeSources } from './modpack'

const milling = (item: string, time: number) => JSON.stringify({ type: 'create:milling', ingredients: [{ item }], results: [{ item: 'minecraft:dirt', id: 'minecraft:dirt' }], processingTime: time, processing_time: time })
const tag = (...values: string[]) => JSON.stringify({ values })

const OLD = { 'data/x/recipes/a.json': milling('minecraft:stone', 100), 'data/x/recipes/old.json': milling('minecraft:sand', 100), 'data/x/tags/items/t.json': tag('minecraft:clock') }
const NEW = { 'data/x/recipe/a.json': milling('minecraft:stone', 200), 'data/x/tags/item/t.json': tag('minecraft:compass'), 'data/x/tags/fluid/f.json': tag('minecraft:lava') }

const vanilla = (version: string | null) => ({ status: { kind: 'missing' as const, version }, assets: null })
/** 版ごとの、レシピの ID と処理時間、タグ x:t の中身 */
const read = (summary: JarSummary, version: string | null) => {
  const { recipes, itemTags } = baseRecipeSources([summary], vanilla(version), null)
  return { recipes: Object.fromEntries(recipes.map((r) => [r.id, r.duration])), tag: itemTags['x:t']?.values ?? [] }
}

describe('[TP-RECIPE-FOLDER] フォルダの名前', () => {
  it('両方のフォルダを持つ jar は、ゲームの版のフォルダだけを使う。版が分からなければ両方', () => {
    const jar = scanJar('both.jar', fakeJar({ files: { ...OLD, ...NEW } }))
    expect(read(jar, '1.18.2')).toEqual({ recipes: { 'x:a': 100, 'x:old': 100 }, tag: ['minecraft:clock'] })
    expect(read(jar, '1.20.6')).toEqual(read(jar, '1.18.2'))
    expect(read(jar, '1.21.1')).toEqual({ recipes: { 'x:a': 200 }, tag: ['minecraft:compass'] })
    expect(Object.keys(read(jar, null).recipes).sort()).toEqual(['x:a', 'x:old'])
    expect([...read(jar, null).tag].sort()).toEqual(['minecraft:clock', 'minecraft:compass'])
  })

  it('もう片方のフォルダしか持たない jar からは、何も使わない', () => {
    const jar = scanJar('old.jar', fakeJar({ files: OLD }))
    expect(read(jar, '1.21.1')).toEqual({ recipes: {}, tag: [] })
    expect(read(jar, '1.18.2').tag).toEqual(['minecraft:clock'])
  })

  it('jar の中の jar も、フォルダごとに分けて足す。同じ ID は外の jar のもの', () => {
    const inner = fakeJar({ files: { ...OLD, 'data/x/recipe/a.json': milling('minecraft:stone', 300), 'data/x/recipe/inner.json': milling('minecraft:sand', 300) } })
    const jar = scanJar('outer.jar', fakeJar({ files: NEW, nestedJars: { 'inner.jar': inner } }))
    expect(read(jar, '1.21.1')).toEqual({ recipes: { 'x:a': 200, 'x:inner': 300 }, tag: ['minecraft:compass'] })
    expect(read(jar, '1.18.2')).toEqual({ recipes: { 'x:a': 100, 'x:old': 100 }, tag: ['minecraft:clock'] })
  })

  it('フォルダのデータパックも同じ。記録のない古い保存は、そのまま使う', async () => {
    const files = Object.entries({ ...OLD, ...NEW }).map(([path, text]) => [`p/${path}`, strToU8(text)] as const)
    const data = await readDataFolder(new MemoryFileSource(files.map(([a, b]) => [a, b])), 'p')
    expect(foldersForVersion(data, true).recipes.map((r) => r.duration)).toEqual([200])
    expect(foldersForVersion(data, false).recipes).toHaveLength(2)
    const old = { ...data, dataFolders: undefined }
    expect(data.dataFolders?.singular?.fluidTags['x:f']?.values).toEqual(['minecraft:lava'])
    expect(foldersForVersion(old, true)).toBe(old)
  })
})
