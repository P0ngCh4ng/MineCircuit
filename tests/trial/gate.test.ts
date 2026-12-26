// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { COOKIE_NAME, LOGIN_PATH, handle, parseAllowList, signToken, verifyToken, type GateEnv } from '../../trial/gate'

const BASE = 'https://trial.example'

function env(over: Partial<GateEnv> = {}): GateEnv {
  return {
    ASSETS: { fetch: async () => new Response('app') },
    ALLOWED_EMAILS: 'a@example.com,\n B@Example.com ',
    GATE_SECRET: 'secret',
    ...over,
  }
}

function login(email: string): Request {
  const body = new URLSearchParams({ email })
  return new Request(`${BASE}${LOGIN_PATH}`, { method: 'POST', body })
}

function cookieOf(res: Response): string {
  return (res.headers.get('Set-Cookie') ?? '').split(';')[0]
}

describe('試すためのデプロイの入口（trial/gate.ts）', () => {
  it('許可リストは、カンマと改行で区切り、大文字と空白をそろえる', () => {
    expect([...parseAllowList('a@example.com,\n B@Example.com ,,')]).toEqual(['a@example.com', 'b@example.com'])
    expect(parseAllowList(undefined).size).toBe(0)
  })

  it('印がなければ、入口の画面を出し、アプリは出さない', async () => {
    const res = await handle(new Request(`${BASE}/`), env())
    expect(res.status).toBe(401)
    expect(await res.text()).toContain('メールアドレス')
  })

  it('リストにあるアドレスを入れると印が付き、アプリを開ける。大文字でもよい', async () => {
    const res = await handle(login('B@EXAMPLE.com'), env())
    expect(res.status).toBe(303)
    expect(res.headers.get('Set-Cookie')).toContain('HttpOnly')
    const app = await handle(new Request(`${BASE}/index.html`, { headers: { Cookie: cookieOf(res) } }), env())
    expect(await app.text()).toBe('app')
  })

  it('リストにないアドレスは入れない', async () => {
    const res = await handle(login('x@example.com'), env())
    expect(res.status).toBe(403)
    expect(res.headers.get('Set-Cookie')).toBeNull()
  })

  it('鍵が違う印、書き換えた印、リストから外した人の印は通さない', async () => {
    const token = await signToken('a@example.com', 'secret')
    const allow = parseAllowList('a@example.com')
    expect(await verifyToken(token, 'secret', allow)).toBe('a@example.com')
    expect(await verifyToken(token, 'other', allow)).toBeNull()
    expect(await verifyToken(token.replace(/^./, 'x'), 'secret', allow)).toBeNull()
    expect(await verifyToken(token, 'secret', parseAllowList('b@example.com'))).toBeNull()
    const res = await handle(new Request(`${BASE}/`, { headers: { Cookie: `${COOKIE_NAME}=${token}` } }), env({ ALLOWED_EMAILS: 'b@example.com' }))
    expect(res.status).toBe(401)
  })

  it('鍵かリストがなければ、誰も入れない', async () => {
    expect((await handle(login('a@example.com'), env({ GATE_SECRET: '' }))).status).toBe(503)
    expect((await handle(login('a@example.com'), env({ ALLOWED_EMAILS: '' }))).status).toBe(503)
  })
})
