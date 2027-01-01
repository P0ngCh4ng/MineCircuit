// Ad Astra の規則の一覧（docs/ad-astra.md。#468）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは src/main/java/com/github/alexnijjar/ad_astra/ から。

import type { Rule } from './rules'

/** ソースと照合し、固定のテストがあり、ゲームと合った（docs/ad-astra.md「ゲームと比べる」） */
const compared = (source: string): Rule => ({ doc: 'ad-astra.md', source, stages: ['A', 'B', 'D'] })

export const AD_ASTRA_RULES: Readonly<Record<string, Rule>> = {
  'AS-CONFIG': compared('config/AdAstraConfig.java'),
  'AS-COAL': compared('blocks/machines/entity/CoalGeneratorBlockEntity.java'),
  'AS-SOLAR': compared('blocks/machines/entity/SolarPanelBlockEntity.java'),
  'AS-SOLAR-SKY': compared('blocks/machines/entity/SolarPanelBlockEntity.java'),
  'AS-POWER': compared('blocks/machines/entity/AbstractMachineBlockEntity.java'),
  'AS-POWER-DIRECT': compared('blocks/machines/entity/AbstractMachineBlockEntity.java'),
  'AS-POWER-LIMIT': compared('blocks/machines/entity/AbstractMachineBlockEntity.java'),
  'AS-REDSTONE': compared('blocks/machines/AbstractMachineBlock.java'),
  'AS-ENERGIZER': compared('blocks/machines/entity/EnergizerBlockEntity.java'),
  'AS-PIPE-SCAN': compared('blocks/pipes/InteractablePipe.java'),
  'AS-PIPE-RATE': compared('blocks/pipes/InteractablePipe.java'),
  'AS-CABLE-RATE': compared('blocks/pipes/CableBlockEntity.java'),
  'AS-CABLE-SIDE': compared('blocks/pipes/CableBlockEntity.java'),
  'AS-PIPE-STATE': compared('blocks/pipes/FluidPipeBlockEntity.java'),
  'AS-PIPE-REOPEN': compared('blocks/pipes/AbstractPipeBlock.java'),
  'AS-COMPRESS': compared('blocks/machines/entity/CompressorBlockEntity.java'),
  'AS-COMPRESS-TICK': compared('blocks/machines/entity/ProcessingMachineBlockEntity.java'),
  'AS-COMPRESS-FULL': compared('blocks/machines/entity/ProcessingMachineBlockEntity.java'),
  'AS-CONVERT': compared('util/FluidUtils.java'),
  'AS-CONVERT-OUT': compared('blocks/machines/entity/FluidMachineBlockEntity.java'),
  'AS-PUMP': compared('blocks/machines/entity/WaterPumpBlockEntity.java'),
  'AS-PUMP-SOURCE': compared('blocks/machines/entity/WaterPumpBlockEntity.java'),
  'AS-PUMP-SEND': compared('blocks/machines/entity/WaterPumpBlockEntity.java'),
  'AS-CRYO': compared('blocks/machines/entity/CryoFreezerBlockEntity.java'),
  'AS-OXYGEN': compared('blocks/machines/entity/OxygenDistributorBlockEntity.java'),
  'AS-OXYGEN-USE': compared('blocks/machines/entity/OxygenDistributorBlockEntity.java'),
  'AS-OXYGEN-FILL': compared('util/algorithms/OxygenFillerAlgorithm.java'),
  'AS-OXYGEN-BLOCKS': compared('util/algorithms/OxygenFillerAlgorithm.java'),
  'AS-PORTS': compared('blocks/machines/entity/AbstractMachineBlockEntity.java'),
}
