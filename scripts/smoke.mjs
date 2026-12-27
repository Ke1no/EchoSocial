// With no arguments, run against a disposable preview. BASE_URL targets a
// running local Go or Node API and uses only demo identities by default.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const target = process.env.BASE_URL?.replace(/\/+$/, '')
if (target && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(target)) {
  throw new Error('Use a local API origin for BASE_URL.')
}
const temp = !target && mkdtempSync(join(tmpdir(), 'echosocial-smoke-'))
const register = !target || process.env.SMOKE_REGISTER === '1'
let child, base = target
async function start() {
  child = fork(join(import.meta.dirname, 'preview-api.mjs'), [], {
    env: { ...process.env, PREVIEW_PORT: '0', ECHOSOCIAL_PREVIEW_DIR: temp },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  })
  const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(10_000) })
  base = ready.url
}
async function stop() {
  if (child && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, 'exit')
    child.kill()
    await closed
  }
}

async function request(path, expected, { method = 'GET', token, body, headers } = {}) {
  const options = new Headers(headers)
  if (token) options.set('Authorization', 'Bearer ' + token)
  if (body && !(body instanceof FormData)) {
    options.set('Content-Type', 'application/json')
    body = JSON.stringify(body)
  }
  const response = await fetch(base + path, {
    method, headers: options, body, redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status)
  return response
}

const id = randomBytes(6).toString('hex')
const account = { username: 'smoke-' + id, password: randomBytes(20).toString('hex') }
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64')
const message = 'React C++ project ' + id
const demo = async () => (await request('/auth/demo', 200, { method: 'POST' })).text()
const me = async token => (await request('/auth/me', 200, { token })).json()
const find = async (token, query) => (await request('/posts/search?' + new URLSearchParams(query), 200, { token })).json()
function post(body = png, caption = message) {
  const form = new FormData()
  form.set('message', caption)
  form.set('media_file', new Blob([body], { type: 'image/png' }), 'smoke.png')
  return form
}

let token, created
try {
  if (temp) await start()
  const health = await (await request('/health', 200)).json()
  assert.equal(health.status, 'ok')
  assert.notEqual(health.mode, 'cloud', 'Use a local backend with demo accounts.')
  const featured = await (await request('/posts/featured', 200)).json()
  assert.ok(Array.isArray(featured))
  if (featured.length) {
    const asset = await request(featured[0].url, 200, { method: 'HEAD' })
    assert.ok(Number(asset.headers.get('content-length')) > 0)
  }
  assert.equal(await (await request('/upload', 200, { method: 'POST', body: { message } })).text(),
    'Post received: ' + message + '\n')
  console.log('PASS health, legacy upload and featured feed (' + featured.length + ' seed posts)')
  await request('/posts/search', 401)
  await request('/auth/me', 401, { token: 'invalid' })
  const guest = await demo()
  assert.equal((await me(guest)).demo, true)
  if (register) {
    const signup = { method: 'POST', body: account }
    await request('/users', 400, { method: 'POST', body: { ...account, password: 'short' } })
    await request('/users', 201, signup)
    await request('/users', 409, signup)
    await request('/auth/login', 401, { method: 'POST', body: { ...account, password: 'wrong-password' } })
    token = await (await request('/auth/login', 200, signup)).text()
    assert.deepEqual(await me(token), { username: account.username, demo: false })
    console.log('PASS account validation, duplicate prevention, login and session')
  } else token = await demo()
  const author = (await me(token)).username
  await request('/posts', 400, { method: 'POST', token, body: post('plain text') })
  await request('/posts', 400, { method: 'POST', token, body: post(png, '   ') })
  created = await (await request('/posts', 201, { method: 'POST', token, body: post() })).json()
  assert.equal(created.user, author)
  assert.equal(created.type, 'image')
  assert.equal(created.message, message)
  assert.equal(created.url, '/media/' + created.id)
  if (temp) {
    await stop()
    await start()
    assert.equal((await me(token)).username, author)
    console.log('PASS preview restart with durable sessions and post data')
  }
  const hits = await find(token, { keywords: message.toUpperCase() })
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, created.id)
  assert.equal((await find(token, { user: author.toUpperCase(), keywords: 'absent' }))[0].id, created.id)
  assert.ok(!(await (await request('/posts/featured', 200)).json()).some(p => p.id === created.id))
  const piece = await request(created.url, 206, { headers: { Range: 'bytes=1-5' } })
  assert.equal(piece.headers.get('content-range'), 'bytes 1-5/' + png.length)
  assert.deepEqual(Buffer.from(await piece.arrayBuffer()), png.subarray(1, 6))
  await request(created.url, 416, { headers: { Range: 'bytes=1000-' } })
  console.log('PASS caption and media validation, publish, search precedence and byte ranges')
  await request('/posts/' + created.id, 403, { method: 'DELETE', token: guest })
  const media = await request(created.url, 200)
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), png)
  await request('/posts/' + created.id, 204, { method: 'DELETE', token })
  await request(created.url, 404)
  assert.equal((await find(token, { keywords: message })).length, 0)
  created = null
  console.log('PASS owner-only deletion and media cleanup')
} finally {
  if (created && target) {
    await request('/posts/' + created.id, 204, { method: 'DELETE', token }).catch(() => {})
  }
  await stop()
  if (temp) {
    for (const suffix of ['', '-journal', '-shm', '-wal']) {
      const file = join(temp, 'preview.sqlite' + suffix)
      if (existsSync(file)) unlinkSync(file)
    }
    rmdirSync(temp)
  }
}
