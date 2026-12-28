import type { Post, SearchMode, Session } from './types'
export type { Post, SearchMode, Session } from './types'

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string, readonly retryAfter = 0) {
    super(message)
  }
}
export function messageOf(err: unknown) {
  if (err instanceof TypeError) return 'Could not reach EchoSocial. Check the API and try again.'
  return err instanceof Error ? err.message : 'Please try again.'
}

export async function request(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', 'Bearer ' + token)
  const r = await fetch(path.startsWith('/api/') ? path : '/backend' + path, {
    ...init, headers, cache: 'no-store', signal: init.signal ?? AbortSignal.timeout(45000),
  })
  if (!r.ok) {
    const data = await r.json().catch(() => null)
    const seconds = Number(r.headers.get('Retry-After'))
    const retryAfter = r.status === 429 && Number.isInteger(seconds) && seconds > 0 && seconds <= 86400 ? seconds : 0
    throw new ApiError(r.status, data?.error || 'Request failed (' + r.status + '). Please try again.', data?.code, retryAfter)
  }
  return r
}

export async function signIn(mode: 'login' | 'register' | 'demo', name = '', password = ''): Promise<Session> {
  const credentials = {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: name.trim(), password }),
  }
  if (mode === 'register') await request('/users', undefined, credentials)
  const res = mode === 'demo'
    ? await request('/auth/demo', undefined, { method: 'POST' })
    : await request('/auth/login', undefined, credentials)
  return verify((await res.text()).trim())
}
export async function verify(token: string): Promise<Session> {
  const user = await (await request('/auth/me', token)).json()
  return { token, username: user.username, demo: user.demo }
}
export async function searchPosts(token: string | undefined, mode: SearchMode, input: string, signal: AbortSignal): Promise<Post[]> {
  const q = mode === 'user' ? input.trim().replace(/^@/, '').toLowerCase() : input.trim()
  const params = new URLSearchParams(q ? { [mode]: q } : {})
  const path = token ? '/posts/search?' + params : '/posts/featured'
  const posts: Post[] = (await (await request(path, token, { signal })).json()) ?? []
  if (token || !q) return posts
  return posts.filter(p => mode === 'user' ? p.user === q : p.message.toLowerCase().includes(q.toLowerCase()))
}
export async function publish(token: string, message: string, file: File): Promise<Post> {
  const body = new FormData()
  body.set('message', message.trim())
  body.set('media_file', file)
  return (await request('/posts', token, { method: 'POST', body })).json()
}
export async function removePost(token: string, id: string) {
  await request('/posts/' + encodeURIComponent(id), token, { method: 'DELETE' })
}
export function mediaURL(post: Post) {
  return '/backend/media/' + encodeURIComponent(post.id)
}
