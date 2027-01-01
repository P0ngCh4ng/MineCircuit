// Create の外の Mod の試験台を 1 枚に並べた設計図（tests/fixtures/createastral/modPlant.ts）を、ゲームの中で自動で確かめるデータパック。
// 置いてから決まった tick に生データを読み、計算の期待値と比べる。比べ方は scripts/gameCheck/astralGeneratorsCompare.mjs と同じ。
// 人は `/function minecircuit:start` だけを打つ。
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import type { ModCheck } from '../fixtures/createastral/modFactoryRigs'
import { NS, PLANT_AT, resultLines, say, stageFiles, world, type PlantCheck } from './plantPack'

/** 1 つだけが 0 でないことを比べる。離れてつながる入れ物に使う */
export type RigCheck =
  | ModCheck
  /** 始まる tick が、置き方で 1 つ変わる時間 */
  | { readonly at: number; readonly pos: Vec3; readonly path: string; readonly value: number; readonly within: number }
  | { readonly at: number; readonly onlyOne: readonly Vec3[]; readonly path: string }

export interface RigPart {
  readonly number: number
  readonly id: string
  readonly title: string
  readonly origin: Vec3
  /** 置いてから値を読む tick。checks の at・from・to は、この並びの番号 */
  readonly snapshots: readonly number[]
  readonly checks: readonly RigCheck[]
  /** 値が、ワールドの中の位置になる項目の名前 */
  readonly worldPaths?: readonly string[]
  readonly links?: readonly { readonly pos: Vec3; readonly block: string; readonly links: readonly Vec3[]; readonly sends?: boolean }[]
  readonly after?: readonly { readonly pos: Vec3; readonly block: string }[]
}

/** 読めなかったときに点数へ入れる値 */
const UNREAD = -2_000_000_001
/** 点数に入る大きさ。超える値は小さくして比べる */
const LARGE = 2_000_000_000
/** 置き直すブロックを置く tick（astralGenerators.mjs と同じ） */
const AFTER = 5
const STORE = `storage ${NS}:read`

/** 生データの数を、点数 name に入れる */
const read = (name: string, at: string, path: string, scale = 1): string[] => [
  `scoreboard players set ${name} mc ${UNREAD}`,
  `execute if data block ${at} ${path} store result score ${name} mc run data get block ${at} ${path} ${scale}`,
]

/** 入れ物の中の、1 種類の物の数を、点数 name に入れる */
const sum = (name: string, at: readonly string[], list: string, item: string): string[] => [
  `data modify ${STORE} l set value []`,
  ...at.map((p) => `data modify ${STORE} l append from block ${p} ${list}[{id:"${item}"}]`),
  'scoreboard players set sum mc 0',
  `execute if data ${STORE} l[0] run function ${NS}:sum`,
  `scoreboard players operation ${name} mc = sum mc`,
]

/** 比べる 1 つの値を、tick ごとの命令に直す。違えば点数 wrong が 1 になる。数は、ゲームの値を点数 <wrong>v に残す */
export function checkLines(p: RigPart, c: RigCheck, wrong: string): { readonly tick: number; readonly lines: readonly string[] }[] {
  const at = (pos: Vec3): string => world(addVec3(pos, p.origin))
  const tick = (k: number): number => p.snapshots[k]!
  const fail = `run scoreboard players set ${wrong} mc 1`
  const between = (name: string, min: number, max: number): string[] => [`scoreboard players operation ${wrong}v mc = ${name} mc`, `execute unless score ${name} mc matches ${min}..${max} ${fail}`]
  // 始めの値は、終わりの値を読むまで、比べる値ごとの名前で残す
  const [first, difference] = [`${wrong}a`, [`scoreboard players operation v mc -= ${wrong}a mc`]]

  if ('block' in c) return [{ tick: tick(c.at), lines: [`execute unless block ${at(c.pos)} ${c.block} ${fail}`] }]
  if ('onlyOne' in c) {
    const lines = c.onlyOne.flatMap((pos) => [...read('v', at(pos), c.path), `execute unless score v mc matches ${UNREAD} unless score v mc matches 0 run scoreboard players add n mc 1`])
    return [{ tick: tick(c.at), lines: ['scoreboard players set n mc 0', ...lines, ...between('n', 1, 1)] }]
  }
  if ('total' in c) {
    const where = c.total.map(at)
    const list = c.list ?? 'Items'
    const check = between('v', Math.ceil(c.min), Math.floor(c.max))
    if ('at' in c) return [{ tick: tick(c.at), lines: [...sum('v', where, list, c.item), ...check] }]
    return [
      { tick: tick(c.from), lines: sum(first, where, list, c.item) },
      { tick: tick(c.to), lines: [...sum('v', where, list, c.item), ...difference, ...check] },
    ]
  }
  const pos = at(c.pos)
  if ('change' in c) {
    const within = c.within ?? 0
    return [
      { tick: tick(c.from), lines: read(first, pos, c.path) },
      {
        tick: tick(c.to),
        lines: [
          ...read('v', pos, c.path),
          `execute if score v mc matches ${UNREAD} ${fail}`,
          `execute if score ${first} mc matches ${UNREAD} ${fail}`,
          ...difference,
          ...between('v', Math.floor(c.change - within), Math.ceil(c.change + within)),
        ],
      },
    ]
  }
  if (c.value === null) return [{ tick: tick(c.at), lines: [`execute if data block ${pos} ${c.path} ${fail}`] }]
  if (typeof c.value === 'string') {
    return [
      {
        tick: tick(c.at),
        lines: [`data remove ${STORE} v`, `data modify ${STORE} v set from block ${pos} ${c.path}`, `execute unless data ${STORE} {v:${JSON.stringify(c.value)}} ${fail}`],
      },
    ]
  }
  const axis = p.worldPaths?.includes(c.path.split('.')[0]!) ? ['x', 'y', 'z'].indexOf(c.path.split('.').at(-1)!) : -1
  const value = axis < 0 ? c.value : c.value + p.origin[axis]! + PLANT_AT[axis]!
  const scale = Math.abs(value) > LARGE ? 0.001 : Number.isInteger(value) ? 1 : 1000
  const scaled = Math.floor(value * scale)
  // 小数は、掛けたときの丸めで 1 違うことがある
  const slack = 'within' in c ? c.within : scale === 1 ? 0 : 1
  return [{ tick: tick(c.at), lines: [...read('v', pos, c.path, scale), ...between('v', scaled - slack, scaled + slack)] }]
}

