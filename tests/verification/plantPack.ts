// 全部を試せる設計図（tests/fixtures/create/plant.ts）を、Minecraft 1.18.2 のワールドに置いて自動で確かめるデータパックを作る
// （docs/create-verification.md「1つの設計図で全部を試す」）。
// 人は `/function minecircuit:start` だけを打つ。置く・燃料を入れる・物を流す・計算と比べる・結果を出す、を関数が行う。
// 比べ方は scripts/gameCheck/run.mjs・compare.mjs と同じ。
import { addVec3, type Vec3 } from '../../src/domain/vec3'
import type { ExpectedBlock } from './expectedBlocks'

/** run.mjs と同じ形の期待値。位置は、設計図の中の座標に直したもの */
export interface PlantCheck {
  readonly number: number
  readonly id: string
  readonly title: string
  readonly origin: Vec3
  readonly breaks?: boolean
  readonly blocks: readonly ExpectedBlock[]
  /** 生データの値を決まった時に比べる区画（rigPack.ts）。違った値の数だけを出す */
  readonly values?: true
  readonly gone?: readonly { readonly pos: Vec3; readonly id: string }[]
  /** 物を落とす回。1つ目だけを使う */
  readonly drops: readonly { readonly pos: Vec3; readonly item: string; readonly count?: number }[]
  readonly containers: readonly PlantContainer[]
  /** 置いたあとの用意（prepare.mjs）。位置はワールドの座標 */
  readonly prepare: readonly string[]
  /** Custom Machinery の機械と、動かしているはずのレシピ。null なら動いていない */
  readonly machine?: { readonly pos: Vec3; readonly recipe: string | null }
  readonly flow?: {
    readonly inputs: readonly { readonly pos: Vec3; readonly item: string }[]
    readonly burners: readonly { readonly pos: Vec3; readonly level: number }[]
    readonly outputs: readonly { readonly pos: Vec3; readonly rates: Readonly<Record<string, number>>; readonly chance?: readonly string[]; readonly batch?: Readonly<Record<string, number>> }[]
  }
}

export interface PlantContainer {
  readonly pos: Vec3
  readonly id: string
  readonly items: readonly string[]
  readonly dropped?: readonly string[]
  readonly passes?: true
}

/** 設計図の (0,0,0) を置く位置。高い所に置いて、地形と重ならないようにする */
export const PLANT_AT: Vec3 = [10000, 200, 10000]

/** 置いてから回転を読むまでと、物を落とすまでの秒数 */
const SPEED_AT = [15, 25, 35]
const DROP_AT = 38
const DROPS = 3
/** 落とした物の乗り方は毎回少し違い、まれに届かない。違った区画だけ、合わせて ROUNDS 回まで落とし直す（run.mjs と同じ） */
const ROUNDS = 3
const ROUND_SECONDS = 40
/** 物を流し始めてから数え始めるまでと、数える分数 */
const WARM_MINUTES = 4
const COUNT_MINUTES = 4
/** 1分あたりの個数で許す差（docs/verification.md「完了の基準」） */
const RATE_TOLERANCE = 0.05
export const NS = 'minecircuit'

export const world = (p: readonly number[]): string => p.map((v, k) => v + PLANT_AT[k]!).join(' ')
const add = (name: string): string => `scoreboard players add ${name} mc 1`
export const say = (color: string, text: string): string => `tellraw @a ${JSON.stringify({ text: `[MineCircuit] ${text}`, color })}`

