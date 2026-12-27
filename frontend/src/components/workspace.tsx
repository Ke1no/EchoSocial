'use client'
import { useCallback, useEffect, useState } from 'react'
import { ArrowDownWideNarrow, Bookmark, Check, ChevronDown, Compass, LogOut, MessageCircleMore, Plus, Search, Sparkles, User, X, Play, Images } from 'lucide-react'
import { ApiError, request, searchPosts, verify, messageOf, type Post, type Session, type SearchMode } from '@/lib/api'
import { Alert, Avatar, Brand, Media, Spinner } from './common'
import { Account, Composer, Detail } from './forms'
import { Assistant, Studio } from './ai-tools'

const topics = ['All posts', 'Photography', 'Illustration', 'Architecture', '3D Art', 'Nature']
const tabs = [
  { name: 'Discover', icon: Compass }, { name: 'AI Studio', icon: Sparkles }, { name: 'Assistant', icon: MessageCircleMore },
] as const
type Tab = typeof tabs[number]['name'] | 'Saved'
type DialogState = 'login' | 'compose' | Post | null
const sessionKey = 'echo.session'
const bookmarkKey = 'echo.bookmarks.'
const ratios = ['.86', '1.18', '.93', '1.12', '1.18', '.89', '1.16', '.86', '1.05', '1.1', '.99', '1.24']
function columnCount() {
  return window.innerWidth < 620 ? 2 : window.innerWidth < 970 ? 3 : 4
}

