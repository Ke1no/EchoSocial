'use client'

import { useState, type FormEvent } from 'react'
import { ArrowRight, ImagePlus, Upload, Trash2, Bookmark, Download } from 'lucide-react'
import { type Post, type Session, mediaURL, messageOf, publish, removePost, signIn } from '@/lib/api'
import { Alert, Avatar, Brand, Media, Modal, Spinner, usePreview } from './common'

type Close = { close: () => void }
export function Account({ close, allowGuest, complete }: Close & {
  allowGuest: boolean; complete: (session: Session) => void
}) {
  const [signup, setSignup] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (busy) return
    const form = event && new FormData(event.currentTarget)
    if (form && signup && form.get('password') !== form.get('confirm')) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      complete(form
        ? await signIn(signup ? 'register' : 'login', String(form.get('username')), String(form.get('password')))
        : await signIn('demo'))
    } catch (e) { setError(messageOf(e)) } finally { setBusy(false) }
  }
  return <Modal title="Account" close={close} busy={busy}>
    <div className="padded stack">
      <Brand/>
      <h2>{signup ? 'Create an account' : 'Sign in'}</h2>
      <form onSubmit={submit} className="stack">
        <label>Username<input required name="username" placeholder="Your username" autoComplete="username"
          minLength={3} maxLength={32} disabled={busy} /></label>
        <label>Password<input required name="password" type="password" placeholder="At least 8 characters"
          minLength={8} maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} disabled={busy}/></label>
        {signup && <label>Confirm password<input required type="password" name="confirm" autoComplete="new-password"
          placeholder="Repeat your password" disabled={busy} minLength={8} maxLength={128}/></label>}
        <Alert text={error}/>
        <button className="btn primary" disabled={busy}>{busy ? <Spinner/> : signup ? 'Create account' : 'Sign in'}<ArrowRight size={17}/></button>
      </form>
      <button className="link" disabled={busy} onClick={() => { setError(''); setSignup(!signup) }}>
        {signup ? 'Already a member? Sign in' : 'New here? Create an account'}
      </button>
      {allowGuest && <><hr/><button className="btn outline" disabled={busy} onClick={() => submit()}>Try as guest</button>
        <p className="hint">Guest access lasts two hours. Your posts stay visible after you leave, but you lose the ability to delete them.</p></>}
    </div>
  </Modal>
}

const mediaTypes = /\.(jpg|jpeg|gif|png|webp|mp4|mov|webm)$/i
export function Composer({ session, initial, close, complete, fail }: Close & {
  session: Session; initial?: File; complete: (post: Post) => void; fail: (e: unknown) => void
}) {
  const [file, setFile] = useState(initial)
  const [caption, setCaption] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const url = usePreview(file)
  function select(next?: File) {
    if (busy || !next) return
    setFile(undefined)
    if (!mediaTypes.test(next.name)) return setError('Select a supported image or video.')
    if (!next.size || next.size > 20 * 1024 * 1024) return setError('Choose a nonempty file up to 20 MB.')
    setError('')
    setFile(next)
  }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !file || !caption.trim()) return
    setBusy(true)
    setError('')
    try {
      complete(await publish(session.token, caption, file))
    } catch (e) { setError(messageOf(e)); fail(e) } finally { setBusy(false) }
  }
  return <Modal close={close} title="New post" busy={busy}>
    <form onSubmit={submit} className="padded stack">
      <h2>New post</h2>
      <div className="drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); select(e.dataTransfer.files[0]) }}>
        {file && url ? <div className="preview">
          {/\.(mp4|webm|mov)$/i.test(file.name) ? <video controls src={url}/> : <img src={url} alt="Post preview"/>}
          <button type="button" aria-label="Remove file" className="icon" disabled={busy} onClick={() => setFile(undefined)}><Trash2 size={18}/></button>
        </div> : <label className="picker">
          <ImagePlus size={32}/>Select or drop a file
          <small>JPG, PNG, GIF, WebP, MP4, MOV or WebM · up to 20 MB</small>
          <input type="file" name="media_file" aria-label="Select media" accept=".jpg,.jpeg,.gif,.png,.webp,.mp4,.webm,.mov" disabled={busy}
            onChange={e => { select(e.target.files?.[0]); e.target.value = '' }}/>
        </label>}
      </div>
      <label>Caption<textarea name="message" rows={4} required maxLength={2000} disabled={busy} value={caption}
        onChange={e => setCaption(e.target.value)} placeholder="Give your work a title on the first line. Add the story below."/></label>
      <Alert text={error}/>
      <button className="btn primary" disabled={busy || !caption.trim() || !file}>
        {busy ? <Spinner/> : <Upload size={17}/>} {busy ? 'Publishing…' : 'Publish post'}
      </button>
    </form>
  </Modal>
}

export function Detail({ post, session, close, deleted, fail, creator, saved, save }: Close & {
  post: Post; session?: Session; deleted: () => void; fail: (e: unknown) => void
  creator: () => void; saved: boolean; save: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [title, ...rest] = post.message.split('\n')
  async function remove() {
    if (busy || !session) return
    setBusy(true)
    try {
      await removePost(session.token, post.id)
      deleted()
    } catch (e) { setError(messageOf(e)); fail(e) } finally { setBusy(false) }
  }
  return <Modal wide close={close} title="Post details" busy={busy}>
    <div className="detail">
      <div className="fullmedia"><Media post={post} full/></div>
      <div className="padded stack">
        <button className="author" onClick={creator} disabled={busy}><Avatar user={post.user}/>@{post.user}</button>
        <h2>{title}</h2>
        {rest.length > 0 && <p className="story">{rest.join('\n')}</p>}
        <p className="hint">{new Date(post.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}</p>
        <div className="row">
          <button className="btn outline" onClick={save}><Bookmark size={17} fill={saved ? 'currentColor' : 'none'}/>{saved ? 'Saved' : 'Save'}</button>
          <a className="btn outline" href={mediaURL(post)} download={'echo-' + post.id + '.' + (post.contentType.split('/')[1] === 'quicktime' ? 'mov' : post.contentType.split('/')[1])}><Download size={17}/>Download</a>
        </div>
        {session?.username === post.user && (confirm
          ? <><p>Delete this post and its media permanently?</p><div className="row">
            <button className="btn danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Confirm delete'}</button>
            <button className="btn" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button></div></>
          : <button className="link red" onClick={() => setConfirm(true)}>Delete post</button>)}
        <Alert text={error}/>
      </div>
    </div>
  </Modal>
}
