import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { MemoryFileSource } from '../memoryFileSource'
import { findLoaderJar, packLoader } from './loaderJar'
import { ModpackLoader } from './modpackLoader'

const files = (...paths: string[]) => new MemoryFileSource(paths.map((p) => [p, new Uint8Array()]))
const instance = (name: string) => new MemoryFileSource([['minecraftinstance.json', strToU8(JSON.stringify({ baseModLoader: { name } }))]])
const neo = (v: string) => `libraries/net/neoforged/neoforge/${v}/neoforge-${v}-universal.jar`
const forge = (v: string) => `libraries/net/minecraftforge/forge/${v}/forge-${v}-universal.jar`

describe('ローダーの jar を探す（#376）', () => {
  it('Mod の jar から、NeoForge か Forge かを決める', () => {
    expect(packLoader([{ loader: 'forge' }, { loader: 'neoforge' }])).toBe('neoforge')
    expect(packLoader([{ loader: 'forge' }])).toBe('forge')
    // Forge の Modpack に、NeoForge 用の情報だけを読める jar が混ざっていても、多いほうで決める（#494）
    expect(packLoader([{ loader: 'neoforge' }, { loader: 'forge' }, { loader: 'forge' }])).toBe('forge')
    expect(packLoader([])).toBeNull()
    expect(packLoader([{ loader: 'fabric' }])).toBeNull()
    // Fabric 用の jar に mods.toml も入れてある Mod があっても、Fabric の Mod のほうが多ければ Fabric
    expect(packLoader([{ loader: 'fabric' }, { loader: 'fabric' }, { loader: 'forge' }])).toBeNull()
  })

  it('ランチャーの情報の版を使い、なければ Minecraft の版に合ういちばん新しい版を使う', async () => {
    const folder = files(neo('21.1.9'), neo('21.1.172'), neo('21.4.200'), neo('21.0.5'), forge('1.20.1-47.2.0'), forge('1.20.1-47.10.0'))
    expect(await findLoaderJar(folder, instance('neoforge-21.1.9'), 'neoforge', '1.21.1')).toBe(neo('21.1.9'))
    expect(await findLoaderJar(folder, instance('neoforge-21.1.50'), 'neoforge', '1.21.1')).toBe(neo('21.1.172'))
    expect(await findLoaderJar(folder, files(), 'neoforge', '1.21.1')).toBe(neo('21.1.172'))
    expect(await findLoaderJar(folder, files(), 'neoforge', '1.21')).toBe(neo('21.0.5'))
    expect(await findLoaderJar(folder, instance('forge-47.2.0'), 'forge', '1.20.1')).toBe(forge('1.20.1-47.2.0'))
    expect(await findLoaderJar(folder, files(), 'forge', '1.20.1')).toBe(forge('1.20.1-47.10.0'))
  })

  it('Minecraft 1.20.1 の NeoForge の jar も探す（名前は forge。#494）', async () => {
    const neo120 = 'libraries/net/neoforged/forge/1.20.1-47.1.106/forge-1.20.1-47.1.106-universal.jar'
    expect(await findLoaderJar(files(neo120), files(), 'forge', '1.20.1')).toBe(neo120)
    expect(await findLoaderJar(files(neo120, forge('1.20.1-47.4.0')), instance('forge-47.1.106'), 'forge', '1.20.1')).toBe(neo120)
    expect(await findLoaderJar(files(neo120, forge('1.20.1-47.4.0')), files(), 'forge', '1.20.1')).toBe(forge('1.20.1-47.4.0'))
  })

  it('jar がなければ null。Fabric では探さない', async () => {
    expect(await findLoaderJar(files('libraries/net/neoforged/neoforge/21.1.9/other.jar'), files(), 'neoforge', '1.21.1')).toBeNull()
    expect(await findLoaderJar(files(), files(), 'forge', '1.20.1')).toBeNull()
    expect(await findLoaderJar(files(neo('21.1.9')), files(), 'fabric', '1.21.1')).toBeNull()
  })
})

describe('ModpackLoader がローダーの jar を読む（#376）', () => {
  const PATH = forge('1.20.1-47.2.0')
  const modpack = () => new MemoryFileSource([['mods/gears.jar', fakeJar({ forgeMods: [{ modId: 'gears', version: '1.20.1-1.0' }] })]])
  const loaderJar = fakeJar({
    forgeMods: [{ modId: 'forge', version: '47.2.0' }],
    files: { 'data/forge/tags/items/ingots/iron.json': JSON.stringify({ values: ['minecraft:iron_ingot'] }) },
  })

  it('[TP-RECIPE-TAGS] 選んだゲームのフォルダにあるローダーの jar のタグを使う。Mod の一覧と jar の数には足さない', async () => {
    const gameFolders = [
      { name: '空', source: files('a.txt') },
      { name: 'Install', source: new MemoryFileSource([[PATH, loaderJar]]) },
    ]
    const pack = await new ModpackLoader(modpack(), { gameFolders }).load()
    expect((await pack.recipeBook()).itemTags).toEqual({ 'forge:ingots/iron': ['minecraft:iron_ingot'] })
    expect(pack.mods.map((m) => m.modId)).toEqual(['gears'])
    expect(pack.jarCount).toBe(1)
    expect(pack.problems).toEqual([])
  })

  it('壊れた jar は problems に書いて続ける', async () => {
    const gameFolders = [{ name: 'Install', source: new MemoryFileSource([[PATH, new Uint8Array([1, 2, 3])]]) }]
    const pack = await new ModpackLoader(modpack(), { gameFolders }).load()
    expect(pack.problems.map((p) => p.jar)).toEqual([PATH])
    expect((await pack.recipeBook()).itemTags).toEqual({})
  })
})
