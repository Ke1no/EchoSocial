export type AgentInput = { interests: string; goal: string }
export type AgentPost = { id: string; user: string; message: string }
export type AgentResult = {
  reply: string
  searches: { keywords: string; count: number; failed?: boolean }[]
  posts: AgentPost[]
}
