import { describe, expect, it } from 'vitest'
import { blueprintFixture, type BlueprintFixture } from '../../../tests/fixtures/blueprintFixture'
import { nbt, type RawNbt } from '../../domain/nbt'
import type { Vec3 } from '../../domain/vec3'
import { formVaultGroups, VAULT, vaultLayout } from './itemVault'

// つながった金庫の組（docs/create-throughput.md の TP-VAULT-SAVED・TP-VAULT-FORM）

const props = (axis: string) => ({ axis, large: 'false' })

/** 組ごとの位置（文字列）の一覧。並びをそろえる */
function groupsOf(fx: BlueprintFixture, pos: Vec3): string[][] {
  const layout = vaultLayout(fx.toBlueprint(), pos)
  const seen = new Set<readonly Vec3[]>()
  for (const g of layout.groups.values()) seen.add(g)
  return [...seen].map((g) => g.map((p) => p.join(',')).sort()).sort()
}

const assumptionOf = (fx: BlueprintFixture, pos: Vec3) => vaultLayout(fx.toBlueprint(), pos).assumption

const pos3 = (p: Vec3) => nbt.compound({ X: nbt.int(p[0]), Y: nbt.int(p[1]), Z: nbt.int(p[2]) })

/** controller の生データ */
const controllerNbt = (last: Vec3, size: number, length: number): RawNbt =>
  nbt.compound({ LastKnownPos: pos3(last), Size: nbt.int(size), Length: nbt.int(length) })

/** controller でない金庫の生データ（6.0 の int 配列の位置） */
const memberNbt = (last: Vec3, controller: Vec3): RawNbt =>
  nbt.compound({ LastKnownPos: nbt.intArray(last), Controller: nbt.intArray(controller) })

describe('TP-VAULT-FORM', () => {
  it('[TP-VAULT-FORM] 生データのない金庫は、幅×幅の断面を長さの向きに並べた組にまとめる', () => {
    // 2×1（x）
    const pair = blueprintFixture().fill([0, 0, 0], [1, 0, 0], VAULT, props('x'))
    expect(groupsOf(pair, [1, 0, 0])).toEqual([['0,0,0', '1,0,0']])
    expect(assumptionOf(pair, [0, 0, 0])).toBeNull()
    // 断面 2×2（x・y）、長さ 3（z）
    const box = blueprintFixture().fill([0, 0, 0], [1, 1, 2], VAULT, props('z'))
    expect(groupsOf(box, [0, 0, 0])).toHaveLength(1)
    expect(groupsOf(box, [0, 0, 0])[0]).toHaveLength(12)
    // 断面 3×3（y・z）、長さ 1（x）
    const wide = blueprintFixture().fill([0, 0, 0], [0, 2, 2], VAULT, props('x'))
    expect(groupsOf(wide, [0, 2, 2])[0]).toHaveLength(9)
  })

  it('[TP-VAULT-FORM] 長さは幅の 3 倍まで。はみ出した金庫は別の組になり、仮定に載せる', () => {
    const line = blueprintFixture().fill([0, 0, 0], [3, 0, 0], VAULT, props('x'))
    expect(groupsOf(line, [0, 0, 0])).toEqual([['0,0,0', '1,0,0', '2,0,0'], ['3,0,0']])
    expect(assumptionOf(line, [3, 0, 0])).toBe(
      'つながった金庫 4 個を、ゲームの組み方をなぞって 2 組に分けた（幅 3 まで、長さは幅の 3 倍まで）。ゲームでは、金庫が動き出す順で組み方が変わることがある（計算では y・z・x の小さい順とした）',
    )
    // 幅 1 の 7 個：3・3・1
    const seven = blueprintFixture().fill([0, 0, 0], [0, 0, 6], VAULT, props('z'))
    expect(groupsOf(seven, [0, 0, 0]).map((g) => g.length).sort()).toEqual([1, 3, 3])
  })

  it('[TP-VAULT-FORM] 幅は 3 まで。4×4 の断面は 3×3 と残りに分かれる', () => {
    const big = blueprintFixture().fill([0, 0, 0], [0, 3, 3], VAULT, props('x'))
    const sizes = groupsOf(big, [0, 0, 0]).map((g) => g.length)
    expect(Math.max(...sizes)).toBe(9)
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(16)
  })

  it('[TP-VAULT-FORM] 向きの違う金庫は同じ組にならない（探す道は通る）', () => {
    const fx = blueprintFixture()
      .place([0, 0, 0], VAULT, props('x'))
      .place([1, 0, 0], VAULT, props('z'))
      .place([2, 0, 0], VAULT, props('x'))
    expect(groupsOf(fx, [2, 0, 0])).toEqual([['0,0,0'], ['1,0,0'], ['2,0,0']])
    // L 字：横の 2 個と、角から z に伸びる 2 個（どれも axis=x）
    const ell = blueprintFixture().fill([0, 0, 0], [1, 0, 0], VAULT, props('x')).fill([0, 0, 1], [0, 0, 2], VAULT, props('x'))
    expect(groupsOf(ell, [0, 0, 0]).map((g) => g.length).sort()).toEqual([1, 1, 2])
  })

  it('[TP-VAULT-FORM] 高い所から探しても、y は 3 段下までしか探さない', () => {
    // 幅 1 の縦の列（axis=x）は y に伸びられないので、どれも1つずつ
    const column = blueprintFixture().fill([0, 0, 0], [0, 4, 0], VAULT, props('x'))
    expect(groupsOf(column, [0, 4, 0])).toHaveLength(5)
    // 断面 3×5（y・z）。下の 3×3 を先に組み、上の 2 段は 2×2 と 1 個ずつ
    const tall = blueprintFixture().fill([0, 0, 0], [0, 4, 2], VAULT, props('x'))
    expect(groupsOf(tall, [0, 4, 2]).map((g) => g.length).sort((a, b) => a - b)).toEqual([1, 1, 4, 9])
  })
})

