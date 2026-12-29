/**
 * Database rule test: points_health() flags a missed night and unmatched players who scored.
 * Runs inside ONE transaction that is always rolled back, so nothing persists.
 * Run all with: npm run db:test
 */
const fs = require('fs'), path = require('path'), { Client } = require('pg'), crypto = require('crypto')
const env = require('../dbUrl.cjs')()
const results = []
const rec = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' - ' + d : '')) }
;(async () => {
  const c = new Client({ connectionString: env, ssl: { rejectUnauthorized: false } })
  await c.connect()
  const q = (s, p) => c.query(s, p)
  try {
    await q('begin')
    await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'points_health.sql'), 'utf8'))
    const pool = 'TESTPH_' + crypto.randomUUID().slice(0, 6)
    await q(`insert into fantasy_sources(pool, url, label) values($1, 'https://example.invalid', 'Test')`, [pool])
    // "today" for the check: the India date 6 hours ago, as points_health computes it
    const today = (await q(`select ((now() at time zone 'Asia/Kolkata') - interval '6 hours')::date::text d`)).rows[0].d
    const health = async () => (await q('select public.points_health() h')).rows[0].h.pools.find((p) => p.pool === pool)
    const log = (day, ranAgo, unmatched) =>
      q(`insert into points_sync_log(pool, day, ran_at, source_rows, matched, unmatched) values($1, $2::date, now() - $3::interval, 10, 10, $4::jsonb)`, [pool, day, ranAgo, JSON.stringify(unmatched)])

    let h = await health()
    rec('a source that never ran is stale', h && h.stale === true)

    await log(today, '1 hour', [])
    h = await health()
    rec("today's update is healthy", h.stale === false && h.unmatched_scoring === 0, JSON.stringify(h))

    await q('delete from points_sync_log where pool=$1', [pool])
    await log((await q(`select ($1::date - 1)::text d`, [today])).rows[0].d, '25 hours', [])
    h = await health()
    rec('a missed night is stale even within 30 hours', h.stale === true, JSON.stringify(h))

    await q('delete from points_sync_log where pool=$1', [pool])
    await log(today, '1 hour', [{ name: 'Benched', team: 'T', points: 0 }])
    h = await health()
    rec('an unmatched player with no points does not raise an alarm', h.unmatched_count === 1 && h.unmatched_scoring === 0)

    await log(today, '0 hours', [{ name: 'Scorer', team: 'T', points: 42 }, { name: 'Benched', team: 'T', points: 0 }])
    h = await health()
    const ok = (await q('select (public.points_health()->>$1)::boolean ok', ['ok'])).rows[0].ok
    rec('an unmatched player who scored is flagged and fails the check', h.unmatched_scoring === 1 && ok === false, JSON.stringify(h))

    const later = pool + 'F'
    await q(`insert into fantasy_sources(pool, url, label, espn_from) values($1, 'https://example.invalid', 'Test', now() + interval '60 days')`, [later])
    const pools = (await q('select public.points_health() h')).rows[0].h.pools.map((p) => p.pool)
    rec('a season that has not started is left out of the check', !pools.includes(later) && pools.includes(pool))
  } catch (e) {
    rec('test run', false, e.message)
  } finally {
    await q('rollback').catch(() => {})
    await c.end()
  }
  process.exit(results.every(Boolean) ? 0 : 1)
})()
