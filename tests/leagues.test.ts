import { describe, expect, it } from 'vitest'
import { champions, leagueInviteText, scoringText, type LeagueRow } from '@/lib/leagues'
import { parseInviteHash } from '@/lib/invite'

const row = (username: string, rank: number, events: number): LeagueRow => ({ user_id: username, username, league_points: 0, fantasy_points: 0, wins: 0, events, rank })

describe('champions', () => {
  it('is empty before any room has counted', () => {
    expect(champions([row('a', 1, 0), row('b', 1, 0)])).toEqual([])
  })
  it('names the leader, or everyone tied for the lead', () => {
    expect(champions([row('a', 1, 2), row('b', 2, 2)]).map((r) => r.username)).toEqual(['a'])
    expect(champions([row('a', 1, 2), row('b', 1, 2), row('c', 3, 2)]).map((r) => r.username)).toEqual(['a', 'b'])
  })
})

describe('invites', () => {
  it('puts the code and key in the fragment and reads them back', () => {
    const text = leagueInviteText('https://x.test', 'Friends', 'AB12CD', '123456')
    expect(text).toContain('https://x.test/leagues#code=AB12CD&key=123456')
    expect(parseInviteHash('#code=AB12CD&key=123456')).toEqual({ code: 'AB12CD', key: '123456' })
  })
  it('lists the scoring', () => {
    expect(scoringText([25, 18, 15])).toBe('25, 18, 15')
  })
})
