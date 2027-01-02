'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cx } from '@/components/ui'

type Alert = { id: number; kind: string; title: string; body: string; url: string | null; created_at: string; read_at: string | null }

function ago(iso: string): string {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.round(mins / 60)
  if (h < 24) return `${h} h ago`
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/**
 * The bell in the header: your recent alerts (supabase/inbox.sql), live, with an unread count.
 * Opening an alert marks it read and goes to its page.
 */
export default function InboxBell({ supabase, userId }: { supabase: SupabaseClient; userId: string }) {
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    const load = () =>
      supabase
        .from('inbox')
        .select('id, kind, title, body, url, created_at, read_at')
        .order('id', { ascending: false })
        .limit(30)
        .then(({ data }) => {
          if (live && data) setAlerts(data as Alert[])
        })
    const channel = supabase
      .channel(`inbox_${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inbox', filter: `user_id=eq.${userId}` }, () => void load())
      .subscribe((s) => s === 'SUBSCRIBED' && void load())
    void load()
    return () => {
      live = false
      void supabase.removeChannel(channel)
    }
  }, [supabase, userId])

  // close on Escape or a click outside
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onClick)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onClick)
    }
  }, [open])

  const unread = alerts.filter((a) => !a.read_at).length
  const markRead = (id: number | null) => {
    const now = new Date().toISOString()
    setAlerts((all) => all.map((a) => (id == null || a.id === id ? { ...a, read_at: a.read_at ?? now } : a)))
    void supabase.rpc('inbox_mark_read', { p_id: id })
  }

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={unread ? `Alerts, ${unread} unread` : 'Alerts'}
        className="relative grid h-10 w-10 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden="true" className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div role="dialog" aria-label="Alerts" className="fixed inset-x-2 top-16 z-50 max-h-[70dvh] overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-96">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5">
            <h2 className="text-sm font-bold text-white">Alerts</h2>
            {unread > 0 && (
              <button type="button" onClick={() => markRead(null)} className="text-xs font-semibold text-sky-300 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          {alerts.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-400">Nothing yet. Your picks, bids, trades and mentions show up here.</p>
          ) : (
            <ul className="max-h-[60dvh] overflow-y-auto">
              {alerts.map((a) => {
                const inner = (
                  <>
                    <span className="flex items-start gap-2">
                      {!a.read_at && <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
                      <span className="min-w-0 flex-1">
                        <span className={cx('block text-sm', a.read_at ? 'text-slate-300' : 'font-semibold text-white')}>
                          {!a.read_at && <span className="sr-only">Unread: </span>}
                          {a.title}
                        </span>
                        {a.body && <span className="block text-xs text-slate-400">{a.body}</span>}
                        <span className="block text-[11px] text-slate-500">{ago(a.created_at)}</span>
                      </span>
                    </span>
                  </>
                )
                const cls = 'block border-b border-white/5 px-4 py-2.5 text-left hover:bg-white/5'
                return (
                  <li key={a.id}>
                    {a.url ? (
                      <Link
                        href={a.url}
                        className={cls}
                        onClick={() => {
                          markRead(a.id)
                          setOpen(false)
                        }}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <button type="button" className={cx(cls, 'w-full')} onClick={() => markRead(a.id)}>
                        {inner}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
