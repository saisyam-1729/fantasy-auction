import { describe, expect, it } from 'vitest'
import { h2hRecords, leagueHistory } from '@/lib/leagueHistory'
import type { LeagueRoom, LeagueStandings } from '@/lib/leagues'

const room = (event: string, frozen: boolean, places: [string, number][]): LeagueRoom => ({
  kind: 'draft',
  room_id: event + places.map((p) => p[0]).join(''),
  name: 'R',
  event,
  frozen,
  counts: true,
  results: places.map(([u, lp], i) => ({ user_id: u, username: u.toUpperCase(), points: 100 - i, place: i + 1, league_points: lp })),
})
const standings = (rooms: LeagueRoom[]): LeagueStandings => ({
  league: { id: 'l', name: 'L', owner_id: 'a', code: 'X', key: '1' },
  scoring: [25, 18, 15],
  rooms,
  table: ['a', 'b', 'c', 'd'].map((u, i) => ({ user_id: u, username: u.toUpperCase(), league_points: 0, fantasy_points: 0, wins: 0, events: 0, rank: i + 1 })),
})

describe('leagueHistory', () => {
  it('groups rooms into seasons and awards titles only once a season is over', () => {
    const s = standings([
      room('ILT20_2026', true, [['a', 25], ['b', 18], ['c', 15]]),
      room('ILT20_2026', true, [['b', 25], ['a', 18], ['c', 15]]),
      room('IPL_2026', false, [['c', 25], ['a', 18]]),
    ])
    const h = leagueHistory(s, '2027-01-02')
    const ilt = h.seasons.find((x) => x.event === 'ILT20_2026')!
    expect(ilt.over).toBe(true)
    expect(ilt.table.map((r) => [r.user_id, r.points, r.place])).toEqual([['a', 43, 1], ['b', 43, 1], ['c', 30, 3]])
    const byId = Object.fromEntries(h.allTime.map((r) => [r.user_id, r]))
    expect(byId.a.titles).toBe(1)
    expect(byId.b.titles).toBe(1)
    expect(byId.c.titles).toBe(0)
    expect(byId.c.podiums).toBe(1)
    expect(byId.a.roomWins).toBe(1)
    expect(byId.a.bySeason).toEqual({ ILT20_2026: 43, IPL_2026: 18 })
    expect(byId.d.total).toBe(0)
  })

  it('counts your head-to-head record from finished weeks only', () => {
    const names = new Map([['b', 'B'], ['c', 'C']])
    const weeks = [
      { week: '2026-12-07', final: true, matchups: [{ a: 'me', b: 'b', aPoints: 5, bPoints: 3, winner: 'me' }, { a: 'c', b: null, aPoints: 0, bPoints: 0, winner: null }] },
      { week: '2026-12-14', final: true, matchups: [{ a: 'c', b: 'me', aPoints: 4, bPoints: 4, winner: 'tie' as const }] },
      { week: '2026-12-21', final: true, matchups: [{ a: 'b', b: 'me', aPoints: 9, bPoints: 1, winner: 'b' }] },
      { week: '2026-12-28', final: false, matchups: [{ a: 'me', b: 'c', aPoints: 9, bPoints: 1, winner: 'me' }] },
    ]
    expect(h2hRecords(weeks, 'me', names)).toEqual([
      { user_id: 'b', username: 'B', won: 1, lost: 1, tied: 0 },
      { user_id: 'c', username: 'C', won: 0, lost: 0, tied: 1 },
    ])
  })
})
