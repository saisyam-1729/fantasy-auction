import { describe, expect, it } from 'vitest'
import { h2hSeason, h2hPlayoffs, mondayOf, roundRobin, type WeeklyPointsData } from '@/lib/h2h'

describe('roundRobin', () => {
  it('pairs everyone each week and everyone meets everyone once over n-1 weeks', () => {
    const ids = ['a', 'b', 'c', 'd']
    const met = new Set<string>()
    for (let r = 0; r < 3; r++) {
      const pairs = roundRobin(ids, r)
      expect(pairs).toHaveLength(2)
      expect(new Set(pairs.flat()).size).toBe(4)
      for (const [x, y] of pairs) met.add([x, y].sort().join())
    }
    expect(met.size).toBe(6)
  })

  it('gives one bye a week with an odd number, a different person each time', () => {
    const byes = [0, 1, 2].map((r) => roundRobin(['a', 'b', 'c'], r).find(([, y]) => y === null)![0])
    expect(new Set(byes).size).toBe(3)
  })
})

describe('h2hSeason', () => {
  const data: WeeklyPointsData = {
    created_at: '2026-12-01T10:00:00Z', // a Tuesday; week of 30 Nov
    latest_day: '2026-12-16',
    members: [
      { user_id: 'a', username: 'Ann', joined_at: '2026-12-01T10:00:00Z' },
      { user_id: 'b', username: 'Bob', joined_at: '2026-12-01T11:00:00Z' },
      { user_id: 'c', username: 'Cat', joined_at: '2026-12-09T09:00:00Z' }, // joins in week 3
    ],
    weeks: [
      { week: '2026-12-07', user_id: 'a', points: 50 },
      { week: '2026-12-07', user_id: 'b', points: 70 },
      { week: '2026-12-14', user_id: 'a', points: 30 },
      { week: '2026-12-14', user_id: 'b', points: 30 },
      { week: '2026-12-14', user_id: 'c', points: 99 },
    ],
  }

  it('finds the Monday of a week', () => {
    expect(mondayOf('2026-12-01')).toBe('2026-11-30')
    expect(mondayOf('2026-12-07')).toBe('2026-12-07')
    expect(mondayOf('2026-12-13')).toBe('2026-12-07')
  })

  it('scores finished weeks and leaves the current one live', () => {
    const s = h2hSeason(data, '2026-12-16')
    expect(s.weeks.map((w) => w.week)).toEqual(['2026-12-14', '2026-12-07'])
    expect(s.weeks[0].final).toBe(false)
    const w1 = s.weeks[1]
    expect(w1.matchups).toEqual([{ a: 'a', b: 'b', aPoints: 50, bPoints: 70, winner: 'b' }])
    const bob = s.table.find((r) => r.user_id === 'b')!
    expect([bob.won, bob.lost, bob.pointsFor]).toEqual([1, 0, 70])
    expect(s.table[0].user_id).toBe('b')
    // Cat joined during week 3: in it, with three players, someone has a bye
    expect(s.weeks[0].matchups.some((m) => m.b === null)).toBe(true)
  })

  it('counts a tie for both once the week is over', () => {
    const s = h2hSeason({ ...data, members: data.members.slice(0, 2) }, '2026-12-22')
    const ann = s.table.find((r) => r.user_id === 'a')!
    expect([ann.won, ann.lost, ann.tied]).toEqual([0, 1, 1])
  })
})

describe('h2hPlayoffs', () => {
  const members = ['a', 'b', 'c', 'd'].map((u) => ({ user_id: u, username: u.toUpperCase(), joined_at: '2026-11-01T00:00:00Z' }))
  const table = ['a', 'b', 'c', 'd'].map((u) => ({ user_id: u, username: u.toUpperCase(), won: 0, lost: 0, tied: 0, pointsFor: 0, pointsAgainst: 0 }))
  const w = (week: string, pts: Record<string, number>) => Object.entries(pts).map(([user_id, points]) => ({ week, user_id, points }))

  it('plays 1v4 and 2v3, then the final and third place; ties go to the higher seed', () => {
    const data = {
      created_at: '2026-11-01T00:00:00Z', latest_day: '2026-12-20', members, playoffs_start: '2026-12-07',
      weeks: [...w('2026-11-30', { a: 99, b: 1 }), ...w('2026-12-07', { a: 10, d: 20, b: 5, c: 5 }), ...w('2026-12-14', { d: 7, b: 8, a: 1, c: 0 })],
    }
    const p = h2hPlayoffs(data, table, '2026-12-22')!
    expect(p.games.map((g) => [g.round, g.a, g.b, g.winner])).toEqual([
      ['semi', 'a', 'd', 'd'],
      ['semi', 'b', 'c', 'b'],
      ['final', 'b', 'd', 'b'],
      ['third', 'a', 'c', 'a'],
    ])
    expect(p.champion).toBe('b')
    // regular weeks stop at the playoffs
    expect(h2hSeason(data, '2026-12-22').weeks.map((x) => x.week)).toEqual(['2026-11-30'])
  })

  it('waits for the semi-finals before drawing the final', () => {
    const data = { created_at: '2026-11-01T00:00:00Z', latest_day: '2026-12-08', members, playoffs_start: '2026-12-07', weeks: w('2026-12-07', { a: 1 }) }
    const p = h2hPlayoffs(data, table, '2026-12-09')!
    expect(p.games.length).toBe(2)
    expect(p.games.every((g) => g.winner === null)).toBe(true)
    expect(p.champion).toBeNull()
  })

  it('with three members the top two play a final', () => {
    const data = { created_at: '2026-11-01T00:00:00Z', latest_day: null, members: members.slice(0, 3), playoffs_start: '2026-12-07', weeks: [] }
    const p = h2hPlayoffs(data, table.slice(0, 3), '2026-12-20')!
    expect(p.games.map((g) => [g.round, g.a, g.b, g.winner])).toEqual([['final', 'a', 'b', 'a']])
  })
})