/** 回転数・応力・壊れるかを比べ、違う数を s<番号> に入れる */
function speedLines(c: PlantCheck): string[] {
  const bad = `s${c.number}`
  const lines = [`scoreboard players set ${bad} mc 0`]
  if (c.breaks) {
    lines.push('scoreboard players set v mc 1', ...c.blocks.map((b) => `execute unless block ${world(b.pos)} ${b.id} run scoreboard players set v mc 0`), `scoreboard players operation ${bad} mc += v mc`)
    return lines
  }
  const networks = new Set<string>()
  for (const b of c.blocks) {
    const at = world(b.pos)
    // 蒸気エンジンにつながった軸は、別のブロックに変わる
    lines.push(`execute unless block ${at} ${b.id}${b.id === 'create:shaft' ? ` unless block ${at} create:powered_shaft` : ''} run ${add(bad)}`)
    const rpm = Math.round(b.rpm * 100)
    lines.push(`execute store result score v mc run data get block ${at} Speed 100`, `execute unless score v mc matches ${rpm - 2}..${rpm + 2} run ${add(bad)}`)
    if (b.stress === undefined || b.capacity === undefined) continue
    const key = `${b.stress} ${b.capacity}`
    if (networks.has(key)) continue
    networks.add(key)
    for (const [tag, value] of [['Stress', b.stress], ['Capacity', b.capacity]] as const) {
      // ゲームは float で持つので、大きい値は端数が落ちる
      const slack = Math.max(0.1, value * 2 ** -23)
      lines.push(`execute store result score v mc run data get block ${at} Network.${tag}`, `execute if data block ${at} Network unless score v mc matches ${Math.floor(value - slack)}..${Math.ceil(value + slack)} run ${add(bad)}`)
    }
  }
  if (c.machine) {
    const at = world(c.machine.pos)
    const running = c.machine.recipe === null ? '{status:"running"}' : `{status:"running",craftingManager:{recipe:"${c.machine.recipe}"}}`
    lines.push(`execute ${c.machine.recipe === null ? 'if' : 'unless'} data block ${at} ${running} run ${add(bad)}`)
  }
  for (const g of c.gone ?? []) lines.push(`execute if block ${world(g.pos)} ${g.id} run ${add(bad)}`)
  return lines
}

/** 入れ物の生データの中で、物が入っている所。最後が [] のものは並び */
const SLOTS: Readonly<Record<string, readonly string[]>> = {
  'create:depot': ['HeldItem.Item', 'OutputBuffer.Items[]'],
  'create:basin': ['OutputItems.Items[]'],
  'create:item_vault': ['Inventory.Items[]'],
}
const slotsOf = (id: string): readonly string[] => SLOTS[id] ?? ['Items[]']
const withId = (path: string, item: string): string => (path.endsWith('[]') ? `${path.slice(0, -1)}{id:"${item}"}]` : `${path}{id:"${item}"}`)

/** ベイスンの出口の液体。'液体 minecraft:lava'、薬は '液体 create:potion minecraft:awkward regular' */
function fluidPath(item: string, forge: boolean): string {
  const [, id, potion] = item.split(' ')
  if (forge) return `OutputTanks[{TankContent:{FluidName:"${id}"${potion ? `,Tag:{Potion:"${potion}"}` : ''}}}]`
  return `OutputTanks[{TankContent:{Variant:{fluid:"${id}"${potion ? `,tag:{Potion:"${potion}"}` : ''}}}}]`
}

const seen = (c: PlantCheck, k: number, n: number): string => `i${c.number}_${k}_${n}`
const extra = (c: PlantCheck, k: number): string => `x${c.number}_${k}`

/** 入れ物を1回読む。届いた物と、計算にない物を覚える */
function pollLines(c: PlantCheck, forge: boolean): string[] {
  return c.containers.flatMap((box, k) => {
    const at = world(box.pos)
    const allowed = [...box.items, ...(box.dropped ?? [])]
    const lines = box.items.flatMap((item, n) =>
      (item.startsWith('液体 ') ? [fluidPath(item, forge)] : slotsOf(box.id).map((p) => withId(p, item))).map((path) => `execute if data block ${at} ${path} run scoreboard players set ${seen(c, k, n)} mc 1`),
    )
    for (const path of slotsOf(box.id)) {
      lines.push(`execute store result score v mc if data block ${at} ${path}`)
      for (const item of allowed) if (!item.startsWith('液体 ')) lines.push(`execute store result score w mc if data block ${at} ${withId(path, item)}`, 'scoreboard players operation v mc -= w mc')
      lines.push(`execute if score v mc matches 1.. run scoreboard players set ${extra(c, k)} mc 1`)
    }
    // デポは1種類の物しか持てない。2種類以上が届くはずのデポは、読むたびに空にする
    if (box.id === 'create:depot' && box.items.length > 1 && !box.dropped) lines.push(`data remove block ${at} HeldItem`)
    return lines
  })
}

/** 覚えた物から、違う入れ物の数を d<番号> に入れる。一部だけ届いた入れ物は、確率で決まる物があるので違いにしない */
function itemResultLines(c: PlantCheck): string[] {
  const bad = `d${c.number}`
  return [
    `scoreboard players set ${bad} mc 0`,
    ...c.containers.flatMap((box, k) => [
      `execute if score ${extra(c, k)} mc matches 1.. run ${add(bad)}`,
      ...(box.items.length > 0 && !box.passes
        ? ['scoreboard players set v mc 0', ...box.items.map((_, n) => `execute if score ${seen(c, k, n)} mc matches 1.. run scoreboard players set v mc 1`), `execute if score v mc matches 0 run ${add(bad)}`]
        : []),
    ]),
  ]
}

