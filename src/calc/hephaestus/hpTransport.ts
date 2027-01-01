// Create に渡す、Hephaestus（Tinkers' Construct） の物と液体の口の表（calc/modContact.ts。docs/design.md「アドオンの表」）と、計算しないブロックの表。

import type { BlockState } from '../../domain/blockState'
import { HORIZONTAL_DIRECTIONS, type Direction } from '../../domain/direction'
import { portTable, type ModPort } from '../modContact'
import type { UncalculatedTable } from '../uncalculated'

const stops = (what: string): ModPort => ({ items: true, unhandled: `${what}（AD-CONTACT）` })
const HAND = '手で使う作業台に入れた物の行き先'

const PORTS: Readonly<Record<string, ModPort>> = {
  ...Object.fromEntries(
    ['seared', 'scorched'].flatMap((stone): [string, ModPort][] => [
      ...['fuel_tank', 'fuel_gauge', 'ingot_tank', 'ingot_gauge', 'lantern'].map((t): [string, ModPort] => [`${stone}_${t}`, { fluids: true }]),
      ...['table', 'basin'].map((t): [string, ModPort] => [`${stone}_${t}`, { ...stops('鋳造台に入れた型と、できた物の流れ'), fluids: true }]),
      [`${stone}_duct`, stops('選択口に入れた物の行き先')],
    ]),
  ),
  seared_melter: { ...stops('溶解機に入れた物の行き先'), fluids: true },
  seared_heater: stops('加熱器に入れた燃料の行き先'),
  scorched_alloyer: { fluids: true },
  tinkers_anvil: stops(HAND),
  scorched_anvil: stops(HAND),
  ...Object.fromEntries(['crafting_station', 'part_builder', 'tinker_station'].map((t) => [t, { ...stops(HAND), solid: ['up'] as const }])),
  ...Object.fromEntries(['cast_chest', 'part_chest', 'tinkers_chest'].map((t) => [t, { ...stops('Tinkers\' Construct のチェスト（型・部品・改造の材料だけが入る）に入れた物の行き先'), solid: ['up'] as const }])),
}

const PLANT = /_slime_(fern|tall_grass|vine)$|^glow$/

/** 足場は、上下につながっていない側の面を覆う。上にも下にもつながっていなければ、つながっている横の面も覆う */
function platformFaces(p: Readonly<Record<string, string>>): readonly Direction[] {
  const ends = (['up', 'down'] as const).filter((d) => p[d] !== 'true')
  return ends.length === 2 ? [...ends, ...HORIZONTAL_DIRECTIONS.filter((d) => p[d] === 'true')] : ends
}

function portOf(state: BlockState): ModPort | null {
  const { path } = state.id
  if (path.endsWith('_fluid')) return { fluidBlock: `tconstruct:${path.slice(0, -'_fluid'.length)}` }
  if (PLANT.test(path)) return { replaceable: true }
  if (path.endsWith('_platform')) return { solid: platformFaces(state.properties) }
  // 水路は上と、つながっている横から流し込める。下へは流すだけ
  if (path.endsWith('_channel')) return { fluids: ['up', ...HORIZONTAL_DIRECTIONS.filter((d) => state.properties[d] !== 'none')] }
  // 組み上がった炉の口。どの面からも、炉の中身につながる
  if (/_drain$/.test(path)) return { fluids: state.properties.in_structure === 'true' }
  if (/_chute$/.test(path)) return state.properties.in_structure === 'true' ? stops('炉に入れた物の行き先') : {}
  return PORTS[path] ?? null
}

export const HEPHAESTUS_TRANSPORT = portTable('tconstruct', portOf)

export const HEPHAESTUS_UNCALCULATED: UncalculatedTable = {
  namespace: 'tconstruct',
  blocks: [
    { names: /_chute$/, reason: '炉に物を入れる動き' },
    { names: /_duct$/, reason: '選んだ液体だけを出す動き' },
    { names: /^(tinkers|scorched)_anvil$|^(crafting|tinker)_station$|^part_builder$/, reason: '手で使う作業台の動き' },
  ],
}
