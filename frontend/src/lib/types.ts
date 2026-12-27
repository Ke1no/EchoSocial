export type Post = {
  id: string
  user: string
  message: string
  url: string
  type: 'image' | 'video'
  createdAt: string
  contentType: string
}
export type Session = { token: string; username: string; demo: boolean }
export type SearchMode = 'keywords' | 'user'
