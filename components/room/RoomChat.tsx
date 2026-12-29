'use client'

import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cx } from '@/components/ui'
import { notifyMention } from '@/lib/pushClient'

export type ChatMessage = {
  id: number
  user_id: string
  name: string
  body: string
  created_at: string
  deleted_at?: string | null
  reactions?: Record<string, string[]>
  mentions?: string[]
}

/** Someone you can @mention: what to show and what to type (no spaces). */
export type ChatHandle = { label: string; handle: string }

const MAX = 280
const KEEP = 80
export const CHAT_REACTIONS = ['👍', '😂', '🔥', '😮', '😢', '👏'] as const
const COLUMNS = 'id, user_id, name, body, created_at, deleted_at, reactions, mentions'

/** "@word" at the end of the text being typed, if any */
function typingMention(text: string): string | null {
  const m = /(?:^|\s)@([\w.-]*)$/.exec(text)
  return m ? m[1] : null
}

/** the message text with @mentions in bold */
function withMentions(body: string) {
  return body.split(/(@[\w.-]+)/g).map((part, i) =>
    part.startsWith('@') ? (
      <strong key={i} className="font-semibold text-sky-200">
        {part}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    )
  )
}

/** The handles to offer after "@": each member's username, and team name without spaces. */
export function chatHandles(people: { username?: string | null; team_name?: string | null; user_id?: string | null }[], me?: string): ChatHandle[] {
  const out: ChatHandle[] = []
  const seen = new Set<string>()
  for (const p of people) {
    if (!p.username || p.user_id === me) continue
    const team = (p.team_name ?? '').replace(/\s+/g, '')
    const label = p.team_name?.trim() ? `${p.team_name.trim()} (${p.username})` : p.username
    const handle = team || p.username
    if (seen.has(handle.toLowerCase())) continue
    seen.add(handle.toLowerCase())
    out.push({ label, handle })
  }
  return out
}

/**
 * A room's chat: the last messages, live, and a box to send one (see supabase/room_chat.sql and
 * room_controls.sql). Tap a message to react or remove it; type @ to mention someone, who gets
 * a notification. Stays mounted while hidden so it can count what you haven't seen (`onUnread`).
 */
