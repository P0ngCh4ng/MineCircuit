import { describe, expect, it } from 'vitest'
import { nbtContains } from './nbtContains'
import { parseSnbtCompound } from './snbt'

describe('nbtContains', () => {
  const has = (want: string, have: string) => nbtContains(parseSnbtCompound(want)!, parseSnbtCompound(have)!)

  it('書いた項目だけを比べる', () => {
    expect(has('{a:1}', '{a:1,b:2}')).toBe(true)
    expect(has('{a:{b:1}}', '{a:{b:1,c:2}}')).toBe(true)
    expect(has('{a:1}', '{a:2}')).toBe(false)
    expect(has('{a:1}', '{b:1}')).toBe(false)
    expect(has('{a:{b:1}}', '{a:1}')).toBe(false)
  })

  it('並びは、どれかに含まれればよい。空の並びは空だけに合う', () => {
    expect(has('{a:[{x:1}]}', '{a:[{y:1},{x:1,z:2}]}')).toBe(true)
    expect(has('{a:[{x:1}]}', '{a:[{x:2}]}')).toBe(false)
    expect(has('{a:[]}', '{a:[]}')).toBe(true)
    expect(has('{a:[]}', '{a:[1]}')).toBe(false)
    expect(has('{a:[1]}', '{a:1}')).toBe(false)
  })
})
