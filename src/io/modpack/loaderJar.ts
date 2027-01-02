// NeoForge・Forge の jar を探す（docs/design.md「Mod ローダーの jar」）。
// 共通のタグ（`c:ingots/iron`・`forge:ingots/iron`）の本体の物は、ローダーの jar の data/ に書いてある。
// この jar は mods/ になく、ランチャーのゲームのフォルダの libraries/ にある（置き場所はどのランチャーも同じ）。
// Fabric の共通のタグは Fabric API の jar（mods/）にあるので、探さない。

import type { FileSource } from '../fileSource'
import type { ModInfo, ModLoader } from './modMetadata'
import { fileExists, instanceLoaderName, listOrEmpty } from './vanillaAssets'

/** 版の名前を、数の並びとして比べる（`21.1.9` < `21.1.172`） */
function compareVersions(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true })
}

/** NeoForge の版の頭（Minecraft 1.21.1 → `21.1.`、1.21 → `21.0.`） */
function neoForgePrefix(minecraft: string): string {
  const [, minor, patch = '0'] = minecraft.split('.')
  return `${minor}.${patch}.`
}

/** ローダーの jar の置き場所（libraries/ の下。先にあるものを使う）と、その版のフォルダの頭 */
function layout(loader: ModLoader, minecraft: string): { dirs: readonly string[]; name: string; prefix: string } | null {
  if (loader === 'neoforge') return { dirs: ['libraries/net/neoforged/neoforge'], name: 'neoforge', prefix: neoForgePrefix(minecraft) }
  // Minecraft 1.20.1 の NeoForge は、Forge の Mod（mods.toml）を読み、jar の名前も forge のまま（#494）
  if (loader === 'forge') return { dirs: ['libraries/net/minecraftforge/forge', 'libraries/net/neoforged/forge'], name: 'forge', prefix: `${minecraft}-` }
  return null
}

/**
 * Modpack のローダー。Mod の数が多いほう（NeoForge か Forge）で決める。同じ数なら NeoForge。どちらもなければ null。
 * 1 つの jar に、ほかのローダー用の情報も入れてある Mod がある（Crafts & Additions。Forge 1.20.1 の Modpack にも、NeoForge の Mod が混ざって見える）。
 * Fabric の Mod のほうが多ければ null
 */
export function packLoader(mods: readonly Pick<ModInfo, 'loader'>[]): ModLoader | null {
  const count = (loader: ModLoader): number => mods.filter((m) => m.loader === loader).length
  const [fabric, neoforge, forge] = [count('fabric'), count('neoforge'), count('forge')]
  if (neoforge + forge === 0 || fabric > neoforge + forge) return null
  return neoforge >= forge ? 'neoforge' : 'forge'
}

/**
 * フォルダ folder から、Minecraft の版 minecraft のローダーの jar を探す。なければ null。
 * 版は、Modpack のランチャーの情報（pack の minecraftinstance.json）にあればその版、なければ、ある中でいちばん新しい版
 */
export async function findLoaderJar(folder: FileSource, pack: FileSource, loader: ModLoader, minecraft: string): Promise<string | null> {
  const at = layout(loader, minecraft)
  if (!at) return null
  const path = (dir: string, version: string) => `${dir}/${version}/${at.name}-${version}-universal.jar`
  const named = await instanceLoaderName(pack)
  if (named?.startsWith(`${at.name}-`)) {
    const version = named.slice(at.name.length + 1)
    for (const dir of at.dirs) {
      const exact = path(dir, loader === 'forge' ? `${at.prefix}${version}` : version)
      if (await fileExists(folder, exact)) return exact
    }
  }
  for (const dir of at.dirs) {
    const versions = (await listOrEmpty(folder, dir))
      .filter((n) => n.endsWith('/') && n.startsWith(at.prefix))
      .map((n) => n.slice(0, -1))
      .sort(compareVersions)
      .reverse()
    for (const version of versions) if (await fileExists(folder, path(dir, version))) return path(dir, version)
  }
  return null
}
