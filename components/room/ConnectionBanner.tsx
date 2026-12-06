'use client'

import { useEffect, useRef, useState } from 'react'

export type ConnectionState = 'live' | 'reconnecting' | 'offline'

/** Shown when the live connection is not healthy, and briefly when it comes back. */
export default function ConnectionBanner({ state, what = 'the auction' }: { state: ConnectionState; what?: string }) {
  const [backAt, setBackAt] = useState(0)
  const was = useRef<ConnectionState>(state)
  useEffect(() => {
    const recovered = was.current !== 'live' && state === 'live'
    was.current = state
    if (!recovered) return
    const show = window.setTimeout(() => setBackAt(Date.now()), 0)
    const hide = window.setTimeout(() => setBackAt(0), 2600)
    return () => {
      window.clearTimeout(show)
      window.clearTimeout(hide)
    }
  }, [state])

  if (state === 'live' && !backAt) return null
  const tone = state === 'offline' ? 'bg-red-600 text-white' : state === 'reconnecting' ? 'bg-amber-400 text-slate-950' : 'bg-emerald-500 text-slate-950'
  return (
    <div role="status" aria-live="polite" className={`fixed inset-x-0 top-0 z-50 px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] text-center text-sm font-bold shadow-lg ${tone}`}>
      {state === 'offline'
        ? `You’re offline. ${what === 'the auction' ? 'Bids' : 'Picks'} can’t be sent until you reconnect.`
        : state === 'reconnecting'
          ? `Reconnecting to ${what}…`
          : 'Back online. Everything is up to date.'}
    </div>
  )
}
