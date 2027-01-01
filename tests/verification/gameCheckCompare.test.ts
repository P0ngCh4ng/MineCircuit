// scripts/gameCheck/compare.mjs（ゲームの値と期待値の比べ方）のテスト。サーバーは使わない。
import { describe, expect, it } from 'vitest'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { compareFlow, compareItems, compareLoaded, compareMotors, compareRig, compareWater, countsIn, itemsIn, madeFluidsIn, parseBlockData, lostStates, rawBlockData, rigGrid, skipReason } from '../../scripts/gameCheck/compare.mjs'
// @ts-expect-error 型のない .mjs（scripts/ は Node で直に動かす）
import { prepareCommands } from '../../scripts/gameCheck/prepare.mjs'

const line = (pos: string, tag: string) => `[12:00:00] [Server thread/INFO]: ${pos} has the following block data: ${tag}`
const rig = (blocks: { rpm: number; overloaded?: boolean; stress?: number; capacity?: number }[]) => ({
  id: 'r',
  title: 'r',
  palette: ['create:shaft', 'minecraft:stone'],
  blocks: blocks.map((b, i) => ({ pos: [i, 1, 0], id: 'create:shaft', overloaded: false, ...b })),
})

describe('ゲームの値との比較', () => {
  it('試験台どうしは離れた位置に置く', () => {
    const rigs = Array.from({ length: 60 }, () => ({ size: [20, 5, 9] }))
    const origin = rigGrid(rigs)
    const at = rigs.map((_, i) => origin(i) as number[])
    expect(new Set(at.map(String)).size).toBe(60)
    expect(at[1]![0]! - at[0]![0]!).toBeGreaterThanOrEqual(36)
  })

  it('電気モーターが回っていた tick の数を、計算の答えと比べる。電気を分け合う組は、どれかが止まればよい', () => {
    const motor = (turned: number, want: string, group?: number) => ({ pos: [turned, 0, 0], turned, want, group })
    expect(compareMotors([motor(400, 'on'), motor(0, 'off'), motor(9, 'cycle')], 400)).toEqual([])
    expect(compareMotors([motor(399, 'on'), motor(1, 'off'), motor(400, 'cycle')], 400)).toHaveLength(3)
    expect(compareMotors([motor(400, 'short', 0), motor(0, 'short', 0)], 400)).toEqual([])
    expect(compareMotors([motor(400, 'short', 0), motor(0, 'short', 1)], 400)).toHaveLength(1)
  })

  it('ゲームで変わった状態を見つける', () => {
    expect(lostStates(['a:b[x=1]', 'a:b[x=2]'], new Set([0]))).toEqual(['a:b[x=2]'])
    // 同じ状態を2か所に置いて、片方だけが変わった
    expect(lostStates(['a:b[x=1]', 'a:b[x=1]'], new Set([0]))).toEqual(['a:b[x=1]'])
  })

  it('回転数と過負荷を読む。Speed がなければ 0', () => {
    const got = parseBlockData(
      [
        line('64, 101, 0', '{Speed: -16.0f, Network: {AddedCapacity: 0.0f, Stress: 300.0f, Id: 5L, Capacity: 256.0f, Size: 2}, id: "create:shaft"}'),
        line('65, 101, 0', '{id: "create:shaft", NeedsSpeedUpdate: 1b}'),
        '[12:00:00] [Server thread/INFO]: No entity was found',
      ],
      [64, 100, 0],
    )
    expect(got.get('0,1,0')).toEqual({ speed: -16, overloaded: true, stress: 300, capacity: 256 })
    expect(got.get('1,1,0')).toEqual({ speed: 0, overloaded: false, stress: null, capacity: null })
    expect(got.size).toBe(2)
  })

  it('同じなら違いはなく、回転数・過負荷・なくなったブロックの違いを出す', () => {
    const measured = new Map([
      ['0,1,0', { speed: 16, overloaded: false }],
      ['1,1,0', { speed: 32, overloaded: true }],
    ])
    expect(compareRig(rig([{ rpm: 16 }]), measured).differ).toEqual([])
    expect(compareRig(rig([{ rpm: -16 }, { rpm: 32 }, { rpm: 8 }]), measured).differ).toHaveLength(3)
  })

  it('応力と供給を、ネットワークごとに1回だけ比べる。画面に出す小数2桁の丸めは違いとしない', () => {
    const net = (stress: number, capacity: number) => ({ rpm: 16, stress, capacity })
    const game = (stress: number | null, capacity: number | null) => ({ speed: 16, overloaded: false, stress, capacity })
    const compare = (expected: ReturnType<typeof net>, got: ReturnType<typeof game>) =>
      compareRig(rig([expected, expected]), new Map([['0,1,0', got], ['1,1,0', got]]))
    expect(compare(net(64, 256.33), game(64, 256.3333))).toMatchObject({ compared: 4, differ: [] })
    expect(compare(net(32, 128), game(64, 256)).differ).toHaveLength(2)
    expect(compare(net(32, 128), game(null, null))).toMatchObject({ compared: 2, differ: [] })
  })

  it('Custom Machinery の機械が動かしているレシピを読み、計算と比べる。動いていなければ null', () => {
    const tag = (status: string) => `{componentManager: {}, craftingManager: {recipe: "test:a", recipeTotalTime: 20}, machineID: "test:m", status: "${status}"}`
    const got = parseBlockData([line('0, 1, 0', tag('running')), line('1, 1, 0', tag('idle'))], [0, 0, 0])
    expect([got.get('0,1,0')?.recipe, got.get('1,1,0')?.recipe]).toEqual(['test:a', null])
    const compare = (pos: number[], recipe: string | null) => compareRig({ ...rig([]), machine: { pos, id: 'test:m', recipe } }, got)
    expect(compare([0, 1, 0], 'test:a')).toMatchObject({ compared: 1, differ: [] })
    expect(compare([1, 1, 0], null).differ).toEqual([])
    expect(compare([0, 1, 0], null).differ).toHaveLength(1)
    expect(compare([1, 1, 0], 'test:a').differ).toHaveLength(1)
    expect(compare([2, 1, 0], null).differ).toHaveLength(1)
  })

  it('壊れると計算した試験台は、壊れたかだけを比べる', () => {
    const r = { ...rig([{ rpm: 0 }]), breaks: true }
    expect(compareRig(r, new Map()).differ).toEqual([])
    expect(compareRig(r, new Map([['0,1,0', { speed: 16, overloaded: false }]])).differ).toHaveLength(1)
  })

  it('Mod がない試験台と、置く順で変わる試験台は比べない', () => {
    const mods = new Set(['create:shaft'])
    expect(skipReason(rig([{ rpm: 0 }]), mods)).toBeNull()
    expect(skipReason(rig([{ rpm: 0 }]), new Set())).toContain('create')
    expect(skipReason({ ...rig([{ rpm: 0 }]), orderDependent: true }, mods)).toContain('置く順')
  })

  it('入れ物の中の物を読む。ブロック自身の id と空の物は入れない', () => {
    const raw = rawBlockData([line('1, 2, 3', '{id: "create:depot", HeldItem: {Item: {id: "minecraft:stone", Count: 2b}}, Items: [{id: "minecraft:air", Count: 1b}]}')])
    expect(itemsIn(raw.get('1,2,3'))).toEqual(['minecraft:stone'])
    expect(itemsIn('{Items: [{count: 6, Slot: 0, id: "create:brass_ingot"}], Filter: {count: 1, id: "minecraft:stone"}}')).toEqual(['create:brass_ingot'])
    expect(itemsIn('{id: "minecraft:hopper", Items: [{count: 2, Slot: 0b, id: "minecraft:dirt"}, {id: "minecraft:sand", count: 1}]}')).toEqual(['minecraft:dirt', 'minecraft:sand'])
    // 物の NBT の中の物は数えない。文字の中のかっこは区切りにしない
    expect(itemsIn(`{Items: [{Slot: 0b, id: "minecraft:shulker_box", tag: {BlockEntityTag: {Items: [{Slot: 0b, id: "minecraft:dirt", Count: 64b}]}}, Count: 1b}]}`)).toEqual(['minecraft:shulker_box'])
    expect(itemsIn(`{Items: [{components: {"minecraft:custom_name": '{"text":"it\\'s {"}'}, count: 1, Slot: 0b, id: "minecraft:stick"}]}`)).toEqual(['minecraft:stick'])
  })

  it('パッケージャーが隣の入れ物の中身を数えた写しは、中の物と数えない', () => {
    const tag = '{HeldBox: {id: "create:cardboard_package_10x8", count: 1}, LastSummary: [{item_stack: {id: "a:b", count: 1}, count: 3}], Active: 1b}'
    expect(itemsIn(tag)).toEqual(['create:cardboard_package_10x8'])
    // 1.20.1 の形
    expect(itemsIn('{HeldBox: {id: "minecraft:air", Count: 1b}, LastSummary: {List: [{Item: {id: "a:b", Count: 1b}, Amount: 3}]}}')).toEqual([])
  })

  it('届いた物を比べる。どこにも入らなかった回は比べない', () => {
    const run = { drops: [{ pos: [0, 1, 0], item: 'a:b' }], containers: [{ pos: [2, 1, 0], id: 'minecraft:chest', items: ['a:b'] }] }
    const at = (m: Record<string, string[]>) => (pos: number[]) => m[pos.join()] ?? []
    expect(compareItems({ id: 'r' }, run, at({ '0,1,0': ['a:b'], '2,1,0': ['a:b'] }))).toMatchObject({ compared: 1, differ: [] })
    expect(compareItems({ id: 'r' }, run, at({ '0,1,0': ['a:b'] })).differ).toHaveLength(1)
    expect(compareItems({ id: 'r' }, run, at({ '2,1,0': ['a:b'] }))).toMatchObject({ compared: 1, differ: [], notInserted: [] })
    expect(compareItems({ id: 'r' }, run, at({}))).toMatchObject({ compared: 0, notInserted: ['a:b（0, 1, 0）'] })
    // その場で処理する入れ物は、入れた物を除いて比べる
    const inPlace = { drops: [{ pos: [0, 1, 0], item: 'a:b' }], containers: [{ pos: [0, 1, 0], id: 'create:depot', items: ['a:c'], dropped: ['a:b'] }] }
    expect(compareItems({ id: 'r' }, inPlace, at({ '0,1,0': ['a:b', 'a:c'] }))).toMatchObject({ compared: 1, differ: [] })
    expect(compareItems({ id: 'r' }, inPlace, at({ '0,1,0': ['a:b'] })).differ).toHaveLength(1)
  })

  it('受け取らないブロックの前のファンネルに入らないのは正しい。入口のホッパーに見えた物は、入れたと数える', () => {
    const drop = { pos: [0, 2, 0], item: 'a:b', id: 'minecraft:chest' }
    const containers = [{ pos: [0, 0, 0], id: 'x', items: [] }]
    const at = (has: Record<string, string[]>) => (pos: number[]) => has[pos.join()] ?? []
    const run = (more: object) => ({ drops: [{ ...drop, ...more }], containers })
    expect(compareItems({ id: 'r' }, run({}), at({}))).toMatchObject({ compared: 0, notInserted: ['a:b（0, 2, 0）'] })
    expect(compareItems({ id: 'r' }, run({ refused: true }), at({}))).toMatchObject({ compared: 1, differ: [], notInserted: [] })
    expect(compareItems({ id: 'r' }, run({ refused: true }), at({ '0,0,0': ['a:b'] })).differ).toHaveLength(1)
    expect(compareItems({ id: 'r' }, run({ through: [0, 1, 0] }), at({ '0,1,0': ['a:b'] }))).toMatchObject({ compared: 1, notInserted: [] })
    expect(compareItems({ id: 'r' }, run({ through: [0, 1, 0] }), at({}))).toMatchObject({ compared: 0, notInserted: ['a:b（0, 2, 0）'] })
  })

  it('水を送ったブロックが、水浸しになったかと、水を受け取ったかを比べる', () => {
    const water = (waterlogged: boolean | null, filled: boolean) => ({ pos: [0, 0, 0], id: 'x', waterlogged, tanks: [[0, 0, 0]], filled })
    const wet = '{TankContent: {Variant: {fluid: "minecraft:water"}, Amount: 81000L}}'
    expect(compareWater(water(true, false), true, [])).toEqual([])
    expect(compareWater(water(false, false), true, [])).toHaveLength(1)
    // 水浸しにできないブロックは、水浸しを比べない
    expect(compareWater(water(null, true), false, ['{}', wet])).toEqual([])
    expect(compareWater(water(null, false), false, [wet])).toHaveLength(1)
    expect(compareWater(water(null, true), false, ['{}'])).toHaveLength(1)
  })

  it('ベイスンの出口のタンクの液体を読む。入口のタンクと空のタンクは読まない', () => {
    const fabric = (variant: string) =>
      `{InputTanks: [{Level: {}, TankContent: {Variant: {fluid: "minecraft:water"}, Capacity: 81000L, Amount: 1L}}], OutputTanks: [{Level: {}, TankContent: {Variant: ${variant}, Amount: 1L}}, {TankContent: {Variant: {fluid: "minecraft:empty"}, Amount: 0L}}], id: "create:basin"}`
    expect(madeFluidsIn(fabric('{fluid: "minecraft:lava"}'))).toEqual(['液体 minecraft:lava'])
    expect(madeFluidsIn(fabric('{fluid: "create:potion", tag: {Bottle: "REGULAR", Potion: "minecraft:awkward"}}'))).toEqual(['液体 create:potion minecraft:awkward regular'])
    // Forge 1.20.1
    expect(madeFluidsIn('{OutputTanks: [{TankContent: {FluidName: "create:potion", Amount: 1000, Tag: {Bottle: "REGULAR", Potion: "minecraft:awkward"}}}], id: "create:basin"}')).toEqual(['液体 create:potion minecraft:awkward regular'])
    const potion = '{amount: 1000, components: {"create:potion_fluid_bottle_type": "splash", "minecraft:potion_contents": {potion: "minecraft:awkward"}}, id: "create:potion"}'
    expect(madeFluidsIn(`{OutputTanks: [{TankContent: {Fluid: ${potion}}}, {TankContent: {}}], id: "create:basin"}`)).toEqual(['液体 create:potion minecraft:awkward splash'])
    expect(madeFluidsIn('{OutputTanks: [{TankContent: {}}], id: "create:basin"}')).toEqual([])
    expect(madeFluidsIn('{id: "minecraft:chest"}')).toEqual([])
  })

  it('すぐ先へ出す入れ物は、余分な物だけを違いとする', () => {
    const at = (got: string[]) => (pos: number[]) => (pos[0] === 0 ? ['a:b'] : got)
    const run = (passes?: true) => ({ drops: [{ pos: [0, 1, 0], item: 'a:b' }], containers: [{ pos: [2, 1, 0], id: 'x:c', items: ['a:b', 'a:c'], ...(passes ? { passes } : {}) }] })
    expect(compareItems({ id: 'r' }, run(), at([])).differ).toHaveLength(1)
    expect(compareItems({ id: 'r' }, run(true), at([])).differ).toEqual([])
    expect(compareItems({ id: 'r' }, run(true), at(['a:d'])).differ).toHaveLength(1)
  })

  it('チャンクローダーが読み込むチャンクを、ローダーのチャンクからの範囲で比べる', () => {
    const marked = (x: number, z: number) => `[12:00:00] [Server thread/INFO]: Chunk at [${x}, ${z}] in minecraft:overworld is marked for force loading`
    const around = [-1, 0, 1].flatMap((x) => [-1, 0, 1].map((z) => marked(5 + x, -3 + z)))
    expect(compareLoaded({ pos: [1, 1, 1], radius: 1 }, [5, -3], around)).toEqual([])
    expect(compareLoaded({ pos: [1, 1, 1], radius: 0 }, [5, -3], [...around.slice(4, 5), 'ほかの行'])).toEqual([])
    expect(compareLoaded({ pos: [1, 1, 1], radius: 2 }, [5, -3], around)).toHaveLength(1)
  })

  it('流し続けた設計図は、届いた物の種類と、1分あたりの個数で比べる。差は 5% まで', () => {
    const chest = (n: number) => countsIn(`{Items: [{Slot: 0b, id: "a:b", Count: ${n}b}, {count: 6, Slot: 1b, id: "a:b"}], id: "minecraft:chest"}`)
    expect([...chest(10)]).toEqual([['a:b', 16]])
    const go = (rates: Record<string, number>, made: number, more = {}) => compareFlow({ pos: [1, 2, 3], rates, ...more }, chest(10), chest(10 + made), 2).differ
    expect(go({ 'a:b': 50 }, 100)).toEqual([])
    expect(go({ 'a:b': 50 }, 106)).toEqual([])
    expect(go({ 'a:b': 50 }, 107)).toHaveLength(1)
    expect(go({ 'a:b': 50 }, 107, { batch: { 'a:b': 8 } })).toEqual([])
    expect(go({ 'a:b': 50 }, 120, { chance: ['a:b'] })).toEqual([])
    expect(go({}, 100)).toEqual(['(1, 2, 3) に、計算にない a:b が届いた'])
    // 何も届かない入れ物は、そうなると確かめるもの（none）だけを合ったとする
    const empty = (more = {}) => compareFlow({ pos: [1, 2, 3], rates: {}, ...more }, new Map(), new Map(), 2).differ
    expect(empty()).toEqual(['(1, 2, 3) に何も届かない。計算でも届かないので、設計図を直す'])
    expect(empty({ none: true })).toEqual([])
    expect(go({ 'a:b': 50, 'a:c': 1 }, 100)).toEqual(['(1, 2, 3) に a:c が届かない。計算は 1.0 個/分'])
  })

  it('物の並び順は見ない。計算が挙げた物の一部だけが届いたときは、違いと分ける', () => {
    const run = { drops: [{ pos: [0, 1, 0], item: 'a:b' }], containers: [{ pos: [2, 1, 0], id: 'create:depot', items: ['a:b', 'a:c'] }] }
    const at = (got: string[]) => (pos: number[]) => (pos[0] === 0 ? ['a:b'] : got)
    expect(compareItems({ id: 'r' }, run, at(['a:c', 'a:b']))).toMatchObject({ differ: [], partial: [] })
    const some = compareItems({ id: 'r' }, run, at(['a:c']))
    expect([some.differ.length, some.partial.length]).toEqual([0, 1])
    const other = compareItems({ id: 'r' }, run, at(['a:b', 'a:d']))
    expect([other.differ.length, other.partial.length]).toEqual([1, 0])
  })

  it('設計図に入らない用意（燃料・水・組み立て）を、試験台の位置に合わせた命令にする', () => {
    expect(prepareCommands('power-5-windmill-working', [16, 100, 32], true)).toEqual(['data merge block 18 102 34 {QueueAssembly:1b}'])
    const steam = (modern: boolean) => prepareCommands('stress-6-steam-engine', [0, 100, 0], modern).join('\n')
    expect(steam(true)).toContain('setblock 1 104 -2 create:creative_fluid_tank{Size:1,Height:1,TankContent:{Fluid:{id:"minecraft:water"')
    expect(steam(false)).toContain('TankContent:{Variant:{fluid:"minecraft:water"}')
    expect(prepareCommands('stress-6-steam-engine', [0, 100, 0], false, 'forge').join()).toContain('TankContent:{FluidName:"minecraft:water",Amount:1000}')
    expect(prepareCommands('power-2-boiler-no-water', [0, 100, 0], true).join()).not.toContain('water')
    expect(prepareCommands('stress-1-belt', [0, 100, 0], true)).toEqual([])
  })
})
