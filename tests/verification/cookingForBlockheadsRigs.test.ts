// Cooking for Blockheads の試験台のテストと書き出し（docs/cooking-for-blockheads.md「ゲームと比べる」）。
// 環境変数 MINECIRCUIT_COOKING_OUT（書き出すフォルダ。リポジトリの外）と MINECIRCUIT_MODPACK（Modpack のフォルダ。設定を読む）を渡したときだけ書き出す。
// 比べるのは scripts/gameCheck/astralGenerators.mjs（試験台の形が同じ）。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../src/domain/vec3'
import { kitchenParts, loadCbConfig } from '../../src/calc/cookingforblockheads/cbBlocks'
import { blueprintFixture } from '../fixtures/blueprintFixture'
import { stateCombinations, type CatalogBlock } from './createBlockCatalog'
import { cookingRigs, part, SNAPSHOTS } from '../fixtures/cookingforblockheads/cbRigs'

const OUT = process.env.MINECIRCUIT_COOKING_OUT ?? ''
const MODPACK_DIR = process.env.MINECIRCUIT_MODPACK ?? ''

describe('Cooking for Blockheads の試験台', () => {
  it('ID が重ならず、どの試験台にも比べる値がある', async () => {
    const rigs = cookingRigs(await loadCbConfig(null))
    expect(new Set(rigs.map((r) => r.id)).size).toBe(rigs.length)
    expect(rigs.every((r) => r.checks.length > 0)).toBe(true)
  })
})

describe.skipIf(!OUT || !MODPACK_DIR)('Cooking for Blockheads の試験台の書き出し', () => {
  it('.nbt と期待値を書き出す', async () => {
    const config = (path: string) => Promise.resolve(existsSync(join(MODPACK_DIR, path)) ? readFileSync(join(MODPACK_DIR, path), 'utf8') : null)
    const rigs = cookingRigs(await loadCbConfig({ hasNamespace: () => true, config }))
    rmSync(OUT, { recursive: true, force: true })
    mkdirSync(OUT, { recursive: true })
    for (const r of rigs) writeFileSync(join(OUT, `${r.id}.nbt`), await r.build.toNbtBytes())
    const rows = rigs.map((r) => ({ id: r.id, rules: r.rules, size: r.build.toBlueprint().size, checks: r.checks }))
    writeFileSync(join(OUT, 'expected.json'), JSON.stringify({ rigs: rows, snapshots: SNAPSHOTS }), 'utf8')
  })
})