export function Workspace() {
  const [view, setView] = useState<Tab>('Discover')
  const [session, setSession] = useState<Session>()
  const [ready, setReady] = useState(false)
  const [guest, setGuest] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [draft, setDraft] = useState<File>()
  const [afterAuth, setAfterAuth] = useState(false)
  const [posts, setPosts] = useState<Post[]>([])
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<SearchMode>('keywords')
  const [topic, setTopic] = useState(topics[0])
  const [sort, setSort] = useState('Latest')
  const [cols, setCols] = useState(4)
  const [saved, setSaved] = useState<string[]>([])
  const [busy, setBusy] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const isFeed = view === 'Discover' || view === 'Saved'
  const storageKey = bookmarkKey + (session?.username || 'public')

  function close() { setDialog(null); setAfterAuth(false); setDraft(undefined) }
  function login() { setMenu(false); setDialog('login') }
  const signOut = useCallback((expired = false) => {
    sessionStorage.removeItem(sessionKey)
    setSession(undefined)
    setMenu(false)
    setQuery('')
    setTopic(topics[0])
    setMode('keywords')
    setView('Discover')
    setPosts([])
    setDialog(expired ? 'login' : null)
    setDraft(undefined)
    setAfterAuth(false)
    setToast(expired ? 'Session expired. Sign in again.' : 'Signed out')
  }, [])
  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) signOut(true)
  }, [signOut])
  useEffect(() => {
    const change = () => setCols(columnCount())
    change()
    window.addEventListener('resize', change)
    const closeMenu = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('.account-menu'))) setMenu(false)
    }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', escape)
    let active = true
    const token = sessionStorage.getItem(sessionKey)
    if (token) {
      verify(token).then(s => { if (active) setSession(s) }).catch(() => {
        if (active) sessionStorage.removeItem(sessionKey)
      }).finally(() => { if (active) setReady(true) })
    } else setReady(true)
    return () => {
      active = false
      window.removeEventListener('resize', change)
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  useEffect(() => {
    request('/health').then(r => r.json()).then(d => setGuest(['local', 'preview'].includes(d.mode))).catch(() => setGuest(false))
    request('/api/agent').then(r => r.json()).then(d => setConfigured(d.configured)).catch(() => setConfigured(false))
  }, [refresh])
  useEffect(() => {
    try {
      const list = JSON.parse(localStorage.getItem(storageKey) || '[]')
      setSaved(Array.isArray(list) ? list.filter(id => typeof id === 'string') : [])
    } catch { setSaved([]) }
  }, [storageKey])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3000)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!ready || !isFeed) return
    const c = new AbortController()
    setBusy(true)
    setError('')
    const timer = setTimeout(async () => {
      try {
        const found = await searchPosts(session?.token, mode, query, AbortSignal.any([c.signal, AbortSignal.timeout(20000)]))
        if (!c.signal.aborted) setPosts(found)
      } catch (e) {
        if (!c.signal.aborted) { setError(messageOf(e)); fail(e) }
      } finally { if (!c.signal.aborted) setBusy(false) }
    }, query.trim() ? 220 : 0)
    return () => { c.abort(); clearTimeout(timer) }
  }, [ready, isFeed, session, mode, query, refresh, fail])
  function save(id: string) {
    const add = !saved.includes(id)
    const next = add ? [id, ...saved] : saved.filter(v => v !== id)
    try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { setToast('Storage is unavailable'); return }
    setSaved(next)
    setToast(add ? 'Saved on this device' : 'Removed from saved')
  }
  function go(tab: Tab, text = '', by: SearchMode = 'keywords') {
    setView(tab)
    setQuery(text)
    setMode(by)
    setTopic(topics[0])
    setSort('Latest')
    close()
    setMenu(false)
    window.scrollTo({ top: 0 })
  }
  function creator(name: string) { go('Discover', name, 'user') }
  function compose(file?: File) {
    setDraft(file)
    setMenu(false)
    if (session) setDialog('compose')
    else { setAfterAuth(true); login() }
  }
  function authenticated(s: Session) {
    sessionStorage.setItem(sessionKey, s.token)
    setSession(s)
    setPosts([])
    setDialog(afterAuth ? 'compose' : null)
    setAfterAuth(false)
    setToast(s.demo ? 'Using a guest account' : 'Signed in as @' + s.username)
  }
  const matches = posts.filter(p => (topic === topics[0] || p.message.toLowerCase().includes(topic.toLowerCase())) &&
    (view !== 'Saved' || saved.includes(p.id)))
  if (sort === 'Oldest') matches.reverse()
  const ai = { session, login, configured, fail }
  return <>
    <header><div className="container topbar">
      <button className="home" onClick={() => go('Discover')} aria-label="EchoSocial home"><Brand/></button>
      <nav>{tabs.map(({ name, icon: Icon }) => <button key={name} className={view === name ? 'nav-link active' : 'nav-link'}
        onClick={() => go(name)} aria-current={view === name ? 'page' : undefined}><Icon/>{name}</button>)}</nav>
      <div className="actions">
        <button className={'icon saved-view' + (view === 'Saved' ? ' selected' : '')} title="Saved posts" aria-label="Saved posts"
          onClick={() => go(view === 'Saved' ? 'Discover' : 'Saved')}><Bookmark size={20} fill={view === 'Saved' ? 'currentColor' : 'none'}/></button>
        <div className="divider"/>
        {session ? <div className="account-menu">
          <button className="row" aria-label="Account menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Avatar user={session.username}/><ChevronDown size={14}/>
          </button>
          {menu && <div className="popover stack">
            <strong>{session.demo ? 'Guest session' : '@' + session.username}</strong>
            <button onClick={() => creator(session.username)}><User size={16}/>My posts</button>
            {session.demo && <button onClick={login}>Sign in to an account</button>}
            <button onClick={() => signOut()}><LogOut size={16}/>Sign out</button>
          </div>}
        </div> : <button className="sign-in" onClick={login}>Sign in</button>}
        <button className="btn primary create" onClick={() => compose()} aria-label="Create post"><Plus size={19}/><span>Create</span></button>
      </div>
    </div></header>
    <main className="container">
      {isFeed && <>
        <div className="headline">
          <h1>{view}</h1>
          <div className="searchbox">
            <Search size={20}/>
            <input aria-label="Search posts" placeholder={mode === 'user' ? 'Enter a creator’s username' : 'Search captions…'} value={query} maxLength={mode === 'user' ? 32 : 200}
              onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQuery('') }}/>
            {query && <button className="icon" aria-label="Clear search" onClick={() => setQuery('')}><X size={16}/></button>}
            <div className="divider"/>
            <div className="choice">{mode === 'keywords' ? 'Caption' : 'Creator'}<ChevronDown size={15}/>
              <select aria-label="Search by" value={mode} onChange={e => { setMode(e.target.value as SearchMode); setQuery('') }}>
                <option value="keywords">Caption</option><option value="user">Creator</option>
              </select>
            </div>
          </div>
        </div>
        <div className="filters">
          <div className="topics">{topics.map(name => <button key={name} className={'chip' + (name === topic ? ' active' : '')}
            aria-pressed={name === topic} onClick={() => setTopic(name)}>{name}</button>)}</div>
          <div className="choice sort"><ArrowDownWideNarrow size={17}/>{sort}<ChevronDown size={15}/>
            <select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value)}>
              <option>Latest</option><option>Oldest</option>
            </select>
          </div>
        </div>
        {error ? <div className="empty"><Alert text={error}/><button className="btn outline" onClick={() => setRefresh(v => v + 1)}>Retry</button></div>
          : busy && !posts.length ? <div className="empty" role="status"><Spinner/>Loading posts…</div>
          : !matches.length ? <div className="empty">
            <Images size={38}/><h3>{view === 'Saved' && !saved.length ? 'No saved posts yet' : 'No matching posts'}</h3>
            <p>{view === 'Saved' && !saved.length ? 'Use the bookmark on a post to keep it on this device.' :
              !session && !posts.length && !query ? 'Sign in to explore the community.' : 'Try another topic, caption or creator.'}</p>
            {!session && !posts.length && !query && view === 'Discover' ? <button className="btn primary" onClick={login}>Sign in</button>
              : <button className="btn outline" onClick={() => go('Discover')}>View all posts</button>}
          </div>
          : <div className="gallery" aria-busy={busy}>
            {Array.from({ length: cols }, (_, col) => <div className="column" key={col}>
              {matches.map((p, i) => i % cols !== col ? null : <article className="post" key={p.id}>
                <button className="art" style={{ aspectRatio: ratios[i % ratios.length] }} aria-label={'View ' + p.message.split('\n')[0]} onClick={() => setDialog(p)}>
                  <Media post={p}/>{p.type === 'video' && <span className="play"><Play size={18} fill="white"/></span>}
                </button>
                <div className="caption">
                  <button className="post-title" onClick={() => setDialog(p)}>{p.message.split('\n')[0]}</button>
                  <button className={'icon bookmark' + (saved.includes(p.id) ? ' selected' : '')}
                    aria-label={saved.includes(p.id) ? 'Remove bookmark' : 'Save post'} aria-pressed={saved.includes(p.id)}
                    onClick={() => save(p.id)}><Bookmark size={18} fill={saved.includes(p.id) ? 'currentColor' : 'none'}/></button>
                </div>
                <button className="author" onClick={() => creator(p.user)}><Avatar user={p.user}/>@{p.user}</button>
              </article>)}
            </div>)}
          </div>}
      </>}
      {view === 'AI Studio' && <Studio {...ai} useImage={compose}/>}
      {view === 'Assistant' && <Assistant key={session?.username || 'public'} {...ai} search={q => go('Discover', q)} creator={creator}/>}
    </main>
    <footer className="container"><span>EchoSocial</span><a href="/about">Architecture</a></footer>
    {toast && <div role="status" className="toast"><Check size={16}/>{toast}</div>}
    {dialog === 'login' && <Account close={close} allowGuest={guest && !session} complete={authenticated}/>}
    {dialog === 'compose' && session && <Composer session={session} close={close} initial={draft} fail={fail} complete={p => {
      go('Discover')
      setPosts(old => [p, ...old.filter(item => item.id !== p.id)])
      setRefresh(v => v + 1)
      setToast('Post published')
    }}/>}
    {dialog && typeof dialog === 'object' && <Detail post={dialog} session={session} close={close} fail={fail}
      creator={() => creator(dialog.user)} saved={saved.includes(dialog.id)} save={() => save(dialog.id)} deleted={() => {
        if (saved.includes(dialog.id)) save(dialog.id)
        setPosts(old => old.filter(item => item.id !== dialog.id))
        setRefresh(v => v + 1)
        close()
        setToast('Post deleted')
      }}/>}
  </>
}
