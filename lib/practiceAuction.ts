/**
 * A practice auction against computer bidders, run entirely in the browser (nothing is
 * saved). Same rules as a live room: bid steps (lib/bidSlabs), the purse lock that keeps
 * money for the minimum squad (lib/purse), squad limits, lots in IPL-style sets.
 *
 * Bots value each player once (base price times a markup that grows for stars, their own
 * appetite, and what their squad still needs), and bid while the next price is within that
 * value and their purse allows it.
 */
import { DEFAULT_SLABS, nextBidAmount, type SlabConfig } from '@/lib/bidSlabs'
import { purseLock } from '@/lib/purse'
import { compareBySets } from '@/lib/sets'

export type PracticePlayer = { id: string; name: string; team: string | null; type: string; base: number; image: string | null }
export type PracticeTeam = { id: string; name: string; you: boolean; appetite: number; spent: number; squad: { id: string; price: number }[] }
export type Sale = { lotId: string; teamId: string | null; price: number }

export type PracticeState = {
  lots: PracticePlayer[]
  index: number
  bid: number | null
  holder: string | null
  teams: PracticeTeam[]
  sales: Sale[]
  budget: number
  minSquad: number
  maxSquad: number
  slabs: SlabConfig
  seed: number
  done: boolean
}

export type PracticeSetup = { players: PracticePlayer[]; bots: number; budget: number; minSquad: number; maxSquad: number; seed?: number; slabs?: SlabConfig }

const BOT_NAMES = ['Chennai Chargers', 'Mumbai Mavericks', 'Bengaluru Blasters', 'Kolkata Comets', 'Delhi Dynamos', 'Hyderabad Hawks', 'Jaipur Jaguars', 'Punjab Panthers', 'Lucknow Lions']

/** A steady pseudo-random number in [0, 1) for a key: the same bot values a player the same way all auction. */
export function rand(seed: number, key: string): number {
  let h = 2166136261 ^ seed
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function newPractice(s: PracticeSetup): PracticeState {
  const seed = s.seed ?? Math.floor(Math.random() * 1e9)
  const lots = [...s.players].sort((a, b) => compareBySets({ base_price: a.base, player_type: a.type }, { base_price: b.base, player_type: b.type }))
  const teams: PracticeTeam[] = [{ id: 'you', name: 'You', you: true, appetite: 1, spent: 0, squad: [] }]
  for (let i = 0; i < s.bots; i++) teams.push({ id: `bot${i}`, name: BOT_NAMES[i % BOT_NAMES.length], you: false, appetite: 0.85 + rand(seed, `appetite${i}`) * 0.6, spent: 0, squad: [] })
  return { lots, index: 0, bid: null, holder: null, teams, sales: [], budget: s.budget, minSquad: s.minSquad, maxSquad: s.maxSquad, slabs: s.slabs ?? DEFAULT_SLABS, seed, done: lots.length === 0 }
}

export const currentLot = (st: PracticeState): PracticePlayer | null => (st.done ? null : (st.lots[st.index] ?? null))

/** The price the next bid would be: the base price to open, then the next step. */
export function askPrice(st: PracticeState): number {
  const lot = currentLot(st)
  if (!lot) return 0
  return st.holder == null ? lot.base : nextBidAmount(st.bid ?? lot.base, st.slabs)
}

/** Most this team may pay for the current lot (the purse lock), or 0 at the squad cap. */
export function freeToSpend(st: PracticeState, teamId: string): number {
  const t = st.teams.find((x) => x.id === teamId)
  if (!t) return 0
  const others = st.lots.slice(st.index + 1).map((p) => p.base)
  return purseLock({ budget: st.budget, spent: t.spent, squadCount: t.squad.length, minSquadSize: st.minSquad, maxSquadSize: st.maxSquad, otherUnsoldBasePrices: others }).freeToSpend
}

export function canBid(st: PracticeState, teamId: string): boolean {
  if (!currentLot(st) || st.holder === teamId) return false
  return askPrice(st) <= freeToSpend(st, teamId)
}

export function placeBid(st: PracticeState, teamId: string): PracticeState {
  if (!canBid(st, teamId)) return st
  return { ...st, bid: askPrice(st), holder: teamId }
}

/** The hammer: sold to the highest bidder, or unsold; then the next lot (or the end). */
export function closeLot(st: PracticeState): PracticeState {
  const lot = currentLot(st)
  if (!lot) return st
  const sale: Sale = { lotId: lot.id, teamId: st.holder, price: st.holder ? (st.bid ?? lot.base) : 0 }
  const teams = st.teams.map((t) => (t.id === st.holder ? { ...t, spent: t.spent + sale.price, squad: [...t.squad, { id: lot.id, price: sale.price }] } : t))
  const next = { ...st, teams, sales: [...st.sales, sale], index: st.index + 1, bid: null, holder: null }
  const everyoneFull = teams.every((t) => t.squad.length >= st.maxSquad)
  return { ...next, done: next.index >= st.lots.length || everyoneFull }
}

/** What a bot would pay for a player at most. */
export function botValue(st: PracticeState, team: PracticeTeam, lot: PracticePlayer): number {
  const r = rand(st.seed, `${team.id}:${lot.id}`)
  // stars (high base) draw bigger markups; most players go for a little over base
  const star = lot.base >= 20_000_000 ? 1.6 : lot.base >= 10_000_000 ? 1.0 : lot.base >= 5_000_000 ? 0.6 : 0.3
  let mult = 1 + star * r * 2 * team.appetite
  // fill the minimum squad: keener while short of players, picky once there
  const need = st.minSquad - team.squad.length
  if (need > 0) mult *= 1 + Math.min(0.5, need / Math.max(1, st.lots.length - st.index))
  else mult *= 0.75
  // some players a bot simply doesn't want
  if (rand(st.seed, `skip:${team.id}:${lot.id}`) < 0.35) mult = Math.min(mult, 1)
  return Math.round(lot.base * mult)
}

/** The bot that bids next, if any wants to: one of those still keen, picked steadily. */
export function botToBid(st: PracticeState): string | null {
  const lot = currentLot(st)
  if (!lot) return null
  const price = askPrice(st)
  const keen = st.teams.filter((t) => !t.you && canBid(st, t.id) && botValue(st, t, lot) >= price)
  if (keen.length === 0) return null
  return keen[Math.floor(rand(st.seed, `turn:${lot.id}:${price}`) * keen.length)].id
}

/** Finish the current lot without you: bots bid it out among themselves (used by Pass). */
export function settleWithoutYou(st: PracticeState): PracticeState {
  let s = st
  for (let i = 0; i < 500; i++) {
    const b = botToBid(s)
    if (!b) break
    s = placeBid(s, b)
  }
  return closeLot(s)
}

/** Everyone's results, best purse use first: squad size, spent, and the players bought. */
export function practiceResults(st: PracticeState) {
  const byId = new Map(st.lots.map((p) => [p.id, p]))
  return st.teams.map((t) => ({
    team: t,
    players: t.squad.map((x) => ({ ...byId.get(x.id)!, price: x.price })),
    left: st.budget - t.spent,
    short: Math.max(0, st.minSquad - t.squad.length),
  }))
}
