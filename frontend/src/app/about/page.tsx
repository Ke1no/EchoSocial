import Link from 'next/link'
import { Brand } from '@/components/common'
import { ArrowLeft } from 'lucide-react'

export const metadata = { title: 'Architecture — EchoSocial' }
const paths = [
  ['Accounts and sessions', 'Next.js forwards account requests to the REST API. The API verifies the password and signs a short-lived token. The browser stores it for this tab and the API checks it again on protected requests.'],
  ['Posts and discovery', 'The API reads the author from the session, validates the caption and media, and stores them together. Search accepts a caption keyword or a creator. Only the author can delete the original post.'],
  ['Storage', 'Go runs with a local file store or an Elasticsearch index and private Google Cloud Storage bucket. A loopback Node preview with a separate SQLite database is available on machines without Go.'],
  ['AI Studio', 'The Next.js image route checks the account, prompt and reference file. It sends a generation or edit request to OpenAI. The returned image stays a draft until you publish it.'],
  ['Networking assistant', 'The assistant can search captions twice per request. Its answer, recorded searches and retrieved posts are shown separately. It has no tools for posting or sending messages.'],
]
export default function About() {
  return <>
    <header><div className="topbar container"><Link href="/"><Brand/></Link>
      <Link href="/" className="btn outline"><ArrowLeft size={16}/> Discover</Link>
    </div></header>
    <main className="container">
      <div className="intro"><h1>Architecture</h1><p>How a request travels through EchoSocial</p></div>
      <div className="stack" style={{ maxWidth: 750 }}>{paths.map(([title, description]) => <section key={title} className="stack">
        <hr/><h3>{title}</h3><p>{description}</p>
      </section>)}</div>
    </main>
  </>
}
