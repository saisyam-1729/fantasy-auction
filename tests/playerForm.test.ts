import { describe, expect, it } from 'vitest'
import { dailyGains, parsePlayerForm, perMatch, shortDay } from '@/lib/playerForm'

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
