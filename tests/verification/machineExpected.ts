// Custom Machinery の機械の試験台（tests/fixtures/custommachinery/machineRigs.ts）の期待値。書き出し（machineRigsExport.test.ts・addonPlantExport.test.ts）が使う。
import { createBuiltinRegistry } from '../../src/calc/builtinPlugins'
import type { CalcModpack } from '../../src/calc/calcPlugin'
import { loadMachines, speedKept, speedReached } from '../../src/calc/custommachinery/machines'
import { runPlugins } from '../../src/calc/pluginRegistry'
import type { MachineRig } from '../fixtures/custommachinery/machineRigs'
import { expectedBlocks } from './expectedBlocks'

export async function machineExpected(rig: MachineRig, pack: CalcModpack) {
  const bp = rig.build().toBlueprint()
  const [create] = await runPlugins(createBuiltinRegistry(), bp, pack, [], 'running')
  const result = create?.status === 'ok' ? create.result : null
  const set = await loadMachines(bp, pack)
  const machine = set.machines.find((m) => m.pos.join() === rig.machine.join())!
  const rotation = result?.rotations?.find((r) => r.pos.join() === rig.machine.join())
  const rpm = !rotation || rotation.overloaded ? 0 : rotation.rpm
  const started = machine.definition ? set.check(machine).usable.find((r) => speedReached(r.requires, rpm)) : undefined
  const recipe = started && speedKept(started.requires, rpm) ? started : undefined
  const id = String(bp.get(rig.machine)!.id)
  return {
    id: rig.id,
    title: rig.rules.join('・'),
    size: bp.size,
    palette: [id, 'create:shaft'],
    orderDependent: [...(result?.issues ?? []), ...(result?.assumptions ?? [])].some((i) => i.message.includes('置く順によって')),
    breaks: result?.issues.some((i) => i.message.includes('ゲームではブロックが壊れます')) ?? false,
    blocks: result ? expectedBlocks(bp, result).filter((b) => b.pos.join() !== rig.machine.join()) : [],
    machine: { pos: rig.machine, id, recipe: recipe?.id ?? null },
    itemRuns: [],
  }
}
