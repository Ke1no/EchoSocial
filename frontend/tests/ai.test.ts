import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { GET as status, POST as agent } from '../src/app/api/agent/route'
import { POST as image } from '../src/app/api/image/route'

const origin = 'https://echo.test'
const api = 'https://go.test'
const provider = 'https://api.openai.com/v1'
const session = 'Bearer test-session'
const tinyPNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='

type Call = { url: string; headers: Headers; body?: BodyInit | null }
function serve(t: TestContext, replies: Response[]) {
  process.env.OPENAI_API_KEY = 'test-only'
  process.env.OPENAI_IMAGE_MODEL = 'image-test'
  process.env.OPENAI_AGENT_MODEL = 'agent-test'
  process.env.NETWORKAI_APP_ORIGIN = origin
  process.env.NETWORKAI_BACKEND_URL = api
  const calls: Call[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers), body: init.body })
    return replies.shift() ?? new Response('Unexpected request', { status: 500 })
  })
  return calls
}

const user = (username = 'alexa', demo = false) => Response.json({ username, demo })
const answer = () => Response.json({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: 'A draft' }] }],
})
const tool = (keywords: string, callId = 'c1', name = 'search_posts') => Response.json({
  status: 'completed',
  output: [{ type: 'function_call', call_id: callId, name, arguments: JSON.stringify({ keywords }) }],
})
const generated = () => Response.json({ data: [{ b64_json: tinyPNG }] })
function prompt() {
  const form = new FormData()
  form.set('prompt', ' A tiny cabin ')
  return form
}

function request(data: FormData | object = { goal: 'Find project partners' }, headers = {}) {
  const options = new Headers({ origin, authorization: session, ...headers })
  const multipart = data instanceof FormData
  if (!multipart) options.set('content-type', 'application/json')
  return new Request(origin + (multipart ? '/api/image' : '/api/agent'), {
    method: 'POST', headers: options, body: multipart ? data : JSON.stringify(data),
  })
}

test('reject cross-origin requests, malformed credentials and unbounded bodies before network I/O', async t => {
  const calls = serve(t, [])
  assert.equal((await image(request(prompt(), { origin: 'https://other.test' }))).status, 403)
  assert.equal((await agent(request({}, { authorization: '' }))).status, 401)
  assert.equal((await agent(request({ goal: '   ' }))).status, 400)
  assert.equal((await agent(request({ goal: 'x'.repeat(2001) }))).status, 400)
  assert.equal((await agent(request({ goal: 'x'.repeat(5001) }))).status, 413)
  const chunked = request({ goal: 'x'.repeat(20001) })
  assert.equal(chunked.headers.has('content-length'), false)
  assert.equal((await agent(chunked)).status, 413)
  assert.equal((await image(request(prompt(), { 'content-length': '11000000' }))).status, 413)
  assert.equal(calls.length, 0)
})

test('invalid references, dimensions, and duplicate references fail locally', async t => {
  const calls = serve(t, [])
  const form = prompt()
  form.set('size', '2048x2048')
  assert.equal((await image(request(form))).status, 400)
  form.delete('size')
  const fake = new File(['plain text'], 'a.png', { type: 'image/png' })
  form.set('image', fake)
  assert.equal((await image(request(form))).status, 400)
  form.append('image', fake)
  assert.equal((await image(request(form))).status, 400)
  assert.equal(calls.length, 0)
})

test('both routes require a verified, non-demo Go session and a server key', async t => {
  const calls = serve(t, [
    new Response('', { status: 401 }), new Response('<html>fallback</html>'),
    user('guest-1', true), user('guest-2', true), user(), user(),
  ])
  assert.deepEqual(await status().json(), { configured: true })
  assert.equal((await image(request(prompt()))).status, 401)
  assert.equal((await agent(request())).status, 503)
  assert.equal((await agent(request())).status, 403)
  assert.equal((await image(request(prompt()))).status, 403)
  delete process.env.OPENAI_API_KEY
  assert.deepEqual(await status().json(), { configured: false })
  assert.equal((await agent(request())).status, 503)
  assert.equal((await image(request(prompt()))).status, 503)
  assert.equal(calls.length, 6)
  for (const call of calls) {
    assert.equal(call.url, api + '/auth/me')
    assert.equal(call.headers.get('authorization'), session)
  }
})

