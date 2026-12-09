'use client'

import { useState } from 'react'
import Link from 'next/link'
import { linkButtonClass } from '@/components/ui'
import { useFestiveLook } from '@/components/season/Festive'
import { FESTIVE_UNTIL } from '@/lib/season'

const KEY = `festive-banner-dismissed-${FESTIVE_UNTIL}`

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** Home greeting for the season, pointing at the IPL auction. Shown while the festive look is on. */
export default function FestiveBanner() {
  const { on } = useFestiveLook()
  // Home renders this only after its data has loaded in the browser, so reading storage here is safe.
  const [hidden, setHidden] = useState(dismissed)
  if (!on || hidden) return null
  return (
    <section className="relative mb-4 overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#5b0f1e] via-slate-900 to-[#0d3b23] p-4 sm:p-5">
      <span aria-hidden className="pointer-events-none absolute -bottom-4 right-24 select-none text-7xl opacity-20 sm:right-56 sm:text-8xl">
        🎄
      </span>
      <div className="relative flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-display text-sm font-bold uppercase tracking-widest text-amber-300">Season’s greetings</p>
          <h2 className="mt-0.5 text-2xl leading-tight text-white sm:text-3xl">The IPL auction is here</h2>
          <p className="mt-1 max-w-xl text-sm text-slate-200">Gather your friends, set the purses and bid for your squad. Happy holidays from all of us.</p>
        </div>
        <Link href="/events?e=ipl-2026" className={linkButtonClass}>
          Start an IPL auction
        </Link>
      </div>
      <button
        type="button"
        onClick={() => {
          try {
            window.localStorage.setItem(KEY, '1')
          } catch {
            // storage blocked: it shows again next time
          }
          setHidden(true)
        }}
        aria-label="Dismiss the holiday greeting"
        className="absolute right-2 top-2 rounded-lg px-2 py-1 text-sm text-slate-300 hover:bg-white/10"
      >
        ✕
      </button>
    </section>
  )
}
