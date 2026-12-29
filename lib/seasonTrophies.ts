/**
 * Season-end trophies for a room, from its final leaderboard: the podium, the season's most
 * valuable player (and who had him), and the wooden spoon.
 */
import type { Leaderboard, LeaderboardRow } from '@/lib/fantasyPoints'

export type Trophies = {
  podium: { place: number; label: string; points: number; userId: string }[]
  mvp: { name: string; team: string; points: number; owner: string } | null
  spoon: { label: string; points: number } | null
  /** the viewer's finish, when they played */
  mine: { place: number; of: number; points: number } | null
}

export function seasonTrophies(board: Leaderboard, labelOf: (row: LeaderboardRow) => string, userId: string | null): Trophies | null {
  const rows = [...board.rows].sort((a, b) => a.rank - b.rank)
  if (rows.length === 0 || rows.every((r) => Number(r.points) === 0)) return null
  const podium = rows.filter((r) => r.rank <= 3).map((r) => ({ place: r.rank, label: labelOf(r), points: Number(r.points), userId: r.user_id }))
  let mvp: Trophies['mvp'] = null
  for (const r of rows)
    for (const p of r.players)
      if (!mvp || Number(p.points) > mvp.points) mvp = { name: p.name, team: p.team, points: Number(p.points), owner: labelOf(r) }
  const lastRank = rows[rows.length - 1].rank
  const last = rows.filter((r) => r.rank === lastRank)
  const spoon = rows.length > 3 && last.length === 1 ? { label: labelOf(last[0]), points: Number(last[0].points) } : null
  const me = userId ? rows.find((r) => r.user_id === userId) : undefined
  return { podium, mvp: mvp && mvp.points > 0 ? mvp : null, spoon, mine: me ? { place: me.rank, of: rows.length, points: Number(me.points) } : null }
}
