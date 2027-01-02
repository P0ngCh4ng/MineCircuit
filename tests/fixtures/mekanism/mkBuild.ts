// Mekanism の設計図をコードで組むヘルパー。生データの形は docs/mekanism.md「設定と生データ」。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DIRECTIONS, type Direction } from '../../../src/domain/direction'
import { nbt, type NbtTag } from '../../../src/domain/nbt'
import type { Vec3 } from '../../../src/domain/vec3'
import type { Substance } from '../../../src/io/modpack/recipes'
import { SIDES, UPGRADE_IDS, type Side, type UpgradeName } from '../../../src/calc/mekanism/mkBlocks'
import { blueprintFixture, type BlueprintFixture } from '../blueprintFixture'

/** 1.20.1 の DataVersion */
const DATA_VERSION = 3465

export type MkItem = readonly [id: string, count?: number]

export type MkTank = readonly [kind: Substance, index: number, id: string, amount: number]
/** 種類 → 生データの並び・名前・量の項目 */
export const TANK_KEYS: Readonly<Record<Substance, readonly [list: string, name: string, amount: string]>> = {
  fluid: ['FluidTanks', 'FluidName', 'Amount'],
  gas: ['GasTanks', 'gasName', 'amount'],
  infusion: ['InfusionTanks', 'infuseTypeName', 'amount'],
  pigment: ['PigmentTanks', 'pigmentName', 'amount'],
  slurry: ['SlurryTanks', 'slurryName', 'amount'],
}

export interface MkOptions {
  readonly facing?: Direction
  readonly energy?: number
  /** 枠の番号 → 物 */
  readonly items?: Readonly<Record<number, MkItem>>
  readonly upgrades?: Readonly<Partial<Record<UpgradeName, number>>>
  readonly gas?: readonly [id: string, amount: number]
  readonly infusion?: readonly [id: string, amount: number]
  readonly fluid?: readonly [id: string, amount: number]
  /** 番号の付いた入れ物の中身。gas・infusion・fluid の代わりに書く */
  readonly tanks?: readonly MkTank[]
  /** 面 → 電気の種類の番号（0 なし、1 受ける、4 出す、7 両方、8 枠） */
  readonly sides?: Readonly<Partial<Record<Side, number>>>
  /** 電気の自動の搬出 */
  readonly ejects?: boolean
  /** 液体と気体の面の設定。種類の番号（1 液体、2 気体、3 注入物、4 顔料、5 スラリー）→ 面 → 面の種類 */
  readonly config?: Readonly<Record<number, Readonly<Partial<Record<Side, number>>>>>
  /** 液体と気体の自動の搬出 */
  readonly pumps?: Readonly<Record<number, boolean>>
  /** 赤石の設定の番号（0 無視、1 あり、2 なし、3 瞬間） */
  readonly control?: number
  readonly props?: Readonly<Record<string, string>>
  readonly data?: Readonly<Record<string, NbtTag>>
}

/** ケーブルの面の設定。0 ふつう、1 送る、2 引き出す、3 つながない */
export type Connections = Readonly<Partial<Record<Direction, number>>>
export const [PUSH, PULL, NONE] = [1, 2, 3]

/** ゲームから取ったブロックの一覧（docs/verification.md「条件 1」） */
type Catalog = Readonly<Record<string, { readonly properties: Readonly<Record<string, readonly string[]>> }>>
export const mkCatalog = (name: 'mekanism' | 'mekanismgenerators'): Catalog =>
  (JSON.parse(readFileSync(join(process.cwd(), 'tests', 'verification', 'blocks', 'mods', `${name}-10.4.16.json`), 'utf8')) as { blocks: Catalog }).blocks
const BLOCKS: Catalog = { ...mkCatalog('mekanism'), ...mkCatalog('mekanismgenerators') }
/** プロパティの初期値。状態は、ゲームが保存するのと同じに全部書く */
const INITIAL: Readonly<Record<string, string>> = { facing: 'north', active: 'false', fluid_logged: 'empty', mode: 'input', open: 'false', waterlogged: 'false' }

const one = (key: string, tag: NbtTag): NbtTag => nbt.list('compound', [nbt.compound({ [key]: nbt.byte(0), stored: tag })])

export class MkBuild {
  readonly fx: BlueprintFixture = blueprintFixture({ dataVersion: DATA_VERSION })

