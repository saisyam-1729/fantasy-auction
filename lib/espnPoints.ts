/**
 * Fantasy points worked out from ESPN scorecards, for events whose points page can no longer be
 * read (statz.ai now puts automated visitors behind a bot check).
 *
 * The formula is statz's own published one, so totals carry on from its last numbers:
 * 1 per run, 20 per wicket, 10 per catch (fielder or keeper), 25 per stumping.
 * Checked on ILT20 2026 against statz's totals for the same matches: 81 of 90 players equal,
 * the rest within a catch or a run-out (the two sources credit a few fielding plays differently).
 *
 * The stored totals are a frozen baseline (statz's last numbers, table points_baseline) plus the
 * points from every finished ESPN match that started at or after the source's `espn_from`.
 * Recomputed in full each night, so a corrected scorecard is picked up and a rerun is harmless.
 */
import { normName, teamKey, type SourceRow } from '@/lib/fantasyPoints'
import type { Fixture } from '@/lib/fixtures'

export const POINTS = { run: 1, wicket: 20, catch: 10, stumping: 25 } as const

const BASE = 'https://site.web.api.espn.com/apis/site/v2/sports/cricket'

type Stat = { name: string; value: unknown }
type RosterPlayer = {
  athlete?: { displayName?: string }
  linescores?: { linescores?: { statistics?: { categories?: { stats?: Stat[] }[] } }[] }[]
}
export type EspnSummary = { rosters?: { team?: { displayName?: string }; roster?: RosterPlayer[] }[] }

export type EspnEvent = {
  id: string
  date: string
  state: 'pre' | 'in' | 'post' | string
  teams: string[]
}

/** Every player's points in one finished match. */
export function matchPlayerPoints(summary: EspnSummary): { name: string; team: string; points: number }[] {
  const out: { name: string; team: string; points: number }[] = []
  for (const side of summary.rosters ?? []) {
    const team = side.team?.displayName ?? ''
    for (const p of side.roster ?? []) {
      const name = p.athlete?.displayName
      if (!name) continue
      const sum: Record<string, number> = {}
      for (const period of p.linescores ?? [])
        for (const innings of period.linescores ?? [])
          for (const cat of innings.statistics?.categories ?? [])
            for (const s of cat.stats ?? []) if (typeof s.value === 'number') sum[s.name] = (sum[s.name] ?? 0) + s.value
      const points =
        (sum.runs ?? 0) * POINTS.run +
        (sum.wickets ?? 0) * POINTS.wicket +
        ((sum.caughtFielder ?? 0) + (sum.caughtKeeper ?? 0)) * POINTS.catch +
        (sum.stumped ?? 0) * POINTS.stumping
      out.push({ name, team, points })
    }
  }
  return out
}

/** Points and matches per player over several matches, as source rows for the name matcher. */
export function sumMatches(matches: EspnSummary[]): SourceRow[] {
  const by = new Map<string, SourceRow>()
  for (const m of matches)
    for (const p of matchPlayerPoints(m)) {
      const k = `${normName(p.name)}|${normName(p.team)}`
      const row = by.get(k) ?? { name: p.name, team: p.team, points: 0, matches: 0 }
      row.points += p.points
      row.matches += 1
      by.set(k, row)
    }
  return [...by.values()]
}

type ScoreboardEvent = {
  id: string
  date: string
  status?: { type?: { state?: string } }
  competitions?: { competitors?: { team?: { displayName?: string } }[] }[]
}

export function parseEvents(scoreboard: { events?: ScoreboardEvent[] }): EspnEvent[] {
  return (scoreboard.events ?? []).map((e) => ({
    id: String(e.id),
    date: new Date(e.date).toISOString(),
    state: e.status?.type?.state ?? '',
    teams: (e.competitions?.[0]?.competitors ?? []).map((c) => c.team?.displayName ?? ''),
  }))
}

