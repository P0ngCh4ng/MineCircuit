// アドオンのブロックを、物・液体の通り道の計算から見る形（#364。docs/design.md「アドオンの表」）。
// 設計図のブロックはそのまま持ち、get だけが、Create のブロックと同じに扱う管を Create のブロックとして返す。

import type { BlockState } from '../../domain/blockState'
import { Blueprint } from '../../domain/blueprint'
import { directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'
import type { CreateAddonContact, CreateAddonFan, CreateAddonFluidMachine, CreateAddonHopper, CreateAddonItemMachine, CreateAddonItemRoute, CreateAddonPassThrough, CreateAddonTables, CreateAddonTank, SharedStorageKind } from './createAddons'

const key = (p: Vec3): string => p.join(',')

/** 設計図の中の、液体の機械1つ */
export interface PlacedFluidMachine {
  readonly pos: Vec3
  readonly machine: CreateAddonFluidMachine
}

export class AddonBlueprint extends Blueprint {
  /** 中身を共有する入れ物の位置 → 同じ組の位置（自分を含む） */
  private readonly shared: Readonly<Record<SharedStorageKind, ReadonlyMap<string, readonly Vec3[]>>>
  /** 液体の機械 */
  readonly fluidMachines: readonly PlacedFluidMachine[]
  /** 計算で扱わない動きのあるブロックの ID → その動き（AD-CONTACT） */
  readonly unhandled: ReadonlyMap<string, string>

  /** 入れ物の位置 → その入れ物の口になるブロックの位置（AD-PASSTHROUGH） */
  private readonly passThroughs: ReadonlyMap<string, readonly Vec3[]>

  constructor(
    bp: Blueprint,
    private readonly tables: CreateAddonTables,
  ) {
    super(bp.name, bp.format, bp.dataVersion, bp.regions, bp.meta)
    const groups = new Map<string, Vec3[]>()
    const shared = { item: new Map<string, readonly Vec3[]>(), fluid: new Map<string, readonly Vec3[]>() }
    const machines: PlacedFluidMachine[] = []
    const unhandled = new Map<string, string>()
    const passThroughs = new Map<string, Vec3[]>()
    for (const region of bp.regions) {
      region.forEachBlock((x, y, z, state) => {
        const table = tables.get(state.id.namespace)
        if (!table) return
        const pos = addVec3([x, y, z], region.offset)
        const be = this.blockEntityAt(pos)
        const machine = table.fluidMachine?.(state, be)
        if (machine) machines.push({ pos, machine })
        const reason = table.contact?.(state)?.unhandled
        if (reason) unhandled.set(state.id.toString(), reason)
        for (const { dir } of table.passThrough?.(state, be)?.openings ?? []) {
          const to = key(addVec3(pos, directionVector(dir)))
          passThroughs.set(to, [...(passThroughs.get(to) ?? []), pos])
        }
        const storage = table.sharedStorage?.(state, be)
        if (!storage) return
        const name = `${state.id.namespace}|${storage.kind}|${storage.key}`
        const group = groups.get(name) ?? []
        group.push(pos)
        groups.set(name, group)
        shared[storage.kind].set(key(pos), group)
      })
    }
    this.shared = shared
    this.fluidMachines = machines
    this.unhandled = unhandled
    this.passThroughs = passThroughs
  }

  override get(pos: Vec3): BlockState | null {
    const state = super.get(pos)
    return state && (this.tables.get(state.id.namespace)?.asCreate?.(state) ?? state)
  }

  /** pos の入れ物と中身を共有する位置（自分を含む）。共有しないブロックなら null（AD-ET-STORAGE） */
  sharedParts(pos: Vec3, kind: SharedStorageKind): readonly Vec3[] | null {
    return this.shared[kind].get(key(pos)) ?? null
  }

  /** pos の入れ物に入れた item の行き先。表が答えなければ null（その入れ物だけに入る） */
  itemRouteAt(pos: Vec3, item: string): CreateAddonItemRoute | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.itemRoute?.(pos, item)) ?? null
  }

  /** Minecraft のチェストと同じに、隣とつながるブロックか（CT-CHEST-DOUBLE） */
  pairsLikeChest(state: BlockState): boolean {
    return this.tables.get(state.id.namespace)?.pairsLikeChest?.(state) ?? false
  }

  /** pos のブロックの、ファンネル・管から見た形（AD-CONTACT）。表が答えないブロックと、Create のブロックと同じに扱うブロックは null */
  contactAt(pos: Vec3): CreateAddonContact | null {
    const state = super.get(pos)
    const table = state && this.tables.get(state.id.namespace)
    return (table && !table.asCreate?.(state) && table.contact?.(state)) || null
  }

  /** pos のブロックが、扇風機の風の種類を決めるアドオンのブロックなら、その種類 */
  fanAt(pos: Vec3): CreateAddonFan | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.fan?.(state)) ?? null
  }

  /** pos のブロック（必ずある）が、アドオンのホッパーなら、その規則 */
  hopperAt(pos: Vec3): CreateAddonHopper | null {
    const state = super.get(pos)!
    return this.tables.get(state.id.namespace)?.hopper?.(state) ?? null
  }

  /** pos のシュートが 1 回に取り出す数。Create のシュートと同じなら null */
  chuteAmountAt(pos: Vec3): number | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.chuteAmount?.(state)) ?? null
  }

  /** pos のブロックが、アドオンの金庫なら、組の長い向き（AD-VAULT） */
  vaultAxisAt(pos: Vec3): 'x' | 'y' | 'z' | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.vaultAxis?.(state)) ?? null
  }

  /** pos のブロックが、アドオンの横置きのタンクなら、その規則（AD-TANK） */
  tankAt(pos: Vec3): CreateAddonTank | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.tank?.(state)) ?? null
  }

  /** pos のブロックが、隣の入れ物への通り抜けなら、その規則（AD-PASSTHROUGH） */
  passThroughAt(pos: Vec3): CreateAddonPassThrough | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.passThrough?.(state, this.blockEntityAt(pos))) ?? null
  }

  /** 入れ物 pos の口になっている、止まっていないブロックの位置（AD-PASSTHROUGH）。pos は、通り抜けでない入れ物 */
  openingsTo(pos: Vec3): readonly Vec3[] {
    return (this.passThroughs.get(key(pos)) ?? []).filter((p) => this.passThroughAt(p)!.powered !== true)
  }

  /** pos のブロックが、物を処理するアドオンの機械なら、その規則 */
  itemMachineAt(pos: Vec3): CreateAddonItemMachine | null {
    const state = super.get(pos)
    return (state && this.tables.get(state.id.namespace)?.itemMachine?.(state)) ?? null
  }
}

/** アドオンの見方が付いた設計図なら、それ。付いていなければ null（アドオンの表を渡さない計算） */
export function addonView(bp: Blueprint): AddonBlueprint | null {
  return bp instanceof AddonBlueprint ? bp : null
}
