/**
 * Give players their points after the fact, from the nightly sync log, once a name alias
 * (lib/fantasyPoints NAME_ALIASES) or a missing player has been added.
 *
 * Every sync stores the rows it could not match, with their season totals for that day. This
 * replays those rows through the current matcher and, for players who now match:
 *   - fills their day-by-day totals (player_points_daily) for every logged day,
 *   - sets their season total (player_points) if they have none yet,
 *   - adds what they scored to the saved daily standings of drafts and auctions that own them
 *     (only for days on or after the pick, minus the room's baseline for that player), and re-ranks.
 * Players who already have points are left alone, so running it twice changes nothing.
 *
 * Only for statz-sourced days: there the logged points are season totals. For an ESPN source
 * (fantasy_sources.espn_league) the nightly sync needs no backfill: once a name matches, it
 * counts the player's whole season from the scorecards by itself.
 *
 *   node scripts/backfill-points-from-log.cjs <pool> --dry   show what would change, write nothing
 *   node scripts/backfill-points-from-log.cjs <pool>
 *
 * Reads SUPABASE_DB_URL from .env.local (never printed).
 */
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const jiti = require('jiti')(__filename)
const { matchPoints } = jiti('../lib/fantasyPoints.ts')

const root = path.join(__dirname, '..')
const url = fs.readFileSync(path.join(root, '.env.local'), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '')
const pool = process.argv[2]
const dry = process.argv.includes('--dry')
if (!pool || pool.startsWith('--')) {
  console.error('Usage: node scripts/backfill-points-from-log.cjs <pool> [--dry]')
  process.exit(1)
}

;(async () => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
  await c.connect()
  try {
    await c.query('begin')
    const players = (await c.query('select id::int, team, player_name from draft_pool_players where pool=$1', [pool])).rows
    const names = new Map(players.map((p) => [p.id, `${p.player_name} (${p.team})`]))
    const scored = new Set((await c.query('select player_id::int from player_points where pool=$1', [pool])).rows.map((r) => r.player_id))
    const logs = (await c.query("select to_char(day,'YYYY-MM-DD') as day, unmatched from points_sync_log where pool=$1 order by ran_at", [pool])).rows

    // the day-by-day totals of players who match now and had no points before
    const daily = new Map() // player_id -> Map(day -> points)
    for (const log of logs) {
      const rows = (log.unmatched || []).map((u) => ({ name: u.name, team: u.team, points: Number(u.points), matches: 0 }))
      const { matched } = matchPoints(rows, players)
      for (const m of matched) {
        if (scored.has(m.player_id)) continue
        if (!daily.has(m.player_id)) daily.set(m.player_id, new Map())
        daily.get(m.player_id).set(log.day, m.points) // a later run on the same day wins
      }
    }
    if (daily.size === 0) {
      console.log('Nothing to backfill: no logged unmatched row matches a player without points.')
      await c.query('rollback')
      return
    }

    const rows = []
    for (const [pid, days] of daily) for (const [day, points] of days) rows.push({ pid, day, points })
    for (const [pid, days] of daily) {
      const last = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0])).at(-1)
      console.log(`${names.get(pid)}: ${days.size} days, ${last[1]} pts on ${last[0]}`)
    }

    await c.query('create temp table bf (player_id bigint, day date, points numeric) on commit drop')
    await c.query("insert into bf select (x->>'pid')::bigint, (x->>'day')::date, (x->>'points')::numeric from jsonb_array_elements($1::jsonb) x", [JSON.stringify(rows)])

    const daysIns = await c.query('insert into player_points_daily (player_id, day, points) select player_id, day, points from bf on conflict (player_id, day) do nothing')
    const totals = await c.query(
      `insert into player_points (player_id, pool, points, matches, updated_at)
       select distinct on (player_id) player_id, $1, points, 0, now() from bf order by player_id, day desc
       on conflict (player_id) do nothing`,
      [pool]
    )
    console.log(`player_points_daily rows added: ${daysIns.rowCount}; season totals set: ${totals.rowCount}`)

    // a player's backfilled total on day D: the latest logged value on or before D
    const asOf = `(select b.points from bf b where b.player_id = %PID% and b.day <= s.day order by b.day desc limit 1)`

    const drafts = await c.query(
      `with gain as (
         select s.draft_id, s.member_id, s.day,
                sum(greatest(coalesce(${asOf.replace('%PID%', 'pk.player_id')}, 0) - coalesce(o.points, 0), 0)) as add
         from draft_standings_daily s
         join draft_rooms r on r.id = s.draft_id and r.pool = $1
         join draft_picks pk on pk.member_id = s.member_id and pk.picked_at::date <= s.day
         join (select distinct player_id from bf) p on p.player_id = pk.player_id
         left join draft_point_offsets o on o.draft_id = s.draft_id and o.player_id = pk.player_id
         group by 1, 2, 3
       )
       update draft_standings_daily s set points = s.points + g.add
       from gain g where g.add <> 0 and s.draft_id = g.draft_id and s.member_id = g.member_id and s.day = g.day
       returning s.draft_id, s.day, g.add`,
      [pool]
    )
    await c.query(
      `update draft_standings_daily s set rank = x.rk
       from (select draft_id, member_id, day, (rank() over (partition by draft_id, day order by points desc))::int rk
             from draft_standings_daily where draft_id in (select id from draft_rooms where pool = $1)) x
       where s.draft_id = x.draft_id and s.member_id = x.member_id and s.day = x.day and s.rank <> x.rk`,
      [pool]
    )
    console.log(`draft daily standings raised: ${drafts.rowCount} rows`)

    const auctions = await c.query(
      `with owned as (
         select ru.room_id, ru.id as room_user_id, public._auction_pool_player(us.player_id) as player_id
         from user_squads us join room_users ru on ru.id = us.room_user_id
         join rooms rm on rm.id = ru.room_id and rm.player_inventory_type = $1
       ),
       gain as (
         select s.room_id, s.room_user_id, s.day,
                sum(greatest(coalesce(${asOf.replace('%PID%', 'ow.player_id')}, 0) - coalesce(o.points, 0), 0)) as add
         from auction_standings_daily s
         join owned ow on ow.room_id = s.room_id and ow.room_user_id = s.room_user_id
         join (select distinct player_id from bf) p on p.player_id = ow.player_id
         left join auction_point_offsets o on o.room_id = s.room_id and o.pool_player_id = ow.player_id
         group by 1, 2, 3
       )
       update auction_standings_daily s set points = s.points + g.add
       from gain g where g.add <> 0 and s.room_id = g.room_id and s.room_user_id = g.room_user_id and s.day = g.day
       returning s.room_id`,
      [pool]
    )
    await c.query(
      `update auction_standings_daily s set rank = x.rk
       from (select room_id, room_user_id, day, (rank() over (partition by room_id, day order by points desc))::int rk
             from auction_standings_daily where room_id in (select id from rooms where player_inventory_type = $1)) x
       where s.room_id = x.room_id and s.room_user_id = x.room_user_id and s.day = x.day and s.rank <> x.rk`,
      [pool]
    )
    console.log(`auction daily standings raised: ${auctions.rowCount} rows`)

    if (dry) {
      await c.query('rollback')
      console.log('Dry run: nothing written.')
    } else {
      await c.query('commit')
      console.log('Saved.')
    }
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally {
    await c.end()
  }
})().catch((e) => {
  console.error('FAILED:', String(e.message || e).replace(url, '***'))
  process.exit(1)
})
