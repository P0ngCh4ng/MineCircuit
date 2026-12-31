// アドオンのブロックの、ファンネル・管から見た形（docs/create-addons.md「物・液体の口」。#376）。Create の計算に、本物のアドオンの表をつないで確かめる。
// 口と固い面の全部の状態は tests/verification/addonBlocks.test.ts が、ゲームに聞いた一覧と比べる。ここでは、計算がその答えを使うことを確かめる。
import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../tests/fixtures/blueprintFixture'
import { nbt, type NbtCompound } from '../domain/nbt'
import { BlockState } from '../domain/blockState'
import { ResourceLocation } from '../domain/resourceLocation'
import type { Vec3 } from '../domain/vec3'
import type { CalcResult } from './calcPlugin'
import { copycatContact, copycatSolidFaces } from './copycats/copycatsContact'
import { COPYCATS_KINETICS } from './copycats/copycatsKinetics'
import { AddonBlueprint } from './create/addonView'
import { BUILTIN_CREATE_TAGS } from './create/createBlockTags'
import { loadAddonTables } from './create/createAddons'
import { runCreateStress } from './create/createStressPlugin'
import { isOpenEndBlock, openEndIntake } from './create/pipeOpenEnd'
import { spoutFluid } from './create/spoutDrain'
import { CREATE_ADDITION_KINETICS } from './createaddition/createAdditionKinetics'
import { BIG_CANNONS_KINETICS, cbcContact } from './createbigcannons/bigCannonsKinetics'
import { ENDER_TRANSMISSION_KINETICS } from './createendertransmission/enderTransmissionKinetics'
import { CUSTOM_MACHINERY_KINETICS } from './custommachinery/machineKinetics'
import { ESTROGEN_KINETICS, estrogenContact } from './estrogen/estrogenKinetics'
import type { VirtualPort } from './virtualPort'

const ADDONS = [CREATE_ADDITION_KINETICS, COPYCATS_KINETICS, ENDER_TRANSMISSION_KINETICS, ESTROGEN_KINETICS, BIG_CANNONS_KINETICS, CUSTOM_MACHINERY_KINETICS]
const input = (pos: Vec3): VirtualPort => ({ id: pos.join(), pos, pluginId: 'create-stress', kind: 'item-input', params: { rate: 0.1 }, items: { item: 'minecraft:stone' } })
const state = (id: string, properties: Record<string, string> = {}) => new BlockState(ResourceLocation.parse(id), properties)
const run = (fx: BlueprintFixture, ports: VirtualPort[] = []): Promise<CalcResult> => runCreateStress(fx.toBlueprint(), { pack: null, ports, mode: 'saved' }, ADDONS)
const view = async (fx: BlueprintFixture) => new AddonBlueprint(fx.toBlueprint(), await loadAddonTables(ADDONS, fx.toBlueprint(), null))
const notes = (r: CalcResult): string[] => r.assumptions.map((a) => a.message)
/** 生データのあるブロック。ほかの Mod のブロックなら、入れ物とみなす */
const DATA: NbtCompound = nbt.compound({ id: nbt.string('test:data') })

