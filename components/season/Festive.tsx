'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { isFestiveSeason } from '@/lib/season'

/**
 * The festive look. In season (see lib/season) it marks the page with data-season="xmas",
 * which globals.css uses to re-colour the app, and lets a little snow fall. Anyone can turn
 * it off on their device (Profile). Everything here runs in the browser only, so the server
 * render and the first browser render agree and the look appears just after.
 */

const PREF_KEY = 'festive-look'
const EVENT = 'festive-look-change'

function readOff(): boolean {
  try {
    return window.localStorage.getItem(PREF_KEY) === 'off'
  } catch {
    return false
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange)
  window.addEventListener('storage', onChange)
  // look at the clock again now and then, so a page left open past the last day switches back
  const timer = window.setInterval(onChange, 60_000)
  return () => {
    window.removeEventListener(EVENT, onChange)
    window.removeEventListener('storage', onChange)
    window.clearInterval(timer)
  }
}

/** In season (date), and whether this device wants it. */
export function useFestiveLook(): { inSeason: boolean; on: boolean; setOn: (on: boolean) => void } {
  const inSeason = useSyncExternalStore(subscribe, () => isFestiveSeason(), () => false)
  const off = useSyncExternalStore(subscribe, readOff, () => false)
  return {
    inSeason,
    on: inSeason && !off,
    setOn: (on: boolean) => {
      try {
        window.localStorage.setItem(PREF_KEY, on ? 'on' : 'off')
      } catch {
        // storage blocked: it just stays as it is
      }
      window.dispatchEvent(new Event(EVENT))
    },
  }
}

/** Put once in the root layout. */
export default function Festive() {
  const { on } = useFestiveLook()
  useEffect(() => {
    const root = document.documentElement
    if (on) root.dataset.season = 'xmas'
    else delete root.dataset.season
  }, [on])
  return on ? <Snowfall /> : null
}

// Fixed, varied flakes: the same on every render, so nothing jumps.
const FLAKES = Array.from({ length: 28 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 3 + ((i * 7) % 5),
  duration: 9 + ((i * 13) % 9),
  delay: -((i * 17) % 18),
  drift: ((i * 29) % 40) - 20,
  opacity: 0.35 + ((i * 11) % 5) / 10,
}))

function Snowfall() {
  return (
    <div className="snowfall" aria-hidden>
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="snowflake"
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              '--drift': `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  )
}
