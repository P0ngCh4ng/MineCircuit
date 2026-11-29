// Modpack のタグから計算の結果までを通して確かめる（#310。#127 の「タグで書かれたレシピが当たる」）。
// jar・jar の中の jar・kubejs/data・KubeJS のスクリプトのタグをコードで作り、読み込み（ModpackLoader）から
// 物の通り道の機械のできる物・扇風機の風までをたどる。本物の Mod の jar の中身は使わない。

import { strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { fakeJar } from '../../../tests/fixtures/fakeJar'
import { itemInput, motor, rig, W } from '../../../tests/fixtures/create/rigHelpers'
import { MemoryFileSource } from '../../io/memoryFileSource'
import { inlineScriptRunner } from '../../io/modpack/kubejsScripts/runScripts'
import { ModpackLoader } from '../../io/modpack/modpackLoader'
import type { CalcResult } from '../calcPlugin'
import { runCreateStress } from './createStressPlugin'

const json = (v: unknown) => strToU8(JSON.stringify(v))

/** 1.18 の Create の処理のレシピ */
const recipe = (type: string, ingredient: Record<string, string>, result: string, processingTime = 100) =>
  json({ type: `create:${type}`, ingredients: [ingredient], results: [{ item: result }], processingTime })

/** Create の jar。粉砕のレシピの材料はタグ、タグの中身は本体の鉄鉱石と、入れ子のタグ */
const createJar = () =>
  fakeJar({
    fabricMod: { modId: 'create', displayName: 'Create' },
    files: {
      'data/create/recipes/crushing/iron_ore.json': recipe('crushing', { tag: 'c:iron_ores' }, 'create:crushed_raw_iron', 250),
      'data/create/recipes/crushing/raw_ore.json': recipe('crushing', { tag: 'c:raw_ores' }, 'create:crushed_raw_copper', 400),
      'data/create/recipes/milling/flower.json': recipe('milling', { tag: 'c:flowers' }, 'minecraft:red_dye', 50),
      'data/create/recipes/splashing/gravel.json': recipe('splashing', { item: 'minecraft:gravel' }, 'minecraft:flint'),
      'data/c/tags/items/iron_ores.json': json({ values: ['minecraft:iron_ore', '#c:deepslate_iron_ores'] }),
      'data/c/tags/items/deepslate_iron_ores.json': json({ values: ['minecraft:deepslate_iron_ore'] }),
      'data/create/tags/blocks/fan_transparent.json': json({ values: ['create:sail_frame', '#minecraft:fences'] }),
      'data/create/tags/fluids/fan_processing_catalysts/splashing.json': json({ values: ['minecraft:water', 'minecraft:flowing_water'] }),
    },
  })

/** ほかの Mod の jar。Create のタグに自分の鉱石・格子を足す。中の jar（ライブラリ）も鉱石のタグを足す */
const spaceJar = () =>
  fakeJar({
    fabricMod: { modId: 'space', displayName: 'Space' },
    files: {
      'data/c/tags/items/iron_ores.json': json({ values: ['space:moon_iron_ore', { id: 'space:optional_ore', required: false }] }),
      'data/c/tags/items/flowers.json': json({ values: ['#minecraft:small_flowers'] }),
      'data/create/tags/blocks/fan_transparent.json': json({ values: ['space:catwalk'] }),
      'data/minecraft/tags/blocks/fences.json': json({ values: ['space:fence'] }),
    },
    nestedJars: {
      'ore-lib.jar': fakeJar({
        fabricMod: { modId: 'orelib' },
        files: { 'data/c/tags/items/deepslate_iron_ores.json': json({ values: ['orelib:deep_ore'] }) },
      }),
    },
  })

/** Minecraft 本体の jar を読まないので、本体のタグ minecraft:small_flowers は kubejs/data で作る */
const kubejsData: Record<string, Uint8Array> = {
  'kubejs/data/minecraft/tags/items/small_flowers.json': json({ values: ['minecraft:poppy'] }),
  'kubejs/data/c/tags/items/raw_ores.json': json({ values: ['#c:raw_copper_ores'] }),
  'kubejs/data/c/tags/items/raw_copper_ores.json': json({ replace: true, values: ['minecraft:raw_copper'] }),
  'kubejs/data/create/tags/fluids/fan_processing_catalysts/splashing.json': json({ values: ['space:brine'] }),
}

/** KubeJS のスクリプト（1.18 の書き方と 1.19 からの書き方）でタグを変える */
const scripts: Record<string, string> = {
  'tags/items.js': `onEvent('tags.items', e => {
    e.add('c:iron_ores', 'pack:asteroid_ore')
    e.remove('c:iron_ores', 'space:moon_iron_ore')
  })`,
  'tags/blocks.js': `ServerEvents.tags('block', e => e.add('create:fan_transparent', 'pack:mesh'))`,
}

async function loadPack(withScripts = true) {
  const source = new MemoryFileSource([
    ['mods/create.jar', createJar()],
    ['mods/space.jar', spaceJar()],
    ...Object.entries(kubejsData),
    ...Object.entries(scripts).map(([path, text]) => [`kubejs/server_scripts/${path}`, strToU8(text)] as const),
  ])
  return new ModpackLoader(source, withScripts ? { scripts: inlineScriptRunner } : {}).load()
}

/** 粉砕ホイールの組。西のホイールを負、東のホイールを正に回すと、中心は下を向いて砕く（TP-CRUSHING-FACING） */
const crusher = () =>
  rig()
    .size([5, 3, 3])
    .place([1, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(-64))
    .place([3, 1, 0], 'create:creative_motor', { facing: 'south' }, motor(64))
    .place([1, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 1, 1], 'create:crushing_wheel_controller', { facing: 'down', valid: 'true' })
    .place([3, 1, 1], 'create:crushing_wheel', { axis: 'z' })
    .place([2, 0, 1], 'create:depot', W)
    .toBlueprint()

const value = (r: CalcResult, pos: string, label: string) => r.probes?.find((p) => p.pos.join() === pos)?.values.find((v) => v.label === label)?.value

async function crush(item: string, withScripts = true): Promise<CalcResult> {
  const pack = await loadPack(withScripts)
  return runCreateStress(crusher(), { pack, ports: [itemInput([2, 1, 1], item, 0.1)] })
}

describe('タグで書かれたレシピ（読み込みから機械のできる物まで。#310）', () => {
  it('[TP-RECIPE-TAGS] jar のタグ・入れ子のタグ・ほかの Mod の jar と中の jar が足したもので、粉砕のレシピが当たる', async () => {
    for (const ore of ['minecraft:iron_ore', 'minecraft:deepslate_iron_ore', 'orelib:deep_ore', 'space:optional_ore']) {
      const r = await crush(ore)
      expect(value(r, '2,1,1', 'レシピ')?.value, ore).toContain(`create:crushing/iron_ore（${ore} → create:crushed_raw_iron`)
      expect(value(r, '2,0,1', '溜まる物')?.value, ore).toBe('create:crushed_raw_iron 0.1 個/秒')
    }
  })

  it('[TP-RECIPE-TAGS][TP-KJS-TAGS] KubeJS のスクリプトで足した物は当たり、消した物は当たらない。動かさなければ jar のタグのまま', async () => {
    expect(value(await crush('pack:asteroid_ore'), '2,0,1', '溜まる物')?.value).toBe('create:crushed_raw_iron 0.1 個/秒')
    const removed = await crush('space:moon_iron_ore')
    expect(value(removed, '2,1,1', 'レシピ')?.value).not.toContain('create:crushing/iron_ore')
    expect(value(removed, '2,0,1', '溜まる物')).toBeUndefined()
    expect(value(await crush('space:moon_iron_ore', false), '2,0,1', '溜まる物')?.value).toBe('create:crushed_raw_iron 0.1 個/秒')
  })

  it('[TP-RECIPE-TAGS][TP-CRUSHING-MILLING] kubejs/data のタグ（replace: true も）と、粉砕のレシピがないときの石臼のレシピもタグで当たる', async () => {
    expect(value(await crush('minecraft:raw_copper'), '2,0,1', '溜まる物')?.value).toBe('create:crushed_raw_copper 0.1 個/秒')
    const flower = await crush('minecraft:poppy')
    expect(value(flower, '2,1,1', 'レシピ')?.value).toContain('create:milling/flower')
    expect(value(flower, '2,0,1', '溜まる物')?.value).toBe('minecraft:red_dye 0.1 個/秒')
  })
})

describe('ブロックのタグ・液体のタグ（読み込みから扇風機の風まで。#310）', () => {
  /** 東へ吹く扇風機。間に風を通すブロックと液体を置き、先のデポで砂利を洗う */
  const fan = (between: string[]) => {
    const fx = rig()
      .size([3 + between.length + 1, 3, 3])
      .place([0, 1, 1], 'create:creative_motor', { facing: 'east' }, motor(64))
      .place([1, 1, 1], 'create:encased_fan', { facing: 'east' })
    between.forEach((id, i) => fx.place([2 + i, 1, 1], id, id === 'space:brine' ? { level: '0' } : {}))
    const depot: [number, number, number] = [2 + between.length, 1, 1]
    fx.place(depot, 'create:depot', W)
    return { bp: fx.toBlueprint(), depot }
  }

  it('[TP-TAG-BLOCK][TP-FAN][TP-FAN-CATALYST] ほかの Mod の jar・スクリプトが足した風を通すブロックと、kubejs/data の液体のタグの液体で洗う', async () => {
    const pack = await loadPack()
    const { bp, depot } = fan(['space:catwalk', 'space:fence', 'pack:mesh', 'space:brine'])
    const r = await runCreateStress(bp, { pack, ports: [itemInput(depot, 'minecraft:gravel', 0.1)] })
    expect(value(r, depot.join(), 'レシピ')?.value).toContain('create:splashing/gravel')
    expect(value(r, depot.join(), '溜まる物')?.value).toBe('minecraft:flint 0.1 個/秒')
  })

  it('[TP-TAG-BLOCK] タグを読まなければ、ほかの Mod のブロックで風が止まる', async () => {
    const { bp, depot } = fan(['space:catwalk', 'space:brine'])
    const r = await runCreateStress(bp, { pack: null, ports: [itemInput(depot, 'minecraft:gravel', 0.1)] })
    expect(value(r, depot.join(), '溜まる物')?.value).toBe('minecraft:gravel 0.1 個/秒')
  })
})
