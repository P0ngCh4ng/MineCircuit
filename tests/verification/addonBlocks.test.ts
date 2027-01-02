// アドオンのブロックの一覧（ゲームに聞いたもの）と、アドオンの表の答えを突き合わせる（docs/create-verification.md「アドオンのブロックの一覧」）。
// 一覧は scripts/gameCheck/blockDump.mjs で、サーバーから作る。
import { describe, expect, it } from 'vitest'
import type { CreateAddonContact, CreateAddonKineticTable } from '../../src/calc/create/createAddons'
import type { BlockState } from '../../src/domain/blockState'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { ADDON_FILES, addonFor, loadAddonCatalog } from './addonCoverage'
import { facesPerState, stateCombinations, type CatalogBlock } from './createBlockCatalog'

const FACES = 'dunswe'
const faces = (list: readonly string[]): string => [...FACES].filter((f) => list.some((d) => d.startsWith(f))).join('')
const statesOf = (id: string, b: CatalogBlock): BlockState[] => stateCombinations(id, b).filter((s) => s.properties.waterlogged !== 'true')

/** 口や固さを、わざとゲームと違う答えにしているブロック → 理由 */
const DIFFERENT: Readonly<Record<string, string>> = {
  'custommachinery:custom_machine_block': '口は機械の定義（生データの機械の ID）で決まる。一覧は定義のないときなので、口がない',
  'createaddition:electric_pump': 'ポンプは管とつながるが、液体の口としては出てこない。開いた口とみなさないために、口があるとする',
}

/** 計算で扱わない動きのあるブロック。画面に理由が出る。足したり減らしたりしたら、書類も直す */
const UNHANDLED: Readonly<Record<string, readonly string[]>> = {
  'copycats-1.18.2': [],
  'createendertransmission-1.18.2': [],
  'estrogen-1.18.2': [],
  'createbigcannons-1.18.2': [
    'autocannon_ammo_container',
    'cannon_cast',
    'cannon_drill',
    'creative_autocannon_ammo_container',
    'fluid_shell',
  ],
  'createaddition-1.18.2': [],
  'custommachinery-1.18.2': ['custom_machine_block'],
  'createaddition-1.21.1': ['electric_pump', 'liquid_blaze_burner', 'rolling_mill', 'tesla_coil'],
  'createaddition-1.20.1': [],
  'create_connected-1.20.1': [],
}

for (const [create, { dataVersion, files }] of Object.entries(ADDON_FILES)) {
  for (const file of files) {
    describe(`${create} の ${file}`, async () => {
      const catalog = loadAddonCatalog(file)
      const table: CreateAddonKineticTable = await addonFor(catalog).load(null, blueprintFixture({ dataVersion }).toBlueprint())
      const each = (check: (id: string, b: CatalogBlock, states: readonly BlockState[], contacts: readonly CreateAddonContact[]) => string[]): string[] =>
        Object.entries(catalog.blocks).flatMap(([id, b]) => {
          if (DIFFERENT[id]) return []
          // Create の管と同じに扱うブロックは、口も Create の管で決める
          const states = statesOf(id, b).filter((s) => !table.asCreate?.(s))
          return states.length === 0 ? [] : check(id, b, states, states.map((s) => table.contact!(s)!))
        })

      it('[AD-CONTACT] 物・液体の口のある面が、すべての状態でゲームと同じ', () => {
        const wrong = each((id, b, states, contacts) => {
          const item = facesPerState(b.ports?.item, states.length)
          const fluid = facesPerState(b.ports?.fluid, states.length)
          expect([item.length, fluid.length], id).toEqual([states.length, states.length])
          return states.flatMap((s, i) => {
            const c = contacts[i]!
            return (c.items ? FACES : '') === item[i] && faces(c.fluids) === fluid[i] ? [] : [`${s.key} 物 ${c.items} / ${item[i]} 液体 ${faces(c.fluids)} / ${fluid[i]}`]
          })
        })
        expect(wrong).toEqual([])
      })

      it('[AD-CONTACT] 水浸しにできるブロックの固い面と、液体のブロックかどうかが、すべての状態でゲームと同じ', () => {
        const wrong = each((id, b, states, contacts) => {
          const liquid = contacts.some((c) => (c.fluidBlock !== undefined) !== (b.replaceable ?? false)) ? [`${id} 液体のブロックか`] : []
          if (!b.properties.waterlogged) return liquid
          const solid = facesPerState(b.solid, states.length)
          return [...liquid, ...states.flatMap((s, i) => (faces(contacts[i]!.solid) === solid[i] ? [] : [`${s.key} ${faces(contacts[i]!.solid)} / ${solid[i]}`]))]
        })
        expect(wrong).toEqual([])
      })

      it('[AD-CONTACT] 物・液体の口があるブロックは、規則で扱うか、扱わない理由を画面に出す', () => {
        const unhandled: string[] = []
        const silent: string[] = []
        for (const [id, b] of Object.entries(catalog.blocks)) {
          const states = statesOf(id, b)
          const reasons = states.map((s) => table.contact!(s)?.unhandled)
          // どの状態でも同じ扱い
          expect(new Set(reasons).size, id).toBe(1)
          if (reasons[0] !== undefined) unhandled.push(id.split(':')[1]!)
          else if ((b.ports?.item || b.ports?.fluid) && !states.every((s) => table.itemMachine?.(s) || table.fluidMachine?.(s, null) || table.sharedStorage?.(s, null) || table.asCreate?.(s) || table.vaultAxis?.(s) || table.passThrough?.(s, null))) silent.push(id)
        }
        // 砲弾は、ふつうの入れ物として扱う（AD-BC-PORTS）
        expect(silent.filter((id) => !/^createbigcannons:(?:\w+_(?:shell|shot)|traffic_cone)$/.test(id))).toEqual([])
        expect(unhandled.sort()).toEqual(UNHANDLED[file])
      })
    })
  }
}