const INVENTORIES = new Set(['minecraft:chest', 'minecraft:barrel'])

function dropLines(c: PlantCheck, n: number, blockAt: (pos: Vec3) => string): string[] {
  return c.drops.flatMap((d) => {
    if (d.count !== undefined && n > 0) return []
    const count = d.count ?? 1
    // ふたをしたベイスンには落とせないので、中に直に入れる
    if (blockAt(addVec3(d.pos, [0, 1, 0])) === 'createbigcannons:basin_foundry_lid') return [`data merge block ${world(d.pos)} {InputItems:{Size:9,Items:[{Slot:0,id:"${d.item}",Count:4b}]}}`]
    if (INVENTORIES.has(blockAt(d.pos))) return [`item replace block ${world(d.pos)} container.${n} with ${d.item} ${count}`]
    return [`summon minecraft:item ${world([d.pos[0] + 0.5, d.pos[1] + 1.2, d.pos[2] + 0.5])} {Item:{id:"${d.item}",Count:${count}b},Motion:[0.0,0.0,0.0]}`]
  })
}

type Flow = NonNullable<PlantCheck['flow']>

/** 空のバケツは 16 個までしか重ならない。多く入れようとすると、1個も入らない */
const stackOf = (item: string): number => (item === 'minecraft:bucket' ? 16 : 64)

const SLOT_NUMBERS = Array.from({ length: 27 }, (_, n) => n)

function fillLines(f: Flow): string[] {
  return [
    ...f.inputs.flatMap(({ pos, item }) => SLOT_NUMBERS.map((n) => `item replace block ${world(pos)} container.${n} with ${item} ${stackOf(item)}`)),
    ...f.burners.map(({ pos, level }) => `data merge block ${world(pos)} {fuelLevel:${level},burnTimeRemaining:10000}`),
  ]
}

const total = (c: PlantCheck, k: number, n: number): string => `t${c.number}_${k}_${n}`

/** 出口のチェストの個数を足し、チェストを空にする（いっぱいになると、ラインが止まる） */
function countLines(c: PlantCheck): string[] {
  return c.flow!.outputs.flatMap((o, k) => {
    const at = world(o.pos)
    return [
      ...Object.keys(o.rates).flatMap((item, n) =>
        SLOT_NUMBERS.flatMap((slot) => [
          'scoreboard players set v mc 0',
          `execute if data block ${at} Items[{Slot:${slot}b,id:"${item}"}] store result score v mc run data get block ${at} Items[{Slot:${slot}b}].Count`,
          `scoreboard players operation ${total(c, k, n)} mc += v mc`,
          `execute store result score w mc if data block ${at} Items[{Slot:${slot}b,id:"${item}"}]`,
          `scoreboard players operation ${extra(c, k)} mc -= w mc`,
        ]),
      ),
      `execute store result score w mc if data block ${at} Items[]`,
      `scoreboard players operation ${extra(c, k)} mc += w mc`,
      `data merge block ${at} {Items:[]}`,
    ]
  })
}

/** 数えた間の個数を、計算と比べる。違う数を f<番号> に入れる */
function flowResultLines(c: PlantCheck): string[] {
  const bad = `f${c.number}`
  return [
    `scoreboard players set ${bad} mc 0`,
    ...c.flow!.outputs.flatMap((o, k) => [
      ...Object.entries(o.rates).flatMap(([item, rate], n) => {
        const want = rate * COUNT_MINUTES
        const slack = want * RATE_TOLERANCE + (o.batch?.[item] ?? 1) + (o.chance?.includes(item) ? 3 * Math.sqrt(want) : 0)
        const name = total(c, k, n)
        return [
          `scoreboard players operation ${name} mc -= ${name}a mc`,
          `execute unless score ${name} mc matches ${Math.max(1, Math.ceil(want - slack))}..${Math.floor(want + slack)} run ${add(bad)}`,
        ]
      }),
      `execute if score ${extra(c, k)} mc matches 1.. run ${add(bad)}`,
    ]),
  ]
}

/** 工場の区画。出口ごとの個数もチャットに出す */
const FACTORY_ID = /^(addon-)?factory-/