/** Fixtures for the Match Day card; both teams must be the event's own (from the player pool). */
export function eventFixtures(events: EspnEvent[], teams: string[]): Fixture[] {
  const known = new Map(teams.map((t) => [teamKey(t), t]))
  const out: Fixture[] = []
  for (const e of events) {
    const [a, b] = e.teams.map((t) => known.get(teamKey(t)))
    if (a && b) out.push({ match_id: `espn-${e.id}`, team_a: a, team_b: b, starts_at: e.date })
  }
  return out.sort((x, y) => x.starts_at.localeCompare(y.starts_at))
}

export type Baseline = Map<number, { points: number; matches: number }>

/** Baseline plus the points since, per pool player. Players with neither are left out. */
export function combineTotals(baseline: Baseline, since: { player_id: number; points: number; matches: number }[]) {
  const total = new Map<number, { player_id: number; points: number; matches: number }>()
  for (const [player_id, b] of baseline) total.set(player_id, { player_id, points: b.points, matches: b.matches })
  for (const s of since) {
    const t = total.get(s.player_id) ?? { player_id: s.player_id, points: 0, matches: 0 }
    total.set(s.player_id, { player_id: s.player_id, points: t.points + s.points, matches: t.matches + s.matches })
  }
  return [...total.values()]
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

async function getJson<T>(url: string): Promise<T> {
  let last: unknown
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FantasyAuctionPoints/1.0)', Accept: 'application/json' }, cache: 'no-store' })
      if (res.ok) return (await res.json()) as T
      last = new Error(`ESPN returned HTTP ${res.status} for ${url.replace(BASE, '')}`)
      if (res.status < 500 && res.status !== 429) break
    } catch (e) {
      last = e
    }
    await new Promise((r) => setTimeout(r, 800 * (i + 1)))
  }
  throw last instanceof Error ? last : new Error(String(last))
}

async function inBatches<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(fn))))
  return out
}

/** Every match of the league's current season (ESPN lists the match days in its calendar). */
export async function fetchEspnEvents(league: string): Promise<EspnEvent[]> {
  const first = await getJson<{ leagues?: { calendar?: string[] }[]; events?: ScoreboardEvent[] }>(`${BASE}/${league}/scoreboard`)
  const days = [...new Set((first.leagues?.[0]?.calendar ?? []).map((d) => d.slice(0, 10).replace(/-/g, '')))]
  if (days.length === 0) throw new Error('ESPN listed no match days for this league')
  const pages = await inBatches(days, 6, (d) => getJson<{ events?: ScoreboardEvent[] }>(`${BASE}/${league}/scoreboard?dates=${d}`))
  const byId = new Map<string, EspnEvent>()
  for (const e of [...parseEvents(first), ...pages.flatMap(parseEvents)]) byId.set(e.id, e)
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Points rows (per player, summed) of the finished matches from `from` on (`since`) and before it
 * (`before`, for players added after the baseline was frozen), and all fixtures.
 */
export async function fetchEspnSeason(
  league: string,
  from: string,
  teams: string[],
  /** only matches that started before this (a catch-up run for a past day) */
  until?: string
): Promise<{ since: SourceRow[]; before: SourceRow[]; matches: number; fixtures: Fixture[] }> {
  const events = await fetchEspnEvents(league)
  const cut = new Date(from).toISOString()
  const end = until ? new Date(until).toISOString() : null
  const done = events.filter((e) => e.state === 'post' && (!end || e.date < end))
  const summaries = await inBatches(done, 6, (e) => getJson<EspnSummary>(`${BASE}/${league}/summary?event=${e.id}`))
  const after = done.map((e, i) => [e.date >= cut, summaries[i]] as const)
  return {
    since: sumMatches(after.filter(([a]) => a).map(([, s]) => s)),
    before: sumMatches(after.filter(([a]) => !a).map(([, s]) => s)),
    matches: after.filter(([a]) => a).length,
    fixtures: eventFixtures(events, teams),
  }
}
