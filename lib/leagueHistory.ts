/**
 * A league's all-time record: its rooms grouped into seasons (one per event, e.g. ILT20 2026),
 * each season's table by league points, and across seasons each member's titles (season wins,
 * once the season is over), podiums and points per season. Plus your head-to-head record
 * against each member, from every finished week.
 */
import type { LeagueRoom, LeagueStandings } from '@/lib/leagues'
import type { H2HWeek } from '@/lib/h2h'
import { eventForInventory, eventForPool } from '@/lib/events'

export type SeasonRow = { user_id: string; username: string; points: number; place: number }
export type Season = { event: string; name: string; over: boolean; rooms: number; table: SeasonRow[] }
export type AllTimeRow = { user_id: string; username: string; titles: number; podiums: number; roomWins: number; total: number; bySeason: Record<string, number> }
export type Record_ = { user_id: string; username: string; won: number; lost: number; tied: number }

const seasonOf = (room: LeagueRoom) => eventForPool(room.event) ?? eventForInventory(room.event)

function rank<T extends { points: number }>(rows: T[]): (T & { place: number })[] {
  const sorted = [...rows].sort((a, b) => b.points - a.points)
  return sorted.map((r) => ({ ...r, place: 1 + sorted.filter((x) => x.points > r.points).length }))
}

export function leagueHistory(s: LeagueStandings, today: string): { seasons: Season[]; allTime: AllTimeRow[] } {
  const groups = new Map<string, LeagueRoom[]>()
  for (const r of s.rooms.filter((x) => x.counts)) groups.set(r.event, [...(groups.get(r.event) ?? []), r])
  const names = new Map(s.table.map((r) => [r.user_id, r.username]))
  const seasons: Season[] = []
  for (const [event, rooms] of groups) {
    const ev = seasonOf(rooms[0])
    const pts = new Map<string, number>()
    for (const room of rooms)
      for (const res of room.results) {
        pts.set(res.user_id, (pts.get(res.user_id) ?? 0) + Number(res.league_points))
        if (!names.has(res.user_id)) names.set(res.user_id, res.username)
      }
    const table = rank([...pts].map(([user_id, points]) => ({ user_id, username: names.get(user_id) ?? '?', points })))
    const ended = ev?.seasonEnded ? today > ev.seasonEnded : rooms.every((r) => r.frozen)
    seasons.push({ event, name: ev?.name ?? event.replace(/_/g, ' '), over: ended, rooms: rooms.length, table })
  }
  seasons.sort((a, b) => a.name.localeCompare(b.name))

  const all = new Map<string, AllTimeRow>()
  const row = (id: string) => {
    if (!all.has(id)) all.set(id, { user_id: id, username: names.get(id) ?? '?', titles: 0, podiums: 0, roomWins: 0, total: 0, bySeason: {} })
    return all.get(id)!
  }
  for (const m of s.table) row(m.user_id)
  for (const season of seasons)
    for (const r of season.table) {
      const a = row(r.user_id)
      a.bySeason[season.event] = r.points
      a.total += r.points
      if (season.over && r.place === 1 && r.points > 0) a.titles++
      if (season.over && r.place <= 3 && r.points > 0) a.podiums++
    }
  for (const room of s.rooms.filter((x) => x.counts && x.frozen)) for (const res of room.results) if (res.place === 1) row(res.user_id).roomWins++
  const allTime = [...all.values()].sort((a, b) => b.titles - a.titles || b.total - a.total || a.username.localeCompare(b.username))
  return { seasons, allTime }
}

/** Your record against each member over every finished head-to-head week. */
export function h2hRecords(weeks: H2HWeek[], me: string, names: Map<string, string>): Record_[] {
  const rec = new Map<string, Record_>()
  for (const w of weeks.filter((x) => x.final))
    for (const m of w.matchups) {
      if (!m.b || (m.a !== me && m.b !== me)) continue
      const other = m.a === me ? m.b : m.a
      const r = rec.get(other) ?? { user_id: other, username: names.get(other) ?? '?', won: 0, lost: 0, tied: 0 }
      if (m.winner === 'tie') r.tied++
      else if (m.winner === me) r.won++
      else if (m.winner) r.lost++
      rec.set(other, r)
    }
  return [...rec.values()].sort((a, b) => b.won - b.lost - (a.won - a.lost) || a.username.localeCompare(b.username))
}
