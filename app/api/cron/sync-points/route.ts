import { NextResponse, type NextRequest } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { PoolPlayer } from '@/lib/fantasyPoints'
import { collectPoints, type PointsSource } from '@/lib/pointsSources'
import { fetchFixtures } from '@/lib/fixtures'
import { sendOnce } from '@/lib/push'
import { recapMessage, waiverMessage } from '@/lib/pushMessages'
import { eventForInventory, poolLabel } from '@/lib/events'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Nightly fantasy-points sync (Vercel Cron, see vercel.json: 20:30 UTC = 2:00 am IST).
 * For each event in fantasy_sources: read its points (ESPN scorecards on top of a frozen
 * baseline, or a statz points page; see lib/pointsSources), match players to the draft pool,
 * and store totals plus today's player and standings snapshots.
 *
 * A second cron at 23:30 UTC (5:00 am IST) calls it with ?retry=1: that run only updates
 * sources with no successful update in the last 12 hours, so a night that failed (ESPN down,
 * a timeout) is caught up the same morning. Notifications are sent once per day either way.
 *
 * Needs on the host: CRON_SECRET (Vercel sends it as a Bearer token) and
 * SUPABASE_SERVICE_ROLE_KEY (the only role allowed to write points).
 * Run by hand locally with `node scripts/sync-points.cjs`.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !serviceKey) {
    console.error('[sync-points] NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing')
    return NextResponse.json({ error: 'not configured' }, { status: 500 })
  }

  const db = createClient(url, serviceKey, { auth: { persistSession: false } })
  const { data: sources, error } = await db.from('fantasy_sources').select('pool, url, fixtures_url, espn_league, espn_from')
  if (error) {
    console.error('[sync-points] could not read sources:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const retry = request.nextUrl.searchParams.get('retry') === '1'
  const report: Record<string, unknown>[] = []
  let failed = false
  for (const src of sources ?? []) {
    try {
      // a season that has not started yet: nothing to read (ESPN has no match days yet)
      if (src.espn_from && new Date(src.espn_from).getTime() > Date.now()) {
        report.push({ pool: src.pool, skipped: `season starts ${String(src.espn_from).slice(0, 10)}` })
        continue
      }
      if (retry) {
        const since = new Date(Date.now() - 12 * 3600_000).toISOString()
        const { data: recent } = await db.from('points_sync_log').select('id').eq('pool', src.pool).gte('ran_at', since).limit(1)
        if (recent && recent.length > 0) {
          report.push({ pool: src.pool, skipped: 'already updated tonight' })
          continue
        }
      }
      // the last good update, to sanity-check a points page against
      const { data: last } = await db.from('points_sync_log').select('source_rows').eq('pool', src.pool).order('ran_at', { ascending: false }).limit(1)
      const { data: totals } = await db.from('player_points').select('points').eq('pool', src.pool)
      const { data: pool, error: poolError } = await db.rpc('points_pool_players', { p_pool: src.pool })
      if (poolError) throw new Error(poolError.message)
      const { data: base, error: baseError } = await db.from('points_baseline').select('player_id, points, matches').eq('pool', src.pool)
      if (baseError) throw new Error(baseError.message)
      const baseline = new Map((base ?? []).map((b) => [Number(b.player_id), { points: Number(b.points), matches: Number(b.matches) }]))
      const { matched, unmatched, sourceRows, fixtures: espnFixtures, summary } = await collectPoints(
        src as PointsSource,
        (pool ?? []) as PoolPlayer[],
        baseline,
        { rows: last?.[0]?.source_rows ?? null, total: (totals ?? []).reduce((s, t) => s + Number(t.points), 0) }
      )
      // nights the job missed get yesterday's numbers copied in, so movement has no holes
      const { data: filled, error: fillError } = await db.rpc('fill_missed_points_days', { p_pool: src.pool })
      if (fillError) console.error('[sync-points] catch-up failed:', fillError.message)
      else if (Number(filled) > 0) console.warn(`[sync-points] ${src.pool}: filled ${filled} missed day(s)`)
      const { data: saved, error: saveError } = await db.rpc('sync_player_points', {
        p_pool: src.pool,
        p_rows: matched,
        p_source_rows: sourceRows,
        p_unmatched: unmatched.map((u) => ({ name: u.name, team: u.team, points: u.points })),
      })
      if (saveError) throw new Error(saveError.message)
      // standings snapshots of auction rooms that use this event's players
      const { error: auctionError } = await db.rpc('snapshot_auction_standings', { p_pool: src.pool })
      if (auctionError) throw new Error('auction snapshot: ' + auctionError.message)
      // upcoming matches (best effort: a fixtures problem must not fail the points update)
      let fixtures: number | string = 0
      if (espnFixtures) {
        try {
          if (espnFixtures.length > 0) {
            const { error: fxError } = await db.rpc('upsert_fixtures', { p_pool: src.pool, p_rows: espnFixtures })
            if (fxError) throw new Error(fxError.message)
          }
          fixtures = espnFixtures.length
        } catch (e) {
          fixtures = 'failed: ' + (e instanceof Error ? e.message : String(e))
          console.error('[sync-points] fixtures', src.pool, fixtures)
        }
      } else if (src.fixtures_url) {
        try {
          const teams = [...new Set(((pool ?? []) as { team: string }[]).map((p) => p.team))]
          const found = await fetchFixtures(src.fixtures_url, teams)
          if (found.length > 0) {
            const { error: fxError } = await db.rpc('upsert_fixtures', { p_pool: src.pool, p_rows: found })
            if (fxError) throw new Error(fxError.message)
          }
          fixtures = found.length
        } catch (e) {
          fixtures = 'failed: ' + (e instanceof Error ? e.message : String(e))
          console.error('[sync-points] fixtures', src.pool, fixtures)
        }
      }
      // notifications (best effort too): the daily recap and any waiver decisions
      let pushes: number | string = 0
      // alerts: pushed when push is set up, and always kept in each person's inbox
      {
        try {
          pushes = await sendDailyPushes(db, src.pool)
        } catch (e) {
          pushes = 'failed: ' + (e instanceof Error ? e.message : String(e))
          console.error('[sync-points] push', src.pool, pushes)
        }
      }
      const line = { pool: src.pool, source: summary, rows: sourceRows, matched: matched.length, unmatched: unmatched.map((u) => u.name), saved, fixtures, pushes }
      console.log('[sync-points]', JSON.stringify(line))
      report.push(line)
    } catch (e) {
      failed = true
      const message = e instanceof Error ? e.message : String(e)
      console.error('[sync-points]', src.pool, 'failed:', message)
      report.push({ pool: src.pool, error: message })
    }
  }
  return NextResponse.json({ ok: !failed, report }, { status: failed ? 500 : 200 })
}

type RecapRow = {
  user_id: string
  kind: 'draft' | 'auction'
  room_id: string
  rank: number
  prev_rank: number | null
  points: number
  prev_points: number | null
  teams: number
  day: string
}
type WaiverRow = { claim_id: number; user_id: string; status: 'WON' | 'LOST'; note: string | null; room_id: string; room_name: string; add_name: string; drop_name: string }

/** After a successful update: tell each member how they did, and tell teams the result of their waiver claims. */
async function sendDailyPushes(db: SupabaseClient, pool: string): Promise<number> {
  let sent = 0
  const { data: recaps } = await db.rpc('daily_recap_rows', { p_pool: pool })
  for (const r of (recaps ?? []) as RecapRow[]) {
    // a first day has nothing to compare with, so say where you stand only when something changed or on later days
    sent += await sendOnce(
      db,
      r.user_id,
      'recap',
      `recap:${r.room_id}:${r.day}`,
      recapMessage({
        kind: r.kind,
        roomId: r.room_id,
        event: r.kind === 'auction' ? (eventForInventory(pool)?.name ?? poolLabel(pool)) + ' auction' : poolLabel(pool),
        rank: r.rank,
        prevRank: r.prev_rank,
        points: Number(r.points),
        prevPoints: r.prev_points == null ? null : Number(r.prev_points),
        teams: r.teams,
      })
    )
  }
  const { data: waivers } = await db.rpc('recent_waiver_results', { p_minutes: 30 })
  for (const w of (waivers ?? []) as WaiverRow[]) {
    sent += await sendOnce(db, w.user_id, 'waivers', `waiver:${w.claim_id}`, waiverMessage({ draftId: w.room_id, roomName: w.room_name, status: w.status, addName: w.add_name, dropName: w.drop_name, note: w.note }))
  }
  await db.rpc('push_prune')
  return sent
}
