// 設定を初期値から変えて、試験台を比べるときの create-server.toml（#376）。
// 規則は docs/create-stress.md の `ST-CONFIG-SEARCH`・`ST-CONFIG-FALLBACK`・`ST-CONFIG-TOML` と、docs/create-throughput.md の `TP-CONFIG`。

const FILE = 'create-server.toml'

/** world はワールドの設定ファイルに書く。pack は Modpack の設定ファイルに書く */
export type RigConfigPlace = 'world' | 'pack'

/** 一部の項目だけを書く。ゲームもアプリも、書いていない項目に初期値を使う */
const CHANGED = `[recipes]
	bulkPressing = true
	bulkCutting = true
	allowBrewingInMixer = false
	allowShapelessInMixer = false
	allowShapedSquareInPress = false
	allowStonecuttingOnSaw = false

[kinetics]
	windmillSailsPerRPM = 4

	[kinetics.stats]
		mediumSpeed = 20.0
		fastSpeed = 60.0

	[kinetics.stressValues.v2.impact]
		shaft = 0.5
		cogwheel = 0.25
		mechanical_press = 12.0
		mechanical_mixer = 3.0

	[kinetics.stressValues.v2.capacity]
		creative_motor = 8192.0
		water_wheel = 20.0
		copper_valve_handle = 6.0

[fluids]
	mechanicalPumpRange = 4
	pipesPlaceFluidSourceBlocks = false
`

/** 使われてはいけない方の設定ファイル */
const DECOY = `[kinetics.stressValues.v2.impact]
	shaft = 3.0
`

/** Modpack のフォルダからの相対パス → 中身。config/ は NeoForge、defaultconfigs/ は Fabric が使う */
export function rigConfigFiles(place: RigConfigPlace, world: string): Record<string, string> {
  const pack = place === 'pack' ? CHANGED : DECOY
  return {
    [`config/${FILE}`]: pack,
    [`defaultconfigs/${FILE}`]: pack,
    ...(place === 'world' ? { [`saves/${world}/serverconfig/${FILE}`]: CHANGED } : {}),
  }
}
