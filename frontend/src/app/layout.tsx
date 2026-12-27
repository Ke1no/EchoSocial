import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'EchoSocial — Discover',
  description: 'Discover visual work, meet the people behind it and share your own.',
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
