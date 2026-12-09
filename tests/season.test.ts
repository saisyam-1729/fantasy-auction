import { describe, expect, it } from 'vitest'
import { isFestiveSeason } from '@/lib/season'

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min)

describe('isFestiveSeason', () => {
  it('is on through Christmas and New Year', () => {
    expect(isFestiveSeason(at(2026, 12, 10))).toBe(true)
    expect(isFestiveSeason(at(2026, 12, 25))).toBe(true)
    expect(isFestiveSeason(at(2027, 1, 1, 0, 5))).toBe(true)
  })

  it('includes the whole of 5 January, then switches off by itself', () => {
    expect(isFestiveSeason(at(2027, 1, 5, 23, 59))).toBe(true)
    expect(isFestiveSeason(at(2027, 1, 6, 0, 0))).toBe(false)
    expect(isFestiveSeason(at(2027, 3, 1))).toBe(false)
  })

  it('is off before the season starts', () => {
    expect(isFestiveSeason(at(2026, 11, 30, 23, 59))).toBe(false)
  })
})