describe('物の口（#376）', () => {
  /** 下向きのファンネルで、下のブロックに入れる */
  const into = (id: string, props: Record<string, string> = {}, dataVersion = 2975) =>
    blueprintFixture({ size: [1, 2, 1], dataVersion })
      .place([0, 0, 0], id, props, DATA)
      .place([0, 1, 0], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', waterlogged: 'false' })
  const received = async (fx: BlueprintFixture): Promise<boolean> => ((await run(fx, [input([0, 1, 0])])).itemMoves ?? []).some((m) => m.to.join() === '0,0,0')

  it('[AD-CONTACT] [AD-CC-PLAIN] [AD-ES-PORTS] 生データがあっても、口のないブロックは物を受け取らない', async () => {
    expect(await received(into('copycats:copycat_block'))).toBe(false)
    expect(await received(into('estrogen:centrifuge'))).toBe(false)
    expect(await received(into('createbigcannons:cannon_mount', { facing: 'north' }))).toBe(false)
    // 表のない Mod のブロックは、生データがあれば入れ物とみなす
    expect(await received(into('othermod:box'))).toBe(true)
  })

  it('[AD-CONTACT] デポの上のベルトのファンネルは、後ろのアドオンのブロックに物の口があるときだけ取り込む', async () => {
    const behind = async (id: string, props: Record<string, string>): Promise<boolean> => {
      const fx = blueprintFixture({ size: [2, 2, 1], dataVersion: 2975 })
        .place([1, 0, 0], 'create:depot')
        .place([1, 1, 0], 'create:andesite_belt_funnel', { facing: 'east', shape: 'pulling', powered: 'false', waterlogged: 'false' })
        .place([0, 1, 0], id, props, DATA)
      return ((await run(fx, [input([1, 0, 0])])).itemMoves ?? []).some((m) => m.to.join() === '0,1,0')
    }
    expect(await behind('createbigcannons:he_shell', { facing: 'north' })).toBe(true)
    expect(await behind('createbigcannons:cannon_mount', { facing: 'north' })).toBe(false)
  })

  it('[AD-ET-PORTS] [AD-CA-PORTS] 物の送信機と圧延機は受け取る。液体の送信機とテスラコイルは受け取らない', async () => {
    expect(await received(into('createendertransmission:item_transmitter'))).toBe(true)
    expect(await received(into('createendertransmission:fluid_transmitter'))).toBe(false)
    expect(await received(into('createaddition:rolling_mill', { facing: 'north' }))).toBe(true)
    expect(await received(into('createaddition:tesla_coil', { facing: 'up', powered: 'false' }))).toBe(false)
  })

  it('[AD-BC-PORTS] [CM-PORTS] 口はあるが使い道を計算しないブロックは、受け取って止め、扱わない理由を画面に出す', async () => {
    for (const [id, props, reason] of [
      ['createbigcannons:autocannon_ammo_container', { axis: 'x' }, '弾を入れる動きは計算しない'],
      ['custommachinery:custom_machine_block', { facing: 'north' }, '機械に入る物・液体と、できた物の行き先は計算しない'],
    ] as const) {
      const fx = into(id, props)
      expect(await received(fx), id).toBe(true)
      const list = notes(await run(fx, [input([0, 1, 0])]))
      expect(list).toContain(`${id}：${reason}`)
      expect(list).toContain(`${id} に届いた物の行き先は扱わないので、物はここで止まるとした`)
    }
  })

  it('[AD-BC-PORTS] 砲弾は、入った物をそのまま持ち、下のシュートが取り出せる。液体の砲弾は、中の液体を扱わないことを画面に出す', async () => {
    for (const path of ['he_shell', 'fluid_shell']) {
      const id = `createbigcannons:${path}`
      const fx = blueprintFixture({ size: [1, 4, 1] })
        .place([0, 3, 0], 'create:andesite_funnel', { facing: 'up', extracting: 'false', powered: 'false', waterlogged: 'false' })
        .place([0, 2, 0], id, { facing: 'up' }, DATA)
        .place([0, 1, 0], 'create:chute', { facing: 'down', shape: 'normal', waterlogged: 'false' })
        .place([0, 0, 0], 'minecraft:chest')
      const result = await run(fx, [input([0, 3, 0])])
      expect(result.itemMoves?.some((m) => m.to.join() === '0,0,0'), id).toBe(true)
      expect(notes(result).some((n) => n.startsWith(`${id}：`))).toBe(path === 'fluid_shell')
    }
  })

  it('[AD-CA-PORTS] 1.21.1 の版の機械は、扱わない理由を画面に出す', async () => {
    const id = 'createaddition:rolling_mill'
    expect(notes(await run(into(id, { facing: 'north' }, 3955)))).toContain(`${id}：1.21.1 の版の圧延機は、物の計算に入れない`)
    expect(notes(await run(into(id, { facing: 'north' }))).some((n) => n.startsWith(`${id}：`))).toBe(false)
  })
})

describe('液体の口と、管の開いた口（#376）', () => {
  const contactOf = async (id: string, props: Record<string, string> = {}, dataVersion = 2975) => (await view(blueprintFixture({ size: [1, 1, 1], dataVersion }).place([0, 0, 0], id, props))).contactAt([0, 0, 0])

  it('[AD-CONTACT] 表が答えるのはアドオンのブロックだけ。Create の管と同じに扱うブロックは、Create の管で決める', async () => {
    expect(await contactOf('minecraft:stone')).toBeNull()
    expect(await contactOf('copycats:copycat_fluid_pipe', { up: 'true' })).toBeNull()
    expect(await contactOf('copycats:copycat_block')).toMatchObject({ items: false, fluids: [] })
    expect((await view(blueprintFixture({ size: [1, 1, 1] }))).contactAt([0, 0, 0])).toBeNull()
  })

  /** 水のタンク → ポンプ → 確かめるブロックと、分かれ道の先のスパウト。スパウトに届く水の量 */
  const shared = async (id: string, props: Record<string, string>) => {
    const fx = blueprintFixture({ size: [5, 1, 2], dataVersion: 2975 })
      .place([0, 0, 0], 'create:fluid_tank', {}, nbt.compound({ TankContent: nbt.compound({ Variant: nbt.compound({ fluid: nbt.string('minecraft:water') }), Amount: nbt.int(81000) }) }))
      .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
      .place([2, 0, 0], 'create:fluid_pipe', { north: 'false', south: 'true', east: 'true', west: 'true', up: 'false', down: 'false', waterlogged: 'false' })
      .place([2, 0, 1], 'create:spout')
      .place([3, 0, 0], id, props)
    return spoutFluid(await view(fx), [2, 0, 1], (p) => (p.join() === '1,0,0' ? 64 : null)).supply['minecraft:water']?.perTick
  }

  it('[AD-CC-PLAIN] [AD-CC-SOLID] 固い面のブロックには流れず、開いた口は水浸しにすると受け取らなくなる', async () => {
    const alone = await shared('minecraft:stone', {})
    expect(alone).toBeGreaterThan(0)
    // 西の面が固い板と、固くない板。どちらも、しばらくたてばスパウトだけが受け取る
    const board = { down: 'false', east: 'false', north: 'false', south: 'false', up: 'false', waterlogged: 'false' }
    expect(await shared('copycats:copycat_board', { ...board, west: 'true' })).toBe(alone)
    expect(await shared('copycats:copycat_board', { ...board, west: 'false' })).toBe(alone)
    // 表のない Mod のブロックは、液体を受け取るとみなすので、スパウトの分が減る
    expect(await shared('othermod:box', {})).toBeLessThan(alone!)
  })

  it('[AD-CONTACT] 開いた口は、表の答えの固い面と液体のブロックで決める', () => {
    const open = (s: BlockState, contact: Parameters<typeof isOpenEndBlock>[4]) => isOpenEndBlock(s, 'west', '0.5.1', BUILTIN_CREATE_TAGS, contact)
    const slab = state('copycats:copycat_slab', { axis: 'x', type: 'bottom', waterlogged: 'false' })
    expect(open(slab, copycatContact(slab))).toBe(false)
    const other = state('copycats:copycat_slab', { axis: 'x', type: 'top', waterlogged: 'false' })
    expect(open(other, copycatContact(other))).toBe(true)
    const liquid = state('estrogen:molten_slime_block', { level: '0' })
    expect(open(liquid, estrogenContact(liquid))).toBe(true)
    expect(open(liquid, null)).toBe(false)
  })

  it('[AD-ES-PORTS] [AD-BC-PORTS] [AD-CA-PORTS] 液体のブロックは、その液体の水源。別の液体は置けない', async () => {
    expect(await contactOf('estrogen:molten_slime_block', { level: '0' })).toMatchObject({ fluidBlock: 'estrogen:molten_slime' })
    expect(await contactOf('createbigcannons:molten_steel', { level: '0' })).toMatchObject({ fluidBlock: 'createbigcannons:molten_steel' })
    expect(await contactOf('createaddition:seed_oil', { level: '0' })).toMatchObject({ fluidBlock: 'createaddition:seed_oil' })
    const liquid = state('createbigcannons:molten_steel', { level: '3' })
    const into = (fluid: string) => openEndIntake(liquid, fluid, { version: '6.0', tags: BUILTIN_CREATE_TAGS, placeSources: false, contact: cbcContact(liquid) }).perTick
    // 流れている所には、同じ液体だけを置ける。設定で水源を置かないなら、限りなく消える
    expect(into('createbigcannons:molten_steel')).toBe(Infinity)
    expect(into('minecraft:water')).toBe(0)
  })

  it('[AD-CONTACT] ポンプは、アドオンの液体のブロックの水源を吸う。流れている段は吸わない', async () => {
    const from = async (level: string) => {
      const fx = blueprintFixture({ size: [3, 1, 1], dataVersion: 2975 })
        .place([0, 0, 0], 'createaddition:bioethanol', { level })
        .place([1, 0, 0], 'create:mechanical_pump', { facing: 'east', waterlogged: 'false' })
        .place([2, 0, 0], 'create:spout')
      return spoutFluid(await view(fx), [2, 0, 0], () => 64).candidates
    }
    expect(await from('0')).toEqual(['createaddition:bioethanol'])
    expect(await from('2')).toEqual([])
  })

  it('[AD-BC-PORTS] 液体の砲弾は向いた面、鋳型は上、ドリルは回る軸でも向きでもない軸の両側', () => {
    expect(cbcContact(state('createbigcannons:fluid_shell', { facing: 'east' })).fluids).toEqual(['east'])
    expect(cbcContact(state('createbigcannons:fluid_shell')).fluids).toEqual([])
    expect(cbcContact(state('createbigcannons:cannon_cast')).fluids).toEqual(['up'])
    expect(cbcContact(state('createbigcannons:cannon_drill', { facing: 'up', axis_along_first: 'false' })).fluids).toEqual(['east', 'west'])
    expect(cbcContact(state('createbigcannons:cannon_drill')).fluids).toEqual([])
    expect(cbcContact(state('createbigcannons:cannon_builder_head', { facing: 'down', waterlogged: 'false' })).solid).toEqual(['down'])
    expect(cbcContact(state('createbigcannons:cannon_builder_head')).solid).toEqual([])
  })

  it('[AD-CA-PORTS] 液体のバーナーはどの面からも、電動ポンプは管とつながる両端', async () => {
    expect((await contactOf('createaddition:liquid_blaze_burner', { facing: 'north' }))?.fluids).toHaveLength(6)
    expect(await contactOf('createaddition:electric_pump', { facing: 'up' }, 3955)).toMatchObject({ fluids: ['up', 'down'], unhandled: '電動ポンプは、液体の計算に入れない' })
  })

  it('[AD-CC-SOLID] 向きが読めないブロックは、固い面がないとする', () => {
    for (const p of ['copycat_layer', 'copycat_stairs', 'copycat_beam']) expect(copycatSolidFaces(state(`copycats:${p}`, { waterlogged: 'false' }))).toEqual([])
    expect(copycatSolidFaces(state('copycats:copycat_ladder', { facing: 'up' }))).toEqual([])
  })
})
