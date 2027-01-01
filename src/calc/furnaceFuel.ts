// かまどの燃料の燃える時間（tick）。Minecraft の、よく使う物だけを持つ。

const FUELS: Readonly<Record<string, number>> = {
  'minecraft:lava_bucket': 20_000,
  'minecraft:coal_block': 16_000,
  'minecraft:dried_kelp_block': 4001,
  'minecraft:blaze_rod': 2400,
  'minecraft:coal': 1600,
  'minecraft:charcoal': 1600,
  'minecraft:stick': 100,
  'minecraft:bamboo': 50,
}
const WOOD = /^minecraft:(stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak)_(log|wood|planks)$/

/** かまどで燃える時間。分からなければ null */
export const furnaceTicks = (id: string): number | null => FUELS[id] ?? (WOOD.test(id) ? 300 : null)
