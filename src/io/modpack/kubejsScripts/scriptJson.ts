// スクリプトに見せる JSON の値（Gson の JsonObject・JsonArray・JsonPrimitive。TP-KJS-FOR-EACH。#376）。
// `recipe.json.get('ingredients')` のように、レシピの JSON を読んで別のレシピを作るスクリプトのために、よく使う関数だけを受け付ける。

import { isSvalInternalName } from './svalNames'
import { toPlainJson } from './scriptValues'

type JsonObject = Record<string, unknown>
type Methods = Record<string, (...args: unknown[]) => unknown>

/** スクリプトに渡した JSON の値 → 元のデータ */
const dataOf = new WeakMap<object, unknown>()

const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)

/** スクリプトの値の中の JSON の値を、元のデータに戻す。ほかの値（物・液体・関数など）はそのまま */
export function unwrapJson(value: unknown, depth = 0): unknown {
  if (typeof value !== 'object' || value === null || depth > 32) return value
  if (dataOf.has(value)) return structuredClone(dataOf.get(value))
  if (Array.isArray(value)) return value.map((v) => unwrapJson(v, depth + 1))
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unwrapJson(v, depth + 1)]))
}

/**
 * JSON の値を、スクリプトに見せる形にする。変えると元のデータも変わる（Gson と同じ）。
 * unknown は、知らない項目を読んだときに呼ぶ
 */
export function scriptJson(data: unknown, unknown: (name: string) => unknown): unknown {
  const view = (v: unknown) => scriptJson(v, unknown)
  const plain = (v: unknown) => toPlainJson(unwrapJson(v))
  const name = Array.isArray(data) ? 'JsonArray' : isObject(data) ? 'JsonObject' : data === null ? 'JsonNull' : 'JsonPrimitive'
  const methods: Methods = {
    toString: () => JSON.stringify(data),
    getClass: () => `class com.google.gson.${name}`,
    deepCopy: () => view(structuredClone(data)),
    equals: (other) => JSON.stringify(plain(other)) === JSON.stringify(data),
    isJsonObject: () => name === 'JsonObject',
    isJsonArray: () => name === 'JsonArray',
    isJsonPrimitive: () => name === 'JsonPrimitive',
    isJsonNull: () => name === 'JsonNull',
    ...(Array.isArray(data) ? arrayMethods(data, view, plain) : isObject(data) ? objectMethods(data, view, plain) : primitiveMethods(data)),
  }
  const getters: Methods = { ...methods, ...(name === 'JsonPrimitive' ? {} : { [`getAs${name}`]: () => self }) }
  const self: object = new Proxy(Object.create(null) as object, {
    get: (_t, key) => {
      if (key === Symbol.iterator && Array.isArray(data)) return () => data.map(view)[Symbol.iterator]()
      if (key === Symbol.toPrimitive) return () => JSON.stringify(data)
      if (typeof key === 'symbol' || key === 'then' || isSvalInternalName(key)) return undefined
      if (Object.hasOwn(getters, key)) return getters[key]
      // Rhino は `getAsJsonArray()` を `asJsonArray` でも読める
      const getter = `get${key[0]?.toUpperCase() ?? ''}${key.slice(1)}`
      if (Object.hasOwn(getters, getter)) return getters[getter]!()
      return unknown(`${name} の ${key}`)
    },
  })
  dataOf.set(self, data)
  return self
}

function objectMethods(data: JsonObject, view: (v: unknown) => unknown, plain: (v: unknown) => unknown): Methods {
  const get = (key: unknown) => (Object.hasOwn(data, String(key)) ? view(data[String(key)]) : null)
  const add = (key: unknown, value: unknown) => {
    data[String(key)] = plain(value)
  }
  return {
    get,
    getAsJsonArray: get,
    getAsJsonObject: get,
    has: (key) => Object.hasOwn(data, String(key)),
    add,
    addProperty: add,
    remove: (key) => {
      const removed = get(key)
      delete data[String(key)]
      return removed
    },
    size: () => Object.keys(data).length,
    keySet: () => Object.keys(data),
  }
}

function arrayMethods(data: unknown[], view: (v: unknown) => unknown, plain: (v: unknown) => unknown): Methods {
  const at = (i: unknown) => {
    if (typeof i !== 'number' || !(i >= 0 && i < data.length)) throw new RangeError(`JSON の配列に ${String(i)} 番目はありません`)
    return Math.floor(i)
  }
  return {
    get: (i) => view(data[at(i)]),
    set: (i, value) => {
      const old = view(data[at(i)])
      data[at(i)] = plain(value)
      return old
    },
    add: (value) => {
      data.push(plain(value))
    },
    remove: (value) => {
      if (typeof value === 'number') return view(data.splice(at(value), 1)[0])
      const text = JSON.stringify(plain(value))
      const i = data.findIndex((v) => JSON.stringify(v) === text)
      if (i >= 0) data.splice(i, 1)
      return i >= 0
    },
    contains: (value) => data.some((v) => JSON.stringify(v) === JSON.stringify(plain(value))),
    size: () => data.length,
    isEmpty: () => data.length === 0,
    forEach: (fn) => {
      if (typeof fn === 'function') data.map(view).forEach((v) => void (fn as (v: unknown) => unknown)(v))
    },
  }
}

function primitiveMethods(data: unknown): Methods {
  const number = () => Number(data)
  const integer = () => Math.trunc(Number(data))
  return {
    getAsString: () => String(data),
    getAsNumber: number,
    getAsDouble: number,
    getAsFloat: number,
    getAsInt: integer,
    getAsLong: integer,
    getAsBoolean: () => String(data).toLowerCase() === 'true',
  }
}
