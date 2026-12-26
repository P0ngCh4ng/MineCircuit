// ライセンスの一覧が、今の依存と合っているか。失敗したら node scripts/collectLicenses.mjs で作り直す
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import text from './thirdPartyLicenses.txt?raw'

const listed = [...text.matchAll(/^- (\S+) (\S+) \| [^|]+ \| (https:\/\/\S+) \[[\d, ]+\]$/gm)].map((m) => ({
  id: `${m[1]} ${m[2]}`,
  source: m[3]!,
}))
const idsFrom = (host: string) => listed.filter((l) => l.source.startsWith(host)).map((l) => l.id)

describe('ライセンスの一覧（thirdPartyLicenses.txt）', () => {
  it('配布物に入る npm のパッケージが、今の版で全部載っている', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
      packages: Record<string, { version: string; dev?: boolean }>
    }
    const expected = Object.entries(lock.packages)
      .filter(([path, p]) => path !== '' && !p.dev)
      .map(([path, p]) => `${path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)} ${p.version}`)
      // 型だけに使い、配布物に入らない
      .filter((id) => !id.startsWith('typescript '))
    expect(idsFrom('https://www.npmjs.com/').sort()).toEqual(expected.sort())
  })

  it('載っている crate の版が Cargo.lock にあり、Cargo.toml に書いた crate が全部載っている', () => {
    const lock = readFileSync('src-tauri/Cargo.lock', 'utf8')
    const locked = new Set([...lock.matchAll(/name = "([^"]+)"\nversion = "([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`))
    const crates = idsFrom('https://crates.io/')
    expect(crates.length).toBeGreaterThan(0)
    expect(crates.filter((id) => !locked.has(id))).toEqual([])

    const dependencies = readFileSync('src-tauri/Cargo.toml', 'utf8').split('[dependencies]')[1]!.split('\n[')[0]!
    const direct = [...dependencies.matchAll(/^([\w-]+) = .*?"=([\d.]+)"/gm)].map((m) => `${m[1]} ${m[2]}`)
    expect(direct.length).toBeGreaterThan(0)
    expect(direct.filter((id) => !crates.includes(id))).toEqual([])
  })
})
