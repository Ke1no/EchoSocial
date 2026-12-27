// Start only on loopback. Use Docker Compose for a portable Go environment.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const backend = join(root, 'backend')
const frontend = join(root, 'frontend')
const local = join(root, '.local')
const next = join(frontend, 'node_modules', 'next', 'dist', 'bin', 'next')
const host = '127.0.0.1'
const apiPort = 8092
const webPort = 3002
const api = 'http://' + host + ':' + apiPort
const web = 'http://' + host + ':' + webPort
const windows = process.platform === 'win32'
const portable = join(local, windows ? 'echosocial.exe' : 'echosocial')
const preview = process.argv.includes('--preview')
const production = process.argv.includes('--production')
const open = process.argv.includes('--open')
const children = new Set()
let closing = false

function shutdown(code = 0) {
  if (closing) return
  closing = true
  process.exitCode = code
  for (const child of children) {
    child.kill('SIGTERM')
  }
}
function launch(cmd, args, cwd, extra) {
  const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: 'inherit', env: { ...process.env, ...extra } })
  children.add(child)
  child.on('error', err => { console.error(err.message); shutdown(1) })
  child.on('exit', code => { children.delete(child); if (!closing) shutdown(code ?? 1) })
}
function checkPort(port) {
  return new Promise((ok, fail) => {
    const probe = createServer()
    probe.once('error', () => fail(new Error('Port ' + port + ' is busy. Close the other local server before restarting.')))
    probe.listen(port, host, () => probe.close(ok))
  })
}
async function healthy(url, expected) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2200), redirect: 'error' })
    return res.ok && (await res.text()).includes(expected)
  } catch { return false }
}
async function waitReady(url, expected) {
  for (let i = 0; i < 70 && !closing; i++) {
    if (await healthy(url, expected)) return
    await delay(350)
  }
  throw new Error('Server did not start at ' + url)
}

async function start() {
  if (!existsSync(next)) throw new Error('Run npm ci --prefix frontend once, then start again.')
  const running = await healthy(web + '/backend/health', '"status":"ok"') && await healthy(web, 'EchoSocial')
  if (!running) {
    await Promise.all([checkPort(apiPort), checkPort(webPort)])
    const env = {
      PORT: '', LISTEN_ADDR: host + ':' + apiPort, PREVIEW_PORT: String(apiPort),
      ALLOWED_ORIGINS: web + ',http://localhost:' + webPort,
    }
    const version = spawnSync('go', ['version'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GOTOOLCHAIN: 'local' } })
    const toolchain = /go1\.(\d+)/.exec(version.stdout || '')
    if (!preview && toolchain && Number(toolchain[1]) >= 25) {
      mkdirSync(local, { recursive: true })
      const build = spawnSync('go', ['build', '-o', portable, '.'], { cwd: backend, stdio: 'inherit', windowsHide: true })
      if (build.status !== 0) throw new Error('Go build failed. Run with --preview to use the local SQLite server.')
    }
    if (!preview && existsSync(portable)) {
      console.log('Starting the Go API.')
      launch(portable, [], backend, env)
    } else {
      console.log('Using the Node / SQLite preview with separate local data.')
      launch(process.execPath, [join(root, 'scripts', 'preview-api.mjs')], root, env)
    }
    await waitReady(api + '/health', '"status":"ok"')
    const webEnv = { NETWORKAI_BACKEND_URL: api, NEXT_TELEMETRY_DISABLED: '1' }
    if (production) {
      const build = spawnSync(process.execPath, [next, 'build'], {
        cwd: frontend, env: { ...process.env, ...webEnv }, stdio: 'inherit', windowsHide: true,
      })
      if (build.status !== 0) throw new Error('Web build failed.')
    }
    launch(process.execPath, [next, production ? 'start' : 'dev', '--hostname', host, '--port', String(webPort)], frontend, webEnv)
    await waitReady(web, 'EchoSocial')
    await waitReady(web + '/backend/health', '"status":"ok"')
  }
  console.log('EchoSocial is ready at ' + web + (running ? '' : '   (Ctrl+C to stop)'))
  if (windows && open) {
    const opener = spawn('explorer.exe', [web], { detached: true, stdio: 'ignore', windowsHide: true })
    opener.unref()
  }
}
process.once('SIGINT', () => shutdown())
process.once('SIGTERM', () => shutdown())
start().catch(e => { if (!closing) { console.error(e.message); shutdown(1) } })