/** 台所のブロックをでたらめに並べた 3×4×3。0 番に近い所に調理台を置く。種を決めて、毎回同じ並びにする */
const NAMES = ['counter', 'cabinet', 'fridge', 'fruit_basket', 'spice_rack', 'tool_rack', 'oven', 'sink', 'milk_jar', 'cow_jar', 'cutting_board', 'corner', 'hanging_corner', 'toaster', 'white_kitchen_floor', 'black_kitchen_floor', null, null, null, null, null]
const TABLE: Vec3 = [1, 1, 1]
const CATALOG = (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', 'cookingforblockheads-1.18.2.json'), 'utf8')) as { blocks: Record<string, CatalogBlock> }).blocks
/** 並べた順に、まだ置いていない状態を 1 つずつ使う。冷蔵庫の上下の組（model）は、隣で決まるので変えない */
const STATES: Readonly<Record<string, readonly Readonly<Record<string, string>>[]>> = Object.fromEntries(
  [...new Set(['cooking_table', ...NAMES.filter((n) => n !== null)])].map((n) => [
    n,
    stateCombinations(`cookingforblockheads:${n}`, CATALOG[`cookingforblockheads:${n}`]!)
      .map((s) => s.properties)
      .filter((p) => p.model === undefined || p.model === 'small'),
  ]),
)
const KITCHENS = 256
function kitchen(seed: number): { pos: Vec3; name: string }[] {
  let n = seed + 1
  const next = (): number => (n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8
  next()
  const cells: { pos: Vec3; name: string }[] = [{ pos: TABLE, name: 'cooking_table' }]
  for (let x = 0; x < 3; x++) for (let y = 0; y < 4; y++) for (let z = 0; z < 3; z++) {
    const name = NAMES[next() % NAMES.length]
    if (name && !(x === 1 && y === 1 && z === 1)) cells.push({ pos: [x, y, z], name })
  }
  return cells
}

describe.skipIf(!process.env.MINECIRCUIT_KITCHEN_OUT)('台所のつながりの書き出し', () => {
  // できる .js を KubeJS の server_scripts/ に置いてサーバーを動かすと、並べて、ゲームの数と違う並びをログに書く。
  // Mod のクラスを呼ぶので、検証用のサーバーの kubejs/config/common.properties を disableClassFilter=true にする
  it('並べて数える KubeJS のスクリプトを書き出す', () => {
    const turn = new Map<string, number>()
    const rows = Array.from({ length: KITCHENS }, (_, seed) => {
      const cells = kitchen(seed).map((c) => {
        const n = turn.get(c.name) ?? 0
        turn.set(c.name, n + 1)
        const props = STATES[c.name]![n % STATES[c.name]!.length]!
        const text = Object.entries(props).map(([k, v]) => `${k}=${v}`)
        return { ...c, props, block: `cookingforblockheads:${c.name}${text.length > 0 ? `[${text.join()}]` : ''}` }
      })
      const fx = blueprintFixture()
      for (const c of cells) part(fx, c.pos, c.name, {}, c.props)
      const found = kitchenParts(fx.toBlueprint(), TABLE)
      const at: Vec3 = [(seed % 16) * 8, 100, Math.floor(seed / 16) * 8]
      // 角は物を持たないので、ゲームの一覧に入らない。調理台も同じ
      const stores = found.filter((p) => p.name !== 'corner' && p.name !== 'cooking_table').length
      return { at, cells: cells.map(({ pos, block }) => ({ pos, block })), stores, oven: found.some((p) => p.name === 'oven') }
    })
    writeFileSync(process.env.MINECIRCUIT_KITCHEN_OUT!, `// tests/verification/cookingForBlockheadsRigs.test.ts が書き出したもの
;(function () {
  var rows = ${JSON.stringify(rows)}
  var ticks = 0
  onEvent('server.tick', function (event) {
    ticks++
    var server = event.server
    if (ticks === 20) server.runCommandSilent('forceload add 0 0 127 127')
    if (ticks === 60) rows.forEach(function (r) { r.cells.forEach(function (c) { server.runCommandSilent('setblock ' + [r.at[0] + c.pos[0], r.at[1] + c.pos[1], r.at[2] + c.pos[2]].join(' ') + ' ' + c.block) }) })
    if (ticks !== 80) return
    var Kitchen = java('net.blay09.mods.cookingforblockheads.KitchenMultiBlock')
    var Inventory = java('net.minecraft.class_1661')
    var bad = 0
    rows.forEach(function (r, i) {
      var block = server.getOverworld().getBlock(r.at[0] + 1, r.at[1] + 1, r.at[2] + 1)
      var k = Kitchen.buildFromLocation(block.entity.getLevel ? block.entity.getLevel() : block.level.minecraftLevel, block.pos)
      var stores = k.getItemProviders(new Inventory(null)).size() - 1
      if (stores !== r.stores || k.hasSmeltingProvider() !== r.oven) { bad++; console.info('KITCHEN ' + i + ' game ' + stores + ' ' + k.hasSmeltingProvider() + ' app ' + r.stores + ' ' + r.oven) }
    })
    console.info('KITCHEN-DONE ' + rows.length + ' bad ' + bad)
  })
})()
`, 'utf8')
    expect(new Set(rows.map((r) => r.stores)).size).toBeGreaterThan(5)
    for (const n of ['cooking_table', 'sink']) expect(turn.get(n), n).toBeGreaterThanOrEqual(STATES[n]!.length)
  })
})
