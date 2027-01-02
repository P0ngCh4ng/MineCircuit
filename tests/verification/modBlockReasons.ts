// 生データや口はあるが、1 個だけ置いても計算に出ないブロックと、その理由（tests/verification/modBlocks.test.ts）。
// 名前は namespace を除いたもの。
const SIGN = '看板。物も液体も電気も動かさない'
const LOOK = '見た目だけのブロック。物も液体も電気も動かさない'
const STORE = '物の入れ物。Create の物の通り道で、ふつうの入れ物として扱う'
const TANK = '液体の入れ物。Create の液体の計算で、口のあるブロックとして扱う'
const PART = '組み立てる機械の一部。機械の計算で数える'
const WIRE = 'つながった機械があるときに計算する'

export const PLAIN: Readonly<Record<string, readonly (readonly [RegExp, string])[]>> = {
  ae2: [
    [/^cable_bus$/, '付けた部品を計算する。部品のないときは働かない'],
    [/^cell_workbench$/, 'セルの設定をする作業台。設計図の中で動かない'],
    [/^sky_compass$/, LOOK],
    [/sky_stone_chest$/, STORE],
    [/^sky_stone_tank$/, TANK],
  ],
  techreborn: [
    [/_machine_casing$/, PART],
    [/^lsu_storage$/, 'lapotronic_su の一部。つながった数を数える'],
    [/_cable$/, WIRE],
    [/_storage_unit$|^storage_buffer$/, '物の入れ物。電気を使わない。Create の通り道では、物が止まる所として知らせる'],
    [/_tank_unit$/, TANK],
  ],
  ad_astra: [
    [/_flag$|_globe$/, LOOK],
    [/_sign$/, SIGN],
    [/_chest$/, STORE],
    [/_sliding_door$|^airlock$|^reinforced_door$/, '酸素の広がりの計算で、保存された開閉を使う'],
  ],
  astraladditions: [
    [/_hopper$/, 'Create の物の通り道で、ホッパーとして計算する'],
    [/^jar$/, STORE],
  ],
  astralgenerators: [
    [/_(hatch|bus)$/, PART],
    [/_resolith_relay$/, WIRE],
  ],
  cookingforblockheads: [[/^corner$|^cutting_board$/, '台所のつながりの一部。調理台があるときに計算する']],
  extractinator: [[/^extractinator$/, 'Modpack のレシピがあるときに計算する']],
  farmersdelight: [[/_sign$/, SIGN]],
  tconstruct: [
    [/_head$/, LOOK],
    [/_sign$/, SIGN],
    [/_lantern$/, TANK],
    [/_(fuel|ingot)_(tank|gauge)$/, '溶鉱炉・溶解機・合金機の一部。1 個だけなら、液体の入れ物として扱う'],
    [/_(table|basin)$/, '鋳造台。上に蛇口があるか、物が載っているときに計算する'],
    [/_channel$/, '水路。蛇口からの流れを計算するときにたどる'],
    [/^seared_heater$/, '溶解機の熱源。溶解機があるときに計算する'],
    [/^(cast|part|tinkers)_chest$/, '決まった物だけが入る入れ物。Create の通り道では、物が止まる所として知らせる'],
    [/^(polished_|chiseled_)?(seared|scorched)_(stone|cobble|paver|road|glass|ladder|bricks|(cracked|fancy|triangle)_bricks)$/, PART],
  ],
  mekanism: [
    [/_bin$/, 'つながった輸送管か、下の入れ物があるときに計算する'],
    [/_universal_cable$/, WIRE],
    [/_induction_(cell|provider)$|^(structural_glass|pressure_disperser|superheating_element|supercharged_coil)$/, '組み立てる形の一部。組み上がった形の中で計算する'],
    [/^bounding_block$/, '大きい機械の一部。元のブロックを計算する'],
    [/^(cardboard_box|security_desk)$/, '人が使うブロック。設計図の中で動かない'],
    [/^personal_(barrel|chest)$/, STORE],
  ],
  powah: [
    [/^energy_cable_/, WIRE],
    [/^reactor_/, '原子炉の一部。組み上がった形の、本体のブロックで計算する'],
  ],
  gtceu: [
    [/_sign$/, SIGN],
    [/_(crate)$/, STORE],
    [/_drum$/, TANK],
  ],
  mekanismgenerators: [
    [/^(turbine_rotor|rotational_complex|electromagnetic_coil|saturating_condenser|fission_fuel_assembly|control_rod_assembly|laser_focus_matrix|reactor_glass)$/, '組み立てる形の一部。組み上がった形の中で計算する'],
  ],
  vinery: [
    [/_sign$/, SIGN],
  ],
  yttr: [
    [/^void_cauldron$/, 'Create の物の通り道で、入った物が消えるとして計算する'],
    [/^(bloque|cleaved_block|squeezed_leaves)$/, LOOK],
  ],
}
