import { Buffer } from 'node:buffer'

if (typeof window !== 'undefined') throw new Error('The AI provider is server-only.')

export class RequestError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function failure(error: unknown) {
  if (error instanceof RequestError) return json({ error: error.message }, error.status)
  if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
    return json({ error: 'The request timed out. Please try again.' }, 504)
  }
  // Provider responses can contain account details. Only expose our own messages.
  return json({ error: 'The AI service could not finish this request.' }, 502)
}

export function authorization(request: Request) {
  const origin = request.headers.get('origin')
  const site = request.headers.get('sec-fetch-site')
  const url = new URL(request.url)
  const expected = process.env.NETWORKAI_APP_ORIGIN?.trim().replace(/\/+$/, '')
    || `${url.protocol}//${request.headers.get('host') || url.host}`
  if (origin !== expected || (site && site !== 'same-origin')) {
    throw new RequestError(403, 'Use this feature from EchoSocial.')
  }
  const auth = request.headers.get('authorization') ?? ''
  if (auth.length > 8192 || !/^Bearer [\w.~+/-]+=*$/i.test(auth)) {
    throw new RequestError(401, 'Sign in to continue.')
  }
  return auth
}

// Bound actual bytes before JSON or multipart parsing, even without Content-Length.
export async function readBody(request: Request, maxBytes: number) {
  const tooLarge = new RequestError(413, 'Request too large. Please reduce the input size.')
  if (Number(request.headers.get('content-length')) > maxBytes) throw tooLarge
  if (!request.body) throw new RequestError(400, 'Request body is required.')
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) {
        await reader.cancel()
        throw tooLarge
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

export async function goRead(path: string, auth: string, signal: AbortSignal): Promise<unknown> {
  const base = (process.env.NETWORKAI_BACKEND_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')
  const response = await fetch(base + path, {
    headers: { Authorization: auth, Accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    cache: 'no-store', redirect: 'error',
  })
  if (response.status === 401 || response.status === 403) {
    throw new RequestError(401, 'Session expired. Please sign in again.')
  }
  if (!response.ok) throw new Error('Backend read failed')
  return response.json()
}

type Operation = 'image' | 'agent'
const limits = { image: 3, agent: 8 }
const usage = new Map<string, { reset: number; count: number }>()

// Single-process safeguard. Use shared quotas when running multiple instances.
function takeSlot(operation: Operation, username: string) {
  const now = Date.now()
  for (const [id, entry] of usage) {
    if (entry.reset > now) break
    usage.delete(id)
  }
  const accountKey = operation + ':' + username
  const fresh = () => ({ reset: now + 60_000, count: 0 })
  const account = usage.get(accountKey) ?? fresh()
  const total = usage.get(operation) ?? fresh()
  if (account.count >= limits[operation] || total.count >= limits[operation] * 5) {
    throw new RequestError(429, 'Please wait a minute and try again.')
  }
  account.count++
  total.count++
  usage.set(accountKey, account)
  usage.set(operation, total)
}

export async function authorizeAI(operation: Operation, auth: string, signal: AbortSignal) {
  let user: { username?: unknown; demo?: unknown } | null
  try {
    user = await goRead('/auth/me', auth, signal) as typeof user
    if (typeof user?.username !== 'string' || !user.username || typeof user.demo !== 'boolean') {
      throw new Error('Invalid session data')
    }
  } catch (error) {
    if (error instanceof RequestError) throw error
    throw new RequestError(503, 'Could not verify your session. Please try again shortly.')
  }
  if (user.demo) throw new RequestError(403, 'Sign in with a personal account to use AI features.')
  const apiKey = process.env.OPENAI_API_KEY?.trim()
  if (!apiKey) throw new RequestError(503, 'AI is not configured. Set OPENAI_API_KEY on the server.')
  takeSlot(operation, user.username)
  return apiKey
}

export async function openAI(path: string, key: string, data: FormData | object, signal: AbortSignal) {
  signal.throwIfAborted()
  const headers = new Headers({ Authorization: `Bearer ${key}` })
  if (!(data instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST', headers, body: data instanceof FormData ? data : JSON.stringify(data),
    signal, cache: 'no-store', redirect: 'error',
  })
  if (response.status === 429) throw new RequestError(429, 'AI is busy. Try again shortly.')
  if (response.status === 400) throw new RequestError(400, 'The AI request was declined. Check your input.')
  if (!response.ok) throw new RequestError(502, 'The AI service is currently unavailable.')
  return response.json() as Promise<unknown>
}
