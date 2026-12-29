/**
 * Run the nightly fantasy-points sync by hand (the same work as the Vercel cron
 * route app/api/cron/sync-points), straight against the database.
 *
 *   node scripts/sync-points.cjs          fetch, match, write points and today's snapshots
 *   node scripts/sync-points.cjs --dry    fetch and match only; print what would be written
 *   node scripts/sync-points.cjs --day 2026-12-09
 *        catch up a missed day (ESPN sources only): count the matches that started before that
 *        day began in India, and save the totals and standings under that day. Run missed days
 *        oldest first, before the next nightly run.
 *
 * Reads SUPABASE_DB_URL from .env.local (never printed).
 */
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const root = path.join(__dirname, '..')
const jiti = require('jiti')(__filename, { alias: { '@': root } })
const { collectPoints } = jiti('../lib/pointsSources.ts')
const { fetchFixtures } = jiti('../lib/fixtures.ts')

const url = fs.readFileSync(path.join(root, '.env.local'), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '')
const dry = process.argv.includes('--dry')
const dayArg = process.argv.includes('--day') ? process.argv[process.argv.indexOf('--day') + 1] : null
if (dayArg && !/^\d{4}-\d{2}-\d{2}$/.test(dayArg)) {
  console.error('--day needs a date like 2026-12-09')
  process.exit(1)
}
// a day begins at midnight in India (UTC+5:30)
const until = dayArg ? new Date(`${dayArg}T00:00:00+05:30`).toISOString() : undefined

;(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await c.connect()
  try {
    if (dayArg) await c.query("select set_config('app.points_day', $1, false)", [dayArg])
    const sources = (await c.query("select pool, url, fixtures_url, espn_league, to_char(espn_from at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') espn_from from fantasy_sources order by pool")).rows
    for (const src of sources) {
      if (src.espn_from && new Date(src.espn_from).getTime() > Date.now()) {
        console.log(`${src.pool}: season starts ${src.espn_from.slice(0, 10)}, skipped`)
        continue
      }
      const last = (await c.query('select source_rows from points_sync_log where pool=$1 order by ran_at desc limit 1', [src.pool])).rows[0]
      const total = Number((await c.query('select coalesce(sum(points),0) t from player_points where pool=$1', [src.pool])).rows[0].t)
      const pool = (await c.query('select id::int, team, player_name from draft_pool_players where pool=$1', [src.pool])).rows
      const base = (await c.query('select player_id::int, points::float, matches from points_baseline where pool=$1', [src.pool])).rows
      const baseline = new Map(base.map((b) => [b.player_id, { points: b.points, matches: b.matches }]))
      const { matched, unmatched, sourceRows, fixtures: espnFixtures, summary } = await collectPoints(src, pool, baseline, { rows: last ? last.source_rows : null, total }, until)
      console.log(`${src.pool}: ${summary}`)
      for (const u of unmatched) console.log(`  unmatched: ${u.name} (${u.team}) ${u.points}`)
      if (dry) {
        const now = new Map((await c.query('select player_id::int, points::float from player_points where pool=$1', [src.pool])).rows.map((r) => [r.player_id, r.points]))
        const names = new Map(pool.map((p) => [p.id, p.player_name]))
        const changes = matched.filter((m) => (now.get(m.player_id) ?? 0) !== m.points)
        console.log(`  would change ${changes.length} players:`)
        for (const m of changes.sort((a, b) => b.points - (now.get(b.player_id) ?? 0) - (a.points - (now.get(a.player_id) ?? 0))))
          console.log(`    ${names.get(m.player_id)}: ${now.get(m.player_id) ?? 0} -> ${m.points}`)
        if (espnFixtures) console.log(`  fixtures: ${espnFixtures.length}`)
        continue
      }
      const r = await c.query('select public.sync_player_points($1,$2,$3,$4) as r', [
        src.pool,
        JSON.stringify(matched),
        sourceRows,
        JSON.stringify(unmatched.map((u) => ({ name: u.name, team: u.team, points: u.points }))),
      ])
      console.log('  saved', JSON.stringify(r.rows[0].r))
      const snap = await c.query('select public.snapshot_auction_standings($1) n', [src.pool])
      console.log('  auction rooms snapshotted:', snap.rows[0].n)
      if (espnFixtures) {
        if (espnFixtures.length) await c.query('select public.upsert_fixtures($1,$2::jsonb)', [src.pool, JSON.stringify(espnFixtures)])
        console.log('  fixtures stored:', espnFixtures.length)
      } else if (src.fixtures_url) {
        try {
          const found = await fetchFixtures(src.fixtures_url, [...new Set(pool.map((p) => p.team))])
          if (found.length) await c.query('select public.upsert_fixtures($1,$2::jsonb)', [src.pool, JSON.stringify(found)])
          console.log('  fixtures stored:', found.length)
        } catch (e) {
          console.log('  fixtures failed:', String(e.message || e))
        }
      }
    }
  } finally {
    await c.end()
  }
})().catch((e) => {
  console.error('FAILED:', String(e.message || e).replace(url, '***'))
  process.exit(1)
})
