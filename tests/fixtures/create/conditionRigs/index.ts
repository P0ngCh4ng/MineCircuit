// ゲームの条件（#279〜#286）を MineCircuit で確かめる試験台。どれも Create Astral 向け。
import { BROKEN_LINK_RIGS } from './brokenLinks'
import { CREATE_ADDITION_RIGS } from './createAddition'
import { ITEM_RECEIVE_RIGS } from './itemReceive'
import { JAM_FLUID_RIGS } from './jamsFluids'
import { POWER_SOURCE_RIGS } from './powerSources'
import type { TestRig } from '../rigHelpers'

export const CONDITION_RIGS: readonly TestRig[] = [
  ...POWER_SOURCE_RIGS,
  ...ITEM_RECEIVE_RIGS,
  ...JAM_FLUID_RIGS,
  ...BROKEN_LINK_RIGS,
  ...CREATE_ADDITION_RIGS,
]