  /** mekanism の機械・発電機・エネルギーキューブ。props は、ゲームが保存するものを全部書く */
  device(pos: Vec3, id: string, o: MkOptions = {}): this {
    const ns = `mekanismgenerators:${id}` in BLOCKS ? 'mekanismgenerators' : 'mekanism'
    const upgrades = Object.entries(o.upgrades ?? {}) as [UpgradeName, number][]
    this.fx.place(
      pos,
      `${ns}:${id}`,
      { ...Object.fromEntries(Object.keys(BLOCKS[`${ns}:${id}`]!.properties).map((p) => [p, p === 'facing' && o.facing ? o.facing : INITIAL[p]!])), ...o.props },
      nbt.compound({
        id: nbt.string(`${ns}:${id}`),
        controlType: nbt.int(o.control ?? 0),
        ...(o.energy ? { EnergyContainers: nbt.list('compound', [nbt.compound({ Container: nbt.byte(0), stored: nbt.string(String(o.energy)) })]) } : {}),
        ...(o.items
          ? { Items: nbt.list('compound', Object.entries(o.items).map(([slot, [item, count]]) => nbt.compound({ Slot: nbt.byte(Number(slot)), Item: nbt.compound({ id: nbt.string(item), Count: nbt.byte(count ?? 64) }) }))) }
          : {}),
        ...(upgrades.length > 0
          ? { componentUpgrade: nbt.compound({ upgrades: nbt.list('compound', upgrades.map(([name, n]) => nbt.compound({ type: nbt.int(UPGRADE_IDS[name]), amount: nbt.int(n) }))) }) }
          : {}),
        ...(o.gas ? { GasTanks: one('Tank', nbt.compound({ gasName: nbt.string(o.gas[0]), amount: nbt.long(BigInt(o.gas[1])) })) } : {}),
        ...(o.infusion ? { InfusionTanks: one('Tank', nbt.compound({ infuseTypeName: nbt.string(o.infusion[0]), amount: nbt.long(BigInt(o.infusion[1])) })) } : {}),
        ...(o.fluid ? { FluidTanks: one('Tank', nbt.compound({ FluidName: nbt.string(o.fluid[0]), Amount: nbt.int(o.fluid[1]) })) } : {}),
        ...Object.fromEntries((Object.keys(TANK_KEYS) as Substance[]).flatMap((kind) => {
          const [list, name, amount] = TANK_KEYS[kind]
          const tanks = (o.tanks ?? []).filter((t) => t[0] === kind)
          const tag = (n: number): NbtTag => (kind === 'fluid' ? nbt.int(n) : nbt.long(BigInt(n)))
          return tanks.length === 0 ? [] : [[list, nbt.list('compound', tanks.map(([, i, id, n]) => nbt.compound({ Tank: nbt.byte(i), stored: nbt.compound({ [name]: nbt.string(id), [amount]: tag(n) }) })))] as const]
        })),
        ...(o.sides || o.ejects !== undefined || o.config || o.pumps
          ? {
              componentConfig: nbt.compound({
                ...(o.sides ? { config0: nbt.compound(Object.fromEntries(SIDES.flatMap((s, i) => (o.sides![s] === undefined ? [] : [[`side${i}`, nbt.int(o.sides![s]!)]])))) } : {}),
                ...Object.fromEntries(Object.entries(o.config ?? {}).map(([n, sides]) => [`config${n}`, nbt.compound(Object.fromEntries(SIDES.flatMap((s, i) => (sides[s] === undefined ? [] : [[`side${i}`, nbt.int(sides[s]!)]]))))])),
                ...Object.fromEntries(Object.entries(o.pumps ?? {}).map(([n, on]) => [`eject${n}`, nbt.byte(on ? 1 : 0)])),
                ...(o.ejects === undefined ? {} : { eject0: nbt.byte(o.ejects ? 1 : 0) }),
              }),
            }
          : {}),
        ...o.data,
      }),
    )
    return this
  }

  cable(pos: Vec3, tier = 'basic', sides: Connections = {}, redstone = false): this {
    this.fx.place(
      pos,
      `mekanism:${tier}_universal_cable`,
      { fluid_logged: 'empty' },
      nbt.compound({ id: nbt.string(`mekanism:${tier}_universal_cable`), redstone: nbt.byte(redstone ? 1 : 0), ...Object.fromEntries(DIRECTIONS.map((d, i) => [`connection${i}`, nbt.int(sides[d] ?? 0)])) }),
    )
    return this
  }

  /** 液体のパイプか気体の管。inside は中に残っているもの */
  pipe(pos: Vec3, id: string, sides: Connections = {}, redstone = false, inside: Readonly<Record<string, NbtTag>> = {}): this {
    this.fx.place(
      pos,
      `mekanism:${id}`,
      { fluid_logged: 'empty' },
      nbt.compound({ id: nbt.string(`mekanism:${id}`), redstone: nbt.byte(redstone ? 1 : 0), ...Object.fromEntries(DIRECTIONS.map((d, i) => [`connection${i}`, nbt.int(sides[d] ?? 0)])), ...inside }),
    )
    return this
  }

  /** from から axis の向きに count 本のケーブル */
  line(from: Vec3, axis: 0 | 1 | 2, count: number, tier = 'basic'): this {
    for (let i = 0; i < count; i++) this.cable(from.map((v, a) => (a === axis ? v + i : v)) as unknown as Vec3, tier)
    return this
  }

  block(pos: Vec3, id: string, props: Record<string, string> = {}): this {
    this.fx.place(pos, id, props)
    return this
  }
}
