import { json } from '../../../../lib/server/ai-http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Check the actual web server's outbound connection without sending a key,
// session, prompt or generation request. A 401 is expected without a key.
async function probe() {
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      method: 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(6000),
    })
    await response.body?.cancel()
    return response.status === 401 || response.ok ? 'reachable' : 'unexpected_response'
  } catch {
    return 'unreachable'
  }
}

let recent: { until: number; check: ReturnType<typeof probe> } | undefined

export async function GET(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'Use EchoSocial.' }, 403)
  const now = Date.now()
  if (!recent || now >= recent.until) recent = { until: now + 15_000, check: probe() }
  return json({ network: await recent.check })
}
