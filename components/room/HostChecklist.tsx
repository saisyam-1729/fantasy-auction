'use client'

import { useEffect, useState } from 'react'
import { currentSubscription, pushSupported } from '@/lib/pushClient'
import { cx } from '@/components/ui'

type Item = { done: boolean; label: string; hint: string }

/**
 * Lobby card for the host: what to sort out before the auction starts. Each line ticks
 * itself off from the room's real state, so it is a reminder, not a form.
 */
export default function HostChecklist({
  members,
  minPlayers,
  ready,
  readyNeeded,
  hasCohost,
  squadMin,
  squadMax,
}: {
  members: number
  minPlayers: number
  ready: number
  readyNeeded: number
  hasCohost: boolean
  squadMin: number
  squadMax: number
}) {
  const [push, setPush] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    if (!pushSupported()) {
      window.setTimeout(() => live && setPush(false), 0)
    } else {
      void currentSubscription().then((s) => {
        if (live) setPush(Boolean(s))
      })
    }
    return () => {
      live = false
    }
  }, [])

  const items: Item[] = [
    { done: members >= minPlayers, label: `Players in the room: ${members}`, hint: `At least ${minPlayers}. Use Invite friends to send the code and key.` },
    { done: hasCohost, label: 'A co-host is appointed', hint: 'If your phone drops out, a co-host can pause, sell and carry on. Members and hosts, below.' },
    { done: squadMin > 0 && squadMax >= squadMin, label: `Squad size ${squadMin}–${squadMax}`, hint: 'Teams must buy the minimum; the purse keeps money back for it. Change it before you start.' },
    { done: push === true, label: 'Notifications on for this device', hint: 'So you hear when the auction goes live or you are outbid. Turn them on from Home.' },
    { done: ready >= readyNeeded, label: `Ready: ${ready} of ${readyNeeded} needed`, hint: 'Everyone taps I am ready; then you can start.' },
  ]
  const left = items.filter((i) => !i.done).length
  return (
    <section aria-label="Host checklist" className="mx-auto mb-8 max-w-2xl rounded-2xl border border-sky-500/40 bg-slate-900/60 p-5 text-left">
      <h3 className="mb-1 text-sm font-bold uppercase tracking-wide text-sky-200">Before you start (host)</h3>
      <p className="mb-3 text-xs text-slate-400">{left === 0 ? 'All set. Start when you’re ready.' : `${left} thing${left === 1 ? '' : 's'} to sort out.`}</p>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.label} className="flex gap-3">
            <span aria-hidden className={cx('mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-xs font-bold', i.done ? 'bg-emerald-500 text-slate-950' : 'border border-slate-500 text-slate-500')}>
              {i.done ? '✓' : ''}
            </span>
            <span>
              <span className={cx('block text-sm', i.done ? 'text-slate-300' : 'font-semibold text-white')}>
                <span className="sr-only">{i.done ? 'Done: ' : 'To do: '}</span>
                {i.label}
              </span>
              {!i.done && <span className="block text-xs text-slate-400">{i.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
