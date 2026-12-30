// 書き出すファイルの中だけで、ゲームに置けないブロックを置けるブロックに替える（docs/design.md「BlueprintWriter」）。
// 開いている設計図は変えない。どのブロックを何に替えるかは Mod の知識なので、呼ぶ側が渡す。

import type { BlockState } from '../../domain/blockState'
import { BlockVolume, cellIndex, EMPTY_INDEX } from '../../domain/blockVolume'
import { Blueprint } from '../../domain/blueprint'
import type { RawNbt } from '../../domain/nbt'

/** state の代わりに書き出す状態。替えないなら null */
export type ExportReplacer = (state: BlockState) => BlockState | null

/** 替えたブロックの、ID ごとの数 */
export interface ReplacedBlocks {
  readonly from: string
  readonly to: string
  readonly count: number
}

/**
 * replace が答えた状態に替えた設計図の写しを返す。替えるものがなければ bp をそのまま返す。
 * 替えたブロックの生データは、元のブロックのものなので付けない。ほかのブロックの生データ・エンティティ・知らない項目はそのまま。
 */
export function replaceForExport(bp: Blueprint, replace: ExportReplacer): { blueprint: Blueprint; replaced: ReplacedBlocks[] } {
  const counts = new Map<string, ReplacedBlocks>()
  const regions = bp.regions.map((region) => {
    const targets = region.palette.map(replace)
    if (targets.every((t) => t === null)) return region
    const palette = [...region.palette]
    const targetIndex = targets.map((t) => (t === null ? -1 : palette.push(t) - 1))
    const indexOf = new Map<BlockState, number>()
    region.palette.forEach((s, i) => {
      if (!indexOf.has(s)) indexOf.set(s, i)
    })
    const [sx, sy, sz] = region.size
    const cells = new Int32Array(sx * sy * sz).fill(EMPTY_INDEX)
    const blockEntities = new Map<number, RawNbt>()
    region.forEachBlock((x, y, z, state, blockEntity) => {
      const i = cellIndex(region.size, x, y, z)
      const from = indexOf.get(state)!
      const to = targets[from]
      if (!to) {
        cells[i] = from
        if (blockEntity) blockEntities.set(i, blockEntity)
        return
      }
      cells[i] = targetIndex[from]!
      const [a, b] = [state.id.toString(), to.id.toString()]
      counts.set(`${a} ${b}`, { from: a, to: b, count: (counts.get(`${a} ${b}`)?.count ?? 0) + 1 })
    })
    return new BlockVolume({
      name: region.name,
      offset: region.offset,
      size: region.size,
      palette,
      cells,
      blockEntities,
      entities: region.entities,
      extra: region.extra,
      alternatePalettes: region.alternatePalettes,
    })
  })
  const replaced = [...counts.values()]
  return { blueprint: replaced.length === 0 ? bp : new Blueprint(bp.name, bp.format, bp.dataVersion, regions, bp.meta), replaced }
}
