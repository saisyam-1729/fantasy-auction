import { describe, expect, it } from 'vitest'
import { autoBidAction, autoBidLimits } from '@/lib/autoBid'
import { bidButtonState } from '@/lib/bidButton'
import { DEFAULT_SLABS } from '@/lib/bidSlabs'

const L = 100_000
const CR = 10_000_000
const button = (over: Partial<Parameters<typeof bidButtonState>[0]> = {}) =>
  bidButtonState({ currentBid: 30 * L, holdsBid: false, paused: false, offline: false, atCap: false, remaining: 50 * CR, freeToSpend: 49 * CR, ...over })
const auto = { lotId: 'lot1', max: 60 * L }

describe('auto-bid', () => {
  it('bids when someone else leads and the next step is within the limit', () => {
    expect(autoBidAction({ auto, lotId: 'lot1', button: button(), countdown: 12 })).toBe('bid')
  })

  it('waits while you lead, while paused or offline, and once time is up', () => {
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ holdsBid: true }), countdown: 12 })).toBe('wait')
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ paused: true }), countdown: 12 })).toBe('wait')
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ offline: true }), countdown: 12 })).toBe('wait')
    expect(autoBidAction({ auto, lotId: 'lot1', button: button(), countdown: 0 })).toBe('wait')
    expect(autoBidAction({ auto, lotId: 'lot1', button: null, countdown: null })).toBe('wait')
  })

  it('stops at the limit, never bidding past it', () => {
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ currentBid: 50 * L }), countdown: 9 })).toBe('bid') // next is 60 L, the limit
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ currentBid: 60 * L }), countdown: 9 })).toBe('limit')
  })

  it('ends when you cannot bid any more or the lot moves on', () => {
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ atCap: true }), countdown: 9 })).toBe('cannot')
    expect(autoBidAction({ auto, lotId: 'lot1', button: button({ freeToSpend: 35 * L }), countdown: 9 })).toBe('cannot')
    expect(autoBidAction({ auto, lotId: 'lot2', button: button(), countdown: 9 })).toBe('ended')
    expect(autoBidAction({ auto: null, lotId: 'lot1', button: button(), countdown: 9 })).toBe('ended')
  })

  it('offers limits on the legal price ladder, up to what you can spend', () => {
    const limits = autoBidLimits(30 * L, 70 * L, DEFAULT_SLABS)
    expect(limits).toEqual([40 * L, 50 * L, 60 * L, 70 * L])
    expect(autoBidLimits(30 * L, 35 * L, DEFAULT_SLABS)).toEqual([])
    expect(autoBidLimits(0, 100 * CR, DEFAULT_SLABS, 5)).toHaveLength(5)
  })
})
