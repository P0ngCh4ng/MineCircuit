// AE2 の試験台（tests/fixtures/ae2/ae2Rigs.ts）の期待値。ゲームの節1つずつと比べる形にする（docs/ae2.md「ゲームと比べる」）。
import { assignChannels, type Order } from '../../src/calc/ae2/ae2Channels'
import { evaluateAe2, type NetworkReport } from '../../src/calc/ae2/ae2Network'
import { generated } from '../../src/calc/ae2/ae2Power'
import type { Ae2Values } from '../../src/calc/ae2/ae2Values'
import { AssumptionLog } from '../../src/calc/assumptionLog'
import type { Ae2Rig } from '../fixtures/ae2/ae2Rigs'
import { sequence } from '../fixtures/ae2/ae2Rigs'

/** 並べ替えて試す回数。置いた順で変わる値は、ここで見つけて「比べない」にする */
const ORDERS = 60

/** 足りない電力を2つ以上のネットワークで分け合い、自分の分だけなら足りる */
function shortOfPower(net: NetworkReport): boolean {
  const made = generated(net.power.supply)
  return made > 0 && !net.power.powered && net.drain < net.power.drain && net.drain <= made
}

export function ae2Expected(rig: Ae2Rig, values: Ae2Values) {
  const bp = rig.fixture.toBlueprint()
  const log = new AssumptionLog()
  const { networks, graph, idle } = evaluateAe2(bp, values, log)
  const orders: Order[] = Array.from({ length: ORDERS }, (_, k) => {
    const next = sequence(k + 1)
    const rank = graph.nodes.map(() => next())
    return (i) => rank[i]!
  })
  const nodes = networks.flatMap((net, n) => {
    // 試験台には外の電気がないので、口があるだけでは動かない
    const powered = net.power.powered && (net.power.supply.creative || net.power.supply.stored > 0 || generated(net.power.supply) > 0)
    const tries = orders.map((o) => assignChannels(net, values.channelMode.value, graph.tunnels, o, graph.version))
    return net.nodes.map((node) => {
      const counts = new Set([net.channels, ...tries].map((t) => t.used.get(node.index)!))
      const runs = new Set([...counts].map((c) => powered && (!node.device.needsChannel || c > 0)))
      // 電力が途切れるネットワークと、足りない電力を分け合うネットワークは、見る時刻か置いた順で変わる
      if (net.power.runs === 'sometimes' || shortOfPower(net)) runs.add(true).add(false)
      return {
        pos: node.pos,
        place: node.place,
        outer: node.outer,
        id: node.id,
        network: n,
        // 置いた順で変わるものは null
        used: counts.size === 1 ? [...counts][0]! : null,
        active: runs.size === 1 ? [...runs][0]! : null,
        idle: idle.get(node.index)!,
      }
    })
  })
  const totals = networks.map((net) => {
    const tries = [net.channels, ...orders.map((o) => assignChannels(net, values.channelMode.value, graph.tunnels, o, graph.version))]
    const range = (f: (t: (typeof tries)[number]) => number) => [Math.min(...tries.map(f)), Math.max(...tries.map(f))]
    return { conflict: net.channels.kind === 'controller' && net.channels.problem !== null, channels: range((t) => t.total), channelPower: range((t) => t.steps / 128) }
  })
  return { id: rig.id, title: rig.rules.join('・'), size: bp.size, nodes, networks: totals }
}
