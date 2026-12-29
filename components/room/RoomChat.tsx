'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cx } from '@/components/ui'

export type ChatMessage = { id: number; user_id: string; name: string; body: string; created_at: string }

const MAX = 280
const KEEP = 80

/**
 * A room's chat: the last messages, live, and a box to send one (see supabase/room_chat.sql).
 * Stays mounted while hidden so it can count what you haven't seen (`onUnread`).
 */
export default function RoomChat({
  supabase,
  kind,
  roomId,
  userId,
  visible = true,
  onUnread,
  className,
}: {
  supabase: SupabaseClient
  kind: 'draft' | 'auction'
  roomId: string
  userId: string
  /** False while another tab covers it: new messages then count as unread. */
  visible?: boolean
  onUnread?: (n: number) => void
  className?: string
}) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unread, setUnread] = useState(0)
  const visibleRef = useRef(visible)
  const seenRef = useRef(new Set<number>())
  const listRef = useRef<HTMLOListElement>(null)
  const inputId = useId()
  const column = kind === 'draft' ? 'draft_id' : 'auction_room_id'

  // opening the chat marks everything read (adjusted while rendering, not in an effect)
  const [shownBefore, setShownBefore] = useState(visible)
  if (visible !== shownBefore) {
    setShownBefore(visible)
    if (visible) setUnread(0)
  }
  useEffect(() => {
    visibleRef.current = visible
  }, [visible])
  useEffect(() => {
    onUnread?.(unread)
  }, [unread, onUnread])

  useEffect(() => {
    let live = true
    const seen = seenRef.current
    const add = (rows: ChatMessage[], fresh: boolean) => {
      // count unread here, not inside the state updater (React may run that twice)
      const added = rows.filter((m) => !seen.has(m.id))
      added.forEach((m) => seen.add(m.id))
      const others = added.filter((m) => m.user_id !== userId).length
      if (fresh && others > 0 && !visibleRef.current) setUnread((n) => n + others)
      setMessages((all) => {
        const known = new Set((all ?? []).map((m) => m.id))
        return [...(all ?? []), ...rows.filter((m) => !known.has(m.id))].sort((a, b) => a.id - b.id).slice(-KEEP)
      })
    }
    const load = () =>
      supabase
        .from('room_chat')
        .select('id, user_id, name, body, created_at')
        .eq(column, roomId)
        .order('id', { ascending: false })
        .limit(50)
        .then(({ data }) => {
          if (live && data) add((data as ChatMessage[]).reverse(), false)
          else if (live) setMessages((m) => m ?? [])
        })
    const channel = supabase
      .channel(`chat_${kind}_${roomId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'room_chat', filter: `${column}=eq.${roomId}` }, ({ new: row }) => {
        if (live) add([row as ChatMessage], true)
      })
      // catch up whenever the live channel (re)joins
      .subscribe((status) => status === 'SUBSCRIBED' && void load())
    void load()
    return () => {
      live = false
      void supabase.removeChannel(channel)
    }
  }, [supabase, kind, roomId, column, userId])

  // keep the newest message in view
  useEffect(() => {
    const el = listRef.current
    if (el && visible) el.scrollTop = el.scrollHeight
  }, [messages, visible])

  async function send(e: React.FormEvent) {
    e.preventDefault()
    const body = text.trim()
    if (!body || busy) return
    setBusy(true)
    setError('')
    const { data, error: err } = await supabase.rpc('chat_send', { p_kind: kind, p_room: roomId, p_body: body })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setText('')
    seenRef.current.add(Number(data))
    // show it at once, even before the live copy arrives
    if (typeof data === 'number' || typeof data === 'string')
      setMessages((all) =>
        (all ?? []).some((m) => m.id === Number(data))
          ? all
          : [...(all ?? []), { id: Number(data), user_id: userId, name: 'You', body: body.replace(/\s+/g, ' '), created_at: new Date().toISOString() }]
      )
  }

  return (
    <section className={cx('rounded-2xl border border-white/10 bg-slate-900 p-4', className)} aria-label="Room chat">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Chat</h2>
      <ol ref={listRef} role="log" aria-live="polite" aria-label="Messages" className="max-h-72 min-h-24 space-y-2 overflow-y-auto pr-1" tabIndex={0}>
        {messages == null ? (
          <li className="text-sm text-slate-400">Loading…</li>
        ) : messages.length === 0 ? (
          <li className="text-sm text-slate-400">No messages yet. Say hello, talk tactics, or start the banter.</li>
        ) : (
          messages.map((m) => {
            const mine = m.user_id === userId
            return (
              <li key={m.id} className={cx('flex', mine ? 'justify-end' : 'justify-start')}>
                <div className={cx('max-w-[85%] rounded-2xl px-3 py-1.5 text-sm', mine ? 'rounded-br-sm bg-emerald-500/20 text-emerald-50' : 'rounded-bl-sm bg-slate-800 text-slate-100')}>
                  <p className="text-[11px] font-semibold text-slate-300">
                    {mine ? 'You' : m.name}
                    <span className="ml-2 font-normal text-slate-400">{new Date(m.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  </p>
                  <p className="break-words">{m.body}</p>
                </div>
              </li>
            )
          })
        )}
      </ol>
      <form onSubmit={send} className="mt-3 flex gap-2">
        <label htmlFor={inputId} className="sr-only">
          Message
        </label>
        <input
          id={inputId}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX}
          placeholder="Message the room"
          autoComplete="off"
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-base text-white placeholder:text-slate-500"
        />
        <button type="submit" disabled={busy || !text.trim()} className="min-h-11 rounded-xl bg-white px-4 text-sm font-bold uppercase tracking-wider text-slate-950 hover:bg-slate-200 disabled:opacity-50">
          Send
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {error}
        </p>
      )}
    </section>
  )
}
