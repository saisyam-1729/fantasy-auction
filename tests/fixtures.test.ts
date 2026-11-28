import { describe, expect, it } from 'vitest'
import { matchTimeLabel, parseStatzFixtures, playersInMatch, sameLocalDay, upcoming } from '@/lib/fixtures'

const TEAMS = ['Dubai Capitals', 'Gulf Giants', 'Abu Dhabi Knight Riders', 'MI Emirates']

// One team row on the competition page: the "next fixture" link with its start time.
const link = (id: number, slug: string, utc: string, label = 'v DC') =>
  `<a href="https://statz.ai/cricket/fixtures/${id}/${slug}" class="ck-sttab__next">${label} · <span data-utc="${utc}" data-format="kitnext">Sat</span> ›</a>`

describe('parseStatzFixtures', () => {
  const html = [
    link(71786, 'dubai-capitals-vs-gulf-giants', '2026-11-28T14:30:00+00:00'),
    link(71786, 'dubai-capitals-vs-gulf-giants', '2026-11-28T14:30:00+00:00', 'v GG'), // the same match from the other team's row
    link(71789, 'abu-dhabi-knight-riders-vs-mi-emirates', '2026-11-30T14:30:00+00:00'),
    link(71790, 'unknown-xi-vs-gulf-giants', '2026-12-01T14:30:00+00:00'),
  ].join('\n')

  it('reads each match once, with both teams and the start time', () => {
    expect(parseStatzFixtures(html, TEAMS)).toEqual([
      { match_id: '71786', team_a: 'Dubai Capitals', team_b: 'Gulf Giants', starts_at: '2026-11-28T14:30:00.000Z' },
      { match_id: '71789', team_a: 'Abu Dhabi Knight Riders', team_b: 'MI Emirates', starts_at: '2026-11-30T14:30:00.000Z' },
    ])
  })

  it('skips matches with a team it does not know, and pages without fixtures', () => {
    expect(parseStatzFixtures(html, TEAMS).some((f) => f.match_id === '71790')).toBe(false)
    expect(parseStatzFixtures('<html>nothing</html>', TEAMS)).toEqual([])
  })
})

describe('showing fixtures', () => {
  const f = (id: string, iso: string) => ({ match_id: id, team_a: 'Dubai Capitals', team_b: 'Gulf Giants', starts_at: iso })
  const now = Date.parse('2026-11-28T12:00:00Z')

  it('keeps matches that have not finished and sorts them', () => {
    const list = [f('3', '2026-11-30T14:00:00Z'), f('1', '2026-11-27T10:00:00Z'), f('2', '2026-11-28T10:30:00Z')]
    expect(upcoming(list, now).map((x) => x.match_id)).toEqual(['2', '3'])
    expect(upcoming(list, now, 1)).toHaveLength(1)
  })

  it('counts a team’s players who play', () => {
    expect(playersInMatch(f('1', '2026-11-28T14:00:00Z'), ['Dubai Capitals', 'Gulf Giants', 'MI Emirates', 'Dubai Capitals'])).toBe(3)
  })

  it('compares days and labels times', () => {
    const noon = new Date(2026, 10, 28, 12).getTime()
    expect(sameLocalDay(noon, new Date(2026, 10, 28, 23).getTime())).toBe(true)
    expect(sameLocalDay(noon, new Date(2026, 10, 29, 1).getTime())).toBe(false)
    expect(matchTimeLabel(new Date(2026, 10, 28, 20).toISOString(), noon)).toMatch(/^Today /)
    expect(matchTimeLabel(new Date(2026, 10, 29, 20).toISOString(), noon)).toMatch(/^Tomorrow /)
  })
})
