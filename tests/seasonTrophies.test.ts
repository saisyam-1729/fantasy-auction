import { describe, expect, it } from 'vitest'
import { seasonTrophies } from '@/lib/seasonTrophies'
import type { Leaderboard, LeaderboardRow } from '@/lib/fantasyPoints'

const row = (u: string, rank: number, points: number, players: [string, number][] = []): LeaderboardRow => ({
  member_id: 'm' + u, username: u, user_id: u, order_pos: null, points, rank, prev_points: null, prev_rank: null,
  players: players.map(([name, p], i) => ({ player_id: i, name, team: 'T', role: null, points: p, matches: 1, prev_points: null })),
})
const board = (rows: LeaderboardRow[]): Leaderboard => ({ synced_at: null, latest_day: '2026-12-20', previous_day: null, rows })

describe('seasonTrophies', () => {
  it('gives the podium, the MVP with his owner, the spoon and your finish', () => {
    const t = seasonTrophies(board([row('a', 1, 900, [['Ace', 400]]), row('b', 2, 800, [['Bee', 450]]), row('c', 3, 700), row('d', 4, 100)]), (r) => r.username.toUpperCase(), 'c')!
    expect(t.podium.map((p) => p.label)).toEqual(['A', 'B', 'C'])
    expect(t.mvp).toEqual({ name: 'Bee', team: 'T', points: 450, owner: 'B' })
    expect(t.spoon).toEqual({ label: 'D', points: 100 })
    expect(t.mine).toEqual({ place: 3, of: 4, points: 700 })
  })

  it('shares places on a tie and skips the spoon with three teams or a shared last place', () => {
    const t = seasonTrophies(board([row('a', 1, 500), row('b', 1, 500), row('c', 3, 10)]), (r) => r.username, null)!
    expect(t.podium.map((p) => p.place)).toEqual([1, 1, 3])
    expect(t.spoon).toBeNull()
    expect(t.mine).toBeNull()
  })

  it('has nothing to award before anyone scores', () => {
    expect(seasonTrophies(board([row('a', 1, 0), row('b', 1, 0)]), (r) => r.username, 'a')).toBeNull()
  })
})
