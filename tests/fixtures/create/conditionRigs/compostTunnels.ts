// 試験台：堆肥にできる物の表と、ケースのないベルトの上のトンネル（#376）。画面なしのサーバーで比べる。
// 規則は docs/create-throughput.md の `TP-COMPOSTER-CHANCE`・`TP-TUNNEL-CASING`。

import { COMPOSTABLES } from '../../../../src/calc/create/composter'
import { TUNNEL_WITHOUT_CASING } from '../../../../src/calc/create/createPlacement'
import type { Vec3 } from '../../../../src/domain/vec3'
import type { BlueprintFixture } from '../../blueprintFixture'
import { itemInput, rig, type TestRig, W } from '../rigHelpers'
import { barrel, hopper } from './containers'
import { filterAt } from './itemOutputs'
import { beltLine } from './itemReceive'

/** 1.18.2 と 1.21.1 の片方にしかない物。2つの版で同じ試験台を使うので入れない */
const ONE_VERSION = /^minecraft:(grass|short_grass|(cherry|mangrove|torchflower|pitcher|pink_petals|wheatflower).*)$/
/** 1.21.1 では1個ずつしか重ならず、64 個をまとめて落とせない物 */
const SINGLE = 'minecraft:cake'
/** 堆肥にできない物。食べ物・植物に見える物も入れる */
const REFUSED = ['bamboo', 'poisonous_potato', 'dead_bush', 'rotten_flesh', 'stick', 'cobblestone'].map((n) => `minecraft:${n}`)
const PER_ROW = 11
const COMPOST = [...[...COMPOSTABLES.keys()].filter((id) => !ONE_VERSION.test(id) && id !== SINGLE), ...REFUSED].map((item, i) => ({
  item,
  x: 1 + 2 * (i % PER_ROW),
  z: 1 + 2 * Math.floor(i / PER_ROW),
}))

/** 1つの物に1列：ホッパー → コンポスター → ホッパー → 樽 */
function compostRig(): BlueprintFixture {
  const fx = rig().size([2 * PER_ROW + 1, 4, COMPOST[COMPOST.length - 1]!.z + 2])
  for (const { x, z } of COMPOST) {
    hopper(fx, [x, 3, z]).place([x, 2, z], 'minecraft:composter', { level: '0' })
    barrel(hopper(fx, [x, 1, z]), [x, 0, z])
  }
  return fx
}

const TUNNELS: readonly { readonly z: number; readonly label: string; readonly cased: boolean }[] = [
  { z: 1, label: 'ケースあり', cased: true },
  { z: 5, label: 'ケースなし', cased: false },
]

/** 5区間のベルトの真ん中に、入る口のフィルターが土の真鍮のトンネル。ケースありの列だけ、ベルトの先にデポ */
function tunnelCasingRig(): BlueprintFixture {
  const fx = rig().size([8, 4, 8])
  for (const { z, cased } of TUNNELS) {
    beltLine(fx, z, 5, 64, cased ? [3] : [])
    fx.place([3, 2, z], 'create:brass_tunnel', { axis: 'x', shape: 't_left' }, filterAt(4, 'minecraft:dirt'))
    if (cased) fx.place([6, 1, z], 'create:depot', W)
  }
  return fx
}

export const COMPOST_TUNNEL_RIGS: readonly TestRig[] = [
  {
    id: 'container-8-compostables',
    issue: 376,
    title: 'コンポスター：堆肥にできる物の表の全部と、堆肥にできない物',
    rules: ['TP-COMPOSTER-CHANCE'],
    build: compostRig,
    ports: COMPOST.map(({ item, x, z }) => ({ ...itemInput([x, 3, z], item, 0.1), id: `compost-${x}-${z}` })),
    dropCount: 64,
    steps: ['ホッパーごとに、入口の物を 64 個入れる', `終わりの ${REFUSED.length} 個のほかは、樽に骨粉が入るかを見る`],
    watch: [{ pos: [1, 2, 1] as Vec3, label: '1つ目のコンポスター' }],
    check: () => [],
  },
  {
    id: 'out-9-tunnel-casing',
    issue: 376,
    title: 'トンネル：真下のベルトにケースがなければ、外れて落ちる',
    rules: ['TP-TUNNEL-CASING'],
    build: tunnelCasingRig,
    allowPlacementIssues: true,
    // 南は、外れたトンネルそのものがベルトで流れるので、物を流さず、デポも置かない
    ports: [{ ...itemInput([1, 1, 1], 'minecraft:cobblestone', 0.1), id: 'stone-1' }],
    steps: ['南のトンネルが外れて、ベルトの上に落ちるかを見る', '北のベルトの西の端に丸石を置き、フィルターに合わずにトンネルの手前で止まるかを見る'],
    watch: TUNNELS.map(({ z, label }) => ({ pos: [2, 1, z] as Vec3, label })),
    check: (r) => {
      const gone = r.issues.filter((i) => i.message.includes(TUNNEL_WITHOUT_CASING)).map((i) => String(i.pos))
      return gone.join(' ') === '3,2,5' ? [] : [`外れるトンネルが (3,2,5) だけでない：${gone.join(' ')}`]
    },
  },
]
