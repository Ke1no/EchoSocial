// Start only on loopback. Use Docker Compose for a portable Go environment.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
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
const temporary = process.argv.includes('--temporary')
const marker = join(local, 'temporary-server.pid')
const children = new Set()
let closing = false

// Keep the Windows double-click path independent of Git and the build cache
// when the locally built API is current. Developer launches still rebuild.
function currentDesktopAPI() {
  if (!windows || !open || !existsSync(portable)) return false
  const built = statSync(portable).mtimeMs
  function unchanged(dir) {
    return readdirSync(dir, { withFileTypes: true }).every(entry => {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['data', '.data', 'seed'].includes(entry.name)) return true
        return statSync(file).mtimeMs <= built && unchanged(file)
      }
      return !/\.go$|^go\.(mod|sum)$/.test(entry.name) || statSync(file).mtimeMs <= built
    })
  }
  return unchanged(backend)
}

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

// A temporary production server can yield to a desktop launch. Only the
// original launcher stops its children. The desktop never kills another PID.
function allowDesktopStart() {
  mkdirSync(local, { recursive: true })
  writeFileSync(marker, String(process.pid))
  const timer = setInterval(() => {
    if (!existsSync(marker)) {
      clearInterval(timer)
      shutdown()
    }
  }, 300)
  timer.unref()
}

async function releaseTemporaryServer() {
  console.log('Waiting for the temporary EchoSocial instance to close...')
  rmSync(marker, { force: true })
  for (let i = 0; i < 40; i++) {
    await delay(250)
    const checks = await Promise.allSettled([checkPort(apiPort), checkPort(webPort)])
    if (checks.every(result => result.status === 'fulfilled')) return
  }
  throw new Error('The previous server is still running. Close its window before starting again.')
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
  if (temporary && !production) throw new Error('Use --temporary with --production.')
  console.log('Checking local services...')
  let running = await healthy(web + '/backend/health', '"status":"ok"') && await healthy(web, 'EchoSocial')
  if (running && open && existsSync(marker)) {
    await releaseTemporaryServer()
    running = false
  }
  if (!running) {
    await Promise.all([checkPort(apiPort), checkPort(webPort)])
    if (existsSync(marker)) rmSync(marker, { force: true })
    const env = {
      PORT: '', LISTEN_ADDR: host + ':' + apiPort, PREVIEW_PORT: String(apiPort),
      ALLOWED_ORIGINS: web + ',http://localhost:' + webPort,
    }
    const version = spawnSync('go', ['version'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, GOTOOLCHAIN: 'local' } })
    const toolchain = /go1\.(\d+)/.exec(version.stdout || '')
    if (!preview && currentDesktopAPI()) {
      console.log('Using the current local Go build.')
    } else if (!preview && toolchain && Number(toolchain[1]) >= 25) {
      mkdirSync(local, { recursive: true })
      console.log('Building the Go API. The first build may take a minute...')
      const build = spawnSync('go', ['build', '-buildvcs=false', '-o', portable, '.'], { cwd: backend, stdio: 'inherit', windowsHide: true })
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
      console.log('Building the web app...')
      const build = spawnSync(process.execPath, [next, 'build'], {
        cwd: frontend, env: { ...process.env, ...webEnv }, stdio: 'inherit', windowsHide: true,
      })
      if (build.status !== 0) throw new Error('Web build failed.')
    }
    console.log('Starting the web app at ' + web + ' ...')
    launch(process.execPath, [next, production ? 'start' : 'dev', '--hostname', host, '--port', String(webPort)], frontend, webEnv)
    await waitReady(web, 'EchoSocial')
    await waitReady(web + '/backend/health', '"status":"ok"')
    if (temporary) allowDesktopStart()
  }
  console.log('EchoSocial is ready at ' + web + (running ? '' : '   (Ctrl+C to stop)'))
  if (windows && open) {
    const opener = spawn('explorer.exe', [web], { detached: true, stdio: 'ignore', windowsHide: true })
    opener.on('error', () => console.log('Open ' + web + ' in your browser.'))
    opener.unref()
  }
}
process.once('SIGINT', () => shutdown())
process.once('SIGTERM', () => shutdown())
start().catch(e => { if (!closing) { console.error(e.message); shutdown(1) } })
