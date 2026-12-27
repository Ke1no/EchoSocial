import type { NextConfig } from 'next'

const backend = (process.env.NETWORKAI_BACKEND_URL || 'http://127.0.0.1:8080').replace(/\/+$/, '')
const config: NextConfig = {
  output: process.env.ECHOSOCIAL_STANDALONE === '1' ? 'standalone' : undefined,
  devIndicators: false,
  experimental: { proxyClientMaxBodySize: '22mb' },
  async rewrites() {
    return [{ source: '/backend/:path*', destination: `${backend}/:path*` }]
  },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
    ] }]
  },
}
export default config
