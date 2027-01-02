// Crafts & Additions の、物・液体を処理する機械（docs/create-addons.md「Crafts & Additions の機械」。#364）。
// Create に渡すアドオンの表と同じ形（docs/design.md「アドオンの表」）。規則は Fabric 1.18.2 版と Forge 1.20.1 版で確かめた。

import type { BlockState } from '../../domain/blockState'
import { DIRECTIONS, directionAxis, oppositeDirection, type Direction } from '../../domain/direction'
import type { ProcessingRecipe } from '../../io/modpack/recipes'
import { caFacing } from './createAdditionBlocks'
import type { CaValues } from './createAdditionValues'

/** 液体のバーナーが1度に燃やす量（100 mB。AD-CA-BURNING）。Fabric 版は droplet */
const BURN_MB = 100
const BURN_DROPLETS = 8100
/** 1度に燃やすと足される時間は、レシピの burnTime をこれで割った tick */
const BURN_TIME_DIVISOR = 10

const NO_NOTES: readonly string[] = []
const TESLA_NOTES: readonly string[] = ['テスラコイルに、レシピに要る電気が足りているとした（電気が来るかは、電力の計算を見る）']

/** 圧延機（AD-CA-ROLLING）。facing の軸で回り、できた物を軸の横へ出す */
function rollingMill(facing: Direction, duration: number) {
  return {
    name: '圧延機',
    recipeType: 'createaddition:rolling',
    place: 'self',
    kinetic: true,
    cycleTicks: (_recipe: ProcessingRecipe, rpm: number): number => {
      const step = Math.min(512, Math.max(1, Math.floor(Math.abs(rpm) / 16)))
      // 次の物は、できた物を出した次の tick に入る
      return Math.max(1, Math.ceil(duration / step)) + 1
    },
    ejectTo: (rpm: number): Direction => {
      if (directionAxis(facing) === 'x') return rpm >= 0 ? 'south' : 'north'
      return rpm >= 0 ? 'west' : 'east'
    },
    notes: NO_NOTES,
  } as const
}

/** 物を処理する機械なら、その規則 */
export function caItemMachine(state: BlockState, values: CaValues) {
  const facing = caFacing(state)
  // 1.21.1 の版（1.7.2）の規則は確かめていないので、計算に入れない
  if (values.profile === '1.7' || !facing) return null
  if (state.id.path === 'rolling_mill') return rollingMill(facing, values.value('rollingMillDuration'))
  if (state.id.path !== 'tesla_coil') return null
  // 物を処理するのは、天井に付けた向き（facing が up）だけ
  const stopped = facing === 'up' ? {} : { stopped: 'テスラコイルは上向き（facing=up）のときだけ物を処理するので、物は変わらずに通る' }
  return {
    ...stopped,
    name: 'テスラコイル',
    recipeType: 'createaddition:charging',
    place: 'above',
    kinetic: false,
    // AD-CA-CHARGING：1 tick にためる電気は設定の tesla_coil_recipe_charge_rate まで
    cycleTicks: (recipe: ProcessingRecipe): number => Math.max(1, Math.ceil((recipe.energy ?? 0) / Math.min(values.value('teslaRecipeRate'), recipe.maxChargeRate ?? Infinity))),
    notes: TESLA_NOTES,
  } as const
}

/** 液体を燃やすバーナーなら、その規則（AD-CA-BURNING） */
export function caFluidMachine(state: BlockState, values: CaValues) {
  if (values.profile === '1.7' || state.id.path !== 'liquid_blaze_burner') return null
  const amount = values.profile === 'fabric-1.18' ? BURN_DROPLETS : BURN_MB
  return {
    name: '液体のバーナー',
    recipeType: 'createaddition:liquid_burning',
    from: 'self',
    fillsAbove: false,
    stopped: () => null,
    heat: (recipe: ProcessingRecipe) => (recipe.heat === 'superheated' ? 'seething' : 'kindled'),
    perTick: (recipe: ProcessingRecipe) => (recipe.duration > 0 ? { used: (amount * BURN_TIME_DIVISOR) / recipe.duration, made: 0 } : null),
  } as const
}

const NO_FACES: readonly Direction[] = []
const FLUID_BLOCKS: ReadonlySet<string> = new Set(['bioethanol', 'seed_oil'])
/** 1.21.1 の版で、計算に入れない機械（AD-CA-VERSION）→ 画面に出す文 */
const NEW_VERSION_UNHANDLED: Readonly<Record<string, string>> = {
  rolling_mill: '1.21.1 の版の圧延機は、物の計算に入れない',
  tesla_coil: '1.21.1 の版のテスラコイルは、物の計算に入れない',
  liquid_blaze_burner: '1.21.1 の版の液体のバーナーは、液体と熱の計算に入れない',
  electric_pump: '電動ポンプは、液体の計算に入れない',
}

/** ファンネル・管から見た形（AD-CA-PORTS）。電気の口は電気の計算（powerNetwork.ts）で決める */
export function caContact(state: BlockState, values: CaValues) {
  const { path } = state.id
  const facing = caFacing(state)
  const unhandled = values.profile !== '1.7' ? undefined : NEW_VERSION_UNHANDLED[path]
  // 電動ポンプは管とつながる。先へは送らないとし、口が開いているとはみなさない
  const pump = path === 'electric_pump' && facing ? [facing, oppositeDirection(facing)] : NO_FACES
  return {
    items: path === 'rolling_mill',
    fluids: path === 'liquid_blaze_burner' ? DIRECTIONS : pump,
    solid: NO_FACES,
    ...(FLUID_BLOCKS.has(path) ? { fluidBlock: state.id.toString() } : {}),
    ...(unhandled !== undefined ? { unhandled } : {}),
  }
}