test('generation uses JSON, reference editing uses multipart, and only a preview is returned', async t => {
  const calls = serve(t, [user(), generated(), user(), generated()])
  const form = prompt()
  form.set('size', '1536x1024')
  const result = await image(request(form))
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await result.json(), { image: 'data:image/png;base64,' + tinyPNG, model: 'image-test' })
  form.set('image', new File([Buffer.from(tinyPNG, 'base64')], 'private-name.png', { type: 'image/png' }))
  assert.equal((await image(request(form))).status, 200)
  assert.equal(calls.length, 4)
  assert.equal(calls[1].url, provider + '/images/generations')
  assert.equal(calls[1].headers.get('authorization'), 'Bearer test-only')
  const params = JSON.parse(String(calls[1].body))
  assert.equal(params.prompt, 'A tiny cabin')
  assert.equal(params.size, '1536x1024')
  assert.equal(calls[3].url, provider + '/images/edits')
  const edit = calls[3].body as FormData
  assert.equal((edit.get('image') as File).name, 'reference.png')
  assert.equal(edit.get('output_format'), 'png')
})

test('agent makes bounded, authenticated searches and deduplicates only real records', async t => {
  const posts = Array.from({ length: 8 }, (_, id) => ({
    id: String(id), user: 'Sky', message: 'Study group '.repeat(60), url: 'private-media-url',
  }))
  const calls = serve(t, [
    user(), tool('C++'), Response.json(posts), tool('group', 'c2'), Response.json(posts.slice(0, 1)), answer(),
  ])
  const result = await agent(request())
  assert.equal(result.status, 200)
  const body = await result.json()
  assert.equal(body.reply, 'A draft')
  assert.equal(body.posts.length, 6)
  assert.equal(body.posts[0].message.length, 500)
  assert.deepEqual(body.searches, [{ keywords: 'C++', count: 6 }, { keywords: 'group', count: 1 }])
  assert.equal(calls[2].url, api + '/posts/search?keywords=C%2B%2B')
  assert.equal(calls[2].headers.get('authorization'), session)
  const last = calls[5]
  assert.equal(last.url, provider + '/responses')
  assert.equal(last.headers.get('authorization'), 'Bearer test-only')
  assert.doesNotMatch(String(last.body), /test-session|private-media-url/)
  const params = JSON.parse(String(last.body))
  assert.equal(params.tool_choice, 'none')
  assert.equal(params.store, false)
  assert.equal(params.input.at(-1).call_id, 'c2')
  assert.equal(params.input.at(-1).type, 'function_call_output')
  assert.equal(JSON.parse(params.input[2].output).truncated, true)
})

test('record a failed search separately from a successful zero-result search', async t => {
  serve(t, [user(), tool('design'), new Response('', { status: 503 }), tool('art', 'c2'), Response.json([]), answer()])
  const result = await agent(request())
  const data = await result.json()
  assert.deepEqual(data.posts, [])
  assert.deepEqual(data.searches, [{ keywords: 'design', count: 0, failed: true }, { keywords: 'art', count: 0 }])
})

test('expired session during retrieval aborts the model loop', async t => {
  const calls = serve(t, [user(), tool('design'), new Response('', { status: 401 })])
  assert.equal((await agent(request())).status, 401)
  assert.equal(calls.length, 3)
})

test('invalid tools and excess tool requests never execute', async t => {
  const calls = serve(t, [
    user(), tool('art', 'c1', 'publish'), user(), tool(' '),
    user(), tool('art'), Response.json([]), tool('design', 'c2'), Response.json([]), tool('extra', 'c3'),
  ])
  for (let i = 0; i < 3; i++) assert.equal((await agent(request())).status, 502)
  assert.equal(calls.filter(call => call.url.includes('/posts/search')).length, 2)
  assert.equal(calls.length, 10)
})

test('provider errors are sanitized and the rate limit applies to verified accounts', async t => {
  const calls = serve(t, [
    user('jia'), new Response('private-error-details', { status: 401 }),
    user('jia'), generated(), user('jia'), generated(), user('jia'),
  ])
  const result = await image(request(prompt()))
  assert.equal(result.status, 502)
  assert.doesNotMatch(await result.text(), /private-error-details|test-only/)
  assert.equal((await image(request(prompt()))).status, 200)
  assert.equal((await image(request(prompt()))).status, 200)
  assert.equal((await image(request(prompt()))).status, 429)
  assert.equal(calls.length, 7)
})
