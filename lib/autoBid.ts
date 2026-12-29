import type { BidButtonState } from './bidButton'
import { nextBidAmount, type SlabConfig } from './bidSlabs'

/** "Bid for me up to max" on one lot. It ends when the lot changes. */
export type AutoBid = { lotId: string; max: number }

/**
 * What auto-bid should do now:
 * - bid: someone else leads and the next step is within your limit
 * - wait: you lead, or bidding is paused, offline or out of time; try again on the next change
 * - limit: the next step is above your limit, so auto-bid ends
 * - cannot: you can't bid any more on this lot (squad full, or not enough purse), so it ends
 * - ended: the lot moved on (or auto-bid is off)
 */
export function autoBidAction(args: {
  auto: AutoBid | null
  lotId: string | null | undefined
  button: BidButtonState | null
  /** Seconds left on the lot timer; 0 once time is up. Null when the room has no timer. */
  countdown: number | null
}): 'bid' | 'wait' | 'limit' | 'cannot' | 'ended' {
  const { auto, lotId, button, countdown } = args
  if (!auto || !lotId || auto.lotId !== lotId) return 'ended'
  if (!button) return 'wait'
  switch (button.reason) {
    case 'holding':
    case 'paused':
    case 'offline':
      return 'wait'
    case 'full':
    case 'need_funds':
    case 'locks_purse':
      return 'cannot'
  }
  if (button.nextPrice > auto.max) return 'limit'
  if (countdown === 0) return 'wait'
  return 'bid'
}

/**
 * The limits to offer: the next legal prices from the current bid, one per slab step, up to
 * what you can spend (at most `count` of them).
 */
export function autoBidLimits(currentBid: number, freeToSpend: number, slabs: SlabConfig, count = 25): number[] {
  const out: number[] = []
  let price = currentBid
  while (out.length < count) {
    const next = nextBidAmount(price, slabs)
    if (next <= price || next > freeToSpend) break
    out.push(next)
    price = next
  }
  return out
}
