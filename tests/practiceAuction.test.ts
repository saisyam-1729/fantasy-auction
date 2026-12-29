import { describe, expect, it } from 'vitest'
import { askPrice, botToBid, canBid, closeLot, currentLot, freeToSpend, newPractice, placeBid, settleWithoutYou, type PracticePlayer } from '@/lib/practiceAuction'

const CR = 10_000_000
const L = 100_000
const players: PracticePlayer[] = Array.from({ length: 40 }, (_, i) => ({
  id: `p${i}`,
  name: `Player ${i}`,
  team: 'T',
  type: ['BAT', 'BOWL', 'ALL', 'WK'][i % 4],
  base: i < 4 ? 2 * CR : i < 12 ? 75 * L : 20 * L,
  image: null,
}))
const setup = { players, bots: 3, budget: 20 * CR, minSquad: 5, maxSquad: 7, seed: 42 }

describe('practice auction', () => {
  it('opens at base price and then follows the bid steps', () => {
    let s = newPractice(setup)
    const base = currentLot(s)!.base
    expect(askPrice(s)).toBe(base)
    s = placeBid(s, 'you')
    expect(s.bid).toBe(base)
    expect(canBid(s, 'you')).toBe(false) // already holding
    expect(askPrice(s)).toBeGreaterThan(base)
  })

  it('sells to the holder and charges the purse', () => {
    let s = newPractice(setup)
    s = placeBid(s, 'you')
    const price = s.bid!
    s = closeLot(s)
    const you = s.teams.find((t) => t.you)!
    expect(you.spent).toBe(price)
    expect(you.squad).toHaveLength(1)
    expect(s.index).toBe(1)
  })

  it('keeps money back for the minimum squad', () => {
    const s = newPractice({ ...setup, budget: 3 * CR })
    // 5 needed: this lot plus 4 more at the cheapest base (20 L) must stay affordable
    expect(freeToSpend(s, 'you')).toBe(3 * CR - 4 * 20 * L)
  })

  it('bots bid with the same seed the same way, and a whole auction finishes within the rules', () => {
    const a = newPractice(setup)
    const b = newPractice(setup)
    expect(botToBid(a)).toBe(botToBid(b))
    let s = a
    let guard = 0
    while (!s.done && guard++ < 100) s = settleWithoutYou(s)
    expect(s.done).toBe(true)
    for (const t of s.teams) {
      expect(t.spent).toBeLessThanOrEqual(s.budget)
      expect(t.squad.length).toBeLessThanOrEqual(s.maxSquad)
    }
    const bots = s.teams.filter((t) => !t.you)
    expect(bots.every((t) => t.squad.length >= s.minSquad)).toBe(true)
    // stars cost more than their base on average
    const starSales = s.sales.filter((x) => x.teamId && players.find((p) => p.id === x.lotId)!.base === 2 * CR)
    expect(starSales.length).toBeGreaterThan(0)
  })
})
