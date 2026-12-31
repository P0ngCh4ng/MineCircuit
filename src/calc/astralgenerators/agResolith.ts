// レゾリスの送受信機と中継機のつながり（docs/astral-generators.md「レゾリス」。AG-RESOLITH-…）。

import type { NbtTag, RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { nbtNumber } from '../nbtValues'

export interface ResolithNode {
  readonly pos: Vec3
  readonly kind: 'relay' | 'transceiver'
  readonly tier: 'iron' | 'electrum'
  /** 送る側か。書いていなければ送る側 */
  readonly sends: boolean
  /** つながる相手の、ワールドでの位置 */
  readonly links: readonly Vec3[]
}

function readPos(tag: NbtTag): Vec3 | null {
  if (tag.type !== 'compound') return null
  const [x, y, z] = [nbtNumber(tag, 'X'), nbtNumber(tag, 'Y'), nbtNumber(tag, 'Z')]
  return x === null || y === null || z === null ? null : [x, y, z]
}

/** レゾリスのブロックなら、つながりを読む。違えば null */
export function readResolith(pos: Vec3, name: string, data: RawNbt | null): ResolithNode | null {
  const m = /^(iron|electrum)_resolith_(relay|transceiver)$/.exec(name)
  if (!m) return null
  const list = data?.value.get('connectedNodes')
  const links = list?.type === 'list' ? list.value.map(readPos).filter((p) => p !== null) : []
  return { pos, tier: m[1] as 'iron', kind: m[2] as 'relay', sends: nbtNumber(data, 'isSendEnergy') !== 0, links }
}

const minus = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/**
 * 設計図の (0,0,0) が、保存したときのワールドのどこだったか（AG-RESOLITH-ORIGIN）。
 * つながりは両方の端に書いてあるので、両方がそろう組がいちばん多くなる位置を選ぶ。1つもなければ null
 */
export function resolithOrigin(nodes: readonly ResolithNode[]): Vec3 | null {
  const votes = new Map<string, { origin: Vec3; count: number }>()
  for (const a of nodes) {
    for (const link of a.links) {
      for (const b of nodes) {
        const origin = minus(link, b.pos)
        if (a === b || !b.links.some((l) => minus(l, origin).join() === a.pos.join())) continue
        const vote = votes.get(origin.join()) ?? { origin, count: 0 }
        vote.count++
        votes.set(origin.join(), vote)
      }
    }
  }
  return [...votes.values()].sort((a, b) => b.count - a.count)[0]?.origin ?? null
}

/** 送る側 → 届く受け手（AG-RESOLITH-NET）。origin が分からなければ、つながりはない */
export function resolithTargets(nodes: readonly ResolithNode[], origin: Vec3 | null): ReadonlyMap<ResolithNode, readonly ResolithNode[]> {
  const byPos = new Map(nodes.map((n) => [n.pos.join(), n]))
  const next = (n: ResolithNode): ResolithNode[] => (origin ? n.links.flatMap((l) => byPos.get(minus(l, origin).join()) ?? []) : [])
  return new Map(
    nodes
      .filter((n) => n.kind === 'transceiver' && n.sends)
      .map((sender) => {
        const reached = new Set([sender])
        for (const n of reached) for (const m of next(n)) reached.add(m)
        return [sender, [...reached].filter((n) => n.kind === 'transceiver' && !n.sends)]
      }),
  )
}
