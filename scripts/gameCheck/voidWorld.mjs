// 何もない世界にするデータパックを、ワールドのフォルダに置く。サーバーを始める前に呼ぶ。
//
// server.properties の level-type だけでは足りない。Modpack のデータパックが地上の世界（data/minecraft/dimension/overworld.json）を
// 自分の地形に置き換えることがあり（例：Desolate Planet の dustplanet）、そのままだと、試験台が地面の中に置かれる。
// 始まりの建物を置く Mod（Starter Structure）も止める。建物の落ちるブロックが、試験台に当たる。
// ワールドのデータパックはいちばん後に読まれるので、Modpack の指定より優先される。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** @param {string} world サーバーのフォルダの中の、ワールドのフォルダ */
export function writeVoidWorld(world, biome = 'minecraft:the_void') {
  const pack = join(world, 'datapacks', 'minecircuit-void')
  const folder = join(pack, 'data', 'minecraft', 'dimension')
  mkdirSync(folder, { recursive: true })
  // pack_format がゲームの版と違っても、ワールドのフォルダのデータパックは読まれる
  writeFileSync(join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 15, description: 'MineCircuit' } }))
  writeFileSync(
    join(folder, 'overworld.json'),
    JSON.stringify({
      type: 'minecraft:overworld',
      generator: { type: 'minecraft:flat', settings: { biome, lakes: false, features: false, layers: [], structure_overrides: [] } },
    }),
  )
  const starter = join(dirname(world), 'config', 'starterstructure.json5')
  if (existsSync(starter)) writeFileSync(starter, readFileSync(starter, 'utf8').replace(/("shouldGenerateStructure":\s*)true/, '$1false'))
}
