import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createGateway } from './gateway.mjs'

const root = resolve(import.meta.dirname, '../..')
const webRoot = join(root, 'frontend')
const backend = join(root, 'backend')
const next = join(webRoot, 'node_modules', 'next', 'dist', 'bin', 'next')
export const directory = join(root, '.local')
const binary = join(directory, process.platform === 'win32' ? 'echosocial.exe' : 'echosocial')
const local = '127.0.0.1'
const base = port => 'http://' + local + ':' + port
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const makeCode = () => Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join('')

async function listen(server) {
  server.listen(0, local)
  await once(server, 'listening')
  return server.address().port
}

async function unusedPort() {
  const server = createServer()
  const port = await listen(server)
  await new Promise(resolve => server.close(resolve))
  return port
}

function localEnvironment() {
  const env = { NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' }
  for (const name of ['Path', 'PATH', 'SystemRoot', 'WINDIR', 'USERPROFILE', 'HOME', 'TEMP',
    'TMP', 'APPDATA', 'LOCALAPPDATA', 'LANG', 'PATHEXT', 'COMSPEC']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  return env
}

function prepare() {
  mkdirSync(directory, { recursive: true })
  if (realpathSync(directory) !== join(realpathSync(root), '.local')) throw new Error('分享目录必须位于项目内。')
  if (!existsSync(next)) throw new Error('请先运行 Start-EchoSocial.cmd 安装依赖。')
  if (!existsSync(binary)) {
    const build = spawnSync('go', ['build', '-buildvcs=false', '-o', binary, '.'], {
      cwd: backend, windowsHide: true, stdio: 'ignore',
    })
    if (build.status !== 0) throw new Error('无法构建 Go API，请检查 Go 版本。')
  }
  if (!existsSync(join(webRoot, '.next', 'BUILD_ID')) ||
      !existsSync(join(webRoot, '.next', 'server', 'app', 'api', 'ai', 'connection', 'route.js'))) {
    console.log('正在构建分享版网页…')
    const build = spawnSync(process.execPath, [next, 'build'], {
      cwd: webRoot, env: localEnvironment(), windowsHide: true, stdio: 'ignore',
    })
    if (build.status !== 0) throw new Error('分享版网页构建失败。')
  }
}

async function ready(url, check, signal) {
  for (let i = 0; i < 60; i++) {
    signal.throwIfAborted()
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'error' })
      if (r.ok && check(await r.text())) return
    } catch { /* The child may still be binding its port. */ }
    await delay(250)
  }
  throw new Error('体验版没有及时启动。')
}

// One clean storage directory and signing key per invitation. No calls to the
// normal desktop instance or its rewrites. All three listeners use loopback.
export async function startSession({ signal, onExit, test = false }) {
  prepare()
  const data = mkdtempSync(join(directory, 'guest-session-'))
  const children = new Set()
  let gateway, closed = false
  const entrance = createServer({ requestTimeout: 45000, headersTimeout: 15000 }, (req, res) => {
    if (!gateway) { res.writeHead(503, { 'Cache-Control': 'no-store' }); res.end(); return }
    gateway.emit('request', req, res)
  })
  entrance.maxConnections = 48
  function close() {
    if (closed) return
    closed = true
    process.off('exit', close)
    signal.removeEventListener('abort', close)
    gateway = undefined
    entrance.close()
    entrance.closeAllConnections()
    for (const p of children) if (p.exitCode === null && !p.killed) p.kill()
    try {
      const resolved = realpathSync(data)
      if (dirname(resolved) === realpathSync(directory) && /^guest-session-[a-zA-Z0-9]{6}$/.test(basename(resolved))) {
        rmSync(resolved, { recursive: true, maxRetries: 3, retryDelay: 150 })
      }
    } catch { console.warn('临时数据目录未能自动清理。') }
  }
  function launch(file, args, cwd, env) {
    const p = spawn(file, args, { cwd, windowsHide: true, stdio: 'ignore', env: { ...localEnvironment(), ...env } })
    children.add(p)
    const stopped = () => {
      children.delete(p)
      if (!closed) { close(); onExit() }
    }
    p.once('error', stopped)
    p.once('exit', stopped)
  }
  process.once('exit', close)
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const port = await listen(entrance)
    const apiPort = await unusedPort()
    const api = base(apiPort)
    signal.throwIfAborted()
    launch(binary, [], backend, {
      LISTEN_ADDR: local + ':' + apiPort, ALLOWED_ORIGINS: api, STORAGE_MODE: 'local',
      DATA_DIR: data, SEED_DIR: join(backend, 'seed'), JWT_SECRET: randomBytes(32).toString('hex'),
    })
    await ready(api + '/health', text => JSON.parse(text).mode === 'local', signal)
    const webPort = await unusedPort()
    const web = base(webPort)
    signal.throwIfAborted()
    launch(process.execPath, [next, 'start', '--hostname', local, '--port', String(webPort)], webRoot, {
      NETWORKAI_BACKEND_URL: api, NETWORKAI_APP_ORIGIN: web,
      // The isolated integration test never loads a usable API credential.
      ...(test ? { OPENAI_API_KEY: ' ' } : {}),
    })
    await ready(web + '/', text => text.includes('EchoSocial'), signal)
    const status = await fetch(web + '/api/agent', { signal: AbortSignal.timeout(5000), redirect: 'error' })
    const configured = (await status.json()).configured === true
    if (test && configured) throw new Error('Unexpected test credentials.')
    return { port, close, configured, activate({ origin, code, expiresAt, onMobileVisit }) {
      if (closed || gateway) throw new Error('该邀请无法重复使用。')
      gateway = createGateway({ origin, code, expiresAt, api, web, onMobileVisit })
    } }
  } catch (err) { close(); throw err }
}
