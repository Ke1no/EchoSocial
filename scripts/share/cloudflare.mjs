import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, mkdtemp, readFile, rmdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'

const version = '2026.12.2'
const digest = '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'
const asset = `https://github.com/cloudflare/cloudflared/releases/download/${version}/cloudflared-windows-amd64.exe`
const hosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com'])
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

async function download() {
  let url = new URL(asset)
  const signal = AbortSignal.timeout(90_000)
  for (let i = 0; i < 4; i++) {
    if (url.protocol !== 'https:' || !hosts.has(url.host) || url.username || url.password) break
    const res = await fetch(url, { signal, redirect: 'manual' })
    if (res.status === 200) return new Uint8Array(await res.arrayBuffer())
    await res.body?.cancel()
    const location = res.headers.get('location')
    if (!location || ![301, 302, 303, 307, 308].includes(res.status)) break
    url = new URL(location, url)
  }
  throw new Error('下载失败')
}

async function verifiedBinary(directory) {
  const file = join(directory, `cloudflared-${version}-windows-amd64.exe`)
  const stat = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!stat) {
    console.log('正在从 Cloudflare 官方 GitHub 下载临时分享工具…')
    const bytes = await download().catch(() => {
      throw new Error('无法下载 Cloudflare 分享工具，请检查能否访问 GitHub。')
    })
    if (hash(bytes) !== digest) throw new Error('下载文件的 SHA-256 校验失败，已取消启动。')
    await writeFile(file, bytes, { flag: 'wx', mode: 0o700 })
  }
  if (!(await lstat(file)).isFile() || hash(await readFile(file)) !== digest) {
    throw new Error('本地 Cloudflare 分享工具校验失败，已取消启动。')
  }
  console.log('Cloudflare 分享工具校验通过，正在连接…')
  return file
}

// Keep cloudflared's config search and child environment separate from the
// user's normal profile, saved tunnels and application credentials.
export async function openTunnel({ directory, port, onExit, signal }) {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('此启动器需要 64 位 Windows。')
  }
  if (!isAbsolute(directory) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('分享目录或端口无效。')
  }
  signal?.throwIfAborted()
  const binary = await verifiedBinary(directory)
  signal?.throwIfAborted()
  const home = await mkdtemp(join(directory, 'tunnel-'))
  const child = spawn(binary, [
    'tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', '--http-host-header', 'echo-invite.localhost',
    '--url', `http://127.0.0.1:${port}`,
  ], {
    cwd: home, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
      HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
    },
  })
  return new Promise((resolve, reject) => {
    let ready = false
    let closed = false
    let origin
    let registered = false
    const timer = setTimeout(() => stop('Cloudflare 连接超时，临时分享已停止。'), 60_000)
    function close() { stop('临时分享已停止。') }
    function stop(message, unexpected = false) {
      if (closed) return
      closed = true
      clearTimeout(timer)
      process.off('exit', close)
      signal?.removeEventListener('abort', close)
      if (!child.killed && child.pid && child.exitCode === null) child.kill()
      if (!ready) reject(new Error(message))
      else if (unexpected) onExit?.()
    }
    process.once('exit', close)
    child.once('error', () => stop('无法运行 Cloudflare 分享工具。', true))
    child.once('close', () => {
      void rmdir(home).catch(() => {})
      stop('Cloudflare 连接已结束。', true)
    })
    signal?.addEventListener('abort', close, { once: true })
    if (signal?.aborted) close()
    // Parse the assigned hostname and registration, never echo the CLI logs.
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input, crlfDelay: Infinity }).on('line', line => {
        if (closed || ready) return
        const match = line.match(/(?:^|[\s|"])(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)\/?(?=[\s|"]|$)/)
        if (match && match[1] !== 'https://api.trycloudflare.com') origin = match[1]
        if (line.includes('Registered tunnel connection')) registered = true
        if (registered && origin) {
          clearTimeout(timer)
          ready = true
          resolve({ origin, close })
        }
      })
    }
  })
}