export default function RoomChat({
  supabase,
  kind,
  roomId,
  userId,
  isHost = false,
  handles = [],
  visible = true,
  onUnread,
  className,
}: {
  supabase: SupabaseClient
  kind: 'draft' | 'auction'
  roomId: string
  userId: string
  /** hosts can remove anyone's message */
  isHost?: boolean
  /** members to suggest after "@" */
  handles?: ChatHandle[]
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
  const [open, setOpen] = useState<number | null>(null)
  const visibleRef = useRef(visible)
  const seenRef = useRef(new Set<number>())
  const listRef = useRef<HTMLOListElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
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
        const byId = new Map((all ?? []).map((m) => [m.id, m]))
        for (const r of rows) byId.set(r.id, { ...byId.get(r.id), ...r })
        return [...byId.values()].sort((a, b) => a.id - b.id).slice(-KEEP)
      })
    }
    // a reaction or a removal: replace the message if we have it
    const change = (row: ChatMessage) => setMessages((all) => (all ?? []).map((m) => (m.id === row.id ? { ...m, ...row } : m)))
    const load = () =>
      supabase
        .from('room_chat')
        .select(COLUMNS)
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
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'room_chat', filter: `${column}=eq.${roomId}` }, ({ new: row }) => {
        if (live) change(row as ChatMessage)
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
  const lastId = messages?.at(-1)?.id
  useEffect(() => {
    const el = listRef.current
    if (el && visible) el.scrollTop = el.scrollHeight
  }, [lastId, visible])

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
    const id = Number(data)
    seenRef.current.add(id)
    if (body.includes('@')) notifyMention(id)
    // show it at once, even before the live copy arrives
    if (Number.isFinite(id))
      setMessages((all) =>
        (all ?? []).some((m) => m.id === id) ? all : [...(all ?? []), { id, user_id: userId, name: 'You', body: body.replace(/\s+/g, ' '), created_at: new Date().toISOString() }]
      )
  }

  async function react(m: ChatMessage, emoji: string) {
    setOpen(null)
    const { data, error: err } = await supabase.rpc('chat_react', { p_id: m.id, p_emoji: emoji })
    if (err) setError(err.message)
    else setMessages((all) => (all ?? []).map((x) => (x.id === m.id ? { ...x, reactions: (data as Record<string, string[]>) ?? {} } : x)))
  }

  async function remove(m: ChatMessage) {
    setOpen(null)
    const { error: err } = await supabase.rpc('chat_delete', { p_id: m.id })
    if (err) setError(err.message)
    else setMessages((all) => (all ?? []).map((x) => (x.id === m.id ? { ...x, body: '', deleted_at: new Date().toISOString(), reactions: {} } : x)))
  }

  const partial = typingMention(text)
  const suggestions =
    partial == null
      ? []
      : handles.filter((h) => h.handle.toLowerCase().startsWith(partial.toLowerCase()) || h.label.toLowerCase().startsWith(partial.toLowerCase())).slice(0, 5)
  function pick(h: ChatHandle) {
    setText((t) => t.replace(/@[\w.-]*$/, `@${h.handle} `))
    inputRef.current?.focus()
  }

  return (
    <section className={cx('rounded-2xl border border-white/10 bg-slate-900 p-4', className)} aria-label="Room chat">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Chat</h2>
      <ol ref={listRef} role="log" aria-live="polite" aria-label="Messages" className="max-h-72 min-h-24 space-y-2 overflow-y-auto pr-1" tabIndex={0}>
        {messages == null ? (
          <li className="text-sm text-slate-400">Loading…</li>
        ) : messages.length === 0 ? (
          <li className="text-sm text-slate-400">No messages yet. Say hello, talk tactics, or start the banter. Type @ to mention someone.</li>
        ) : (
          messages.map((m) => {
            const mine = m.user_id === userId
            const removed = Boolean(m.deleted_at)
            const forMe = !mine && (m.mentions ?? []).includes(userId)
            const reactions = Object.entries(m.reactions ?? {}).filter(([, who]) => who.length > 0)
            return (
              <li key={m.id} className={cx('flex flex-col', mine ? 'items-end' : 'items-start')}>
                <button
                  type="button"
                  disabled={removed}
                  aria-expanded={open === m.id}
                  onClick={() => setOpen((o) => (o === m.id ? null : m.id))}
                  className={cx(
                    'max-w-[85%] rounded-2xl px-3 py-1.5 text-left text-sm',
                    mine ? 'rounded-br-sm bg-emerald-500/20 text-emerald-50' : 'rounded-bl-sm bg-slate-800 text-slate-100',
                    forMe && 'ring-2 ring-amber-400/70',
                    removed && 'opacity-60'
                  )}
                >
                  <span className="block text-[11px] font-semibold text-slate-300">
                    {mine ? 'You' : m.name}
                    {forMe && <span className="ml-1.5 rounded bg-amber-500/25 px-1 text-[10px] font-bold uppercase text-amber-200">@you</span>}
                    <span className="ml-2 font-normal text-slate-400">{new Date(m.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  </span>
                  {removed ? <span className="block italic text-slate-400">Message removed</span> : <span className="block break-words">{withMentions(m.body)}</span>}
                </button>
                {reactions.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {reactions.map(([emoji, who]) => {
                      const meToo = who.includes(userId)
                      return (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => void react(m, emoji)}
                          aria-pressed={meToo}
                          aria-label={`${emoji} ${who.length}${meToo ? ', including you' : ''}`}
                          className={cx('rounded-full border px-1.5 text-xs', meToo ? 'border-sky-400/60 bg-sky-500/20 text-white' : 'border-white/10 bg-white/5 text-slate-200')}
                        >
                          {emoji} {who.length}
                        </button>
                      )
                    })}
                  </span>
                )}
                {open === m.id && !removed && (
                  <span role="group" aria-label="React or remove" className="mt-1 flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-slate-950 px-1.5 py-1">
                    {CHAT_REACTIONS.map((emoji) => (
                      <button key={emoji} type="button" onClick={() => void react(m, emoji)} aria-label={`React ${emoji}`} className="rounded-lg px-1.5 py-0.5 text-lg hover:bg-white/10">
                        {emoji}
                      </button>
                    ))}
                    {(mine || isHost) && (
                      <button type="button" onClick={() => void remove(m)} className="ml-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/15">
                        Remove
                      </button>
                    )}
                  </span>
                )}
              </li>
            )
          })
        )}
      </ol>
      <form onSubmit={send} className="relative mt-3 flex gap-2">
        {suggestions.length > 0 && (
          <ul aria-label="Mention someone" className="absolute bottom-full left-0 z-10 mb-1 w-64 overflow-hidden rounded-xl border border-white/10 bg-slate-950 shadow-xl">
            {suggestions.map((h) => (
              <li key={h.handle}>
                <button type="button" onClick={() => pick(h)} className="block w-full px-3 py-2 text-left text-sm text-slate-100 hover:bg-white/10">
                  {h.label} <span className="text-xs text-slate-400">@{h.handle}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor={inputId} className="sr-only">
          Message
        </label>
        <input
          ref={inputRef}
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
