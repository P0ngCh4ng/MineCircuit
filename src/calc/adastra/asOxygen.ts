// 酸素の広がる所（docs/ad-astra.md「酸素の広がり」。AS-OXYGEN-FILL・AS-OXYGEN-BLOCKS）。

import type { Blueprint } from '../../domain/blueprint'
import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionVector } from '../../domain/direction'
import { addVec3, type Vec3 } from '../../domain/vec3'

/** wall は入らない、edge は入るがその先へ広がらない、open は先へ広がる。unknown は形を知らないブロック */
export type OxygenShape = 'wall' | 'edge' | 'open' | 'unknown'

/** 1 ブロック全部の形でも、酸素が入るブロック */
const FILLED_EDGE = /^((frosted_)?ice|grass_block)$/
/** 1 面が 1 ブロック全部をふさぐ、すき間のあるブロック */
const EDGE = /(^|_)(slab|stairs|carpet|glass_pane|farmland|dirt_path|snow|composter|enchanting_table|end_portal_frame|daylight_detector|sculk_sensor|stonecutter|lectern|piston_head|repeater|comparator|campfire|scaffolding|azalea|soul_sand|launch_pad|nasa_workbench)$/
/** 酸素が通り抜けるブロック */
const OPEN =
  /^(.+_)?(air|water|lava|torch|lantern|button|pressure_plate|sign|banner|rail|fence|fence_gate|wall|ladder|iron_bars|chain|lever|redstone_wire|tripwire|tripwire_hook|end_rod|candle|chest|bed|flag|globe|cable|fluid_pipe|water_pump|fuel|oil|oxygen|cauldron|hopper|anvil|bell|cake|head|skull|sapling|mushroom|fungus|roots|tulip|coral|coral_fan|coral_wall_fan|melon_stem|pumpkin_stem|vines|vines_plant|plant|fern|grass|seagrass|bush|rose|dripleaf|dripleaf_stem|bud|amethyst_cluster|fire|bamboo|cactus|kelp|dripstone)$/
/** 酸素が通り抜けるブロックのうち、名前の終わりで見分けないもの */
const OPEN_NAMES = new Set(
  'allium azure_bluet beetroots blue_orchid brewing_stand bubble_column carrots cobweb cocoa conduit cornflower dandelion dragon_egg end_gateway end_portal flower_pot glow_lichen grindstone honey_block light lightning_rod lilac lily_of_the_valley lily_pad moving_piston nether_portal nether_sprouts nether_wart oxeye_daisy peony poppy potatoes powder_snow sea_pickle spore_blossom structure_void sugar_cane sunflower turtle_egg vine wheat'.split(' '),
)
const SOLID_LANTERN = /^(sea|jack_o)_lantern$/

export function oxygenShape(state: BlockState | null): OxygenShape {
  if (!state) return 'open'
  const { namespace, path } = state.id
  if (namespace !== 'minecraft' && namespace !== 'ad_astra') return 'unknown'
  const open = state.properties.open === 'true'
  if (/(door|^airlock)$/.test(path)) return open ? 'open' : 'edge'
  if (path.endsWith('_slab') && state.properties.type === 'double') return 'wall'
  if (path !== 'powder_snow' && (FILLED_EDGE.test(path) || EDGE.test(path))) return 'edge'
  if (/^(sticky_)?piston$/.test(path)) return state.properties.extended === 'true' ? 'edge' : 'wall'
  return (OPEN.test(path) && !SOLID_LANTERN.test(path)) || OPEN_NAMES.has(path) || path.startsWith('potted_') ? 'open' : 'wall'
}

export interface OxygenFill {
  /** 酸素の入るマスの数 */
  readonly count: number
  /** 設計図の外へ広がった */
  readonly leaks: boolean
  /** 広さの上限で打ち切った */
  readonly capped: boolean
  /** 形を知らないので、酸素を通さないとみなしたブロック */
  readonly assumed: readonly string[]
}

/** 供給機の上のマスから広がる所を数える。設計図の外へ出たら、外は空気なので上限まで広がるとみなす */
export function fillOxygen(bp: Blueprint, distributor: Vec3, max: number): OxygenFill {
  const inside = (p: Vec3): boolean => bp.regions.some((r) => p.every((v, i) => v >= r.offset[i]! && v < r.offset[i]! + r.size[i]!))
  const start = addVec3(distributor, [0, 1, 0])
  const queue = new Map<string, Vec3>([[start.join(), start]])
  const assumed = new Set<string>()
  let count = 0
  for (const pos of queue.values()) {
    if (count >= max) return { count: max, leaks: false, capped: true, assumed: [...assumed] }
    if (!inside(pos)) return { count: max, leaks: true, capped: true, assumed: [...assumed] }
    const state = bp.get(pos)
    const shape = oxygenShape(state)
    if (shape === 'unknown') assumed.add(state!.id.toString())
    if (shape === 'wall' || shape === 'unknown') continue
    count++
    if (shape === 'edge') continue
    for (const d of DIRECTIONS) {
      const next = addVec3(pos, directionVector(d))
      if (!queue.has(next.join())) queue.set(next.join(), next)
    }
  }
  return { count, leaks: false, capped: false, assumed: [...assumed] }
}
