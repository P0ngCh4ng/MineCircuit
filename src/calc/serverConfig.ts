// ワールドごとの設定ファイル（<名前>-server.toml）を Modpack から探す（docs/create-stress.md「設定ファイルの場所」）。
// Forge の設定の置き場所の決まりで、Mod によらない部品なので共通の calc に置く。

import type { CalcModpack } from './calcPlugin'

/** 設定ファイルを探した結果 */
export interface ServerConfigLookup {
  /** 使うファイル。見つからなければ null */
  readonly file: { readonly path: string; readonly text: string } | null
  /** 見つかったファイルのすべて。2つ以上なら、先頭を使ったことを仮定に載せる */
  readonly candidates: readonly string[]
}

/**
 * 1. saves/<ワールド>/serverconfig/<名前>（複数あれば名前順で先頭）
 * 2. config/<名前>（NeoForge 21.1 は、全部のワールドの設定をここに作り、ワールドの設定ファイルがあればそちらを使う。
 *    1.20 までの Forge と 1.18.2 の Fabric は、ここにサーバー設定を作らない）
 * 3. defaultconfigs/<名前>
 * ゲームが実際に使うのはワールドの設定ファイル（足りない項目を初期値で補ったもの）なので、そちらを先に使う。
 * defaultconfigs/ は新しいワールドに写されるもとで、古い形のまま残っていることがある（docs/create-stress.md「Create Astral の設定」）
 */
export async function findServerConfig(pack: CalcModpack | null, name: string): Promise<ServerConfigLookup> {
  if (!pack) return { file: null, candidates: [] }
  const found: { path: string; text: string }[] = []
  for (const world of await listDirs(pack, 'saves/')) {
    const path = `saves/${world}serverconfig/${name}`
    const text = await pack.config(path)
    if (text !== null) found.push({ path, text })
  }
  if (found.length > 0) return { file: found[0]!, candidates: found.map((f) => f.path) }

  for (const path of [`config/${name}`, `defaultconfigs/${name}`]) {
    const text = await pack.config(path)
    if (text !== null) return { file: { path, text }, candidates: [path] }
  }
  return { file: null, candidates: [] }
}

async function listDirs(pack: CalcModpack, dir: string): Promise<string[]> {
  if (!pack.list) return []
  let entries: string[]
  try {
    entries = await pack.list(dir)
  } catch {
    // saves/ がない Modpack（サーバー用など）もある
    return []
  }
  return entries.filter((e) => e.endsWith('/')).sort()
}
