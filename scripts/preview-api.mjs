// Loopback developer preview for machines without Go. Its data and tokens are
// intentionally separate from the Go service. Never deploy this process.
import { createServer } from 'node:http'
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const root = resolve(import.meta.dirname, '..')
const dir = process.env.ECHOSOCIAL_PREVIEW_DIR || join(root, '.preview-data')
const seed = process.env.SEED_DIR || join(root, 'backend', 'seed')
const origins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
  .split(',').map(url => url.trim().replace(/\/$/, ''))
const maxMedia = 20 << 20
const hex = n => randomBytes(n).toString('hex')
const validName = /^[a-z0-9_.-]{3,32}$/
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }

mkdirSync(dir, { recursive: true, mode: 0o700 })
const db = new DatabaseSync(join(dir, 'preview.sqlite'))
db.exec('CREATE TABLE IF NOT EXISTS secrets (id INTEGER PRIMARY KEY, key BLOB NOT NULL);' +
  'CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY, salt TEXT, hash BLOB);' +
  'CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, user TEXT, message TEXT, createdAt TEXT,' +
  ' contentType TEXT, media BLOB, featured INTEGER)')
db.prepare('INSERT OR IGNORE INTO secrets VALUES (1, ?)').run(randomBytes(32))
const key = db.prepare('SELECT key FROM secrets WHERE id=1').get().key
const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString('base64url')
const sign = data => createHmac('sha256', key).update(data).digest('base64url')

function issue(username, hours) {
  const claims = { username, iss: 'echosocial', exp: Math.floor(Date.now() / 1000) + hours * 3600 }
  const input = header + '.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
  return input + '.' + sign(input)
}

function authenticate(req) {
  const token = req.headers.authorization?.match(/^Bearer ([\w.-]{1,1024})$/)?.[1]
  const [head, payload, sig, extra] = token?.split('.') ?? []
  if (head === header && payload && sig?.length === 43 && extra === undefined &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(sign(head + '.' + payload)))) {
    const user = JSON.parse(Buffer.from(payload, 'base64url'))
    if (user.iss === 'echosocial' && user.exp > Date.now() / 1000 && validName.test(user.username)) {
      return user.username
    }
  }
  fail(401, 'Sign in again.')
}

async function body(req, max) {
  const chunks = []
  let size = 0
  if (Number(req.headers['content-length']) > max) fail(413, 'Request too large.')
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > max) fail(413, 'Request too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function parseJSON(req, fields, max = 4096) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'])) fail(415, 'Send JSON.')
  const bytes = await body(req, max)
  let data
  try { data = JSON.parse(bytes) } catch { fail(400, 'Invalid JSON.') }
  if (!data || Array.isArray(data) || typeof data !== 'object' ||
      Object.keys(data).some(k => !fields.includes(k) || typeof data[k] !== 'string')) {
    fail(400, 'Invalid fields.')
  }
  return data
}

