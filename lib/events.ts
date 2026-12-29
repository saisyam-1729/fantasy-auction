/**
 * Events shown on the dashboard's Events tab. Each event has its own player list
 * and the formats it can be played in:
 *   - draft:   a draft room on draft_pool_players.pool = `pool` (supabase/draft.sql)
 *   - auction: an auction room on player_inventory.inventory_type = `inventoryType`
 */

export type EventFormat = 'auction' | 'draft'

export type CricketEvent = {
  id: string
  name: string
  fullName: string
  blurb: string
  formats: EventFormat[]
  /** draft_pool_players.pool, when the event can be drafted */
  pool?: string
  /** player_inventory.inventory_type, when the event can be auctioned */
  inventoryType?: string
  players: number
  teams: number
  /** True when the nightly points update scores this event's players (a fantasy_sources row exists). */
  fantasyPoints?: boolean
}

export const EVENTS: CricketEvent[] = [
  {
    id: 'ipl-2026',
    name: 'IPL 2026',
    fullName: 'Indian Premier League 2026',
    blurb: 'The classic live auction: ten franchises’ players, ₹ base prices, purse and bid steps. Or draft them. Points start with the 2027 season (from March).',
    formats: ['auction', 'draft'],
    pool: 'IPL',
    inventoryType: 'IPL',
    players: 250,
    teams: 10,
    fantasyPoints: true,
  },
  {
    id: 'ilt20-2026',
    name: 'ILT20 2026',
    fullName: 'International League T20 2026',
    blurb: 'Six UAE franchises. Auction with ₹ base prices of 50 L, 1 Cr and 2 Cr, or draft from the same squads.',
    formats: ['auction', 'draft'],
    pool: 'ILT20_2026',
    inventoryType: 'ILT20_2026',
    players: 142,
    teams: 6,
    fantasyPoints: true,
  },
  {
    id: 'smat-2026',
    name: 'SMAT 2026',
    fullName: 'Syed Mushtaq Ali Trophy 2026-27',
    blurb: 'India’s domestic T20. Draft from 34 state squads.',
    formats: ['draft'],
    fantasyPoints: false,
    pool: 'SMAT_2026',
    players: 544,
    teams: 34,
  },
]

export function eventById(id: string | null | undefined): CricketEvent | null {
  return EVENTS.find((e) => e.id === id) ?? null
}

export function eventForPool(pool: string | null | undefined): CricketEvent | null {
  return pool ? (EVENTS.find((e) => e.pool === pool) ?? null) : null
}

export function eventForInventory(inventoryType: string | null | undefined): CricketEvent | null {
  return EVENTS.find((e) => e.inventoryType === inventoryType) ?? null
}

/** Display name for a draft pool, e.g. "SMAT 2026"; falls back to the raw key. */
export function poolLabel(pool: string | null | undefined): string {
  return eventForPool(pool)?.name ?? (pool ? pool.replace(/_/g, ' ') : 'Draft')
}

/** Whether an auction room on this player list has a fantasy leaderboard. */
export function auctionHasLeaderboard(inventoryType: string | null | undefined): boolean {
  return Boolean(eventForInventory(inventoryType)?.fantasyPoints)
}
