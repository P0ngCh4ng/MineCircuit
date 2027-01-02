import { describe, expect, it } from 'vitest'
import { blueprintFixture, state, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { itemInput } from '../../../tests/fixtures/create/rigHelpers'
import { STORAGE_RIGS } from '../../../tests/fixtures/createconnected/ccStorageRigs'
import { directionVector, type Direction } from '../../domain/direction'
import { nbt, type RawNbt } from '../../domain/nbt'
import { addVec3, type Vec3 } from '../../domain/vec3'
import { AddonBlueprint } from '../create/addonView'
import { runCreateStress } from '../create/createStressPlugin'
import { vaultLayout } from '../create/itemVault'
import { connectedContact } from './ccContact'
import { readConnectedConfig } from './ccConfig'
import { connectedKineticTable, CREATE_CONNECTED_KINETICS } from './ccKinetics'
import { connectedAsCreate, connectedChuteAmount, connectedPassThrough, connectedTank, connectedVaultAxis, transformConnectedBlockEntity } from './ccStorage'

const C: Vec3 = [4, 4, 4]
const at = (d: Direction, n = 1): Vec3 => addVec3(C, directionVector(d).map((v) => v * n) as unknown as Vec3)
const cc = (id: string, props: Record<string, string> = {}) => state(`create_connected:${id}`, props)
const chest = (fx: BlueprintFixture, pos: Vec3) => fx.place(pos, 'minecraft:chest', { facing: 'north', type: 'single' }, nbt.compound({}))
const filter = (side: number, item: string) => nbt.compound({ Side: nbt.int(side), Filter: nbt.compound({ id: nbt.string(item), Count: nbt.byte(1) }) })
const filters = (...list: RawNbt[]) => nbt.compound({ Filters: { type: 'list', elementType: 'compound', value: list } })

/** C に置いたブロックへ、上のホッパーから石を入れる */
async function pour(fx: BlueprintFixture) {
  fx.place(at('up'), 'minecraft:hopper', { enabled: 'true', facing: 'down' })
  const r = await runCreateStress(
    fx.toBlueprint(),
    { pack: null, mode: 'running', ports: [itemInput(at('up'), 'minecraft:stone', 1)] },
    [CREATE_CONNECTED_KINETICS],
  )
  return { ends: (r.itemMoves ?? []).filter((m) => m.from.join() === C.join()).map((m) => m.to.join()), text: [...r.assumptions, ...r.issues].map((a) => a.message).join('\n'), r }
}
const room = () => blueprintFixture().size([9, 9, 9])

describe('Create: Connected の物と液体のブロック', () => {
  it('[AD-CN-CHUTE] 真鍮のシュートは、Create のシュートとして扱い、1 回に 64 個を取り出す', () => {
    expect(connectedAsCreate(cc('brass_chute', { shape: 'normal' }))).toMatchObject({ properties: { shape: 'normal' } })
    expect(['brass_chute', 'fluid_vessel', 'creative_fluid_vessel', 'item_silo'].map((id) => connectedAsCreate(cc(id))?.id.toString())).toEqual(['create:chute', 'create:fluid_tank', 'create:creative_fluid_tank', undefined])
    expect([connectedChuteAmount(cc('brass_chute')), connectedChuteAmount(cc('item_silo'))]).toEqual([64, null])
  })

  it('[AD-VAULT] 縦の保管庫は、縦に長い組になる', () => {
    expect([connectedVaultAxis(cc('item_silo')), connectedVaultAxis(cc('brass_chute'))]).toEqual(['y', null])
    // 縦に 4 個並べると、3 個と 1 個に分かれる。保存された組が同じなら、仮定に載せない
    const p3 = (y: number) => nbt.compound({ X: nbt.int(4), Y: nbt.int(y), Z: nbt.int(4) })
    const head = (y: number, length: number) => nbt.compound({ LastKnownPos: p3(y), Size: nbt.int(1), Length: nbt.int(length) })
    const layout = (data: readonly (RawNbt | undefined)[]) => {
      const fx = room()
      data.forEach((d, y) => fx.place([4, y, 4], 'create_connected:item_silo', { large: 'false' }, d))
      const bp = fx.toBlueprint()
      return vaultLayout(new AddonBlueprint(bp, new Map([['create_connected', connectedKineticTable(bp, readConnectedConfig(null))]])), [4, 0, 4])
    }
    const member = (y: number) => nbt.compound({ LastKnownPos: p3(y), Controller: p3(0) })
    const saved = layout([head(0, 3), member(1), member(2), head(3, 1)])
    expect([saved.groups.get('4,1,4')!.length, saved.groups.get('4,3,4')!.length, saved.assumption]).toEqual([3, 1, null])
    expect(layout([undefined, undefined, undefined, undefined]).assumption).toContain('2 組に分けた')
  })

  it('[AD-PASSTHROUGH] 接続口と橋がつながる向き', () => {
    const dirs = (id: string, props: Record<string, string>) => connectedPassThrough(cc(id, props), null)?.openings.map((o) => o.dir)
    expect(['floor', 'ceiling', 'wall'].map((target) => dirs('inventory_access_port', { target, facing: 'east' }))).toEqual([['down'], ['up'], ['east']])
    expect(['x', 'y', 'z'].map((axis) => dirs('inventory_bridge', { axis }))).toEqual([['west', 'east'], ['down', 'up'], ['north', 'south']])
    expect([dirs('inventory_access_port', { target: 'wall' }), dirs('inventory_access_port', { target: 'wall', facing: 'left' }), dirs('inventory_bridge', {}), dirs('item_silo', { axis: 'x' })]).toEqual([undefined, undefined, undefined, undefined])
  })

  it('[AD-PASSTHROUGH] 橋のフィルターは、面の番号で決まる。信号は生データから読む', () => {
    const bridge = cc('inventory_bridge', { axis: 'x' })
    const be = filters(filter(5, 'minecraft:stone'))
    expect(connectedPassThrough(bridge, be)).toMatchObject({ powered: false, openings: [{ dir: 'west', filter: null }, { dir: 'east', filter: filter(5, 'minecraft:stone') }] })
    // 番号がなければ 0（下）
    const noSide = nbt.compound({ Filters: { type: 'list', elementType: 'compound', value: [nbt.compound({})] } })
    expect(connectedPassThrough(cc('inventory_bridge', { axis: 'y' }), noSide)!.openings[0]!.filter).toEqual(nbt.compound({}))
    expect(connectedPassThrough(bridge, nbt.compound({ Powered: nbt.byte(1) }))).toMatchObject({ powered: true })
    expect(connectedPassThrough(bridge, null)).toMatchObject({ powered: null })
    const odd = nbt.compound({ Filters: { type: 'list', elementType: 'int', value: [nbt.int(1)] } })
    expect(connectedPassThrough(bridge, odd)!.openings.map((o) => o.filter)).toEqual([null, null])
  })

  it('[AD-PASSTHROUGH] 入れた物は、付けた入れ物に入る。両側に入るなら、負の側が先', async () => {
    const port = await pour(chest(room(), at('down')).place(C, 'create_connected:inventory_access_port', { target: 'floor', facing: 'north' }))
    expect(port.ends).toEqual([at('down').join()])
    const both = (values?: RawNbt) => pour(chest(chest(room(), at('west')), at('east')).place(C, 'create_connected:inventory_bridge', { axis: 'x' }, values))
    const plain = await both()
    expect(plain.ends).toEqual([at('west').join()])
    expect(plain.text).toContain('先に入る側だけに入るとした')
    expect((await both(filters(filter(5, 'minecraft:stone')))).ends).toEqual([at('east').join()])
    expect((await both(filters(filter(4, 'minecraft:dirt'), filter(5, 'minecraft:dirt')))).text).toContain('フィルターに合わない')
    expect((await both(filters(filter(4, 'minecraft:dirt')))).ends).toEqual([at('east').join()])
  })

  it('[AD-PASSTHROUGH] 信号があるとき、先に入れ物がないとき、先が別の接続口のときは入らない', async () => {
    const powered = await pour(chest(room(), at('down')).place(C, 'create_connected:inventory_access_port', { target: 'floor', facing: 'north' }, nbt.compound({ Powered: nbt.byte(1) })))
    expect(powered.text).toContain('信号が入っているので')
    expect((await pour(room().place(C, 'create_connected:inventory_access_port', { target: 'floor', facing: 'north' }))).text).toContain('先に入れ物がない')
    const chained = chest(room(), at('down', 2)).place(at('down'), 'create_connected:inventory_access_port', { target: 'floor', facing: 'north' })
    expect((await pour(chained.place(C, 'create_connected:inventory_access_port', { target: 'floor', facing: 'north' }))).text).toContain('先に入れ物がない')
  })

  it('[AD-TANK] 横置きのタンクの向き・倍率・上限', () => {
    const config = readConnectedConfig('vesselHeatMultiplier = 2.0\nvesselBoilerStressMultiplier = 0.25\nvesselMaxLevel = 3', 'x')
    expect(connectedTank(cc('fluid_vessel', { axis: 'z' }), config)).toEqual({ axis: 'z', creative: false, heat: 2, stress: 0.25, maxLevel: 3 })
    expect(connectedTank(cc('creative_fluid_vessel', { axis: 'x' }), readConnectedConfig(null))).toEqual({ axis: 'x', creative: true, heat: 0.5, stress: 0.8125, maxLevel: 18 })
    expect(connectedTank(cc('item_silo'), config)).toBeNull()
  })

  /** 試験台のボイラーのエンジンが、回っているか */
  it('[AD-TANK] 熱は倍率をかけて切り捨て、0 なら弱い熱を見る。クリエイティブのタンクでは回らない', async () => {
    const turns = async (id: string) => {
      const rig = STORAGE_RIGS.find((r) => r.id === `vessel-boiler-${id}`)!
      const bp = rig.build().toBlueprint()
      const r = await runCreateStress(bp, { pack: null, mode: 'running', ports: [] }, [CREATE_CONNECTED_KINETICS])
      return (r.rotations ?? []).some((x) => bp.get(x.pos)?.id.toString() === 'create:powered_shaft' && x.rpm !== 0)
    }
    for (const axis of ['x', 'z']) {
      expect([await turns(`passive-${axis}`), await turns(`passive-both-${axis}`), await turns(`heat1-${axis}`), await turns(`heat2-${axis}`), await turns(`wide3-${axis}`)], axis).toEqual([true, true, false, true, true])
    }
    expect(await turns('creative-x')).toBe(false)
  })

  it('[AD-CN-PLAIN] 物の口がある 3 種と、管の液体をふさぐ面', () => {
    const solid = (id: string, props: Record<string, string>) => connectedContact(cc(id, props)).solid
    expect(['item_silo', 'inventory_access_port', 'inventory_bridge', 'dashboard'].map((id) => connectedContact(cc(id)).items)).toEqual([true, true, true, false])
    expect(solid('copycat_board', { up: 'true', down: 'false', east: 'true' })).toEqual(['up', 'east'])
    expect([solid('copycat_slab', { type: 'double' }).length, solid('copycat_slab', { type: 'top', axis: 'x' }), solid('copycat_slab', { type: 'bottom', axis: 'z' }), solid('copycat_slab', { type: 'top' })]).toEqual([6, ['east'], ['north'], []])
    expect([solid('dashboard', { facing: 'north' }), solid('dashboard', { facing: 'up' }), solid('dashboard', {}), solid('copycat_beam', { facing: 'north' })]).toEqual([['south'], [], [], []])
    const stairs = (shape: string, half = 'bottom') => solid('copycat_stairs', { facing: 'north', half, shape })
    expect([stairs('outer_left'), stairs('straight', 'top'), stairs('inner_right'), stairs('inner_left')]).toEqual([['down'], ['up', 'north'], ['down', 'north', 'east'], ['down', 'north', 'west']])
    expect(solid('wrapped_copycat_stairs', { facing: 'east', half: 'bottom' })).toEqual(['down', 'east'])
  })

  it('[AD-CN-TRANSFORM] 橋のフィルターの面を、回転・反転と一緒に移す', () => {
    const t = { quarterTurns: 1, mirror: 'none', translate: [0, 0, 0], pivot: [0, 0, 0] } as const
    const bridge = cc('inventory_bridge', { axis: 'x' })
    const moved = transformConnectedBlockEntity(bridge, filters(filter(5, 'minecraft:stone'), nbt.compound({}), filter(9, 'minecraft:stone')), t)!
    const list = moved.nbt!.value.get('Filters')!.value as RawNbt[]
    // 東（5）は南（3）へ、番号なし（下）は下のまま、知らない番号はそのまま
    expect(list.map((f) => f.value.get('Side')?.value)).toEqual([3, 0, 9])
    const odd = nbt.compound({ Filters: { type: 'list', elementType: 'int', value: [nbt.int(1)] } })
    expect(transformConnectedBlockEntity(bridge, odd, t)!.nbt).toEqual(odd)
    expect([transformConnectedBlockEntity(bridge, nbt.compound({}), t), transformConnectedBlockEntity(cc('item_silo'), filters(), t)]).toEqual([null, null])
  })
})
