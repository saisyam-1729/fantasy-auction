'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button, Card } from '@/components/ui'

const KEY = 'getting-started-dismissed'

function dismissed(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

const STEPS = [
  { n: 1, title: 'Pick an event', text: 'IPL, ILT20 or SMAT. ILT20 can be a draft or an auction.', href: '/events', cta: 'Browse events' },
  { n: 2, title: 'Create or join a room', text: 'Create one and share the invite link, or join with a Room ID and key.', href: '/join', cta: 'Join a room' },
  { n: 3, title: 'Play it, then watch the board', text: 'After matches are played your team climbs the leaderboard every night.', href: '/help', cta: 'How it works' },
]

/** First-time guide on Home. Shown until it is dismissed on this device. */
export default function GettingStarted() {
  // Home only renders this after its data has loaded in the browser, so reading storage here is safe.
  const [hidden, setHidden] = useState(dismissed)
  if (hidden) return null
  return (
    <Card as="section" className="mb-4 border-sky-400/40 bg-sky-500/10">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-white">Welcome. Here’s how to get going</h2>
          <p className="text-sm text-slate-300">Three steps. You can open the full guide any time from Help.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            try {
              window.localStorage.setItem(KEY, '1')
            } catch {
              // storage blocked: it will just show again next time
            }
            setHidden(true)
          }}
          className="shrink-0 rounded-lg px-2 py-1 text-sm text-slate-300 hover:bg-white/10"
          aria-label="Dismiss the guide"
        >
          ✕
        </button>
      </div>
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.n} className="rounded-xl border border-white/10 bg-slate-900/40 p-3">
            <p className="text-xs font-bold text-sky-300">STEP {s.n}</p>
            <p className="font-semibold text-white">{s.title}</p>
            <p className="mt-1 text-xs text-slate-300">{s.text}</p>
            <Link href={s.href} className="mt-2 inline-block">
              <Button size="sm" tone="board">
                {s.cta}
              </Button>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  )
}
