'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { ArrowUpRight, Download, ImagePlus, ScanLine, Sparkles, WandSparkles, UsersRound, X } from 'lucide-react'
import { ApiError, type Session, request, messageOf } from '@/lib/api'
import type { AgentResult } from '@/lib/content-agent'
import { Alert, Spinner, usePreview } from './common'

type AIProps = {
  session?: Session; configured: boolean; login: () => void
  fail: (err: unknown) => void
}
function Access({ session, configured, login }: AIProps) {
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState('')
  async function checkNetwork() {
    setChecking(true)
    setResult('')
    try {
      const response = await request('/api/ai/connection', undefined, { signal: AbortSignal.timeout(10000) })
      const { network } = await response.json()
      setResult(network === 'reachable'
        ? 'OpenAI is reachable. This check does not verify the API key or credits.'
        : network === 'unreachable'
          ? 'The web server cannot reach OpenAI. On Windows, run Start-EchoSocial.cmd, then refresh this tab.'
          : 'The connection returned an unexpected response. Check the server network before generating.')
    } catch {
      setResult('Could not check the connection. Make sure EchoSocial is running and refresh this tab.')
    } finally { setChecking(false) }
  }
  return <>
    {(!session || session.demo) && <p className="notice"><button type="button" className="link" onClick={login}>Sign in</button> with a personal account to use AI.</p>}
    {!configured && <p className="notice">AI is off. Add <code>OPENAI_API_KEY</code> to <code>frontend/.env.local</code> and restart the web server to enable it.</p>}
    {configured && session && !session.demo && <div className="hint">
      <button type="button" className="link" onClick={checkNetwork} disabled={checking}>
        {checking ? 'Checking…' : 'Check OpenAI connection'}
      </button>
      <span role="status">{result ? ' — ' + result : ' (no generation)'}</span>
    </div>}
  </>
}

function useAIFeedback(fail: AIProps['fail']) {
  const [error, setError] = useState('')
  const [limit, setLimit] = useState<{ until: number; message: string }>()
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    if (!limit) return
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((limit.until - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) setLimit(undefined)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [limit])
  function report(e: unknown) {
    if (e instanceof ApiError && e.retryAfter) {
      // A blocked retry never reached OpenAI. Keep the preceding failure visible.
      if (e.code !== 'local_rate_limit') setError('')
      setSeconds(e.retryAfter)
      setLimit({ until: Date.now() + e.retryAfter * 1000, message: e.message })
    } else {
      setError(messageOf(e))
    }
    fail(e)
  }
  return { error, setError, report, notice: limit?.message, seconds }
}

export function Studio(props: AIProps & { useImage: (file: File) => void }) {
  const { session, configured, fail, useImage } = props
  const [reference, setReference] = useState<File>()
  const [prompt, setPrompt] = useState('')
  const [size, setSize] = useState('1024x1024')
  const [image, setImage] = useState('')
  const [busy, setBusy] = useState(false)
  const { error, setError, report, notice, seconds } = useAIFeedback(fail)
  const preview = usePreview(reference)
  function attach(file?: File) {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
      setError('Choose a JPG, PNG or WebP reference up to 10 MB.')
      return
    }
    setReference(file)
    setImage('')
    setError('')
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!session || session.demo || !configured || busy || seconds || !prompt.trim()) return
    setBusy(true)
    try {
      const body = new FormData()
      body.set('prompt', prompt.trim())
      body.set('size', size)
      if (reference) body.set('image', reference)
      const result = await (await request('/api/ai/image', session.token, { method: 'POST', body, signal: AbortSignal.timeout(210000) })).json()
      if (!result?.image?.startsWith('data:image/png;base64,')) throw new Error('Invalid image response.')
      setImage(result.image)
      setError('')
    } catch (e) { report(e) } finally { setBusy(false) }
  }
  async function prepare() {
    const blob = await (await fetch(image)).blob()
    useImage(new File([blob], 'studio.png', { type: 'image/png' }))
  }
  return <>
    <div className="intro"><h1>AI Studio</h1><p>Generate an image or edit a reference. Review it before sharing.</p></div>
    <section className="tool-grid">
      <form onSubmit={submit} className="tool-form stack">
        <label>Prompt<textarea value={prompt} disabled={busy} rows={5} onChange={e => setPrompt(e.target.value)}
          placeholder="A sunlit ceramic vase in cobalt blue, photographed on warm yellow paper…" required maxLength={4000}/></label>
        <label>Aspect ratio<select value={size} disabled={busy} onChange={e => setSize(e.target.value)}>
          <option value="1024x1024">Square · 1:1</option><option value="1536x1024">Landscape · 3:2</option>
          <option value="1024x1536">Portrait · 2:3</option>
        </select></label>
        <div className="stack">
          {reference ? <div className="row ref"><img src={preview} alt="Attached reference"/><span>{reference.name}</span>
            <button type="button" aria-label="Remove reference" className="icon" disabled={busy} onClick={() => setReference(undefined)}><X size={17}/></button>
          </div> : <label className="picker outline"><ImagePlus size={20}/>Add a reference image
            <small>Optional · JPG, PNG or WebP up to 10 MB</small>
            <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => { attach(e.target.files?.[0]); e.target.value = '' }}/>
          </label>}
        </div>
        <Access {...props}/>{!busy && <Alert text={error}/>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <button className="btn primary" disabled={!session || session.demo || !configured || busy || seconds > 0 || !prompt.trim()}>
          {busy ? <Spinner/> : <WandSparkles size={18}/>} {busy ? 'Working…' : seconds ? `Try again in ${seconds}s` : reference ? 'Generate edit' : 'Generate image'}
        </button>
        <p className="hint">Your prompt and reference go to OpenAI when you generate. API charges may apply.</p>
      </form>
      <div className="canvas">
        {busy ? <div className="empty" role="status"><Spinner/>Preparing your image…</div>
          : image ? <><img src={image} alt="Generated image draft"/><div className="row">
            <a className="btn outline" href={image} download="studio.png"><Download size={16}/>Download</a>
            <button className="btn primary" onClick={prepare}>Use in post <ArrowUpRight size={17}/></button>
          </div></>
          : preview ? <><img src={preview} alt="Reference preview"/><span>Reference image</span></>
          : <div className="empty"><ScanLine size={42} strokeWidth={1.3}/><h3>Image preview</h3><p>Your draft will appear here.</p></div>}
      </div>
    </section>
  </>
}

