import { Buffer } from 'node:buffer'

if (typeof window !== 'undefined') throw new Error('The AI provider is server-only.')

export class RequestError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string, readonly retryAfter?: number) {
    super(message)
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function failure(error: unknown) {
  if (error instanceof RequestError) {
    const response = json({ error: error.message, code: error.code }, error.status)
    if (error.retryAfter) response.headers.set('Retry-After', String(error.retryAfter))
    return response
  }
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
  const limit = limits[operation]
  const accountFull = account.count >= limit
  const serverFull = total.count >= limit * 5
  if (accountFull || serverFull) {
    const reset = Math.max(accountFull ? account.reset : 0, serverFull ? total.reset : 0)
    const action = operation === 'image' ? 'image' : 'assistant'
    const message = accountFull
      ? `EchoSocial allows ${limit} ${action} attempts per minute per account, including failed attempts.`
      : `EchoSocial has reached its shared ${action} limit for this minute.`
    throw new RequestError(429, message, 'local_rate_limit', Math.ceil((reset - now) / 1000))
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

// Only use known error codes for classification. Never forward a provider message or identifiers.
async function providerFailure(response: Response): Promise<never> {
  const details = (await response.json().catch(() => null))?.error
  const code = details?.code
  if (['credit_balance_exhausted', 'insufficient_quota', 'billing_hard_limit_reached',
    'organization_spend_limit_exceeded', 'organization_usage_limit_exceeded',
    'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded'].includes(code)
    || details?.type === 'insufficient_quota') {
    throw new RequestError(429, 'OpenAI reported a usage or credit limit. Check API billing and project limits before retrying.', 'provider_quota')
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'))
    const delay = Number.isFinite(seconds) && seconds > 0 && seconds <= 86400 ? Math.ceil(seconds) : undefined
    throw new RequestError(429, 'OpenAI is limiting requests. Please try again later.', 'provider_rate_limit', delay)
  }
  if (response.status === 401) {
    // A 401 from EchoSocial itself would sign the user out.
    throw new RequestError(502, 'OpenAI rejected authentication. Check the server API key and project settings.', 'provider_auth')
  }
  if (code === 'model_not_found' || response.status === 404) {
    throw new RequestError(502, 'OpenAI could not find the configured model. Check its name and project access.', 'provider_model')
  }
  if (response.status === 403) {
    throw new RequestError(502, 'OpenAI denied access. Check project permissions and model availability.', 'provider_access')
  }
  if (response.status === 400) throw new RequestError(400, 'OpenAI declined the request. Check your input.')
  throw new RequestError(502, 'OpenAI could not finish this request. Please try again later.')
}

export async function openAI(path: string, key: string, data: FormData | object, signal: AbortSignal) {
  signal.throwIfAborted()
  const headers = new Headers({ Authorization: `Bearer ${key}` })
  if (!(data instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(`https://api.openai.com/v1/${path}`, {
    method: 'POST', headers, body: data instanceof FormData ? data : JSON.stringify(data),
    signal, cache: 'no-store', redirect: 'error',
  }).catch((error: unknown) => {
    if (signal.aborted || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))) throw error
    const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined
    const denied = cause?.code === 'EACCES' || cause?.code === 'EPERM'
    throw new RequestError(503, denied
      ? 'The server was denied network access to OpenAI. Start EchoSocial in an environment that can reach api.openai.com.'
      : 'The server could not reach OpenAI. Check its network connection to api.openai.com.', 'provider_network')
  })
  if (!response.ok) return providerFailure(response)
  return response.json() as Promise<unknown>
}
