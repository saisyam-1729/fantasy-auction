'use client'

import { useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Card, cx } from '@/components/ui'
import { formatPoints } from '@/lib/fantasyPoints'
import { h2hPlayoffs, h2hSeason, mondayOf, type H2HWeek, type Playoffs, type WeeklyPointsData } from '@/lib/h2h'

const weekLabel = (w: string) => {
  const start = new Date(w + 'T00:00:00')
  const end = new Date(start.getTime() + 6 * 86_400_000)
  const f = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return `${f(start)} – ${f(end)}`
}
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)

/** Head-to-head weeks: this week's pairings (live), the win-loss table and past weeks. */
export default function HeadToHead({
  supabase,
  leagueId,
  userId,
  reloadKey,
  isOwner = false,
}: {
  supabase: SupabaseClient
  leagueId: string
  userId: string
  reloadKey?: unknown
  /** the owner picks when the playoffs start */
  isOwner?: boolean
}) {
  const [data, setData] = useState<WeeklyPointsData | null>(null)
  const [showPast, setShowPast] = useState(false)
  const [saved, setSaved] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void supabase.rpc('league_weekly_points', { p_league_id: leagueId }).then(({ data: d }) => {
      if (live && d) setData(d as WeeklyPointsData)
    })
    return () => {
      live = false
    }
  }, [supabase, leagueId, reloadKey, saved])

  async function setPlayoffs(start: string) {
    setError('')
    const { error: err } = await supabase.rpc('set_league_playoffs', { p_league_id: leagueId, p_start: start || null })
    if (err) setError(err.message)
    else setSaved((n) => n + 1)
  }

  if (!data || data.members.length < 2) return null
  const season = h2hSeason(data, todayIst())
  const names = new Map(data.members.map((m) => [m.user_id, m.username]))
  const nameOf = (id: string) => (id === userId ? 'You' : (names.get(id) ?? 'Someone'))
  const [current, ...past] = season.weeks
  const playoffs = h2hPlayoffs(data, season.table, todayIst())
  const thisMonday = mondayOf(todayIst())
  const mondays = Array.from({ length: 10 }, (_, i) => new Date(Date.parse(thisMonday + 'T00:00:00Z') + i * 7 * 86_400_000).toISOString().slice(0, 10))

  return (
    <Card as="section" className="mt-4">
      <h2 className="text-lg font-bold text-white">Head to head</h2>
      <p className="mb-3 text-xs text-slate-400">
        Each week (Monday to Sunday) you are paired with another member; whoever’s teams gain more fantasy points in the league’s rooms wins. New members join the next week.
      </p>
      {playoffs && <PlayoffsView playoffs={playoffs} nameOf={nameOf} userId={userId} />}
      {isOwner && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <label htmlFor="playoffs-start">Playoffs (owner):</label>
          <select
            id="playoffs-start"
            value={data.playoffs_start ?? ''}
            onChange={(e) => void setPlayoffs(e.target.value)}
            className="rounded-lg border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-white"
          >
            <option value="">No playoffs</option>
            {data.playoffs_start && !mondays.includes(data.playoffs_start) && <option value={data.playoffs_start}>Week of {weekLabel(data.playoffs_start)}</option>}
            {mondays.map((m) => (
              <option key={m} value={m}>
                Start week of {weekLabel(m)}
              </option>
            ))}
          </select>
          <span className="text-slate-400">Top four play semi-finals that week, the final the week after.</span>
          {error && <span className="text-red-300">{error}</span>}
        </div>
      )}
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

function PlayoffsView({ playoffs, nameOf, userId }: { playoffs: Playoffs; nameOf: (id: string) => string; userId: string }) {
  const label = { semi: 'Semi-final', final: 'Final', third: 'Third place' } as const
  return (
    <div className="mb-4 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3">
      <p className="mb-2 text-sm font-bold text-amber-100">
        {playoffs.champion ? `🏆 Playoff champion: ${nameOf(playoffs.champion)}` : 'Playoffs'}
      </p>
      {playoffs.games.length < 4 && playoffs.semisWeek && (
        <p className="mb-2 text-xs text-slate-300">Semi-finals in the week of {weekLabel(playoffs.semisWeek)}; the final follows the week after.</p>
      )}
      <ul className="space-y-1">
        {playoffs.games.map((g) => {
          const mine = g.a === userId || g.b === userId
          const side = (id: string, p: number) => (
            <span className={cx('truncate', g.winner === id ? 'font-bold text-emerald-300' : 'text-white')}>
              {nameOf(id)} <span className="tnum text-slate-300">{formatPoints(p)}</span>
            </span>
          )
          return (
            <li key={g.round + g.a} className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm', mine ? 'bg-emerald-500/10' : 'bg-white/[0.03]')}>
              <span className="w-24 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-amber-200">{label[g.round]}</span>
              <span className="flex min-w-0 flex-1">{side(g.a, g.aPoints)}</span>
              <span className="text-xs text-slate-400">v</span>
              <span className="flex min-w-0 flex-1 justify-end">{side(g.b, g.bPoints)}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
