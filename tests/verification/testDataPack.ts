// 確かめるためだけのデータパックを、書き出し先のフォルダに置き、アプリに読ませる。サーバーのフォルダには書かない。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { FileSource } from '../../src/io/fileSource'

/** データパックを置くワールドの名前 */
export const PACK_WORLD = 'check'

/** out/saves/check/datapacks/<name>/ にデータパックを書く。前の回のものは消す。返すのは datapacks のフォルダ */
export function writeDataPack(out: string, name: string, files: Readonly<Record<string, unknown>>): string {
  const datapacks = join(out, 'saves', PACK_WORLD, 'datapacks')
  rmSync(join(out, 'saves'), { recursive: true, force: true })
  for (const [path, json] of Object.entries(files)) {
    const file = join(datapacks, name, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(json))
  }
  return datapacks
}

/** saves/ と、paths のファイルだけを、書き出し先のフォルダから読む（サーバーのフォルダに saves/ はない） */
export function withSaves(base: FileSource, saves: FileSource, paths: readonly string[] = []): FileSource {
  const of = (path: string) => (path === 'saves' || path.startsWith('saves/') || paths.includes(path) ? saves : base)
  return {
    list: async (dir) => (dir === '' ? [...(await base.list(dir)), 'saves/'] : of(dir).list(dir)),
    read: (path) => of(path).read(path),
    stat: async (path) => (await of(path).stat?.(path)) ?? null,
  }
}

/** scripts/gameCheck/setup.mjs が用意した、1.20.1 までの Forge のサーバーか */
export function isForgeServer(dir: string): boolean {
  const file = join(dir, 'minecircuit-server.json')
  return dir !== '' && existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { loader?: string }).loader === 'forge'
}
