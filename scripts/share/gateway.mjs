import { createServer, request } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { invitePage } from './invite.mjs'

const MiB = 1024 * 1024
const readOnly = new Set(['/', '/about', '/icon.svg', '/favicon.ico', '/api/agent', '/api/ai/connection'])
const backendReads = new Set(['/health', '/auth/me', '/posts/featured', '/posts/search'])
const backendWrites = new Set(['/auth/login', '/auth/demo', '/users', '/posts'])
const asset = /^\/_next\/static\/(?:[\w-]+\/)+[\w.-]+\.(?:js|css|woff2?|png|svg|webp)$/
const cookieName = '__Host-echo_invite'
function equal(a, b) {
  const left = Buffer.from(a), right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
function fail(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error }))
}
function invite(res, invalid = false) {
  res.writeHead(invalid ? 403 : 200, {
    'X-Echo-Preview': 'invite',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  })
  res.end(invitePage({ invalid }))
}
function boundedBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) { reject(new Error('Too large')); return }
      chunks.push(chunk)
    })
    req.on('error', reject)
    req.on('end', () => { if (size <= limit) resolve(Buffer.concat(chunks)) })
  })
}

// Match the raw path before constructing any upstream URL. No generic
// reverse proxy, rewrites, dev routes, server actions or WebSocket upgrades.
function destination(method, path, search, api, web) {
  const get = method === 'GET' || method === 'HEAD'
  const post = method === 'POST'
  if (path.startsWith('/backend/')) {
    const p = path.slice(8)
    if (get && (backendReads.has(p) || /^\/media\/[0-9a-f]{32}$/.test(p))) {
      return { base: api, path: p + (p === '/posts/search' ? search : '') }
    }
    if (post && backendWrites.has(p)) {
      const publish = p === '/posts'
      return { base: api, path: p, kind: publish ? 'post' : 'account', max: publish ? 21 * MiB : 4096 }
    }
    if (method === 'DELETE' && /^\/posts\/[0-9a-f]{32}$/.test(p)) return { base: api, path: p }
  }
  if (get && (readOnly.has(path) || asset.test(path))) return { base: web, path }
  if (post && (path === '/api/ai/image' || path === '/api/image')) {
    return { base: web, path, kind: 'image', max: 11 * MiB }
  }
  if (post && path === '/api/agent') return { base: web, path, kind: 'assistant', max: 20000 }
}

function forward(req, res, route, data) {
  const headers = { 'content-length': data.length }
  if (req.headers['content-type'] && data.length) headers['content-type'] = req.headers['content-type']
  if (req.headers.authorization && /^Bearer [\w.~-]+$/.test(req.headers.authorization)) {
    headers.authorization = req.headers.authorization
  }
  if (req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range)) headers.range = req.headers.range
  if (req.method !== 'GET' && req.method !== 'HEAD') headers.origin = route.base
  const proxy = request(route.base + route.path, {
    method: req.method, headers, signal: AbortSignal.timeout(215000),
  }, upstream => {
    const status = upstream.statusCode
    if (status >= 300 && status < 400) {
      upstream.resume()
      return fail(res, 502, 'Unexpected redirect.')
    }
    for (const name of ['content-type', 'content-length', 'accept-ranges', 'content-range',
      'content-security-policy', 'retry-after']) {
      if (upstream.headers[name]) res.setHeader(name, upstream.headers[name])
    }
    res.writeHead(status)
    upstream.on('error', () => res.destroy())
    upstream.pipe(res)
  })
  res.on('close', () => { if (!res.writableFinished) proxy.destroy() })
  proxy.on('error', () => {
    if (res.headersSent || res.destroyed) return res.destroy()
    fail(res, 502, 'The preview service is unavailable.')
  })
  proxy.end(data)
}

export function createGateway({ origin, code, api, web, expiresAt, onMobileVisit }) {
  if (!/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(origin) ||
    ![api, web].every(x => /^http:\/\/127\.0\.0\.1:\d+$/.test(x)) ||
    !/^[A-Za-z0-9_-]{12}$/.test(code) || !Number.isFinite(expiresAt)) throw new Error('Invalid preview setup')
  const host = new URL(origin).host
  const session = randomBytes(32).toString('base64url')
  const left = { image: 3, assistant: 5, account: 40, post: 10 }
  let tries = 0, reset = 0, pending = 0
  async function serve(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0')
    res.setHeader('CDN-Cache-Control', 'no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (Date.now() >= expiresAt) return fail(res, 410, 'This preview has expired.')
    if (![host, 'echo-invite.localhost'].includes(req.headers.host) || !req.url.startsWith('/') || req.url.length > 4096) {
      return fail(res, 403, 'Open the invitation link.')
    }
    const i = req.url.indexOf('?')
    const path = i < 0 ? req.url : req.url.slice(0, i)
    const search = i < 0 ? '' : req.url.slice(i)
    const write = !['GET', 'HEAD'].includes(req.method)
    if (write && (req.headers.origin !== origin || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))) {
      return fail(res, 403, 'Use this preview in its own tab.')
    }
    if (req.method === 'POST' && path === '/_invite') {
      if (Date.now() >= reset) { reset = Date.now() + 60_000; tries = 0 }
      if (++tries > 12) return fail(res, 429, 'Wait one minute before entering a code again.')
      if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return invite(res, true)
      const form = new URLSearchParams((await boundedBody(req, 512)).toString())
      if (!equal((form.get('code') || '').trim(), code)) return invite(res, true)
      const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000))
      res.writeHead(303, { Location: '/', 'Set-Cookie':
        cookieName + '=' + session + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds })
      return res.end()
    }
    const unlocked = (req.headers.cookie || '').split(';').some(c => equal(c.trim(), cookieName + '=' + session))
    if (!unlocked) {
      if (!write && path === '/') {
        if (req.method === 'GET' && req.headers['cf-ray'] && search && onMobileVisit) {
          res.once('finish', () => onMobileVisit(search))
        }
        return invite(res)
      }
      return fail(res, 401, 'Open your invitation and enter the access code first.')
    }
    const route = destination(req.method, path, search, api, web)
    if (!route) return fail(res, 404, 'Not available in this preview.')
    if ((route.kind === 'image' || route.kind === 'assistant') && !/^Bearer [\w.~-]+$/.test(req.headers.authorization || '')) {
      return fail(res, 401, 'Sign in to continue.')
    }
    if (pending >= 5 && write) return fail(res, 429, 'Please try again shortly.')
    let data = Buffer.alloc(0)
    if (write) {
      pending++
      try { data = await boundedBody(req, route.max ?? 0) } finally { pending-- }
    }
    if (Date.now() >= expiresAt) return fail(res, 410, 'This preview has expired.')
    // Shared for the whole invitation, including image edits, aliases and new accounts.
    if (route.kind) {
      if (left[route.kind] <= 0) return fail(res, 429, 'This preview has used all its ' + route.kind + ' attempts.')
      left[route.kind]--
    }
    forward(req, res, route, data)
  }
  return createServer({ requestTimeout: 45000, headersTimeout: 15000 }, (req, res) => {
    serve(req, res).catch(() => {
      if (!res.headersSent) fail(res, 413, 'Could not read the request. Check the upload size.')
      else res.destroy()
    })
  })
}