export function resultLines(checks: readonly PlantCheck[]): string[] {
  const lines = ['scoreboard players set ok mc 0', 'scoreboard players set ng mc 0', 'scoreboard players set known mc 0']
  for (const c of checks.filter((x) => FACTORY_ID.test(x.id))) {
    c.flow!.outputs.forEach((o, k) =>
      Object.entries(o.rates).forEach(([item, rate], n) =>
        lines.push(
          `tellraw @a ${JSON.stringify([{ text: `${c.number} 番 ${c.title}：` }, { translate: `${BLOCK_ITEMS.has(item) ? 'block' : 'item'}.${item.replace(':', '.')}` }, { text: ' ゲーム ' }, { score: { name: total(c, k, n), objective: 'mc' } }, { text: ` 個、計算 ${(rate * COUNT_MINUTES).toFixed(0)} 個（${COUNT_MINUTES} 分）` }])}`,
        ),
      ),
    )
  }
  for (const c of checks) {
    const bad = `r${c.number}`
    const known = KNOWN[c.id]
    lines.push(
      `scoreboard players set ${bad} mc 0`,
      ...['s', 'd', ...(c.flow ? ['f'] : [])].map((k) => `scoreboard players operation ${bad} mc += ${k}${c.number} mc`),
      `execute if score ${bad} mc matches 0 run ${add('ok')}`,
      // 分かっている違いだけなら、「違った」に数えない
      ...(known
        ? [
            `execute if score ${bad} mc matches 1..${known.count} if score ${bad} mc = d${c.number} mc run ${add('known')}`,
            `execute if score ${bad} mc matches 1..${known.count} if score ${bad} mc = d${c.number} mc run ${say('yellow', `分かっている違い：${c.number} 番 ${c.title}。${known.reason}`)}`,
            `execute if score ${bad} mc matches 1..${known.count} if score ${bad} mc = d${c.number} mc run scoreboard players set ${bad} mc 0`,
          ]
        : []),
      `execute if score ${bad} mc matches 1.. run ${add('ng')}`,
      `execute if score ${bad} mc matches 1.. run tellraw @a ${JSON.stringify([
        { text: `違う：${c.number} 番 ${c.title}（${c.values ? '違った値の数' : '回転'} `, color: 'red', clickEvent: { action: 'run_command', value: `/function ${NS}:go/${c.number}` }, hoverEvent: { action: 'show_text', contents: 'クリックすると、その区画へ移動する' } },
        { score: { name: `s${c.number}`, objective: 'mc' } },
        ...(c.values
          ? []
          : [{ text: '、物 ' }, { score: { name: `d${c.number}`, objective: 'mc' } }, { text: '、個数 ' }, { score: { name: `f${c.number}`, objective: 'mc' } }]),
        { text: '）' },
      ])}`,
    )
  }
  lines.push(
    `tellraw @a ${JSON.stringify([{ text: '[MineCircuit] 終わり。合った区画 ', color: 'green' }, { score: { name: 'ok', objective: 'mc' } }, { text: ' 個、違った区画 ' }, { score: { name: 'ng', objective: 'mc' } }, { text: ' 個、分かっている違い ' }, { score: { name: 'known', objective: 'mc' } }, { text: ' 個' }])}`,
    'scoreboard players set done mc 1',
  )
  return lines
}

/** 計算とゲームが違うと分かっている区画（docs/create-verification.md の表）。違いが物の行き先の count 個以内のとき、「違った」と分けて出す */
const KNOWN: Readonly<Record<string, { readonly count: number; readonly reason: string }>> = {
  ...Object.fromEntries(['recipe-11-brewing', 'start-7-burner-fuel', 'arm-2-burner-fuel'].map((id) => [id, { count: 2, reason: '実物の Create Astral では、丸石を強く熱して混ぜるレシピが2つあり、溶岩になるか黒石になるかが起動ごとに変わる' }])),
  'recipe-1-basin-crafting': { count: 1, reason: '計算は、足りない材料もあるとみなす。実物の Create Astral の雪玉だけのベイスンは、計算では ae2 のケーブルができ、ゲームでは何もできない' },
}

/** 出口に届く物のうち、名前の翻訳が block. で始まるもの */
const BLOCK_ITEMS = new Set(['minecraft:oak_planks', 'create:railway_casing', 'minecraft:red_sandstone', 'minecraft:glowstone'])

/**
 * 設計図を置く所を読み込む関数（start・chunks）と、区画へ移動する関数（go/<番号>）。読み込みが終わると build を呼ぶ。
 * corner は、設計図の (0,0,0) を置く位置。PLANT_AT と違うときは、parts と比べる位置も、その差だけずらして渡す
 */
