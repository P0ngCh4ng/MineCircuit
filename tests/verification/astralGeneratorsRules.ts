// Astral Generators の規則の一覧（docs/astral-generators.md。#446）。rules.ts と同じ形で、rules.test.ts が一緒に調べる。
// 出典のパスは、Astral Generators 2.0.0-alpha5 の src/main/kotlin/dev/tobynguyen27/astralgenerators/ から。

import type { Rule, Stage } from './rules'

const DOC = 'astral-generators.md'

/** 実物の Create Astral の写しのサーバーで、ゲームと合った（docs/astral-generators.md「ゲームと比べる」） */
const ABD: readonly Stage[] = ['A', 'B', 'D']
const ag = (source: string, stages = ABD): Rule => ({ doc: DOC, source, stages })

export const ASTRAL_GENERATORS_RULES: Readonly<Record<string, Rule>> = {
  'AG-CONFIG': ag('data/config/AGConfig.kt・AstralGenerators.kt'),
  'AG-SWITCH': ag('contents/machines/ の各 Logical.kt（isEnabled）'),
  'AG-SHAPE': ag('contents/machines/boiler_controller/BoilerMultiblock.kt・steam_turbine_controller/SteamTurbineMultiblock.kt・core/multiblock/ShapeMatcher.kt'),
  'AG-PORT': ag('core/multiblock/ShapeMatcher.kt（matches）・各 Logical.kt（serverTick）'),
  'AG-PORT-SHARED': ag('contents/ports/PortBlockEntity.kt（isMatched）'),
  'AG-PORT-SIZE': ag('contents/ports/hatches/ の各 BlockEntity.kt（CAPACITY）'),
  'AG-PORT-EXPORT': ag('contents/ports/hatches/energy/EnergyHatchBlockEntityLogical.kt・fluid/FluidHatchBlockEntityLogical.kt（serverTick）'),
  'AG-BOILER': ag('contents/machines/boiler_controller/BoilerControllerLogical.kt'),
  'AG-TURBINE': ag('contents/machines/steam_turbine_controller/SteamTurbineLogic.kt・SteamTurbineControllerLogical.kt'),
  'AG-ASSEMBLER-READ': ag('contents/machines/assembler/AssemblerRecipe.kt（fromJson）'),
  'AG-ASSEMBLER-PICK': ag('contents/machines/assembler/AssemblerRecipe.kt（matches）・AssemblerLogical.kt（startNewCrafting）'),
  'AG-ASSEMBLER-TIME': ag('contents/machines/assembler/AssemblerLogical.kt（serverTick・continueCrafting）'),
  'AG-RESOLITH-NET': ag('contents/resolith/ResolithBlockEntityLogic.kt（findTargets）'),
  'AG-RESOLITH-ORIGIN': { doc: DOC, source: 'このアプリの決めごと（両方の端に書いてあるつながりから、保存した場所を逆に求める）', stages: ['B'] },
  'AG-RESOLITH-PLACE': ag('contents/resolith/ResolithBlockEntity.kt（load）'),
}
