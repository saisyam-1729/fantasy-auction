/**
 * Where an event's fantasy points come from, for the nightly sync (app/api/cron/sync-points)
 * and its manual twin (scripts/sync-points.cjs):
 *   - espn_league set: ESPN scorecards since espn_from, on top of the frozen baseline (lib/espnPoints)
 *   - otherwise: the statz points page at `url`
 */
import { checkSourceSane, fetchSourceRows, matchPoints, type MatchedRow, type PoolPlayer, type SourceRow } from '@/lib/fantasyPoints'
import { combineTotals, fetchEspnSeason, type Baseline } from '@/lib/espnPoints'
import type { Fixture } from '@/lib/fixtures'

export type PointsSource = { pool: string; url: string; fixtures_url: string | null; espn_league: string | null; espn_from: string | null }

export type Collected = {
  /** season totals per pool player, ready for sync_player_points */
  matched: MatchedRow[]
  unmatched: SourceRow[]
  sourceRows: number
  /** fixtures that came with the points (ESPN), or null when they are fetched separately */
  fixtures: Fixture[] | null
  summary: string
}

export async function collectPoints(
  src: PointsSource,
  pool: PoolPlayer[],
  baseline: Baseline,
  last: { rows: number | null; total: number },
  /** ESPN only: count matches that started before this (a catch-up run for a past day) */
  until?: string
): Promise<Collected> {
  if (src.espn_league) {
    const from = src.espn_from ?? '1970-01-01T00:00:00Z'
    const teams = [...new Set(pool.map((p) => p.team))]
    const { since: rows, before, matches, fixtures } = await fetchEspnSeason(src.espn_league, from, teams, until)
    const { matched, unmatched } = matchPoints(rows, pool)
    // a player with no frozen baseline (added to the pool later) starts from his ESPN points before `from`
    const base: Baseline = new Map(baseline)
    for (const b of matchPoints(before, pool).matched) if (!base.has(b.player_id)) base.set(b.player_id, { points: b.points, matches: b.matches })
    return {
      matched: combineTotals(base, matched),
      unmatched,
      sourceRows: rows.length,
      fixtures,
      summary: `ESPN: ${matches} matches since ${from.slice(0, 10)}, ${rows.length} player rows, ${matched.length} matched, ${unmatched.length} unmatched`,
    }
  }
  if (until) throw new Error('A catch-up for a past day needs an ESPN source: a points page only has today’s totals')
  const rows = await fetchSourceRows(src.url)
  checkSourceSane(rows, last.rows, last.total)
  const { matched, unmatched } = matchPoints(rows, pool)
  return { matched, unmatched, sourceRows: rows.length, fixtures: null, summary: `statz: ${rows.length} rows, ${matched.length} matched, ${unmatched.length} unmatched` }
}