export function stageFiles(fn: (name: string, lines: readonly string[]) => void, size: Vec3, parts: readonly { readonly number: number; readonly origin: Vec3 }[], corner: Vec3 = PLANT_AT): { readonly load: readonly string[]; readonly place: readonly string[] } {
  const later = (name: string, seconds: number): string => `schedule function ${NS}:${name} ${seconds}s`
  const [x0, y0, z0] = corner
  const chunks: Vec3[] = []
  const [cx0, cz0, cx1, cz1] = [x0 - 16, z0 - 16, x0 + size[0] + 16, z0 + size[2] + 16].map((v) => Math.floor(v / 16)) as [number, number, number, number]
  for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) chunks.push([cx * 16 + 8, y0 - 4, cz * 16 + 8])
  // forceload は、1回に 256 チャンクまで
  const load: string[] = []
  for (let cx = cx0; cx <= cx1; cx += 16) for (let cz = cz0; cz <= cz1; cz += 16) load.push(`forceload add ${cx * 16} ${cz * 16} ${Math.min(cx + 15, cx1) * 16 + 15} ${Math.min(cz + 15, cz1) * 16 + 15}`)

  fn('start', [
    'scoreboard objectives remove mc',
    'scoreboard objectives add mc dummy',
    'gamerule maxCommandChainLength 2147483647',
    'gamerule doMobSpawning false',
    'gamerule doWeatherCycle false',
    'gamerule randomTickSpeed 0',
    ...load,
    `gamemode creative @a`,
    `function ${NS}:go/1`,
    ...chunks.map((_, i) => `scoreboard players set c${i} mc 0`),
    say('yellow', '設計図を置く場所を読み込んでいます'),
    later('chunks', 3),
  ])
  // 命令で置けても、チャンクが動いていなければモーターも回らない。砂が落ちたチャンクは動いている
  fn('chunks', [
    'scoreboard players set left mc 0',
    ...chunks.flatMap((p, i) => [
      `execute if score c${i} mc matches 1 if block ${p.join(' ')} minecraft:air run scoreboard players set c${i} mc 2`,
      `execute if score c${i} mc matches 0 store success score c${i} mc run setblock ${p.join(' ')} minecraft:sand`,
      `execute unless score c${i} mc matches 2 run ${add('left')}`,
    ]),
    `execute if score left mc matches 0 run function ${NS}:build`,
    `execute unless score left mc matches 0 run ${later('chunks', 2)}`,
  ])
  for (const c of parts) {
    const [x, y, z] = [c.origin[0], c.origin[1], c.origin[2] - 4]
    fn(`go/${c.number}`, [`fill ${world([x, y - 1, z])} ${world([x + 2, y - 1, z + 1])} minecraft:glass replace minecraft:air`, `tp @s ${world([x + 1, y, z + 0.5])} 0 10`])
  }
  return {
    load,
    place: [
      `setblock ${x0} ${y0 - 2} ${z0} minecraft:structure_block[mode=load]{mode:"LOAD",name:"${NS}:plant",posX:0,posY:2,posZ:0,rotation:"NONE",mirror:"NONE",integrity:1.0f,ignoreEntities:1b}`,
      `setblock ${x0 + 1} ${y0 - 2} ${z0} minecraft:redstone_block`,
    ],
  }
}

/** 動かすゲーム。forge は、液体の生データが Forge の形（FluidName）か */
export interface PlantGame {
  readonly packFormat: number
  readonly forge: boolean
}
const FABRIC_1_18_2: PlantGame = { packFormat: 9, forge: false }
export const FORGE_1_20_1_GAME: PlantGame = { packFormat: 15, forge: true }

/** 同じワールドで一緒に動かす、ほかの Mod の区画（rigPack.ts の rigStage） */
export interface MoreParts {
  readonly corner: Vec3
  readonly checks: readonly PlantCheck[]
  /** 置く前・置いたあと・結果を出す前に動かす命令 */
  readonly before: readonly string[]
  readonly after: readonly string[]
  readonly result: readonly string[]
  readonly files: Readonly<Record<string, string>>
}

