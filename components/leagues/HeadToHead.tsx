'use client'

import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Card, cx } from '@/components/ui'
import { formatPoints } from '@/lib/fantasyPoints'
import { h2hSeason, type H2HWeek, type WeeklyPointsData } from '@/lib/h2h'

const weekLabel = (w: string) => {
  const start = new Date(w + 'T00:00:00')
  const end = new Date(start.getTime() + 6 * 86_400_000)
  const f = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return `${f(start)} – ${f(end)}`
}
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

/** Head-to-head weeks: this week's pairings (live), the win-loss table and past weeks. */
export default function HeadToHead({ supabase, leagueId, userId, reloadKey }: { supabase: SupabaseClient; leagueId: string; userId: string; reloadKey?: unknown }) {
  const [data, setData] = useState<WeeklyPointsData | null>(null)
  const [showPast, setShowPast] = useState(false)

  useEffect(() => {
    let live = true
    void supabase.rpc('league_weekly_points', { p_league_id: leagueId }).then(({ data: d }) => {
      if (live && d) setData(d as WeeklyPointsData)
    })
    return () => {
      live = false
    }
  }, [supabase, leagueId, reloadKey])

  if (!data || data.members.length < 2) return null
  const season = h2hSeason(data, todayIst())
  const names = new Map(data.members.map((m) => [m.user_id, m.username]))
  const nameOf = (id: string) => (id === userId ? 'You' : (names.get(id) ?? 'Someone'))
  const [current, ...past] = season.weeks

  return (
    <Card as="section" className="mt-4">
      <h2 className="text-lg font-bold text-white">Head to head</h2>
      <p className="mb-3 text-xs text-slate-400">
        Each week (Monday to Sunday) you are paired with another member; whoever’s teams gain more fantasy points in the league’s rooms wins. New members join the next week.
      </p>
      {!current ? (
        <p className="text-sm text-slate-300">The first week starts once the league’s rooms have points.</p>
      ) : (
        <>
          <Week week={current} nameOf={nameOf} userId={userId} />
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Head-to-head table</caption>
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-1 pr-2 font-medium">Name</th>
                  <th className="py-1 pr-2 text-right font-medium">W</th>
                  <th className="py-1 pr-2 text-right font-medium">L</th>
                  <th className="py-1 pr-2 text-right font-medium">T</th>
                  <th className="py-1 text-right font-medium">Points for</th>
                </tr>
              </thead>
              <tbody>
                {season.table.map((r) => (
                  <tr key={r.user_id} className={cx('border-t border-slate-700/70', r.user_id === userId && 'bg-emerald-500/10')}>
                    <td className="py-1.5 pr-2 text-white">{r.username}</td>
                    <td className="py-1.5 pr-2 text-right font-bold text-white">{r.won}</td>
                    <td className="py-1.5 pr-2 text-right text-slate-200">{r.lost}</td>
                    <td className="py-1.5 pr-2 text-right text-slate-200">{r.tied}</td>
                    <td className="py-1.5 text-right text-slate-300">{formatPoints(r.pointsFor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {past.length > 0 && (
            <div className="mt-3">
              <button type="button" onClick={() => setShowPast((v) => !v)} aria-expanded={showPast} className="text-xs font-semibold text-sky-300 underline">
                {showPast ? 'Hide past weeks' : `Past weeks (${past.length})`}
              </button>
              {showPast && (
                <div className="mt-2 space-y-3">
                  {past.map((w) => (
                    <Week key={w.week} week={w} nameOf={nameOf} userId={userId} />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  )
}

function Week({ week, nameOf, userId }: { week: H2HWeek; nameOf: (id: string) => string; userId: string }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
        {weekLabel(week.week)} {week.final ? '' : '· this week, live'}
      </p>
      <ul className="space-y-1">
        {week.matchups.map((m) => {
          const mine = m.a === userId || m.b === userId
          const side = (id: string, p: number) => (
            <span className={cx('truncate', week.final && m.winner === id ? 'font-bold text-emerald-300' : 'text-white')}>
              {nameOf(id)} <span className="tnum text-slate-300">{formatPoints(p)}</span>
            </span>
          )
          return (
            <li key={m.a + (m.b ?? '')} className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm', mine ? 'bg-emerald-500/10' : 'bg-white/[0.03]')}>
              {m.b ? (
                <>
                  <span className="flex min-w-0 flex-1">{side(m.a, m.aPoints)}</span>
                  <span className="text-xs text-slate-400">{week.final && m.winner === 'tie' ? 'tie' : 'v'}</span>
                  <span className="flex min-w-0 flex-1 justify-end">{side(m.b, m.bPoints)}</span>
                </>
              ) : (
                <span className="text-slate-300">{nameOf(m.a)}: bye this week</span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
