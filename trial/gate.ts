// 試すためのデプロイ（.github/workflows/trial.yml）の入口。ブラウザ版のアプリには入らない。
// 許可リストにあるメールアドレスを入れた人だけが、静的ファイル（dist/）を開ける。
// 本人確認はしない（2026-12-27 に決めた。docs/spec.md「試すためのデプロイ」）。
// リストと署名の鍵は Worker の secret に置き、リポジトリには書かない。
//   ALLOWED_EMAILS  許可するメールアドレス。カンマか改行で区切る
//   GATE_SECRET     入れた印（cookie）に署名する鍵。変えると全員が入り直しになる

export interface GateEnv {
  ASSETS: { fetch(request: Request): Promise<Response> }
  ALLOWED_EMAILS?: string
  GATE_SECRET?: string
}

export const COOKIE_NAME = 'mc_trial'
export const LOGIN_PATH = '/__trial/login'
/** 入れた印の有効期間（秒）。30 日 */
const MAX_AGE = 60 * 60 * 24 * 30

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase()
}

export function parseAllowList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[,\n]/)
      .map(normalizeEmail)
      .filter((s) => s.length > 0),
  )
}

async function hmacKey(secret: string): ReturnType<typeof crypto.subtle.importKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ])
}

function toBase64Url(bytes: ArrayBuffer): string {
  let s = ''
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** 入れた印：メールアドレスと、その署名 */
export async function signToken(email: string, secret: string): Promise<string> {
  const payload = toBase64Url(new TextEncoder().encode(email).buffer as ArrayBuffer)
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(payload))
  return `${payload}.${toBase64Url(sig)}`
}

/** 署名が合い、アドレスが今もリストにあれば、そのアドレスを返す */
export async function verifyToken(token: string, secret: string, allow: Set<string>): Promise<string | null> {
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const sigBytes = fromBase64Url(sig)
  const emailBytes = fromBase64Url(payload)
  if (!sigBytes || !emailBytes) return null
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sigBytes, new TextEncoder().encode(payload))
  if (!ok) return null
  const email = new TextDecoder().decode(emailBytes)
  return allow.has(email) ? email : null
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
}

export function loginPage(message: string, status: number): Response {
  const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>MineCircuit 試験版</title>
<style>
body { font-family: system-ui, sans-serif; max-width: 26rem; margin: 15vh auto; padding: 0 1rem; line-height: 1.6; }
input, button { font: inherit; padding: 0.4rem 0.6rem; }
input { width: 100%; box-sizing: border-box; margin: 0.4rem 0 0.8rem; }
.msg { color: #b00020; }
small { color: #666; }
</style>
</head>
<body>
<h1>MineCircuit 試験版</h1>
<p>招待されたメールアドレスを入れてください。</p>
${message ? `<p class="msg">${message}</p>` : ''}
<form method="post" action="${LOGIN_PATH}">
<label>メールアドレス<input type="email" name="email" autocomplete="email" required></label>
<button type="submit">開く</button>
</form>
<p><small>非公式ツールです。Mojang Studios・Microsoft および各 Mod の作者とは関係ありません。</small></p>
</body>
</html>`
  return new Response(html, { status, headers: PAGE_HEADERS })
}

export async function handle(request: Request, env: GateEnv): Promise<Response> {
  const allow = parseAllowList(env.ALLOWED_EMAILS)
  const secret = env.GATE_SECRET ?? ''
  // 鍵やリストがないときは、誰も入れない
  if (!secret || allow.size === 0) return loginPage('いまは開けません。招待した人に知らせてください。', 503)

  const url = new URL(request.url)
  if (url.pathname === LOGIN_PATH) {
    if (request.method !== 'POST') return Response.redirect(new URL('/', url).toString(), 303)
    const form = await request.formData().catch(() => null)
    const email = normalizeEmail(String(form?.get('email') ?? ''))
    if (!allow.has(email)) return loginPage('このメールアドレスは招待されていません。', 403)
    const token = await signToken(email, secret)
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': `${COOKIE_NAME}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`,
        'Cache-Control': 'no-store',
      },
    })
  }

  const token = readCookie(request, COOKIE_NAME)
  if (token && (await verifyToken(token, secret, allow))) return env.ASSETS.fetch(request)
  return loginPage('', 401)
}

export default { fetch: handle }
