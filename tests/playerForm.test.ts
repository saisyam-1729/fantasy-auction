import { describe, expect, it } from 'vitest'
import { compareForms, dailyGains, parsePlayerForm, perMatch, shortDay } from '@/lib/playerForm'

describe('parsePlayerForm', () => {
  it('reads numbers sent as strings and drops bad days', () => {
    const f = parsePlayerForm({ points: '140.5', matches: 3, days: [{ day: '2026-12-01', total: '20' }, { total: 5 }] })
    expect(f).toEqual({ points: 140.5, matches: 3, days: [{ day: '2026-12-01', total: 20 }] })
  })

  it('is null for nothing', () => {
    expect(parsePlayerForm(null)).toBeNull()
  })
})

describe('dailyGains', () => {
  it('turns running totals into what was gained each night', () => {
    const days = [
      { day: '2026-12-01', total: 20 },
      { day: '2026-12-02', total: 20 },
      { day: '2026-12-03', total: 64.5 },
    ]
    expect(dailyGains(days)).toEqual([
      { day: '2026-12-02', gain: 0 },
      { day: '2026-12-03', gain: 44.5 },
    ])
  })

  it('never shows a negative night (a points correction or reset)', () => {
    expect(dailyGains([{ day: 'a', total: 50 }, { day: 'b', total: 40 }])).toEqual([{ day: 'b', gain: 0 }])
  })

  it('needs two snapshots to say anything', () => {
    expect(dailyGains([{ day: 'a', total: 50 }])).toEqual([])
  })
})

describe('perMatch and shortDay', () => {
  it('averages per match, or null before a first match', () => {
    expect(perMatch({ points: 100, matches: 3, days: [] })).toBe(33.3)
    expect(perMatch({ points: 0, matches: 0, days: [] })).toBeNull()
  })

  it('labels a day briefly', () => {
    expect(shortDay('2026-12-08')).toBe('Tue 8')
  })
})

describe('compareForms', () => {
  const a = { points: 120, matches: 4, days: [{ day: '2026-12-01', total: 0 }, { day: '2026-12-02', total: 50 }, { day: '2026-12-03', total: 120 }] }
  const b = { points: 90, matches: 2, days: [{ day: '2026-12-01', total: 0 }, { day: '2026-12-02', total: 90 }, { day: '2026-12-03', total: 90 }] }
  it('lines up the numbers and marks the better one', () => {
    const rows = compareForms(a, b)
    expect(rows.map((r) => r.label)).toEqual(['Season pts', 'Matches', 'Per match', 'Last 5 nights', 'Best night'])
    expect(rows[0]).toEqual({ label: 'Season pts', a: 120, b: 90, better: 'a' })
    expect(rows[2]).toEqual({ label: 'Per match', a: 30, b: 45, better: 'b' })
    expect(rows[4]).toEqual({ label: 'Best night', a: 70, b: 90, better: 'b' })
  })
  it('leaves gaps and ties unmarked', () => {
    const rows = compareForms(a, null)
    expect(rows.every((r) => r.b === null && r.better === null)).toBe(true)
    expect(compareForms(a, a).every((r) => r.better === null)).toBe(true)
  })
})
