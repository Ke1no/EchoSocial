'use client'
import { useEffect, useRef, useState } from 'react'
import { X, LoaderCircle, ImageOff } from 'lucide-react'
import { mediaURL, type Post } from '@/lib/api'

export function Brand() {
  return <span className="brand"><svg aria-hidden viewBox="0 0 40 40" fill="none">
    <path d="M3 17v6m8-14v22m9-27v32m9-25v18m8-13v8" stroke="currentColor" strokeWidth="5" strokeLinecap="round"/>
  </svg>EchoSocial</span>
}
export function Spinner() { return <LoaderCircle className="spin" size={18} aria-label="Loading" /> }
export function Alert({ text }: { text?: string }) {
  return text ? <p className="error" role="alert">{text}</p> : null
}
export function Modal({ title, close, children, wide = false, busy = false }: {
  title: string; close: () => void; children: React.ReactNode; wide?: boolean; busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title}
    onCancel={e => { e.preventDefault(); if (!busy) close() }}
    onClick={e => { if (e.target === ref.current && !busy) close() }}>
    <div className="dialog-inner">
      <button type="button" className="icon close" aria-label="Close" onClick={close} disabled={busy}><X size={20} /></button>
      {children}
    </div>
  </dialog>
}
export function Avatar({ user }: { user: string }) {
  const key = Array.from(user).reduce((n, c) => n + c.charCodeAt(0), 0)
  return <span className={'avatar tone' + (key % 7)} aria-hidden>{user.slice(0, 1).toUpperCase()}</span>
}
export function Media({ post, full = false }: { post: Post; full?: boolean }) {
  const [failed, setFailed] = useState(false)
  const url = mediaURL(post)
  if (failed) return <span className="failed"><ImageOff/>Media unavailable</span>
  return post.type === 'video'
    ? <video src={url} playsInline muted={!full} controls={full} preload="metadata" onError={() => setFailed(true)}/>
    : <img src={url} alt={post.message.split('\n')[0]} loading={full ? 'eager' : 'lazy'} onError={() => setFailed(true)} />
}
export function usePreview(file?: File) {
  const [url, setURL] = useState('')
  useEffect(() => {
    if (!file) { setURL(''); return }
    const src = URL.createObjectURL(file)
    setURL(src)
    return () => URL.revokeObjectURL(src)
  }, [file])
  return url
}
