// ゲームに聞いたブロックの一覧（scripts/gameCheck/blockDump.mjs の出力）から、jar の blockstates に出てこないプロパティと値を、
// Create のブロックの一覧に書き足す（docs/create-verification.md「1. ブロックの一覧」）。
// blockstates には、見た目を変えないプロパティが書かれていない（扉の powered、塀の none など）。
// waterlogged は足さない。水の有無は、試験台を作るときに足す（tests/fixtures/create/inertStateRigs.ts の HIDDEN_WATERLOGGED）。
// ほかの項目（ブロックエンティティ・応力の初期値）は変えない。同じ一覧に2回動かしても、結果は変わらない。
// 使い方：node scripts/mergeBlockStates.mjs <ゲームに聞いた一覧の .json> <ブロックの一覧の .json>
// 例：node scripts/mergeBlockStates.mjs /tmp/dump/create-1.21.1.json tests/verification/blocks/create-6.0.10.json
import { readFileSync, writeFileSync } from 'node:fs'

const [dumpPath, listPath] = process.argv.slice(2)
if (!dumpPath || !listPath) {
  console.error('使い方：node scripts/mergeBlockStates.mjs <ゲームに聞いた一覧の .json> <ブロックの一覧の .json>')
  process.exit(1)
}
const game = JSON.parse(readFileSync(dumpPath, 'utf8'))
const list = JSON.parse(readFileSync(listPath, 'utf8'))

const problems = [
  ...Object.keys(list.blocks).filter((id) => !game.blocks[id]).map((id) => `${id} がゲームにない`),
  ...Object.keys(game.blocks).filter((id) => !list.blocks[id]).map((id) => `${id} が一覧にない`),
]
let changed = 0
for (const [id, block] of Object.entries(list.blocks)) {
  const real = game.blocks[id]?.properties
  if (!real) continue
  for (const [name, values] of Object.entries(block.properties)) {
    for (const v of values) if (!real[name]?.includes(v)) problems.push(`${id} の ${name}=${v} がゲームにない`)
  }
  const names = [...new Set([...Object.keys(block.properties), ...Object.keys(real).filter((p) => p !== 'waterlogged')])].sort()
  const before = JSON.stringify(block.properties)
  block.properties = Object.fromEntries(names.map((p) => [p, real[p] ?? block.properties[p]]))
  if (JSON.stringify(block.properties) !== before) changed++
}
if (problems.length > 0) {
  console.error(`一覧とゲームが合いません。同じ版かを確かめてください。\n${problems.join('\n')}`)
  process.exit(1)
}
// どの jar を入れたゲームに聞いたか
list.statesSource = game.source
writeFileSync(listPath, JSON.stringify(list, null, 2) + '\n')
console.log(`${changed} 個のブロックに、プロパティか値を書き足した（${listPath}）`)
