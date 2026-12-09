'use client'

import { useEffect, useRef, useState } from 'react'

const TRIGGER = 72 // px pulled (after resistance) that starts a refresh
const MAX = 110

/**
 * Pull down from the top of the page to refresh, on touch screens. Draws a small spinner
 * under the header; mouse and keyboard users are unaffected (the page also refreshes on its
 * own when you come back to it).
 */
export default function PullToRefresh({ onRefresh, children }: { onRefresh: () => Promise<unknown>; children: React.ReactNode }) {
  const [pull, setPull] = useState(0)
  const [busy, setBusy] = useState(false)
  const start = useRef<number | null>(null)
  const pullRef = useRef(0)
  const busyRef = useRef(false)
  const refresh = useRef(onRefresh)
  useEffect(() => {
    refresh.current = onRefresh
  }, [onRefresh])

  useEffect(() => {
    const set = (v: number) => {
      pullRef.current = v
      setPull(v)
    }
    const down = (e: TouchEvent) => {
      // only from the very top, with one finger, and not inside a dialog
      if (busyRef.current || window.scrollY > 0 || e.touches.length !== 1) return
      if ((e.target as Element | null)?.closest('[role="dialog"],[role="alertdialog"]')) return
      start.current = e.touches[0].clientY
    }
    const move = (e: TouchEvent) => {
      if (start.current == null) return
      const dy = e.touches[0].clientY - start.current
      if (dy <= 0 || window.scrollY > 0) {
        if (pullRef.current) set(0)
        return
      }
      set(Math.min(MAX, dy * 0.5))
    }
    const up = () => {
      if (start.current == null) return
      start.current = null
      if (pullRef.current >= TRIGGER) {
        busyRef.current = true
        setBusy(true)
        set(TRIGGER * 0.6)
        void refresh.current().finally(() => {
          busyRef.current = false
          setBusy(false)
          set(0)
        })
      } else set(0)
    }
    window.addEventListener('touchstart', down, { passive: true })
    window.addEventListener('touchmove', move, { passive: true })
    window.addEventListener('touchend', up)
    window.addEventListener('touchcancel', up)
    return () => {
      window.removeEventListener('touchstart', down)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      window.removeEventListener('touchcancel', up)
    }
  }, [])

  const ready = pull >= TRIGGER
  return (
    <>
      <div
        aria-hidden={!busy}
        role={busy ? 'status' : undefined}
        className="pointer-events-none flex justify-center overflow-hidden transition-[height] duration-150"
        style={{ height: busy ? 44 : pull * 0.6 }}
      >
        {(pull > 0 || busy) && (
          <span className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-400">
            <span
              className={busy ? 'h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-emerald-400' : 'h-5 w-5 rounded-full border-2 border-white/20 border-t-emerald-400'}
              style={busy ? undefined : { transform: `rotate(${pull * 4}deg)` }}
            />
            {busy ? 'Refreshing…' : ready ? 'Release to refresh' : 'Pull to refresh'}
          </span>
        )}
      </div>
      {children}
    </>
  )
}
