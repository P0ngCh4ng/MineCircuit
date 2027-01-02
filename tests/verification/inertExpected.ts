// 回らない・物を運ばない・液体を通さないブロックの試験台の、アプリの期待値（docs/create-verification.md「状態ごとにゲームと比べる」）。
// 値はどれも計算から作る。scripts/gameCheck/run.mjs が読む形にする。
import type { CalcModpack, CalcResult } from '../../src/calc/calcPlugin'
import { createTags } from '../../src/calc/create/createBlockTags'
import { AddonBlueprint } from '../../src/calc/create/addonView'
import { loadAddonTables } from '../../src/calc/create/createAddons'
import { runCreateStress } from '../../src/calc/create/createStressPlugin'
import { createVersionOf } from '../../src/calc/create/createVersion'
import { isOpenEndBlock } from '../../src/calc/create/pipeOpenEnd'
import { createHandler } from '../../src/calc/create/pipePressure'
import { tankFluid } from '../../src/calc/create/spoutDrain'
import { caProfile } from '../../src/calc/createaddition/createAdditionValues'
import type { Blueprint } from '../../src/domain/blueprint'
import type { Vec3 } from '../../src/domain/vec3'
import type { InertStateRig } from '../fixtures/create/inertStateRigs'
import { ADDONS } from './addonCoverage'
import { expectedBlocks } from './expectedBlocks'

/** 液体を受けるが、自分のタンクを持たないブロック。クリエイティブのタンクは入れた分を捨て（TP-PUMP-SHARE）、ポータブル液体インターフェースは、つながった仕掛けのタンクへ渡す。液体の送信機の中身はワールドに保存される（AD-ET-FLUID）。Custom Machinery の機械は、機械の種類を決めないとタンクがない */
const NO_OWN_TANK = new Set(['create:creative_fluid_tank', 'create_connected:creative_fluid_vessel', 'create:portable_fluid_interface', 'createendertransmission:fluid_transmitter', 'custommachinery:custom_machine_block'])

/** 1.20.1 の Crafts & Additions の液体のバーナーは、燃やせる液体だけを受け取る（AD-CA-BURNING）。Fabric 版は、燃やせない液体もタンクに入る */
const refusesWater = (id: string, bp: Blueprint): boolean => id === 'createaddition:liquid_blaze_burner' && caProfile(bp) === '1.20.1'

/** 計算で pos に届く物。扱わないブロックで「物はここで止まるとした」という仮定は、受け取るとは数えない */
function itemsAt(result: CalcResult, pos: Vec3): string[] {
  const at = pos.join()
  if (result.assumptions.some((a) => a.pos?.join() === at && a.message.includes('行き先は扱わない'))) return []
  const got = (result.itemMoves ?? []).filter((m) => m.to.join() === at && m.from.join() !== at).map((m) => m.item)
  return [...new Set(got)].sort()
}

export const calcInert = (rig: InertStateRig, bp: Blueprint, pack: CalcModpack | null = null): Promise<CalcResult> =>
  runCreateStress(bp, { pack, ports: [...rig.ports], mode: 'saved' }, ADDONS)

export async function inertExpected(rig: InertStateRig, bp: Blueprint, pack: CalcModpack | null) {
  const result = await calcInert(rig, bp, pack)
  const tested = bp.get(rig.water)!
  const id = tested.id.toString()
  const view = new AddonBlueprint(bp, await loadAddonTables(ADDONS, bp, pack))
  const contact = view.contactAt(rig.water)
  const box = (pos: Vec3) => ({ pos, id: String(bp.get(pos)!.id), items: itemsAt(result, pos) })
  return {
    id: rig.id,
    title: rig.state,
    states: [rig.state, rig.state, rig.state.replace(/,waterlogged=false|waterlogged=false,?/, '').replace('[]', '')],
    statePositions: [rig.turn, rig.item, rig.water],
    size: bp.size,
    breaks: result.issues.some((i) => /ゲームではブロックが壊れます|は壊れます/.test(i.message)),
    orderDependent: result.issues.some((i) => i.message.includes('置く順によって')),
    blocks: expectedBlocks(bp, result),
    water: {
      pos: rig.water,
      id,
      waterlogged: tested.properties.waterlogged === undefined ? null : isOpenEndBlock(tested, rig.waterFrom, createVersionOf(bp), createTags((await pack?.recipeBook?.()) ?? null), contact) && !contact?.fluids.includes(rig.waterFrom),
      tanks: rig.waterGroup,
      from: rig.waterFrom,
      // 別の液体が入ったタンクは受け取らない
      filled: (contact ? contact.fluids.includes(rig.waterFrom) : createHandler(view.get(rig.water)!, rig.waterFrom)) && !NO_OWN_TANK.has(id) && !refusesWater(id, bp) && rig.waterGroup.every((p) => tankFluid(bp.blockEntityAt(p)) === null),
    },
    itemRuns: [
      {
        drops: rig.ports.map((p, i) => ({ pos: p.pos, item: p.items!.item!, id: String(bp.get(p.pos)!.id), ...(i === 0 && rig.feeder ? { through: rig.feeder } : {}), ...(rig.touch[i] ? { touch: rig.touch[i], refused: itemsAt(result, rig.item).length === 0 } : {}) })),
        containers: [
          // 取り出すファンネルが先に出してしまい、読んだときに空のことがある
          { ...box(rig.item), ...(rig.itemOut && itemsAt(result, rig.itemOut).length ? { passes: true } : {}), ...(rig.own.length ? { dropped: rig.own } : {}) },
          ...[rig.itemOut, rig.waterOut].flatMap((p) => (p ? [box(p)] : [])),
        ],
      },
    ],
  }
}
