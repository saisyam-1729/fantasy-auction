'use client'

import { Card, cx } from '@/components/ui'
import { weeklyAwards, type PlayerDay, type TeamDay } from '@/lib/weeklyAwards'

const ICON = { team: '🏆', night: '🔥', climber: '📈', star: '⭐' } as const
const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** This week's awards for the room: team of the week, best night, climber and your star. */
export default function WeeklyAwards({
  teams,
  myPlayers,
  labelOf,
  myMemberId,
}: {
  teams: TeamDay[]
  myPlayers: PlayerDay[]
  labelOf: (memberId: string) => string
  myMemberId: string | null
}) {
  const w = weeklyAwards(teams, myPlayers)
  if (!w || w.awards.length === 0) return null
  return (
    <Card as="section" className="mt-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">Awards this week</h2>
      <p className="mb-3 text-xs text-slate-400">
        {w.from === w.to ? dayLabel(w.to) : `${dayLabel(w.from)} – ${dayLabel(w.to)}`}, from the nightly updates
      </p>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {w.awards.map((a) => {
          const mine = a.memberId != null && a.memberId === myMemberId
          return (
            <li key={a.key} className={cx('flex items-center gap-3 rounded-xl border p-3', mine ? 'border-emerald-400/40 bg-emerald-500/10' : 'border-white/10 bg-white/[0.03]')}>
              <span className="text-2xl" aria-hidden="true">
                {ICON[a.key]}
              </span>
              <span className="min-w-0">
                <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">{a.title}</span>
                <span className="block truncate font-bold text-white">
                  {a.player ?? labelOf(a.memberId!)}
                  {mine && <span className="ml-1 text-xs font-semibold text-emerald-300">(you)</span>}
                </span>
                <span className="block text-xs text-slate-300">{a.detail}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