/** データパックのファイル。structure（plant.nbt）は別に置く */
export function plantPackFiles(checks: readonly PlantCheck[], size: Vec3, idAt: (pos: Vec3) => string, title = '全部を試す設計図', { packFormat, forge }: PlantGame = FABRIC_1_18_2, more?: MoreParts): Record<string, string> {
  const files: Record<string, string> = { ...more?.files, 'pack.mcmeta': JSON.stringify({ pack: { pack_format: packFormat, description: `MineCircuit：${title}` } }) }
  const fn = (name: string, lines: readonly string[]): void => void (files[`data/${NS}/functions/${name}.mcfunction`] = lines.join('\n') + '\n')
  const all = (folder: string, part: readonly PlantCheck[], make: (c: PlantCheck) => readonly string[]): string[] =>
    part.map((c) => {
      fn(`${folder}/${c.number}`, make(c))
      return `function ${NS}:${folder}/${c.number}`
    })
  const later = (name: string, seconds: number): string => `schedule function ${NS}:${name} ${seconds}s`
  const flows = checks.filter((c) => c.flow)

  const { load, place } = stageFiles(fn, size, [...(more?.checks ?? []), ...checks], more?.corner)
  fn('build', [
    say('yellow', `設計図を置いて動かします。終わるまで、ゲームの中の時間で約 ${WARM_MINUTES + COUNT_MINUTES + 1} 分です`),
    ...(more?.before ?? []),
    ...place,
    ...(more?.after ?? []),
    later('prepare', 2),
    ...SPEED_AT.map((s, i) => later(`speeds${i}`, s)),
    later('poll', DROP_AT + 1),
    ...Array.from({ length: ROUNDS }, (_, i) => DROP_AT + i * ROUND_SECONDS).flatMap((from, i) => [
      ...Array.from({ length: DROPS }, (_, n) => later(`drop${i}_${n}`, from + n)),
      later(`items${i}`, from + ROUND_SECONDS - 1),
    ]),
    // 用意（2秒後）のあとに流し始める
    ...Array.from({ length: WARM_MINUTES + COUNT_MINUTES }, (_, m) => later(`minute${m + 1}`, 5 + (m + 1) * 60)),
  ])
  fn('prepare', [...checks.flatMap((c) => c.prepare), ...all('fill', flows, (c) => fillLines(c.flow!))])
  const speeds = all('speed', checks, speedLines)
  fn('speeds0', speeds)
  for (let i = 1; i < SPEED_AT.length; i++) fn(`speeds${i}`, checks.map((c, k) => `execute if score s${c.number} mc matches 1.. run ${speeds[k]}`))
  const watched = checks.filter((c) => c.containers.length > 0)
  for (let n = 0; n < DROPS; n++) {
    const drops = all(`drop${n}`, watched, (c) => dropLines(c, n, idAt))
    for (let i = 0; i < ROUNDS; i++) fn(`drop${i}_${n}`, i === 0 ? drops : watched.map((c, k) => `execute if score d${c.number} mc matches 1.. run ${drops[k]}`))
  }
  fn('poll', [...all('poll', watched, (c) => pollLines(c, forge)), `execute unless score polled mc matches ${ROUNDS} run ${later('poll', 1)}`])
  const itemResults = all('items', watched, itemResultLines)
  for (let i = 0; i < ROUNDS; i++) {
    fn(`items${i}`, [...checks.filter((c) => !watched.includes(c)).map((c) => `scoreboard players set d${c.number} mc 0`), ...itemResults, `scoreboard players set polled mc ${i + 1}`, ...(i === ROUNDS - 1 ? [say('yellow', '回転と、物の行き先を調べました。続けて、生産ラインの個数を数えます')] : [])])
  }
  const fills = flows.map((c) => `function ${NS}:fill/${c.number}`)
  const counts = all('count', flows, countLines)
  for (let m = 1; m <= WARM_MINUTES + COUNT_MINUTES; m++) {
    fn(`minute${m}`, [
      ...counts,
      ...fills,
      ...(m === WARM_MINUTES
        ? flows.flatMap((c) => c.flow!.outputs.flatMap((o, k) => Object.keys(o.rates).map((_, n) => `scoreboard players operation ${total(c, k, n)}a mc = ${total(c, k, n)} mc`)))
        : []),
      ...(m === WARM_MINUTES + COUNT_MINUTES ? [`function ${NS}:result`, later('keep', 60)] : [say('gray', `あと ${WARM_MINUTES + COUNT_MINUTES - m} 分`)]),
    ])
  }
  fn('result', [...all('flow', flows, flowResultLines), ...(more?.result ?? []), ...resultLines([...(more?.checks ?? []), ...checks])])
  // 終わったあとも、見ている間は動かし続ける
  fn('keep', [...fills, later('keep', 60)])
  fn('stop', [`schedule clear ${NS}:keep`, ...load.map((l) => l.replace('add', 'remove')), say('yellow', '材料と燃料を足すのを止めました')])
  return files
}
