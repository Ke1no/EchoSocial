import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { test } from 'node:test'
import { createGateway } from './gateway.mjs'

const origin = 'https://example.trycloudflare.com'
const host = new URL(origin).host
const code = 'A7B3C9D2E4F6'
const foreign = 'https://other.example'

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function fixture(t, expiresAt = Date.now() + 60_000, onMobileVisit) {
  const calls = []
  function upstream(target) {
    return createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      calls.push({ target, path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() })
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ target }))
    })
  }
  const api = await listen(t, upstream('api'))
  const web = await listen(t, upstream('web'))
  const local = await listen(t, createGateway({ origin, code, api, web, expiresAt, onMobileVisit }))
  // Only the HTTP Host header represents the tunnel. All sockets use loopback.
  function send(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
      const req = request(local, {
        path, method, agent: false, signal: AbortSignal.timeout(5000),
        headers: { host, origin, ...headers },
      }, res => {
        const chunks = []
        res.on('error', reject)
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => resolve({
          status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString(),
        }))
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  const unlock = (value = code, from = origin) => send('/_invite', {
    method: 'POST', body: new URLSearchParams({ code: value }).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: from },
  })
  async function login() {
    const result = await unlock()
    assert.equal(result.status, 303)
    const [cookie] = result.headers['set-cookie'] ?? []
    assert.ok(cookie)
    assert.match(cookie, /;\s*HttpOnly\b/i)
    assert.match(cookie, /;\s*Secure\b/i)
    assert.match(cookie, /;\s*SameSite=Strict\b/i)
    assert.ok(!cookie.includes(code))
    return cookie.split(';', 1)[0]
  }
  return { calls, send, unlock, login }
}

function denied(res) {
  assert.ok([401, 403, 404].includes(res.status), 'Expected access denied, got ' + res.status)
}

function aiPost(cookie, token, image = true) {
  const headers = { cookie }
  if (token) headers.authorization = 'Bearer ' + token
  headers['content-type'] = image ? 'multipart/form-data; boundary=demo' : 'application/json'
  const body = image
    ? '--demo\r\nContent-Disposition: form-data; name="prompt"\r\n\r\nBlue sky\r\n--demo--\r\n'
    : JSON.stringify({ goal: 'Find a photographer' })
  return { method: 'POST', headers, body }
}

test('only the invitation is visible before unlocking, and invalid submissions issue no cookie', async t => {
  const { calls, send, unlock } = await fixture(t)
  const page = await send('/')
  assert.equal(page.status, 200)
  assert.match(page.body, /<form\b/i)
  assert.match(page.headers['cache-control'], /no-store/)
  assert.ok(!page.body.includes(code))
  for (const path of ['/backend/health', '/backend/posts/featured', '/api/agent', '/api/ai/connection']) {
    denied(await send(path))
  }
  const wrong = await unlock('XXXXXXXXXXXX')
  assert.notEqual(wrong.status, 303)
  assert.equal(wrong.headers['set-cookie'], undefined)
  const crossSite = await unlock(code, foreign)
  denied(crossSite)
  assert.equal(crossSite.headers['set-cookie'], undefined)
  assert.equal(calls.length, 0)
})

test('a phone probe shows only the access form and never unlocks the session', async t => {
  const visits = []
  const { send, calls } = await fixture(t, Date.now() + 60000, q => visits.push(q))
  const headers = { host: 'echo-invite.localhost' }
  assert.equal((await send('/?visit=local', { headers })).status, 200)
  assert.deepEqual(visits, [])
  headers['cf-ray'] = 'test'
  const page = await send('/?visit=phone', { headers })
  assert.equal(page.status, 200)
  assert.equal(page.headers['x-echo-preview'], 'invite')
  assert.equal(page.headers['set-cookie'], undefined)
  assert.ok(!page.body.includes(code))
  assert.deepEqual(visits, ['?visit=phone'])
  assert.equal((await send('/backend/health?check=1', { headers })).status, 401)
  assert.equal(calls.length, 0)
})

