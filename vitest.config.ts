import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// テストは src の中（対象のファイルの隣）と tests/ の両方に置ける
// 画面の部品のテストのため、環境は happy-dom にする
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
      environment: 'happy-dom',
      // 計算の分岐の網羅率（docs/create-verification.md「4. コードの分岐」）。npm run coverage で測る
      coverage: {
        provider: 'v8',
        // Crafts & Additions の電力（docs/createaddition-power.md）と、Create から移した TOML の読み方も同じ扱い（#276）
        // 水車が使う液体の広がり（src/calc/fluidFlow.ts、#279）も同じ扱い
        include: [
          'src/calc/create/**/*.ts',
          'src/calc/createaddition/**/*.ts',
          // ほかのアドオン（docs/create-addons.md、#362）も同じ扱い
          'src/calc/{copycats,createendertransmission,estrogen,createbigcannons,custommachinery}/**/*.ts',
          // AE2 のネットワーク（docs/ae2.md）
          'src/calc/ae2/**/*.ts',
          // TechReborn の電力と機械（docs/techreborn.md）
          'src/calc/techreborn/**/*.ts',
          // Astral Generators の機械（docs/astral-generators.md）
          'src/calc/astralgenerators/**/*.ts',
          // Hephaestus の溶鉱炉と鋳造（docs/hephaestus.md）
          'src/calc/hephaestus/**/*.ts',
          // Extractinator（docs/extractinator.md）
          'src/calc/extractinator/**/*.ts',
          // Extended Drawers（docs/extended-drawers.md）
          'src/calc/extendeddrawers/**/*.ts',
          'src/calc/containers/**/*.ts',
          'src/calc/cobblegen/**/*.ts',
          'src/calc/farmersdelight/**/*.ts',
          'src/calc/astraladditions/**/*.ts',
          'src/calc/yttr/**/*.ts',
          // Ad Astra（docs/ad-astra.md、#468）も同じ扱い
          'src/calc/adastra/**/*.ts',
          'src/calc/cookingforblockheads/**/*.ts',
          'src/calc/vinery/**/*.ts',
          'src/calc/mekanism/**/*.ts',
          'src/calc/powah/**/*.ts',
          'src/calc/industrialforegoing/**/*.ts',
          'src/calc/gregtech/**/*.ts',
          'src/calc/modContact.ts',
          'src/calc/uncalculated.ts',
          'src/calc/energyFlow.ts',
          'src/calc/serverConfig.ts',
          'src/calc/tomlSubset.ts', 
          'src/calc/fluidFlow.ts',
        ],
        exclude: ['src/calc/**/*.test.ts'],
        reporter: ['text-summary', 'json-summary', 'html'],
        // 下限は 100%。通せない分岐は、その場所に理由付きの印を付ける（docs/create-verification.md「4. コードの分岐」）
        thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  }),
)
