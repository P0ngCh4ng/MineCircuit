// 設計図に入らない用意（燃料・水・風車の組み立て）を、命令で行う。人がゲームで試すときの手順（testRigs.ts の steps）にあたる。
// 位置は試験台の中の座標。設計図の外に置く物は、隣の試験台との間（GAP。compare.mjs）に収める。

/**
 * 蒸気エンジンを置き直す。人が置くときと同じく、ボイラーがエンジンを数え、2マス先の軸が蒸気エンジンの軸に変わる。
 * ストラクチャーブロックで一度に置いただけでは、どちらも起きない
 */
const replaceEngine = (pos, facing) => (at) => [
  `setblock ${at(...pos)} minecraft:air`,
  `setblock ${at(...pos)} create:steam_engine[face=wall,facing=${facing}]`,
]

/** ブレイズバーナーに燃料を入れる（10000 tick 分。いちばん多く入る量） */
const addFuel = (at) => [`data merge block ${at(1, 0, 1)} {fuelLevel:1,burnTimeRemaining:10000}`]

/** タンクの北の管（1,4,0）の先に、水の入ったクリエイティブのタンクと、モーターで回るポンプをつなぐ */
function supplyWater(at, modern, loader) {
  const water = modern
    ? '{Fluid:{id:"minecraft:water",amount:1000}}'
    : loader === 'forge'
      ? '{FluidName:"minecraft:water",Amount:1000}'
      : '{Variant:{fluid:"minecraft:water"},Amount:81000L}'
  return [
    `setblock ${at(1, 4, -2)} create:creative_fluid_tank{Size:1,Height:1,TankContent:${water}}`,
    `setblock ${at(1, 4, -1)} create:mechanical_pump[facing=south]`,
    `setblock ${at(2, 4, -1)} create:cogwheel[axis=z]`,
    `setblock ${at(2, 4, -2)} create:creative_motor[facing=south]{ScrollValue:128}`,
  ]
}

/** 風車の軸受に、次の tick で組み立てさせる（保存した風車を読み直すときと同じ印） */
const assembleWindmill = (at) => [`data merge block ${at(2, 2, 2)} {QueueAssembly:1b}`]

/**
 * クリエイティブの電源を置き直す（Forge 1.20.1 の Crafts & Additions）。電源は隣の電気の口を最初の tick に一度だけ覚える。
 * 隣の蓄電池が組を作ると口が新しくなり、隣のブロックが変わるかワールドを読み直すまで電気を渡さない（CA-CREATIVE）
 */
const replaceCreative = (pos) => (at, modern, loader) =>
  loader === 'forge' ? [`setblock ${at(...pos)} minecraft:air`, `setblock ${at(...pos)} createaddition:creative_energy`] : []

const PREPARE = [
  [/^el-accumulator-from-down$/, [replaceCreative([4, 3, 4])]],
  [/^el-accumulator-from-up$/, [replaceCreative([4, 5, 4])]],
  [/^el-accumulator-from-north$/, [replaceCreative([4, 4, 3])]],
  [/^el-accumulator-from-south$/, [replaceCreative([4, 4, 5])]],
  [/^el-accumulator-from-west$/, [replaceCreative([3, 4, 4])]],
  [/^el-accumulator-from-east$/, [replaceCreative([5, 4, 4])]],
  [/^el-stack-(2x1x2|3x1x3|2x2x2-missing)$/, [replaceCreative([1, 1, 1])]],
  [/^stress-6-/, [addFuel, replaceEngine([1, 1, 2], 'south'), supplyWater]],
  [/^power-2-boiler-working$|^power-3-/, [replaceEngine([2, 1, 1], 'east'), supplyWater]],
  [/^power-2-boiler-no-water$/, [replaceEngine([2, 1, 1], 'east')]],
  [/^power-5-/, [assembleWindmill]],
  // アドオンの液体のバーナーのボイラー（addonRuleRigs.ts）。水と燃料は設計図の中のポンプが送る
  [/^boiler-liquid-/, [replaceEngine([4, 3, 3], 'east'), replaceEngine([4, 8, 3], 'east')]],
]

/** 試験台を置いたあとに送る命令。用意がいらなければ空。origin は試験台を置いた位置、modern は 1.21 か、loader はローダー（1.20.1 までは、液体の書き方がローダーで違う） */
export function prepareCommands(rigId, origin, modern, loader = 'fabric') {
  const at = (...pos) => pos.map((v, k) => v + origin[k]).join(' ')
  const steps = PREPARE.find(([id]) => id.test(rigId))?.[1] ?? []
  return steps.flatMap((step) => step(at, modern, loader))
}
