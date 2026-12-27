// Modpack の名前を渡すと、サーバーの用意・試験台の書き出し・ゲームとの比較までを続けて行う。
//
//   node scripts/gameCheck/check.mjs <servers.json の名前> <作業用のフォルダ> [--accept-eula]
//
// 作業用のフォルダはリポジトリの外に置く。中に server/・rigs/・report.json ができる。
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const [name, workArg] = args.filter((a) => !a.startsWith('--'))
if (!name || !workArg) {
  console.error('使い方: node scripts/gameCheck/check.mjs <servers.json の名前> <作業用のフォルダ> [--accept-eula]')
  process.exit(2)
}
const repo = fileURLToPath(new URL('../..', import.meta.url))
const work = resolve(workArg)
const server = join(work, 'server')
const rigs = join(work, 'rigs')

function step(command, params, env = {}) {
  const r = spawnSync(command, params, { cwd: repo, stdio: 'inherit', env: { ...process.env, ...env } })
  if (r.status !== 0) process.exit(r.status ?? 2)
}
step('node', ['scripts/gameCheck/setup.mjs', name, server, ...args.filter((a) => a.startsWith('--'))])
step('npx', ['vitest', 'run', '--silent=true', 'tests/verification/createTestRigsExport.test.ts'], { MINECIRCUIT_RIGS_OUT: rigs, MINECIRCUIT_MODPACK: server })
step('node', ['scripts/gameCheck/run.mjs', server, rigs, join(work, 'report.json')])
