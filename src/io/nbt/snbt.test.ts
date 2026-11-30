import { describe, expect, it } from 'vitest'
import { nbt } from '../../domain/nbt'
import { formatSnbt, parseSnbtCompound } from './snbt'

describe('SNBT（#328）', () => {
  it('数の接尾辞と範囲で型を決める（TagParser と同じ）', () => {
    const t = parseSnbtCompound('{a:1b,b:2s,c:3,d:4L,e:1.5f,f:2.5,g:3d,h:1.,i:true,j:FALSE,k:200b,l:abc,m:99999999999,n:1e5,o:-7}')!
    expect(t).toEqual(
      nbt.compound({
        a: nbt.byte(1),
        b: nbt.short(2),
        c: nbt.int(3),
        d: nbt.long(4n),
        e: nbt.float(1.5),
        f: nbt.double(2.5),
        g: nbt.double(3),
        h: nbt.double(1),
        i: nbt.byte(1),
        j: nbt.byte(0),
        k: nbt.string('200b'),
        l: nbt.string('abc'),
        m: nbt.string('99999999999'),
        n: nbt.string('1e5'),
        o: nbt.int(-7),
      }),
    )
    // 範囲を超える short・long も文字列
    expect(parseSnbtCompound('{a:40000s,b:9223372036854775808L}')).toEqual(nbt.compound({ a: nbt.string('40000s'), b: nbt.string('9223372036854775808L') }))
  })

  it('文字列・入れ子・リスト・型付きの配列。JSON の文字もそのまま読める', () => {
    const t = parseSnbtCompound(` { "display" : { Name : '"x"', Lore: ["a\\"b", 'c\\'d'] }, e: [], l: [{a:1},{}], ba:[B;1b,2b], ia:[I;1,2], la:[L;3L], eb:[B;] } `)!
    expect(t).toEqual(
      nbt.compound({
        display: nbt.compound({ Name: nbt.string('"x"'), Lore: nbt.list('string', [nbt.string('a"b'), nbt.string("c'd")]) }),
        e: nbt.list('end'),
        l: nbt.list('compound', [nbt.compound({ a: nbt.int(1) }), nbt.compound()]),
        ba: nbt.byteArray([1, 2]),
        ia: nbt.intArray([1, 2]),
        la: nbt.longArray([3n]),
        eb: nbt.byteArray([]),
      }),
    )
    expect(parseSnbtCompound(JSON.stringify({ Damage: 3, Enchantments: [{ id: 'minecraft:sharpness', lvl: 2 }] }))).toEqual(
      nbt.compound({ Damage: nbt.int(3), Enchantments: nbt.list('compound', [nbt.compound({ id: nbt.string('minecraft:sharpness'), lvl: nbt.int(2) })]) }),
    )
  })

  it('読めなければ null', () => {
    for (const bad of ['', '[1]', 'abc', '{a:1', '{a 1}', '{:1}', '{a:1}x', '{a:[1,"b"]}', '{a:[B;1]}', '{a:"x\\n"}', '{a:"x}', '{a:[1;]}', '{a:}', '{a:1,}', '{a:[X;1]}']) {
      expect(parseSnbtCompound(bad), bad).toBeNull()
    }
    // 入れ子が深すぎる
    expect(parseSnbtCompound(`${'{a:'.repeat(600)}1${'}'.repeat(600)}`)).toBeNull()
  })

  it('SNBT にする。Compound の項目は名前順なので、並びが違っても同じ文字', () => {
    const t = nbt.compound({
      z: nbt.byte(1),
      a: nbt.short(2),
      i: nbt.int(3),
      l: nbt.long(4n),
      f: nbt.float(1.5),
      d: nbt.double(2),
      s: nbt.string('a"b'),
      ba: nbt.byteArray([1]),
      ia: nbt.intArray([2, 3]),
      la: nbt.longArray([5n]),
      li: nbt.list('compound', [nbt.compound({ b: nbt.int(1), a: nbt.int(2) })]),
    })
    const text = formatSnbt(t)
    expect(text).toBe('{"a":2s,"ba":[B;1B],"d":2d,"f":1.5f,"i":3,"ia":[I;2,3],"l":4L,"la":[L;5L],"li":[{"a":2,"b":1}],"s":"a\\"b","z":1b}')
    expect(parseSnbtCompound(text)).toEqual(nbt.compound([...t.value.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, k === 'li' ? nbt.list('compound', [nbt.compound({ a: nbt.int(2), b: nbt.int(1) })]) : v] as const)))
  })
})
