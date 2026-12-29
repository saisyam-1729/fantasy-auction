import { describe, expect, it } from 'vitest'
import { matchPoints } from '@/lib/fantasyPoints'
import { combineTotals, eventFixtures, matchPlayerPoints, parseEvents, sumMatches, type EspnSummary } from '@/lib/espnPoints'

const stats = (s: Record<string, number>) => ({ statistics: { categories: [{ stats: Object.entries(s).map(([name, value]) => ({ name, value })) }] } })
const player = (name: string, ...innings: Record<string, number>[]) => ({ athlete: { displayName: name }, linescores: [{ linescores: innings.map(stats) }] })

const match: EspnSummary = {
  rosters: [
    {
      team: { displayName: 'Dubai Capitals' },
      roster: [
        // batting and bowling are separate innings entries; both count
        player('Phil Salt', { runs: 58, caughtKeeper: 1, stumped: 1 }, { wickets: 0 }),
        player('Tymal Mills', { runs: 2 }, { wickets: 2, caughtFielder: 1 }),
      ],
    },
    { team: { displayName: 'Gulf Giants' }, roster: [player('James Vince', { runs: 68 })] },
  ],
}

describe('matchPlayerPoints', () => {
  it('uses the published formula: run 1, wicket 20, catch 10, stumping 25', () => {
    expect(matchPlayerPoints(match)).toEqual([
      { name: 'Phil Salt', team: 'Dubai Capitals', points: 58 + 10 + 25 },
      { name: 'Tymal Mills', team: 'Dubai Capitals', points: 2 + 40 + 10 },
      { name: 'James Vince', team: 'Gulf Giants', points: 68 },
    ])
  })

  it('ignores text stats and players without a name', () => {
    const odd: EspnSummary = { rosters: [{ team: { displayName: 'X' }, roster: [{ linescores: [] }, { athlete: { displayName: 'A' }, linescores: [{ linescores: [{ statistics: { categories: [{ stats: [{ name: 'runs', value: '' }] }] } }] }] }] }] }
    expect(matchPlayerPoints(odd)).toEqual([{ name: 'A', team: 'X', points: 0 }])
  })
})

describe('sumMatches', () => {
  it('adds up points and counts matches per player', () => {
    const rows = sumMatches([match, match])
    expect(rows.find((r) => r.name === 'Phil Salt')).toEqual({ name: 'Phil Salt', team: 'Dubai Capitals', points: 186, matches: 2 })
  })
})

describe('combineTotals', () => {
  it('adds the new points to the frozen baseline, and keeps players who did not play', () => {
    const base = new Map([
      [1, { points: 100, matches: 5 }],
      [2, { points: 40, matches: 3 }],
    ])
    expect(combineTotals(base, [{ player_id: 1, points: 30, matches: 1 }, { player_id: 9, points: 12, matches: 1 }])).toEqual([
      { player_id: 1, points: 130, matches: 6 },
      { player_id: 2, points: 40, matches: 3 },
      { player_id: 9, points: 12, matches: 1 },
    ])
  })
})

describe('fixtures', () => {
  it('keeps matches between the event’s own teams, oldest first', () => {
    const events = parseEvents({
      events: [
        { id: '2', date: '2026-12-11T14:30Z', status: { type: { state: 'pre' } }, competitions: [{ competitors: [{ team: { displayName: 'Gulf Giants' } }, { team: { displayName: 'MI Emirates' } }] }] },
        { id: '1', date: '2026-12-10T14:30Z', status: { type: { state: 'post' } }, competitions: [{ competitors: [{ team: { displayName: 'Dubai Capitals' } }, { team: { displayName: 'Gulf Giants' } }] }] },
        { id: '3', date: '2026-12-12T14:30Z', status: { type: { state: 'pre' } }, competitions: [{ competitors: [{ team: { displayName: 'TBA' } }, { team: { displayName: 'Gulf Giants' } }] }] },
      ],
    })
    expect(events[1].state).toBe('post')
    expect(eventFixtures(events, ['Dubai Capitals', 'Gulf Giants', 'MI Emirates'])).toEqual([
      { match_id: 'espn-1', team_a: 'Dubai Capitals', team_b: 'Gulf Giants', starts_at: '2026-12-10T14:30:00.000Z' },
      { match_id: 'espn-2', team_a: 'Gulf Giants', team_b: 'MI Emirates', starts_at: '2026-12-11T14:30:00.000Z' },
    ])
  })
})

describe('IPL team codes', () => {
  it('matches ESPN full names to the short codes in the IPL list', () => {
    const events = parseEvents({
      events: [
        { id: '9', date: '2027-03-20T14:00Z', status: { type: { state: 'pre' } }, competitions: [{ competitors: [{ team: { displayName: 'Chennai Super Kings' } }, { team: { displayName: 'Royal Challengers Bengaluru' } }] }] },
      ],
    })
    expect(eventFixtures(events, ['CSK', 'RCB', 'MI'])).toEqual([{ match_id: 'espn-9', team_a: 'CSK', team_b: 'RCB', starts_at: '2027-03-20T14:00:00.000Z' }])
  })

  it('uses the team to tell two players with the same name apart', () => {
    const pool = [
      { id: 1, player_name: 'Rahul Sharma', team: 'MI' },
      { id: 2, player_name: 'Rahul Sharma', team: 'GT' },
    ]
    const { matched } = matchPoints([{ name: 'Rahul Sharma', team: 'Gujarat Titans', points: 40, matches: 1 }], pool)
    expect(matched).toEqual([{ player_id: 2, points: 40, matches: 1 }])
  })
})
