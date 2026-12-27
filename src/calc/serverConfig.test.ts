import { describe, expect, it } from 'vitest'
import type { CalcModpack } from './calcPlugin'
import { findServerConfig } from './serverConfig'

function pack(files: Record<string, string>, list?: CalcModpack['list']): CalcModpack {
  return { hasNamespace: () => false, config: async (p) => files[p] ?? null, ...(list && { list }) }
}

describe('ワールドごとの設定ファイルを探す', () => {
  it('ワールドの設定を先に使い、複数あれば名前順で先頭を使う', async () => {
    const files = { 'saves/b/serverconfig/x.toml': 'B', 'saves/a/serverconfig/x.toml': 'A', 'defaultconfigs/x.toml': 'D' }
    const r = await findServerConfig(pack(files, async () => ['b/', 'a/', 'c/', 'note.txt']), 'x.toml')
    expect(r).toEqual({ file: { path: 'saves/a/serverconfig/x.toml', text: 'A' }, candidates: ['saves/a/serverconfig/x.toml', 'saves/b/serverconfig/x.toml'] })
  })

  it('ワールドになければ、NeoForge が作る config/ を defaultconfigs/ より先に使う', async () => {
    const files = { 'config/x.toml': 'C', 'defaultconfigs/x.toml': 'D' }
    expect((await findServerConfig(pack(files), 'x.toml')).file).toEqual({ path: 'config/x.toml', text: 'C' })
    const world = { ...files, 'saves/a/serverconfig/x.toml': 'A' }
    expect((await findServerConfig(pack(world, async () => ['a/']), 'x.toml')).file?.text).toBe('A')
  })

  it('ワールドになければ defaultconfigs/ を使い、どこにもなければ null', async () => {
    const missing = async (): Promise<string[]> => {
      throw new Error('ない')
    }
    expect((await findServerConfig(pack({ 'defaultconfigs/x.toml': 'D' }, missing), 'x.toml')).file?.text).toBe('D')
    expect(await findServerConfig(pack({}), 'x.toml')).toEqual({ file: null, candidates: [] })
    expect(await findServerConfig(null, 'x.toml')).toEqual({ file: null, candidates: [] })
  })
})
