import { describe, expect, it } from 'vitest'
import { blueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { extruderRigs, TEST_RECIPES } from '../../../tests/fixtures/createextruder/extruderRigs'
import { BlockState } from '../../domain/blockState'
import { ResourceLocation } from '../../domain/resourceLocation'
import type { Blueprint } from '../../domain/blueprint'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { readRecipe, type RecipeBook } from '../../io/modpack/recipes'
import type { CalcModpack } from '../calcPlugin'
import { createStressPlugin } from '../create/createStressPlugin'
import { cycleTicks, EXTRUDER, EXTRUDER_CONFIG, findRecipe, loadExtruderConfig } from './extruder'
import { EXTRUDER_KINETICS } from './exKinetics'
import { extruderPlugin } from './exPlugin'

const read = (id: string, json: object) => readRecipe(id, { type: 'create_mechanical_extruder:extruding', ...json })!
const RECIPES = [
  ...TEST_RECIPES.map((r) => read(r.id, r.json)),
  read('t:tags', { ingredients: [{ tag: 't:stones' }, { fluidTag: 't:hot', amount: 1 }], result: { item: 't:basalt', count: 2, chance: 0.5 } }),
  read('t:unknown', { ingredients: [{ tag: 't:none' }, { fluidTag: 't:none', amount: 1 }], result: { item: 't:none' } }),
]
const BOOK: RecipeBook = { recipes: RECIPES, scriptsChangeRecipes: false, itemTags: { 't:stones': ['t:stone'] }, fluidTags: { 't:hot': ['t:magma'] } }
const packOf = (book: RecipeBook | null = BOOK, toml: string | null = null): CalcModpack => ({ hasNamespace: () => true, config: async (path) => (path === EXTRUDER_CONFIG ? toml : null), ...(book ? { recipeBook: async () => book } : {}) })
const blockState = (id: string, properties: Record<string, string> = {}) => new BlockState(ResourceLocation.parse(id), properties)
const AT: Vec3 = [2, 2, 2]

async function calc(bp: Blueprint, pack: CalcModpack | null = packOf()) {
  const create = await createStressPlugin([EXTRUDER_KINETICS]).run(bp, { pack, ports: [] })
  const r = await extruderPlugin().run(bp, { pack, ports: [], earlier: [{ pluginId: 'create', result: create }] })
  const probe = r.probes!.find((p) => p.pos.join() === AT.join())!
  return { create, state: probe.values[0]!.value.value, values: Object.fromEntries(probe.values.map((v) => [v.label, v.value.value])), messages: r.issues.map((i) => i.message).join(), notes: r.assumptions.map((a) => a.message).join() }
}
const RIGS = new Map(extruderRigs(BOOK, await loadExtruderConfig(null)).map((r) => [r.id, r.build.toBlueprint()]))
const rig = (id: string, pack?: CalcModpack | null) => calc(RIGS.get(id)!, pack)
/** 左右と下を決めた押し出し機。回転の動力源はない */
const still = (left: string, right: string, data: RawNbt | null = null, properties: Record<string, string> = { facing: 'north' }) =>
  calc(blueprintFixture({ size: [5, 5, 5] }).place([1, 2, 2], left).place([3, 2, 2], right).place(AT, EXTRUDER, properties, data ?? undefined).toBlueprint())

describe('Create Mechanical Extruder（docs/create-mechanical-extruder.md。#494）', () => {
  it('[CX-CYCLE] 回転数と動きの長さから、1 回の tick が決まる', () => {
    expect([1, 16, 64, -64, 256, 512, 1024].map((rpm) => cycleTicks(rpm, 200))).toEqual([203, 103, 28, 28, 10, 6, 6])
    expect([cycleTicks(64, 91), cycleTicks(0, 200)]).toEqual([14, null])
  })

  it('[CX-CONFIG][CX-SHAFT] 応力は設定から読み、シャフトは正面の反対に付く', async () => {
    const extruder = (create: Awaited<ReturnType<typeof rig>>['create']) => create.probes!.find((p) => p.pos.join() === AT.join())!.values
    const builtin = await rig('step-16')
    expect(JSON.stringify(extruder(builtin.create))).toContain('"builtin"')
    expect(builtin.create.assumptions.map((a) => a.message).join()).toContain('Create Mechanical Extruder の設定がない')
    const table = await EXTRUDER_KINETICS.load(packOf(BOOK, '[mechanical_extruder]\nstressImpact = 7.5\ncycle = 97\n'))
    expect(table.notes).toEqual([])
    expect(table.block(blockState(EXTRUDER, { facing: 'east' }))).toMatchObject({ axis: 'x', shaftFaces: ['west'], impact: { value: 7.5, source: 'modpack' } })
    expect(table.block(blockState('create_mechanical_extruder:other'))).toBeNull()
    expect(table.contact()).toMatchObject({ items: true, keepsItems: true })
    expect((await loadExtruderConfig(packOf(BOOK, '[mechanical_extruder]\ncycle = 97\n'))).cycle).toBe(97)
  })

  it('[CX-SIDES][CX-MATCH][CX-RATE] 左右のブロックと液体で作る物が決まり、どの向きでも同じ', async () => {
    for (const d of ['north', 'south', 'west', 'east']) for (const id of [`facing-${d}`, `swapped-${d}`]) expect([id, (await rig(id)).state]).toEqual([id, 'minecraft:dirt を 1 分に 42.86 個'])
    expect((await rig('facing-north')).values).toMatchObject({ 作る物: 'minecraft:dirt', '1 回': '28 tick' })
    expect((await rig('one-side')).messages).toContain('（minecraft:gold_block と 空き）')
    expect((await rig('single')).state).toBe('止まっている（合うレシピがない）')
    expect((await rig('chance-zero')).state).toBe('minecraft:tuff を 1 分に 0 個')
  })

  it('[CX-MATCH] 物は namespace を見ない。液体のブロックは名前の終わりを除いて比べる', async () => {
    for (const [left, right] of [['t:stone', 't:magma'], ['other:stone', 't:magma_fluid'], ['t:magma_block', 't:stone'], ['t:stone', 't:magma_fluid_block']] as const)
      expect((await still(left, right)).values).toMatchObject({ 押し出し機: '止まっている（回っていない）', 作る物: 't:basalt 2 個ずつ' })
    expect((await still('t:stone', 'other:magma')).state).toBe('止まっている（合うレシピがない）')
  })

  it('[CX-SHAFT] 向きの保存がなければ北', async () => {
    expect((await still('minecraft:gold_block', 'minecraft:lava', null, {})).values['作る物']).toBe('minecraft:dirt')
  })

  it('[CX-BONKS][CX-FULL] 何回か押して 1 つ作る。64 個ちょうどで止まる', async () => {
    expect((await rig('bonks')).values).toMatchObject({ 押し出し機: expect.stringContaining('minecraft:sand を 1 分に'), '1 回': expect.stringContaining('（4 回押して 1 つ）') })
    const triple = await rig('triple')
    expect([triple.values['作る物'], triple.notes.includes('取り出さなくても止まらない')]).toEqual(['minecraft:clay 3 個ずつ', true])
    const full = (n: number) => nbt.compound({ OutputInventory: nbt.compound({ Items: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:dirt'), ...(n ? { Count: nbt.byte(n) } : {}) })]) }) })
    const stopped = await still('minecraft:gold_block', 'minecraft:lava', full(64))
    expect([stopped.state, stopped.messages.includes('64 個たまって')]).toEqual(['止まっている（いっぱい）', true])
    expect((await still('minecraft:gold_block', 'minecraft:lava', full(0))).state).toBe('止まっている（回っていない）')
    const other = await rig('other')
    expect([other.state, other.messages.includes('別の物（minecraft:stone）')]).toEqual(['止まっている（別の物が残っている）', true])
  })

  it('[CX-PICK] 下のブロックを決めているレシピが先。順が分からなければ仮定に載せる', async () => {
    expect((await rig('no-catalyst')).values['作る物']).toBe('minecraft:calcite')
    const catalyst = await rig('catalyst')
    expect([catalyst.values['作る物'], catalyst.notes.includes('2 つ以上')]).toEqual(['minecraft:diorite', false])
    const unsure = await still('minecraft:bookshelf', 'minecraft:lava')
    expect(unsure.notes).toContain('同じ材料のレシピが 2 つ以上あり')
    const sides = { left: blockState('minecraft:gold_block'), right: blockState('minecraft:lava'), below: null }
    expect(findRecipe({ ...BOOK, fluidTags: undefined }, sides, null)!.recipe.id).toBe('rigs:plain')
  })

  it('[CX-FILTER] フィルターの物を作るレシピだけを使う', async () => {
    expect([(await rig('filter-one')).values['作る物'], (await rig('filter-two')).values['作る物'], (await rig('filter-none')).state]).toEqual(['minecraft:andesite', 'minecraft:granite', '止まっている（合うレシピがない）'])
    const filter = (id: string) => nbt.compound({ Filter: nbt.compound({ id: nbt.string(id), Count: nbt.byte(1) }) })
    const list = await still('minecraft:gold_block', 'minecraft:lava', filter('create:filter'))
    expect([list.values['作る物'], list.notes.includes('フィルターの中身は読まず')]).toEqual(['minecraft:dirt', true])
    expect((await still('minecraft:gold_block', 'minecraft:lava', filter('minecraft:air'))).values['作る物']).toBe('minecraft:dirt')
  })

  it('[CX-CONDITION] 回転数が足りなければ止まる。高さとバイオームは満たしているとみなす', async () => {
    const slow = await rig('speed-slow')
    expect([slow.state, slow.messages.includes('100 RPM が要ります（今は 99 RPM）')]).toEqual(['止まっている（遅い）', true])
    expect((await rig('speed-ok')).state).toContain('minecraft:gravel を 1 分に')
    expect((await rig('world')).notes).toContain('min_height -1000、max_height 1000、biome minecraft:the_void')
  })

  it('[CX-PORT] 作った物の流れは計算せず、そう書く', async () => {
    expect((await EXTRUDER_KINETICS.load(null)).contact().unhandled).toContain('作った物の流れは計算しない')
  })

  it('Modpack がなくても、回転の先の計算がなくても動く', async () => {
    const none = await rig('facing-north', null)
    expect([none.state, none.notes.includes('Modpack のレシピがない')]).toEqual(['作る物は分からない', true])
    expect((await rig('facing-north', packOf(null))).state).toBe('作る物は分からない')
    const alone = await extruderPlugin().run(RIGS.get('facing-north')!, { pack: packOf(), ports: [] })
    expect(alone.summary[0]!.value.value).toBe('止まっている（回っていない）')
    expect(extruderPlugin().supports(blueprintFixture().place([0, 0, 0], 'minecraft:stone').toBlueprint(), null)).toBe(false)
  })
})
