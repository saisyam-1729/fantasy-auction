/** Your record across rooms, for the profile page. Pure, so it is tested. */

export type RoomRecord = {
  kind: 'draft' | 'auction'
  id: string
  href: string
  name: string
  event: string
  /** null while there is nothing to rank yet (a lobby, an auction with no squads) */
  rank: number | null
  teams: number
  points: number | null
  at: string | null
}

export type ProfileStats = {
  rooms: number
  ranked: number
  titles: number
  podiums: number
  best: { rank: number; teams: number; name: string } | null
}

export function profileStats(records: RoomRecord[]): ProfileStats {
  const ranked = records.filter((r) => r.rank != null && r.teams > 1)
  let best: ProfileStats['best'] = null
  for (const r of ranked) {
    const rank = r.rank as number
    // a better place wins; on a tie, the bigger room is the bigger achievement
    if (!best || rank < best.rank || (rank === best.rank && r.teams > best.teams)) best = { rank, teams: r.teams, name: r.name }
  }
  return {
    rooms: records.length,
    ranked: ranked.length,
    titles: ranked.filter((r) => r.rank === 1).length,
    podiums: ranked.filter((r) => (r.rank as number) <= 3).length,
    best,
  }
}

export type MyPlayer = {
  name: string
  team: string
  points: number
  room: string
  kind: 'draft' | 'auction'
  /** price paid at auction (rupees), when known */
  price?: number | null
}

const keyOf = (p: MyPlayer) => `${p.name.toLowerCase()}|${p.team.toLowerCase()}`

/** Your highest scorers across rooms; a player you own in two rooms appears once, with his best haul. */
export function topPlayers(list: MyPlayer[], n = 5): MyPlayer[] {
  const best = new Map<string, MyPlayer>()
  for (const p of list) {
    const k = keyOf(p)
    const seen = best.get(k)
    if (!seen || p.points > seen.points) best.set(k, p)
  }
  return [...best.values()].filter((p) => p.points > 0).sort((a, b) => b.points - a.points).slice(0, n)
}

/** Points per crore spent, one decimal. */
export function pointsPerCrore(p: Pick<MyPlayer, 'points' | 'price'>): number | null {
  if (!p.price || p.price <= 0) return null
  return Math.round((p.points / (p.price / 10_000_000)) * 10) / 10
}

/** Auction buys that paid off best: points per crore, highest first. */
export function bestBuys(list: MyPlayer[], n = 3): MyPlayer[] {
  return list
    .filter((p) => p.kind === 'auction' && p.points > 0 && pointsPerCrore(p) != null)
    .sort((a, b) => (pointsPerCrore(b) ?? 0) - (pointsPerCrore(a) ?? 0))
    .slice(0, n)
}

export type MyTrade = { kind: 'draft' | 'auction'; room_name: string; got: string | null; gave: string | null; got_points: number; gave_points: number; decided_at: string }

/** Your best trade so far: the swap where the player you got has outscored the one you gave most since. */
export function bestTrade(trades: MyTrade[]): (MyTrade & { gain: number }) | null {
  let best: (MyTrade & { gain: number }) | null = null
  for (const t of trades) {
    const gain = Number(t.got_points) - Number(t.gave_points)
    if (gain > 0 && (!best || gain > best.gain)) best = { ...t, gain }
  }
  return best
}

/** Career fantasy points: the sum of your points in every room that has a table. */
export function careerPoints(records: RoomRecord[]): number {
  return records.reduce((t, r) => t + (r.points != null ? Number(r.points) : 0), 0)
}
