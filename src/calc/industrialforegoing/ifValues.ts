// Industrial Foregoing の設定（config/industrialforegoing/machine-*.toml）と、内蔵の初期値（docs/industrial-foregoing.md「設定」。IF-CONFIG）。

import type { CalcModpack } from '../calcPlugin'
import type { Provenance } from '../provenance'
import { parseTomlSubset, type TomlValue } from '../tomlSubset'
import { IF_SECTIONS, type IfMachine, type IfSection } from './ifBlocks'

export const IF_CONFIGS = Object.fromEntries(Object.entries(IF_SECTIONS).map(([k, [file]]) => [k, `config/industrialforegoing/${file}.toml`])) as Readonly<Record<IfSection, string>>

/** 設定の表のあるブロック */
type Configured = Pick<IfMachine, 'section' | 'table' | 'config'>

export interface IfValues {
  get(block: Configured, key: string): number
  readonly source: Provenance
  readonly notes: readonly string[]
}

export async function loadIfValues(pack: CalcModpack | null): Promise<IfValues> {
  const files = new Map<IfSection, ReadonlyMap<string, TomlValue>>()
  const missing: string[] = []
  for (const [section, path] of Object.entries(IF_CONFIGS) as [IfSection, string][]) {
    const text = pack ? await pack.config(path) : null
    if (text === null) missing.push(path)
    else files.set(section, parseTomlSubset(text))
  }
  const what = pack ? `${missing.join('・')} がない` : 'Modpack がない'
  return {
    get({ section, table, config }, key) {
      const v = files.get(section)?.get(`${IF_SECTIONS[section][1]}.${table}Config.${key}`)
      return typeof v === 'number' ? v : config[key]!
    },
    source: missing.length === 0 ? 'modpack' : 'builtin',
    notes: missing.length === 0 ? [] : [`${what}ので、Industrial Foregoing の内蔵の初期値を使った`],
  }
}