/** 置いたあとに、つながる相手の位置を書いて置き直す（Astral Generators の電気の口） */
function linkLines(p: RigPart): string[] {
  const at = (pos: Vec3): Vec3 => addVec3(pos, p.origin)
  return (p.links ?? []).map((l) => {
    const nodes = l.links.map((n) => addVec3(at(n), PLANT_AT)).map(([x, y, z]) => `{X:${x},Y:${y},Z:${z}}`)
    return `setblock ${world(at(l.pos))} ${l.block}{connectedNodes:[${nodes.join(',')}]${l.sends === undefined ? '' : `,isSendEnergy:${l.sends ? 1 : 0}b`}}`
  })
}

/** 名前が wrong の違いの説明。plant.json に書き、サーバーで動かしたときに出す */
const describeCheck = (c: RigCheck): string => JSON.stringify(c).slice(0, 200)

export interface RigPlantCheck extends PlantCheck {
  readonly reasons: readonly (readonly [name: string, text: string])[]
}

/** データパックのファイルと、plant.mjs が読む一覧。structure（plant.nbt）とレシピは別に置く */
export function rigPackFiles(parts: readonly RigPart[], size: Vec3, title: string): { readonly files: Record<string, string>; readonly checks: readonly RigPlantCheck[] } {
  const files: Record<string, string> = { 'pack.mcmeta': JSON.stringify({ pack: { pack_format: 9, description: `MineCircuit：${title}` } }) }
  const fn = (name: string, lines: readonly string[]): void => void (files[`data/${NS}/functions/${name}.mcfunction`] = lines.join('\n') + '\n')
  const { load, place } = stageFiles(fn, size, parts)
  const ticks = new Map<number, string[]>()
  const wrongs = new Map<number, string[]>()
  for (const p of parts) {
    const mine = new Map<number, string[]>()
    const names = p.checks.map((c, k) => {
      const name = `e${p.number}_${k}`
      for (const { tick, lines } of checkLines(p, c, name)) mine.set(tick, [...(mine.get(tick) ?? []), ...lines])
      return name
    })
    wrongs.set(p.number, names)
    for (const [tick, lines] of mine) {
      fn(`read/${p.number}_${tick}`, lines)
      ticks.set(tick, [...(ticks.get(tick) ?? []), `function ${NS}:read/${p.number}_${tick}`])
    }
  }
  // 試験台の tick は、tick の終わりに置いてから数えている。データパックは tick の始めに置くので、1 つ早く読む
  const order = [...ticks.keys()].sort((a, b) => a - b)
  const last = order.at(-1)!
  fn('sum', [
    `execute store result score w mc run data get ${STORE} l[0].Count`,
    'scoreboard players operation sum mc += w mc',
    `data remove ${STORE} l[0]`,
    `execute if data ${STORE} l[0] run function ${NS}:sum`,
  ])
  fn('build', [
    say('yellow', `設計図を置いて動かします。終わるまで、ゲームの中の時間で約 ${Math.ceil(last / 20 / 60)} 分です`),
    // 太陽光の機械のために、昼から始める
    'time set 1000',
    'weather clear',
    ...place,
    ...parts.flatMap(linkLines),
    `schedule function ${NS}:after ${AFTER - 1}t`,
    ...order.map((t) => `schedule function ${NS}:tick/${t} ${t - 1}t`),
  ])
  fn('after', ['# 隣の更新で変わった状態を、元に戻す', ...parts.flatMap((p) => (p.after ?? []).map((b) => `setblock ${world(addVec3(b.pos, p.origin))} ${b.block}`))])
  for (const t of order) fn(`tick/${t}`, [...ticks.get(t)!, ...(t === last ? [`function ${NS}:result`] : t >= 600 ? [say('gray', `あと約 ${Math.ceil((last - t) / 20)} 秒`)] : [])])
  const checks = parts.map((p): RigPlantCheck => ({
    number: p.number,
    id: p.id,
    title: p.title,
    origin: p.origin,
    values: true,
    blocks: [],
    drops: [],
    containers: [],
    prepare: [],
    reasons: p.checks.map((c, k) => [`e${p.number}_${k}`, describeCheck(c)]),
  }))
  fn('result', [
    ...parts.flatMap((p) => [
      `scoreboard players set s${p.number} mc 0`,
      `scoreboard players set d${p.number} mc 0`,
      ...wrongs.get(p.number)!.map((w) => `scoreboard players operation s${p.number} mc += ${w} mc`),
    ]),
    ...resultLines(checks),
  ])
  fn('stop', [...load.map((l) => l.replace('add', 'remove')), say('yellow', '読み込みを止めました')])
  return { files, checks }
}