describe('TP-VAULT-FORM（動き出す順）', () => {
  /** 金庫の位置の一覧（fill の順） */
  const vaults = (fx: BlueprintFixture): Vec3[] => fx.sortedBlocks().map((b) => b.pos)
  const groupsIn = (fx: BlueprintFixture, order: readonly Vec3[]) => {
    const groups = formVaultGroups(fx.toBlueprint(), vaults(fx), order)
    return [...new Set(groups.values())].map((g) => g.map((p) => p.join(',')).sort()).sort()
  }
  const ascending = (fx: BlueprintFixture) => [...vaults(fx)].sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0])
  const descending = (fx: BlueprintFixture) => ascending(fx).reverse()

  it('[TP-VAULT-FORM] 一番大きい角から動くと、負の向きへ探して、数の多い角から組む（同じ数の順も決まっている）', () => {
    // 幅 1 の 7 個（x）。x=6 から探すと、数 3 の角が並び、待ち行列は x=4、x=0 の順に取り出す
    const line = blueprintFixture().fill([0, 0, 0], [6, 0, 0], VAULT, props('x'))
    expect(groupsIn(line, descending(line))).toEqual([['0,0,0', '1,0,0', '2,0,0'], ['3,0,0'], ['4,0,0', '5,0,0', '6,0,0']])
    // 小さい順なら 3・3・1
    expect(groupsIn(line, ascending(line))).toEqual([['0,0,0', '1,0,0', '2,0,0'], ['3,0,0', '4,0,0', '5,0,0'], ['6,0,0']])
    // 2×2×2 は、どこから動いても1組
    const cube = blueprintFixture().fill([0, 0, 0], [1, 1, 1], VAULT, props('x'))
    expect(groupsIn(cube, descending(cube))).toEqual([vaults(cube).map((p) => p.join(',')).sort()])
  })

  it('[TP-VAULT-FORM] 先に組んだ細い組は、あとから広い組に取り込まれ、残りは組み直す', () => {
    // axis=z。x=1 の列（z 0〜2）が先に幅 1 で組み、そのあと (0,0,1) から幅 2 の組（z 1〜2）がその一部を取り込む
    const fx = blueprintFixture()
      .fill([1, 0, 0], [1, 0, 2], VAULT, props('z'))
      .fill([0, 0, 1], [0, 1, 2], VAULT, props('z'))
      .fill([1, 1, 1], [1, 1, 2], VAULT, props('z'))
    const groups = groupsIn(fx, ascending(fx))
    expect(groups.map((g) => g.length).sort()).toEqual([1, 8])
    expect(groups).toContainEqual(['1,0,0'])
  })

  it('[TP-VAULT-FORM] 組の範囲に、角より小さい側か外にはみ出す controller の組があれば、そこで止める', () => {
    // axis=x。x=1〜2 の断面 2×2（y 0〜1・z 0〜1）が先に組み、(0,0,1) からの幅 2 は x=1 で z=0 の controller に当たって止まる
    const lower = blueprintFixture().fill([1, 0, 0], [2, 1, 1], VAULT, props('x')).fill([0, 0, 1], [0, 1, 2], VAULT, props('x'))
    expect(groupsIn(lower, ascending(lower)).map((g) => g.length).sort()).toEqual([4, 8])
    // 大きい順に動くと、x=1〜2・z 1〜2 の組が先に組み、(0,0,0) からの幅 2 は x=1 で幅の外にはみ出す controller に当たって止まる
    const upper = blueprintFixture()
      .fill([1, 0, 1], [2, 1, 2], VAULT, props('x'))
      .fill([0, 0, 0], [0, 1, 1], VAULT, props('x'))
      .place([1, 0, 0], VAULT, props('x'))
    const groups = groupsIn(upper, descending(upper))
    expect(groups).toContainEqual(['0,0,0', '0,0,1', '0,1,0', '0,1,1'])
    expect(groups.map((g) => g.length).sort()).toEqual([1, 4, 8])
  })
})