export function Assistant(props: AIProps & { search: (q: string) => void; creator: (user: string) => void }) {
  const { session, configured, fail } = props
  const [goal, setGoal] = useState('')
  const [interests, setInterests] = useState('')
  const [result, setResult] = useState<AgentResult>()
  const { error, setError, report, notice, seconds } = useAIFeedback(fail)
  const [busy, setBusy] = useState(false)
  async function ask(event: FormEvent) {
    event.preventDefault()
    if (!session || session.demo || !configured || busy || seconds || !goal.trim()) return
    setBusy(true)
    setResult(undefined)
    try {
      const r = await request('/api/agent', session.token, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal, interests }),
        signal: AbortSignal.timeout(75000) })
      const data = await r.json()
      if (!data.reply || !Array.isArray(data.posts) || !Array.isArray(data.searches)) throw new Error('Invalid assistant response.')
      setResult(data)
      setError('')
    } catch (e) { report(e) } finally { setBusy(false) }
  }
  return <>
    <div className="intro"><h1>Networking assistant</h1><p>Find creators through their posts and draft an introduction.</p></div>
    <section className="tool-grid">
      <form className="tool-form stack" onSubmit={ask}>
        <label>Interests<input value={interests} onChange={e => setInterests(e.target.value)} maxLength={200} disabled={busy} placeholder="Film photography, street portraits…"/></label>
        <label>What would you like to do?<textarea rows={6} value={goal} onChange={e => setGoal(e.target.value)} maxLength={2000} required disabled={busy}
          placeholder="Find a photographer looking for a partner and help me introduce myself."/></label>
        <Access {...props}/>{!busy && <Alert text={error}/>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <button disabled={busy || seconds > 0 || !goal.trim() || !configured || !session || session.demo} className="btn primary">
          <Sparkles size={17}/>{busy ? 'Working…' : seconds ? `Try again in ${seconds}s` : 'Ask assistant'}
        </button>
        <p className="hint">This sends your request and matching captions to OpenAI. Interests apply only to this request. No messages are sent to creators.</p>
      </form>
      <div className="canvas">
        {busy ? <p className="empty" role="status"><Spinner/>Preparing your answer…</p>
          : result ? <div className="response stack" aria-live="polite">
            <h3>Suggestion</h3><p className="story">{result.reply}</p><hr/>
            <h3>Search activity</h3>
            {result.searches.length === 0 && <p>No search was used.</p>}
            {result.searches.map((s, i) => <button key={i} className="link" onClick={() => props.search(s.keywords)}>
              {s.keywords} · {s.failed ? 'Search failed' : s.count + ' retrieved'} <ArrowUpRight size={15}/>
            </button>)}
            <h3>Retrieved posts</h3>
            {!result.posts.length && <p>No posts retrieved.</p>}
            {result.posts.map(p => <article key={p.id}><p className="story">{p.message}</p>
              <button className="link" onClick={() => props.creator(p.user)}>@{p.user}</button></article>)}
          </div> : <div className="empty"><UsersRound size={42} strokeWidth={1.4}/><h3>Looking for a collaborator?</h3>
            <p>Try a caption search while you plan your introduction.</p>
            <div className="row">{['Photography', 'Architecture', 'Illustration'].map(q => <button key={q} className="chip" onClick={() => props.search(q)}>{q}</button>)}</div>
          </div>}
      </div>
    </section>
  </>
}
