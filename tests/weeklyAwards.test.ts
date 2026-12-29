import { describe, expect, it } from 'vitest'
import { weeklyAwards, type TeamDay } from '@/lib/weeklyAwards'

// cumulative points per day for teams a, b, c; gain = change since the day before
function build(series: Record<string, [string, number][]>): TeamDay[] {
  const out: TeamDay[] = []
  for (const [m, rows] of Object.entries(series)) rows.forEach(([day, points], i) => out.push({ day, member_id: m, points, gain: points - (i > 0 ? rows[i - 1][1] : 0) }))
  return out
}

describe('weeklyAwards', () => {
  it('is null before any update', () => {
    expect(weeklyAwards([])).toBeNull()
  })

  it('picks the team, night and climber of the last 7 days', () => {
    const teams = build({
      a: [['2026-12-01', 300], ['2026-12-10', 320], ['2026-12-12', 340]],
      b: [['2026-12-01', 200], ['2026-12-10', 290], ['2026-12-12', 360]],
      c: [['2026-12-01', 100], ['2026-12-10', 150], ['2026-12-12', 160]],
    })
    const w = weeklyAwards(teams)!
    expect(w.to).toBe('2026-12-12')
    expect(w.from).toBe('2026-12-10')
    const by = Object.fromEntries(w.awards.map((a) => [a.key, a]))
    expect(by.team.memberId).toBe('b') // +160 over 10th and 12th
    expect(by.night.memberId).toBe('b') // +90 on the 10th
    expect(by.climber.memberId).toBe('b') // 2nd -> 1st
    expect(by.climber.detail).toBe('Up 1 place to #1')
  })

  it('skips an award when it is a tie', () => {
    const teams = build({
      a: [['2026-12-10', 50]],
      b: [['2026-12-10', 50]],
    })
    const keys = weeklyAwards(teams)!.awards.map((a) => a.key)
    expect(keys).not.toContain('team')
    expect(keys).not.toContain('night')
    expect(keys).not.toContain('climber') // no update before the week
  })

  it('ignores quiet days after the last scoring update', () => {
    const teams = build({
      a: [['2026-12-01', 10], ['2026-12-12', 40], ['2026-12-20', 40], ['2026-12-25', 40]],
      b: [['2026-12-01', 20], ['2026-12-12', 30], ['2026-12-20', 30], ['2026-12-25', 30]],
    })
    const w = weeklyAwards(teams)!
    expect(w.to).toBe('2026-12-12')
    expect(w.awards.find((a) => a.key === 'team')!.memberId).toBe('a')
  })

  it('names your best player of the week', () => {
    const teams = build({ a: [['2026-12-12', 10]] })
    const w = weeklyAwards(teams, [
      { day: '2026-12-12', player_id: 1, name: 'Ace', team: 'X', gain: 30 },
      { day: '2026-12-11', player_id: 1, name: 'Ace', team: 'X', gain: 5 },
      { day: '2026-12-12', player_id: 2, name: 'Bee', team: 'X', gain: 31 },
      { day: '2026-11-01', player_id: 2, name: 'Bee', team: 'X', gain: 100 }, // before the week
    ])!
    const star = w.awards.find((a) => a.key === 'star')!
    expect(star.player).toBe('Ace')
    expect(star.value).toBe(35)
  })
})