async function account(req, register) {
  const data = await parseJSON(req, ['username', 'password'])
  const username = (data.username || '').trim().toLowerCase()
  const password = data.password || ''
  if (!validName.test(username) || username.startsWith('guest-')) fail(400, 'Invalid username.')
  if (!password.trim() || [...password].length < 8 || [...password].length > 128) {
    fail(400, 'Use a password with 8–128 characters.')
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (register && user) fail(409, 'Username already taken.')
  const salt = user?.salt || hex(16)
  const hash = scryptSync(password, salt, 32)
  if (register) {
    db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(username, salt, hash)
    return { username }
  }
  if (!user?.hash || !timingSafeEqual(hash, user.hash)) fail(401, 'Incorrect username or password.')
  return issue(username, 24)
}

// Read image dimensions without decoding pixels or trusting the client MIME.
function jpegSize(b) {
  if (b[0] !== 255 || b[1] !== 216) return 0
  for (let i = 2; i + 9 < b.length && b[i] === 255;) {
    const marker = b[i + 1]
    if (marker === 255) { i++; continue }
    const n = b.readUInt16BE(i + 2)
    if (n < 2 || i + n + 2 > b.length) break
    if ([192, 193, 194].includes(marker) && n >= 8) {
      return b.readUInt16BE(i + 5) * b.readUInt16BE(i + 7)
    }
    i += n + 2
  }
  return 0
}

function mime(name, b) {
  const ext = extname(name).toLowerCase()
  if (b.length > maxMedia) fail(413, 'Media exceeds 20 MiB.')
  if (b.length < 12) fail(400, 'Invalid media.')
  const valid = n => n > 0 && n <= 80_000_000
  const tag = (i, n = 4) => b.toString('latin1', i, i + n)
  if (ext === '.png' && b.length >= 33 && b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      tag(12) === 'IHDR' && valid(b.readUInt32BE(16) * b.readUInt32BE(20))) return 'image/png'
  if (['.jpg', '.jpeg'].includes(ext) && valid(jpegSize(b))) return 'image/jpeg'
  if (ext === '.gif' && /^GIF8[79]a$/.test(tag(0, 6)) &&
      valid(b.readUInt16LE(6) * b.readUInt16LE(8))) return 'image/gif'
  if (ext === '.webp' && b.length >= 20 && tag(0) === 'RIFF' && tag(8, 6) === 'WEBPVP' &&
      b.readUInt32LE(4) + 8 === b.length) return 'image/webp'
  if (ext === '.webm' && b.readUInt32BE() === 0x1a45dfa3) return 'video/webm'
  const box = b.readUInt32BE()
  if (box >= 16 && box <= b.length && tag(4) === 'ftyp') {
    if (ext === '.mov' && tag(8) === 'qt  ') return 'video/quicktime'
    if (['.mp4', '.mov'].includes(ext)) {
      for (let i = 8; i < box; i += 4) if (i !== 12 && tag(i, 3) === 'mp4') return 'video/mp4'
    }
  }
  fail(400, 'Choose a valid JPEG, PNG, GIF, WebP, MP4, MOV or WebM file.')
}

function post(row) {
  return { ...row, type: row.contentType.split('/')[0], url: '/media/' + row.id }
}

function addPost(user, message, file, bytes, age = 0) {
  const id = hex(16)
  if (!message || [...message].length > 2000) fail(400, 'Caption must contain 1–2000 characters.')
  const contentType = mime(file, bytes)
  const createdAt = new Date(Date.now() - age * 3600_000).toISOString()
  db.prepare('INSERT INTO posts VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, user, message, createdAt, contentType, bytes, Number(age > 0))
  return post({ id, user, message, createdAt, contentType })
}

if (seed !== 'off' && existsSync(join(seed, 'posts.json')) &&
    !db.prepare('SELECT 1 FROM users UNION ALL SELECT 1 FROM posts LIMIT 1').get()) {
  const items = JSON.parse(readFileSync(join(seed, 'posts.json'), 'utf8').replace(/^\uFEFF/, ''))
  db.exec('BEGIN')
  try {
    items.forEach(({ user, message, file }, i) => {
      user = user.toLowerCase()
      if (!validName.test(user) || user.startsWith('guest-') || basename(file) !== file) {
        throw new Error('Invalid seed at index ' + i)
      }
      db.prepare('INSERT OR IGNORE INTO users (username) VALUES (?)').run(user)
      addPost(user, message.trim(), file, readFileSync(join(seed, file)), i + 1)
    })
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

async function publish(req, username) {
  const type = req.headers['content-type']
  if (!/^multipart\/form-data;/i.test(type)) fail(400, 'Send a multipart caption and file.')
  const data = await body(req, maxMedia + (64 << 10))
  const form = await new Response(data, { headers: { 'Content-Type': type } }).formData()
    .catch(() => fail(400, 'Invalid multipart request.'))
  const message = form.get('message')
  const file = form.get('media_file')
  if (typeof message !== 'string' || !(file instanceof File) || [...form].length !== 2) {
    fail(400, 'Send one message and one media_file.')
  }
  return addPost(username, message.trim(), file.name, Buffer.from(await file.arrayBuffer()))
}

function media(req, res, id) {
  const row = db.prepare('SELECT media, contentType FROM posts WHERE id = ?').get(id)
  if (!row) fail(404, 'Post not found.')
  const length = row.media.length
  let start = 0, end = length - 1
  const range = req.headers.range
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match?.[1]) {
      start = Number(match[1])
      if (match[2]) end = Math.min(end, Number(match[2]))
    } else if (match?.[2]) start = Math.max(0, length - Number(match[2]))
    else start = length
    if (start > end) {
      res.setHeader('Content-Range', 'bytes */' + length)
      fail(416, 'Invalid range.')
    }
    res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + length)
  }
  res.writeHead(range ? 206 : 200, {
    'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': row.contentType,
    'Content-Security-Policy': "default-src 'none'; sandbox",
  })
  res.end(row.media.subarray(start, end + 1))
}

const columns = 'SELECT id, user, message, createdAt, contentType FROM posts '
async function route(req, res) {
  const { pathname: path, searchParams: params } = new URL(req.url, 'http://127.0.0.1')
  const method = req.method === 'HEAD' ? 'GET' : req.method
  const send = (data, code = 200) => {
    const text = typeof data === 'string'
    res.writeHead(code, { 'Content-Type': text ? 'text/plain; charset=utf-8' : 'application/json' })
    res.end(text ? data : JSON.stringify(data))
  }
  const origin = req.headers.origin
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host)) fail(403, 'Invalid local host.')
  if (origin) {
    if (!origins.includes(origin) && origin !== 'http://' + req.headers.host) fail(403, 'Origin not allowed.')
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range')
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges')
  }
  if (method === 'OPTIONS') return res.writeHead(204).end()
  if (path === '/health' && method === 'GET') return send({ status: 'ok', mode: 'preview' })
  if (path === '/users' && method === 'POST') return send(await account(req, true), 201)
  if (path === '/auth/login' && method === 'POST') return send(await account(req, false))
  if (path === '/auth/demo' && method === 'POST') return send(issue('guest-' + hex(8), 2))
  if (path === '/upload') {
    if (method !== 'POST') fail(405, 'Use POST.')
    const fields = ['id', 'message', 'user', 'type', 'url', 'contentType', 'createdAt']
    const { message } = await parseJSON(req, fields, 64 << 10)
    if (!message?.trim() || [...message].length > 2000) fail(400, 'Invalid message.')
    return send('Post received: ' + message + '\n')
  }
  if (path === '/posts/featured' && method === 'GET') {
    return send(db.prepare(columns + 'WHERE featured = 1 ORDER BY createdAt DESC').all().map(post))
  }
  if (path.startsWith('/media/') && method === 'GET') return media(req, res, path.slice(7))
  const username = authenticate(req)
  if (path === '/auth/me' && method === 'GET') return send({ username, demo: username.startsWith('guest-') })
  if (path === '/posts' && method === 'POST') return send(await publish(req, username), 201)
  if (path === '/posts/search' && method === 'GET') {
    const user = (params.get('user') || '').trim().toLowerCase()
    const keywords = user ? '' : (params.get('keywords') || '').trim().toLowerCase()
    if (Buffer.byteLength(user) > 128 || [...keywords].length > 200) fail(400, 'Search is too long.')
    const rows = db.prepare(columns + 'ORDER BY createdAt DESC, rowid DESC').iterate()
    const found = []
    for (const row of rows) {
      if (user ? row.user === user : row.message.toLowerCase().includes(keywords)) found.push(post(row))
      if (found.length === 100) break
    }
    return send(found)
  }
  if (path.startsWith('/posts/') && method === 'DELETE') {
    const id = path.slice(7)
    const row = db.prepare('SELECT user FROM posts WHERE id = ?').get(id)
    if (!row) fail(404, 'Post not found.')
    if (row.user !== username) fail(403, 'Only the author can delete this post.')
    db.prepare('DELETE FROM posts WHERE id = ?').run(id)
    return res.writeHead(204).end()
  }
  fail(404, 'Resource not found.')
}

const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Vary', 'Origin')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  route(req, res).catch(error => {
    req.resume()
    if (error.status === 401) res.setHeader('WWW-Authenticate', 'Bearer')
    res.writeHead(error.status || 500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: error.status ? error.message : 'Preview storage unavailable.' }))
  })
})
server.requestTimeout = 45_000
server.listen(Number(process.env.PREVIEW_PORT || 8092), '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port
  console.log('EchoSocial preview API listening at ' + url)
  process.send?.({ url })
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => { db.close(); process.exit(0) }))
}
