'use client'

import { useState } from 'react'
import { Card, cx } from '@/components/ui'
import { formatPoints } from '@/lib/fantasyPoints'

export type DayTeamRow = { day: string; member_id: string; points: number; gain: number }
export type DayPlayerRow = { day: string; player_id: number; name: string; team: string; gain: number }
export type DailyGains = { teams: DayTeamRow[]; my_players: DayPlayerRow[] }

const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/**
 * Points gained at each nightly update: one row per day, one column per team, the day's
 * best team marked 🔥. Tap a day to see which of your players earned it.
 */
export default function DayByDay({
  data,
  members,
  myMemberId,
}: {
  data: DailyGains
  /** member id -> label, in the order to show the columns */
  members: { id: string; label: string }[]
  myMemberId: string | null
}) {
  const [open, setOpen] = useState<string | null>(null)
  const days = [...new Set(data.teams.map((t) => t.day))].sort((a, b) => b.localeCompare(a)).slice(0, 14)
  if (days.length === 0) return null

  const gain = (day: string, member: string) => data.teams.find((t) => t.day === day && t.member_id === member)?.gain ?? 0
  return (
    <Card as="section">
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-400">Day by day</h2>
      <p className="mb-3 text-xs text-slate-400">Points each team gained at the nightly update. Tap a day for your players.</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm">
          <thead>
            <tr className="text-xs text-slate-400">
              <th className="p-2 text-left font-medium">Day</th>
              {members.map((m) => (
                <th key={m.id} className={cx('p-2 text-right font-medium', m.id === myMemberId && 'text-emerald-300')}>
                  <span className="block max-w-[7rem] truncate">{m.label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const best = Math.max(...members.map((m) => gain(day, m.id)))
              const mine = data.my_players.filter((p) => p.day === day)
              return (
                <>
                  <tr
                    key={day}
                    onClick={() => setOpen(open === day ? null : day)}
                    className="cursor-pointer border-t border-white/10 hover:bg-white/5"
                    aria-expanded={open === day}
                  >
                    <td className="p-2 text-slate-300">{dayLabel(day)}</td>
                    {members.map((m) => {
                      const g = gain(day, m.id)
                      return (
                        <td key={m.id} className={cx('p-2 text-right font-semibold', g > 0 ? 'text-emerald-300' : 'text-slate-500', m.id === myMemberId && 'bg-emerald-500/10')}>
                          {g > 0 ? '+' + formatPoints(g) : '–'}
                          {g > 0 && g === best && members.length > 1 ? ' 🔥' : ''}
                        </td>
                      )
                    })}
                  </tr>
                  {open === day && (
                    <tr key={day + '-detail'} className="bg-slate-900/40">
                      <td colSpan={members.length + 1} className="px-3 py-2 text-xs text-slate-200">
                        {mine.length === 0 ? (
                          'None of your players scored that day.'
                        ) : (
                          <ul className="space-y-0.5">
                            {mine.map((p) => (
                              <li key={p.player_id} className="flex justify-between gap-3">
                                <span className="truncate">
                                  {p.name} <span className="text-slate-400">{p.team}</span>
                                </span>
                                <span className="font-semibold text-emerald-300">+{formatPoints(Number(p.gain))}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  )}
                </>
              )
            })}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
