'use client'

import { useEffect, useState } from 'react'
import { Card } from '@/components/ui'
import { matchTimeLabel, playersInMatch, upcoming, type Fixture } from '@/lib/fixtures'

export type MyPlayersForEvent = { event: string; playerTeams: string[] }

/**
 * Upcoming matches in local time, and how many of your players are in each.
 * `mine` has, per event you take part in, the franchise of each of your players.
 */
export default function MatchDayCard({
  fixtures,
  mine = [],
  title = 'Match day',
  now: nowProp,
}: {
  fixtures: Fixture[]
  mine?: MyPlayersForEvent[]
  title?: string
  /** Fixed time for tests and previews; defaults to the current time in the browser. */
  now?: number
}) {
  // Time is only known in the browser, so the card fills in after the first render.
  const [now, setNow] = useState<number | null>(nowProp ?? null)
  useEffect(() => {
    if (nowProp != null) return
    const first = window.setTimeout(() => setNow(Date.now()), 0)
    const id = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(id)
    }
  }, [nowProp])

  if (now == null) return null
  const list = upcoming(fixtures, now, 6)
  if (list.length === 0) return null
  const allTeams = mine.flatMap((m) => m.playerTeams)

  return (
    <Card as="section">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-400">{title}</h2>
      <ul className="space-y-2">
        {list.map((f) => {
          const count = playersInMatch(f, allTeams)
          const live = new Date(f.starts_at).getTime() <= now
          return (
            <li key={f.match_id} className="rounded-xl border border-slate-700 bg-slate-900/40 px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate font-semibold text-white">
                  {f.team_a} <span className="font-normal text-slate-400">v</span> {f.team_b}
                </span>
                <span className={live ? 'shrink-0 text-xs font-bold text-red-300' : 'shrink-0 text-xs text-slate-300'}>
                  {live ? '● Live' : matchTimeLabel(f.starts_at, now)}
                </span>
              </div>
              {mine.length > 0 && (
                <p className={count > 0 ? 'mt-1 text-xs text-emerald-300' : 'mt-1 text-xs text-slate-500'}>
                  {count > 0 ? `${count} of your ${count === 1 ? 'player plays' : 'players play'}` : 'None of your players'}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
