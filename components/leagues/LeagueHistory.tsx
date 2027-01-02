'use client'

import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Card } from '@/components/ui'
import { formatPoints } from '@/lib/fantasyPoints'
import { h2hSeason, type WeeklyPointsData } from '@/lib/h2h'
import { h2hRecords, leagueHistory } from '@/lib/leagueHistory'
import type { LeagueStandings } from '@/lib/leagues'

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

/** All-time: titles, podiums and league points per season, plus your record against each member. */
export default function LeagueHistory({ supabase, standings, userId }: { supabase: SupabaseClient; standings: LeagueStandings; userId: string }) {
  const [weekly, setWeekly] = useState<WeeklyPointsData | null>(null)
  useEffect(() => {
    let live = true
    void supabase.rpc('league_weekly_points', { p_league_id: standings.league.id }).then(({ data }) => {
      if (live && data) setWeekly(data as WeeklyPointsData)
    })
    return () => {
      live = false
    }
  }, [supabase, standings.league.id, standings.rooms.length])

  const today = todayIst()
  const { seasons, allTime } = leagueHistory(standings, today)
  if (seasons.length === 0) return null
  const names = new Map(allTime.map((r) => [r.user_id, r.username]))
  const records = weekly ? h2hRecords(h2hSeason(weekly, today).weeks, userId, names) : []
  const finished = seasons.filter((s) => s.over)

  return (
    <Card as="section" className="mt-4">
      <h2 className="text-lg font-bold text-white">All-time</h2>
      <p className="mb-3 text-xs text-slate-400">Each event is a season. A season’s winner (most league points across its rooms) takes the title once the event is over.</p>

      {finished.length > 0 && (
        <ul className="mb-4 flex flex-wrap gap-2">
          {finished.map((s) => {
            const winners = s.table.filter((r) => r.place === 1 && r.points > 0)
            return (
              <li key={s.event} className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-amber-200">🏆 {s.name}</span>
                <span className="font-semibold text-white">{winners.length ? winners.map((w) => (w.user_id === userId ? 'You' : w.username)).join(' & ') : '—'}</span>
              </li>
            )
          })}
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">All-time table</caption>
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="py-1 pr-2">Member</th>
              <th className="py-1 pr-2 text-right" title="Season titles">🏆</th>
              <th className="py-1 pr-2 text-right" title="Top three in a finished season">Podiums</th>
              <th className="py-1 pr-2 text-right" title="Rooms won">Rooms won</th>
              {seasons.map((s) => (
                <th key={s.event} className="py-1 pr-2 text-right whitespace-nowrap">
                  {s.name}
                  {!s.over && <span className="ml-1 text-[10px] normal-case text-emerald-300">live</span>}
                </th>
              ))}
              <th className="py-1 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {allTime.map((r) => (
              <tr key={r.user_id} className={r.user_id === userId ? 'bg-sky-500/10' : undefined}>
                <td className="py-1.5 pr-2 font-semibold text-white">{r.user_id === userId ? `${r.username} (you)` : r.username}</td>
                <td className="py-1.5 pr-2 text-right text-amber-200">{r.titles || ''}</td>
                <td className="py-1.5 pr-2 text-right">{r.podiums || ''}</td>
                <td className="py-1.5 pr-2 text-right">{r.roomWins || ''}</td>
                {seasons.map((s) => (
                  <td key={s.event} className="py-1.5 pr-2 text-right text-slate-300">
                    {r.bySeason[s.event] != null ? formatPoints(r.bySeason[s.event]) : '–'}
                  </td>
                ))}
                <td className="py-1.5 text-right font-semibold text-white">{formatPoints(r.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {records.length > 0 && (
        <>
          <h3 className="mb-2 mt-4 text-sm font-semibold text-white">Your head-to-head record</h3>
          <ul className="grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
            {records.map((r) => (
              <li key={r.user_id} className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-1.5">
                <span className="text-slate-200">vs {r.username}</span>
                <span className="font-mono text-white">
                  {r.won}–{r.lost}
                  {r.tied ? `–${r.tied}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}
