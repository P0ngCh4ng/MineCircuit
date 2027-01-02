// 実際に使う規模の AE2 の設計図 5 つ（docs/verification.md「完了の基準」の条件 4）。コードで組む。
import { nbt } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import { Ae2Build, inventory, item, meTunnel } from './ae2Build'

export interface Ae2Plant {
  readonly id: string
  readonly title: string
  /** ゲームで止まるはずの装置の数 */
  readonly stopped: number
  build(b: Ae2Build): void
}

const cell = (b: Ae2Build, p: Vec3): Ae2Build => b.block(p, 'creative_energy_cell')
const drive = (b: Ae2Build, p: Vec3): Ae2Build => (b.version === '11' ? b.block(p, 'drive', cells()) : b.turned(p, 'drive', 'south', cells()))
const cells = () => inventory(...['1k', '4k', '16k', '64k', '256k'].map((s) => item(`ae2:item_storage_cell_${s}`)))

/** 枝が隣の枝とつながらないように、色を交互に変える */
const branch = (i: number, kind = 'glass'): string => `${i % 2 ? 'red' : 'blue'}_${kind}`

/** dense の幹から、枝を上に出す。枝1本に装置 perBranch 個 */
function trunk(b: Ae2Build, from: Vec3, branches: number, perBranch: number, part: string): void {
  const [x, y, z] = from
  b.line([x, y, z], 0, branches, 'fluix_smart_dense')
  for (let i = 0; i < branches; i++) for (let k = 1; k <= perBranch; k++) b.bus([x + i, y + k, z], branch(i), { north: part })
}

/** 量子リング。z に垂直に置く */
function ring(b: Ae2Build, [x, y, z]: Vec3, freq: number): void {
  for (let u = 0; u < 3; u++) {
    for (let v = 0; v < 3; v++) {
      const center = u === 1 && v === 1
      b.block([x + u, y + v, z], center ? 'quantum_link' : 'quantum_ring', center ? inventory(item('ae2:quantum_entangled_singularity', 1, { freq: nbt.long(BigInt(freq)) })) : {})
    }
  }
}

export const AE2_PLANTS: readonly Ae2Plant[] = [
  {
    id: 'plant_storage',
    title: 'ドライブ 24 台と端末の倉庫',
    stopped: 0,
    build: (b) => {
      for (let y = 0; y < 3; y++) b.block([0, y, 1], 'controller')
      cell(b, [0, 3, 1])
      for (let y = 0; y < 3; y++) {
        // 段ごとに色を変えて、線を分ける
        b.line([1, y, 1], 0, 8, branch(y, 'covered'))
        for (let x = 1; x <= 8; x++) drive(b, [x, y, 2])
      }
      b.bus([0, 0, 0], 'fluix_smart', { north: 'crafting_terminal', west: 'pattern_encoding_terminal' })
    },
  },
  {
    id: 'plant_crafting',
    title: 'クラフト用 CPU 2 つ、パターンプロバイダーと分子組立機',
    stopped: 0,
    build: (b) => {
      b.block([0, 1, 4], 'controller')
      cell(b, [0, 0, 4]).line([1, 1, 4], 0, 14, 'fluix_covered_dense')
      for (let x = 1; x <= 3; x++) for (let y = 2; y <= 4; y++) for (let z = 3; z <= 5; z++) b.block([x, y, z], y === 2 ? '64k_crafting_storage' : y === 3 ? 'crafting_accelerator' : 'crafting_monitor')
      for (let x = 5; x <= 6; x++) for (let y = 2; y <= 3; y++) b.block([x, y, 4], '4k_crafting_storage')
      for (let x = 8; x <= 14; x++) {
        b.block([x, 2, 4], x % 2 ? 'molecular_assembler' : 'pattern_provider').block([x, 1, 5], x % 2 ? 'pattern_provider' : 'molecular_assembler')
      }
    },
  },
  {
    id: 'plant_buses',
    title: '搬入 36 個を1本の dense につないだ工場（4 個あふれる）',
    stopped: 4,
    build: (b) => {
      b.block([0, 0, 0], 'controller')
      cell(b, [0, 1, 0])
      trunk(b, [1, 0, 0], 9, 4, 'import_bus')
    },
  },
  {
    id: 'plant_p2p',
    title: 'ME の P2P で、別のコントローラーの 32 チャンネルを3か所へ運ぶ',
    stopped: 0,
    build: (b) => {
      b.block([0, 0, 0], 'controller')
      cell(b, [0, 1, 0]).line([1, 0, 0], 0, 34)
      b.bus([2, 0, 0], 'fluix_glass', { south: meTunnel(100, false) }).block([2, 0, 1], 'controller')
      cell(b, [2, 1, 1])
      for (const x of [6, 16, 26]) {
        b.bus([x, 0, 0], 'fluix_glass', { south: meTunnel(100, true) }).bus([x, 0, 1], 'fluix_smart_dense')
        trunk(b, [x, 0, 2], 2, 5, 'export_bus')
      }
    },
  },
  {
    id: 'plant_remote',
    title: '量子リングでつないだ離れた採掘場と、石英の繊維で電力だけもらう小さなネットワーク',
    stopped: 0,
    build: (b) => {
      b.block([1, 0, 0], 'controller')
      cell(b, [0, 0, 0]).bus([1, 1, 0], 'fluix_covered_dense')
      ring(b, [0, 2, 0], 77)
      ring(b, [12, 2, 0], 77)
      cell(b, [15, 3, 0]).bus([13, 1, 0], 'fluix_covered_dense')
      trunk(b, [13, 0, 0], 1, 0, 'import_bus')
      b.line([14, 0, 0], 0, 8, 'fluix_smart_dense')
      for (let i = 0; i < 8; i++) for (const z of [1, 2]) b.bus([14 + i, 0, z], branch(i), { up: 'import_bus' })
      b.bus([22, 0, 0], 'fluix_glass', { east: 'quartz_fiber' }).line([23, 0, 0], 0, 4, 'fluix_glass', { up: 'storage_bus' }).block([27, 0, 0], 'interface')
    },
  },
]
