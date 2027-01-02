// 設計図の AE2 の版（docs/ae2.md「版の違い」の AE-VERSION）。規則が違う所に使う。設計図の DataVersion から決める。

import type { Blueprint } from '../../domain/blueprint'

/** '11' は Fabric 1.18.2 の 11.7.6、'15' は Forge 1.20.1 の 15.4.12 で確かめた規則 */
export type Ae2Version = '11' | '15'

/** 1.20 の DataVersion。AE2 は、この版から向きをブロック状態で持つ */
const DATA_VERSION_1_20 = 3463

export function ae2VersionOf(bp: Blueprint): Ae2Version {
  return bp.dataVersion < DATA_VERSION_1_20 ? '11' : '15'
}
