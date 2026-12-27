// 1.18.2 のサーバーに、クライアントのふりをしてつなぎ、サーバーが送ってくるレシピの一覧（種類と ID）を読む。
// 同じコンテナの中の、自分で起動したサーバー（127.0.0.1、online-mode=false）だけにつなぐ。
import { connect } from 'node:net'
import { inflateSync } from 'node:zlib'

/** Minecraft 1.18.2 の通信の版 */
const PROTOCOL = 758
/** レシピの一覧を送る通信の番号（1.18.2） */
const UPDATE_RECIPES = 0x66

function varint(n) {
  const out = []
  let v = n >>> 0
  do {
    out.push((v & 0x7f) | (v > 0x7f ? 0x80 : 0))
    v >>>= 7
  } while (v > 0)
  return Buffer.from(out)
}
const string = (s) => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)])

/** 先頭の可変長の整数と、その次の位置。途中で切れていれば null */
function readVarint(buf, at) {
  let v = 0
  for (let i = 0; i < 5; i++) {
    if (at + i >= buf.length) return null
    const b = buf[at + i]
    v |= (b & 0x7f) << (7 * i)
    if (!(b & 0x80)) return [v >>> 0, at + i + 1]
  }
  throw new Error('通信を読めません')
}

const ID = /^[a-z0-9_.-]+:[a-z0-9_./-]+$/
/** at から、ID の形の文字列を読む。違えば null */
function readId(buf, at) {
  const len = buf[at] < 0x80 ? [buf[at], at + 1] : at + 1 < buf.length ? readVarint(buf, at) : null
  if (!len || len[0] < 3 || len[0] > 200 || len[1] + len[0] > buf.length) return null
  const s = buf.toString('latin1', len[1], len[1] + len[0])
  return ID.test(s) ? { id: s, next: len[1] + len[0] } : null
}

/**
 * レシピの一覧の中身から、レシピの種類と ID の組を取り出す。レシピ1つは「種類、ID、中身」の順。
 * 中身の長さは書いていないので、ID の形の文字列が2つ続く所を探す。数が一覧の数と合わなければ失敗にする。
 * 組み立て工程は、中身に段のレシピを持つ（ID は「工程の ID_step_番号」）。一覧の1つではないので飛ばす
 */
export function recipePairs(body) {
  const [count, start] = readVarint(body, 0)
  const pairs = []
  const sequences = new Set()
  for (let at = start; at < body.length; ) {
    const type = readId(body, at)
    const id = type && readId(body, type.next)
    if (id) {
      if (!/_step_\d+$/.test(id.id) || !sequences.has(id.id.replace(/_step_\d+$/, ''))) pairs.push({ type: type.id, id: id.id })
      if (type.id === 'create:sequenced_assembly') sequences.add(id.id)
      at = id.next
    } else at++
  }
  return { count, pairs }
}

export function readRecipeList(port) {
  return new Promise((done, fail) => {
    const socket = connect(port, '127.0.0.1')
    let buf = Buffer.alloc(0)
    let compressed = false
    let playing = false
    const send = (id, ...parts) => {
      const body = Buffer.concat([varint(id), ...parts])
      const framed = compressed ? Buffer.concat([varint(0), body]) : body
      socket.write(Buffer.concat([varint(framed.length), framed]))
    }
    const timer = setTimeout(() => finish(new Error('レシピの一覧が届きません')), 30_000)
    const finish = (error, value) => {
      clearTimeout(timer)
      socket.destroy()
      if (error) fail(error)
      else done(value)
    }
    socket.on('error', (e) => finish(e))
    socket.on('close', () => finish(new Error('サーバーが通信を切りました')))
    socket.on('connect', () => {
      send(0, varint(PROTOCOL), string('127.0.0.1'), Buffer.from([port >> 8, port & 255]), varint(2))
      send(0, string('checker'))
    })
    const packet = (raw) => {
      const [id, at] = readVarint(raw, 0)
      const body = raw.subarray(at)
      if (!playing) {
        if (id === 0) finish(new Error(`サーバーが断りました：${body.toString('utf8').slice(0, 300)}`))
        else if (id === 2) playing = true
        else if (id === 3) compressed = true
        // Mod からの問い合わせには「分からない」と答える
        else if (id === 4) send(2, varint(readVarint(body, 0)[0]), Buffer.from([0]))
      } else if (id === UPDATE_RECIPES) {
        const { count, pairs } = recipePairs(body)
        if (pairs.length !== count) finish(new Error(`レシピの一覧を読み切れません（${count} 個のうち ${pairs.length} 個）`))
        else finish(null, pairs)
      }
    }
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d])
      try {
        for (;;) {
          const head = readVarint(buf, 0)
          if (!head || buf.length < head[1] + head[0]) return
          let raw = buf.subarray(head[1], head[1] + head[0])
          buf = buf.subarray(head[1] + head[0])
          if (compressed) {
            const [size, at] = readVarint(raw, 0)
            raw = size === 0 ? raw.subarray(at) : inflateSync(raw.subarray(at))
          }
          packet(raw)
        }
      } catch (e) {
        finish(e)
      }
    })
  })
}
