import { describe, expect, it } from 'vitest'
import { bestBuys, bestTrade, careerPoints, pointsPerCrore, profileStats, topPlayers, type MyPlayer, type RoomRecord } from '@/lib/profile'

const room = (over: Partial<RoomRecord>): RoomRecord => ({ kind: 'draft', id: 'x', href: '/', name: 'R', event: 'E', rank: null, teams: 4, points: null, at: null, ...over })

describe('profileStats', () => {
  it('counts rooms, titles and podiums, and finds the best finish', () => {
    const s = profileStats([
      room({ name: 'A', rank: 1, teams: 3 }),
      room({ name: 'B', rank: 1, teams: 6 }),
      room({ name: 'C', rank: 3, teams: 4 }),
      room({ name: 'D', rank: 5, teams: 8 }),
      room({ name: 'E', rank: null }),
    ])
    expect(s).toEqual({ rooms: 5, ranked: 4, titles: 2, podiums: 3, best: { rank: 1, teams: 6, name: 'B' } })
  })

  it('does not count a room you played alone', () => {
    expect(profileStats([room({ rank: 1, teams: 1 })]).titles).toBe(0)
  })

  it('has no best finish before anything is ranked', () => {
    expect(profileStats([room({})]).best).toBeNull()
  })
})

const p = (over: Partial<MyPlayer>): MyPlayer => ({ name: 'P', team: 'T', points: 0, room: 'R', kind: 'draft', ...over })

describe('topPlayers', () => {
  it('lists your best scorers once each, best haul first', () => {
    const top = topPlayers([p({ name: 'Salt', points: 80 }), p({ name: 'salt', points: 120, room: 'Other' }), p({ name: 'Rew', points: 90 }), p({ name: 'Zero', points: 0 })])
    expect(top.map((x) => [x.name, x.points])).toEqual([
      ['salt', 120],
      ['Rew', 90],
    ])
  })
})

describe('bestBuys', () => {
  it('ranks auction buys by points per crore', () => {
    const buys = bestBuys([
      p({ name: 'Cheap', kind: 'auction', points: 60, price: 5_000_000 }), // 120 / Cr
      p({ name: 'Star', kind: 'auction', points: 200, price: 40_000_000 }), // 50 / Cr
      p({ name: 'Drafted', kind: 'draft', points: 300 }),
      p({ name: 'Unpriced', kind: 'auction', points: 50, price: null }),
    ])
    expect(buys.map((b) => b.name)).toEqual(['Cheap', 'Star'])
    expect(pointsPerCrore(buys[0])).toBe(120)
  })
})

describe('career extras', () => {
  it('picks the trade that paid off most, ignoring ones that lost', () => {
    const t = (got: string, gp: number, vp: number) => ({ kind: 'draft' as const, room_name: 'R', got, gave: 'X', got_points: gp, gave_points: vp, decided_at: '2026-12-01' })
    expect(bestTrade([t('A', 10, 30), t('B', 50, 20), t('C', 40, 0)])?.got).toBe('C')
    expect(bestTrade([t('A', 10, 30)])).toBeNull()
  })
  it('adds up career points from ranked rooms', () => {
    const r = (points: number | null) => ({ kind: 'draft' as const, id: String(points), href: '', name: '', event: '', rank: points == null ? null : 1, teams: 2, points, at: null })
    expect(careerPoints([r(100), r(null), r(50.5)])).toBe(150.5)
  })
})