test('invited visitors reach only allowed routes, without forwarding the invite cookie', async t => {
  const { calls, send, login } = await fixture(t)
  const cookie = await login()
  denied(await send('/', { headers: { cookie, host: 'other.example' } }))
  denied(await send('/backend/health', { headers: { cookie: cookie + 'invalid' } }))
  for (const path of ['/unlisted', '/_next/webpack-hmr', '/__nextjs_original-stack-frames', '/backend/upload']) {
    denied(await send(path, { headers: { cookie } }))
  }
  const crossSite = aiPost(cookie, 'session-a')
  crossSite.headers.origin = foreign
  denied(await send('/api/ai/image', crossSite))
  denied(await send('/api/agent', aiPost(cookie, undefined, false)))
  assert.equal(calls.length, 0)
  const health = await send('/backend/health', { headers: { cookie } })
  assert.equal(health.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].target, 'api')
  assert.equal(calls[0].path, '/health')
  assert.equal(calls[0].headers.cookie, undefined)
})

test('the app shell, caption search and video ranges reach the right preview services', async t => {
  const { calls, send, login } = await fixture(t)
  const cookie = await login()
  const media = '/media/' + 'a'.repeat(32)
  const search = '/posts/search?keywords=C%2B%2B'
  for (const path of ['/', '/_next/static/chunks/test.js', '/backend' + search]) {
    assert.equal((await send(path, { headers: { cookie } })).status, 200)
  }
  const result = await send('/backend' + media, { headers: { cookie, range: 'bytes=5-15' } })
  assert.equal(result.status, 200)
  assert.equal(calls.at(-1).headers.range, 'bytes=5-15')
  assert.deepEqual(calls.map(c => [c.target, c.path]), [
    ['web', '/'], ['web', '/_next/static/chunks/test.js'], ['api', search], ['api', media],
  ])
})

test('both image aliases and different accounts share one quota, with a separate cap for the assistant', async t => {
  const { calls, send, login } = await fixture(t)
  const cookie = await login()
  for (const [path, token] of [['/api/ai/image', 'session-a'], ['/api/image', 'session-b'], ['/api/ai/image', 'session-a']]) {
    const post = aiPost(cookie, token)
    assert.equal((await send(path, post)).status, 200)
    assert.equal(calls.at(-1).headers.authorization, 'Bearer ' + token)
    assert.equal(calls.at(-1).body, post.body)
  }
  assert.equal((await send('/api/image', aiPost(cookie, 'session-c'))).status, 429)
  assert.equal((await send('/api/ai/image', aiPost(cookie, 'session-d'))).status, 429)
  assert.equal(calls.length, 3)
  for (let i = 0; i < 6; i++) {
    const post = aiPost(cookie, 'session-' + i, false)
    assert.equal((await send('/api/agent', post)).status, i < 5 ? 200 : 429)
  }
  assert.equal(calls.length, 8)
  assert.equal(calls.filter(c => c.path === '/api/agent').length, 5)
  for (const call of calls) {
    assert.equal(call.target, 'web')
    assert.equal(call.headers.cookie, undefined)
  }
})

test('simultaneous image requests cannot spend the last attempt twice', async t => {
  const { calls, send, login } = await fixture(t)
  const cookie = await login()
  const pending = Array.from({ length: 4 }, (_, i) =>
    send(i % 2 ? '/api/ai/image' : '/api/image', aiPost(cookie, 'session-' + i)))
  const results = await Promise.all(pending)
  assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 200, 429])
  assert.equal(calls.length, 3)
})

test('expiration blocks new invitations and previously authorized sessions', async t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { calls, send, unlock, login } = await fixture(t, now + 60_000)
  const cookie = await login()
  now += 60_001
  assert.equal((await send('/')).status, 410)
  assert.equal((await unlock()).status, 410)
  assert.equal((await send('/backend/health', { headers: { cookie } })).status, 410)
  assert.equal((await send('/api/ai/image', aiPost(cookie, 'session-a'))).status, 410)
  assert.equal(calls.length, 0)
})
