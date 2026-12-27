import { json } from '../../../lib/server/ai-http'
import { handleAgentRequest } from '../../../lib/server/content-agent'

export const runtime = 'nodejs'
export const maxDuration = 75

export function GET() {
  return json({ configured: Boolean(process.env.OPENAI_API_KEY?.trim()) })
}

export async function POST(request: Request) {
  return handleAgentRequest(request)
}
