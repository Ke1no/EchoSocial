import { readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { openTunnel } from './cloudflare.mjs'
import { directory, makeCode, startSession } from './session.mjs'

const statusFile = join(directory, 'share-status.json')
const controller = new AbortController()
const { signal } = controller
let tunnel, session, timer
function stop(message, error = false) {
  if (signal.aborted) return
  clearTimeout(timer)
  tunnel?.close()
  session?.close()
  controller.abort()
  try {
    if (JSON.parse(readFileSync(statusFile, 'utf8')).pid === process.pid) unlinkSync(statusFile)
  } catch { /* No current share to clear. */ }
  console.log(message)
  process.exitCode = error ? 1 : 0
}
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(name, () => stop('临时分享已停止。'))
}
process.once('exit', () => stop('已关闭。'))

function displayQR(url) {
  // Use npm's bundled QR renderer when installed. No code or URL goes to a QR service.
  try {
    const qr = createRequire(import.meta.url)(join(dirname(process.execPath), 'node_modules', 'npm', 'node_modules', 'qrcode-terminal'))
    qr.generate(url, { small: true }, text => console.log('\n' + text + '\n'))
  } catch { /* The printed URL works without a QR renderer. */ }
}

function localProbe(path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: session.port, path,
      headers: { host: 'echo-invite.localhost' }, signal: AbortSignal.timeout(3000) }, res => {
      res.resume()
      resolve({ status: res.statusCode, marker: res.headers['x-echo-preview'] })
    })
    req.on('error', reject)
    req.end()
  })
}

async function verifyPublicGate(origin, expiresAt, mobileQuery, mobileSeen) {
  const [gate, denied] = await Promise.all([localProbe('/'), localProbe('/backend/health')])
  if (gate.status !== 200 || gate.marker !== 'invite' || denied.status !== 401) {
    throw new Error('本机访问保护检查失败，分享已停止。')
  }
  const mobileURL = origin + '/' + mobileQuery
  console.log('访问保护已通过。请用手机相机扫描下方二维码测试网址，访问码将在连接成功后显示。')
  displayQR(mobileURL)
  console.log('手机测试网址  ' + mobileURL)
  let previous = ''
  // A mobile browser can independently confirm delivery when the host's DNS
  // resolver has not picked up the new hostname. Never send the code in a URL.
  for (let n = 0; Date.now() < expiresAt; n++) {
    signal.throwIfAborted()
    if (mobileSeen()) return 'mobile'
    let info = ''
    const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), redirect: 'manual', cache: 'no-store' }
    const result = await Promise.all([
      fetch(origin + '/?check=' + n, options), fetch(origin + '/backend/health?check=' + n, options),
    ]).catch(err => {
      const reason = err.cause?.code ?? err.name
      info = /^[A-Z_0-9]+$/.test(reason) ? reason : '网络未就绪'
    })
    if (result) {
      const [page, locked] = result
      const [html, access] = await Promise.all([page.text(), locked.text()]).catch(() => ['', ''])
      if (locked.ok && /"status"\s*:\s*"ok"/.test(access)) throw new Error('未通过公网访问保护检查，分享已停止。')
      if (locked.status === 401 && page.status === 200 &&
        (page.headers.get('x-echo-preview') === 'invite' || html.includes('/_invite'))) return 'public'
      info = 'HTTP ' + page.status + '/' + locked.status
    }
    if (mobileSeen()) return 'mobile'
    if (info !== previous || n % 10 === 0) {
      console.log('等待访问码页上线，检测结果为 ' + info + '。请保留窗口。')
      previous = info
      writeFileSync(statusFile, JSON.stringify({ pid: process.pid, url: origin, expiresAt, protected: false,
        mobileURL, diagnostic: info }), { mode: 0o600 })
    }
    for (let j = 0; j < (n < 20 ? 10 : 40) && !mobileSeen(); j++) {
      await delay(250, undefined, { signal })
    }
  }
  throw new Error('链接已到期。')
}

try {
  console.log('正在启动隔离的 EchoSocial 体验版…')
  session = await startSession({ signal, onExit: () => stop('体验服务意外退出，已关闭临时链接。', true) })
  tunnel = await openTunnel({ directory, port: session.port, signal,
    onExit: () => stop('Cloudflare 连接已断开，分享已停止。', true) })
  const code = makeCode()
  const expiresAt = Date.now() + 60 * 60 * 1000
  const mobileQuery = '?visit=' + randomBytes(8).toString('hex')
  let mobile = false
  session.activate({ origin: tunnel.origin, code, expiresAt,
    onMobileVisit: query => { if (query === mobileQuery) mobile = true } })
  timer = setTimeout(() => stop('一小时已到，临时分享已停止。'), 60 * 60 * 1000)
  console.log('正在从公网检查访问码页面和未授权访问保护…')
  const verifiedBy = await verifyPublicGate(tunnel.origin, expiresAt, mobileQuery, () => mobile)
  signal.throwIfAborted()
  const reachable = session.configured && await fetch('https://api.openai.com/v1/models',
    { redirect: 'error', signal: AbortSignal.timeout(5500) }).then(async r => {
    await r.body?.cancel()
    return r.ok || r.status === 401
  }).catch(() => false)
  signal.throwIfAborted()
  // For the local operator only. The code and session cookie stay in memory.
  writeFileSync(statusFile, JSON.stringify({ pid: process.pid, url: tunnel.origin, expiresAt,
    protected: true, verifiedBy, aiConfigured: session.configured, reachable }), { mode: 0o600 })
  console.log('\n分享已开启。请将以下网址和访问码私下发给朋友。\n')
  console.log('网址    ' + tunnel.origin)
  console.log('访问码  ' + code)
  console.log('\n截止    ' + new Date(expiresAt).toLocaleString('zh-CN', { hour12: false }))
  console.log(reachable ? 'AI 已配置，网络可达。整场共 3 次图片和 5 次助手请求，使用会消耗你的 API 额度。'
    : 'AI 未配置或网络不可达。仍可体验注册、浏览、搜索和发帖。')
  console.log('保留此窗口。按 Ctrl+C 提前结束分享。请勿发送 API 密钥。')
} catch (err) {
  if (!signal.aborted) stop('分享未开启。' + (/[\u4e00-\u9fff]/.test(err.message) ? err.message : '请检查本机网络和项目启动环境。'), true)
}