describe('TP-VAULT-SAVED', () => {
  const last = (p: Vec3): Vec3 => [p[0] + 100, p[1] + 64, p[2] - 50]

  it('[TP-VAULT-SAVED] 保存された組が組み直した組と同じなら、仮定に載せない。Controller と LastKnownPos の差で controller を探す', () => {
    // 3 個を 1 組（controller は x=0）
    const fx = blueprintFixture()
      .place([0, 0, 0], VAULT, props('x'), controllerNbt(last([0, 0, 0]), 1, 3))
      .place([1, 0, 0], VAULT, props('x'), memberNbt(last([1, 0, 0]), last([0, 0, 0])))
      .place([2, 0, 0], VAULT, props('x'), memberNbt(last([2, 0, 0]), last([0, 0, 0])))
    expect(groupsOf(fx, [2, 0, 0])).toEqual([['0,0,0', '1,0,0', '2,0,0']])
    expect(assumptionOf(fx, [2, 0, 0])).toBeNull()
  })

  it('[TP-VAULT-SAVED] 保存された組と違っても、組み直した組を使い、仮定に載せる', () => {
    // 2 個がそれぞれ 1 組（Controller が自分と同じ位置の金庫も controller）
    const fx = blueprintFixture()
      .place([0, 0, 1], VAULT, props('z'), controllerNbt(last([0, 0, 1]), 1, 1))
      .place([0, 0, 2], VAULT, props('z'), nbt.compound({ ...Object.fromEntries(controllerNbt(last([0, 0, 2]), 1, 1).value), Controller: pos3(last([0, 0, 2])) }))
    expect(groupsOf(fx, [0, 0, 1])).toEqual([['0,0,1', '0,0,2']])
    expect(assumptionOf(fx, [0, 0, 1])).toBe('金庫は、設計図に保存された組（2 組）でなく、ゲームが置いたあとに組み直す組（1 組）とした。保存した元の所では、物の行き先が違うことがある')
  })

  it('[TP-VAULT-SAVED] 生データが足りないか合わなければ、ゲームの組み方で組む', () => {
    const ctrl = controllerNbt(last([0, 0, 0]), 1, 2)
    const fx = (member: RawNbt | null, first: RawNbt | null = ctrl, axis = 'x') => {
      const f = blueprintFixture()
      if (first) f.place([0, 0, 0], VAULT, props('x'), first)
      else f.place([0, 0, 0], VAULT, props('x'))
      if (member) f.place([1, 0, 0], VAULT, props(axis), member)
      else f.place([1, 0, 0], VAULT, props(axis))
      return f
    }
    const formed = [['0,0,0', '1,0,0']]
    // 生データがない
    expect(groupsOf(fx(null), [0, 0, 0])).toEqual(formed)
    // Size・Length がない
    expect(groupsOf(fx(memberNbt(last([1, 0, 0]), last([0, 0, 0])), nbt.compound({ Length: nbt.int(2) })), [0, 0, 0])).toEqual(formed)
    expect(groupsOf(fx(memberNbt(last([1, 0, 0]), last([0, 0, 0])), nbt.compound({ Size: nbt.int(1) })), [0, 0, 0])).toEqual(formed)
    // LastKnownPos がない
    expect(groupsOf(fx(nbt.compound({ Controller: pos3(last([0, 0, 0])) })), [0, 0, 0])).toEqual(formed)
    // controller の位置に controller がない
    expect(groupsOf(fx(memberNbt(last([1, 0, 0]), last([5, 0, 0]))), [0, 0, 0])).toEqual(formed)
    // 組の範囲の外（長さ 1）
    expect(groupsOf(fx(memberNbt(last([1, 0, 0]), last([0, 0, 0])), controllerNbt(last([0, 0, 0]), 1, 1)), [0, 0, 0])).toEqual(formed)
    // 断面の外（幅 1 の controller の上）。ゲームの組み方では、y に並んだ axis=x の金庫は別の組
    const above = blueprintFixture()
      .place([0, 0, 0], VAULT, props('x'), controllerNbt(last([0, 0, 0]), 1, 1))
      .place([0, 1, 0], VAULT, props('x'), memberNbt(last([0, 1, 0]), last([0, 0, 0])))
    expect(groupsOf(above, [0, 0, 0])).toEqual([['0,0,0'], ['0,1,0']])
    // controller より小さい側
    const below = blueprintFixture()
      .place([0, 0, 0], VAULT, props('x'), memberNbt(last([0, 0, 0]), last([1, 0, 0])))
      .place([1, 0, 0], VAULT, props('x'), controllerNbt(last([1, 0, 0]), 1, 2))
    expect(groupsOf(below, [0, 0, 0])).toEqual(formed)
  })

  it('[TP-VAULT-SAVED] axis=z の組の範囲は、z に長さ、x と y に幅', () => {
    const fx = blueprintFixture()
      .place([0, 0, 0], VAULT, props('z'), controllerNbt(last([0, 0, 0]), 2, 1))
      .place([1, 0, 0], VAULT, props('z'), memberNbt(last([1, 0, 0]), last([0, 0, 0])))
      .place([0, 1, 0], VAULT, props('z'), memberNbt(last([0, 1, 0]), last([0, 0, 0])))
      .place([1, 1, 0], VAULT, props('z'), memberNbt(last([1, 1, 0]), last([0, 0, 0])))
    expect(groupsOf(fx, [1, 1, 0])[0]).toHaveLength(4)
    // 向きの違う controller は使わない
    const mixed = blueprintFixture()
      .place([0, 0, 0], VAULT, props('x'), controllerNbt(last([0, 0, 0]), 1, 2))
      .place([1, 0, 0], VAULT, props('z'), memberNbt(last([1, 0, 0]), last([0, 0, 0])))
    expect(groupsOf(mixed, [0, 0, 0])).toEqual([['0,0,0'], ['1,0,0']])
  })
})
