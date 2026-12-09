'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'

export const REACTIONS = ['🔥', '😮', '😂', '👏', '💸'] as const
type Reaction = (typeof REACTIONS)[number]
type Float = { id: number; e: Reaction; by: string; x: number }

const COOLDOWN_MS = 700
const SHOW_MS = 1900
const MAX_FLOATS = 24

/**
 * Quick emoji reactions during a live lot. They travel over a realtime broadcast
 * (nothing is stored), float up over everyone's screen, and fade away.
 */
export default function AuctionReactions({ supabase, roomId, name }: { supabase: SupabaseClient; roomId: string; name: string }) {
  const [floats, setFloats] = useState<Float[]>([])
  const [ready, setReady] = useState(false)
  const channel = useRef<RealtimeChannel | null>(null)
  const lastSent = useRef(0)
  const nextId = useRef(1)

  const show = useCallback((e: Reaction, by: string) => {
    const id = nextId.current++
    setFloats((all) => [...all, { id, e, by, x: 15 + Math.random() * 70 }].slice(-MAX_FLOATS))
    window.setTimeout(() => setFloats((all) => all.filter((f) => f.id !== id)), SHOW_MS)
  }, [])

  useEffect(() => {
    const ch = supabase.channel(`react_${roomId}`, { config: { broadcast: { self: true } } })
    ch.on('broadcast', { event: 'react' }, ({ payload }) => {
      const p = payload as { e?: unknown; by?: unknown }
      if (typeof p.e === 'string' && (REACTIONS as readonly string[]).includes(p.e)) show(p.e as Reaction, String(p.by ?? '').slice(0, 30))
    }).subscribe((status) => setReady(status === 'SUBSCRIBED'))
    channel.current = ch
    return () => {
      channel.current = null
      void supabase.removeChannel(ch)
    }
  }, [supabase, roomId, show])

  const send = useCallback(
    (e: Reaction) => {
      const now = Date.now()
      if (now - lastSent.current < COOLDOWN_MS || !channel.current) return
      lastSent.current = now
      void channel.current.send({ type: 'broadcast', event: 'react', payload: { e, by: name } })
    },
    [name]
  )

  return (
    <div className="relative mb-4">
      <div className="pointer-events-none absolute inset-x-0 bottom-full z-20 h-56 overflow-hidden" aria-hidden={floats.length === 0}>
        {floats.map((f) => (
          <span key={f.id} role="img" aria-label={`${f.by} reacted ${f.e}`} className="react-float absolute bottom-0 flex -translate-x-1/2 flex-col items-center" style={{ left: `${f.x}%` }}>
            <span className="text-4xl drop-shadow-lg">{f.e}</span>
            <span className="mt-0.5 max-w-[7rem] truncate rounded-full bg-black/60 px-2 text-[10px] font-semibold text-white">{f.by}</span>
          </span>
        ))}
      </div>
      <div className="flex justify-center gap-1.5" role="group" aria-label="React">
        {REACTIONS.map((e) => (
          <button
            key={e}
            type="button"
            disabled={!ready}
            onClick={() => send(e)}
            aria-label={`React ${e}`}
            className="grid h-11 w-11 place-items-center rounded-full border border-white/10 bg-white/[0.05] text-xl transition hover:bg-white/[0.12] disabled:opacity-40"
          >
            {e}
          </button>
        ))}
      </div>
    </div>
  )
}
