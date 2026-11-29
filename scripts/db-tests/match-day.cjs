/**
 * Database rule test: fixtures storage and day-by-day gains (drafts and auction rooms).
 * Runs inside ONE transaction that is always rolled back, so nothing persists.
 * Run all with: npm run db:test
 */
const fs = require('fs'), path = require('path'), { Client } = require('pg'), crypto = require('crypto')
const env = require('../dbUrl.cjs')()
const u = () => crypto.randomUUID()
const results = []
const rec = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' - ' + d : '')) }
;(async () => {
  const c = new Client({ connectionString: env, ssl: { rejectUnauthorized: false } })
  await c.connect()
  const q = (s, p) => c.query(s, p)
  const as = (uid) => q(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid || '', uid ? JSON.stringify({ sub: uid, role: 'authenticated' }) : ''])
  const call = async (uid, sql, params) => {
    await as(uid); await q('savepoint k')
    try { const r = await q(sql, params); await q('release savepoint k'); return { v: r.rows[0] && Object.values(r.rows[0])[0], rows: r.rows } }
    catch (e) { await q('rollback to savepoint k'); return { err: e.message } }
  }
  try {
    await q('begin')
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_teams.sql', 'draft_waivers.sql', 'auction_fantasy.sql', 'match_day.sql', 'squad_rules.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))
    const pool = 'TESTMD_' + u().slice(0, 6)

    // ---- fixtures
    let r = await call(null, 'select public.upsert_fixtures($1,$2::jsonb)', [pool, JSON.stringify([{ match_id: '1', team_a: 'A', team_b: 'B', starts_at: '2026-12-01T14:30:00Z' }, { match_id: '2', team_a: 'C', team_b: 'D', starts_at: '2026-12-02T14:30:00Z' }])])
    rec('the nightly job stores fixtures', !r.err && r.v === 2, r.err)
    r = await call(null, 'select public.upsert_fixtures($1,$2::jsonb)', [pool, JSON.stringify([{ match_id: '1', team_a: 'A', team_b: 'B', starts_at: '2026-12-01T16:00:00Z' }])])
    rec('a changed start time updates the fixture', !r.err && (await q('select count(*)::int n, bool_or(starts_at = $2::timestamptz) t from fixtures where pool=$1 and match_id=$3', [pool, '2026-12-01T16:00:00Z', '1'])).rows[0].t === true)
    const fx = (await q('select count(*)::int n from fixtures where pool=$1', [pool])).rows[0].n
    rec('re-running does not duplicate', fx === 2, String(fx))
    await call(null, 'select 1')
    await as(null); await q('savepoint z'); let denied = false
    try { await q('set local role authenticated'); await q('select public.upsert_fixtures($1,$2::jsonb)', [pool, '[]']) } catch (e) { denied = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('signed-in users cannot write fixtures', denied)
    const U0 = u(); await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [U0, 'md-' + U0.slice(0, 8) + '@example.invalid'])
    await as(U0); await q('savepoint z'); await q('set local role authenticated')
    const readable = (await q('select count(*)::int n from fixtures where pool=$1', [pool])).rows[0].n
    await q('rollback to savepoint z'); rec('signed-in users can read fixtures', readable === 2, String(readable))

    // ---- day-by-day gains for a draft
    const P = []
    for (let i = 0; i < 6; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name) values($1,$2::int,'T','P'||$2::text) returning id`, [pool, i])).rows[0].id))
    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'md2-' + id.slice(0, 8) + '@example.invalid'])
    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('Days',2,4,$1)`, [pool])).rows[0]; const D = d.id
    for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])
    for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [D])
    await call(U[0], 'select public.draft_start($1)', [D])
    const order = (await q('select id, user_id from draft_members where draft_id=$1 order by order_pos', [D])).rows
    for (let i = 0; i < 6; i++) await call(order[[0, 1, 2, 2, 1, 0][i]].user_id, 'select public.draft_make_pick($1,$2,$3)', [D, P[i], i])
    const A = order[0] // owns P0, P5
    const rows = (pts) => JSON.stringify(P.map((id, i) => ({ player_id: id, points: pts[i], matches: 1 })))
    const day = (d) => q(`create or replace function public._points_day() returns date language sql stable as $$ select date '${d}' $$`)
    await day('2026-12-01'); await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([10, 5, 0, 0, 0, 0])])
    await day('2026-12-02'); await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([10, 5, 0, 0, 0, 0])]) // a quiet day
    await day('2026-12-03'); await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([40, 5, 0, 0, 0, 25])]) // A: +30 and +25

    r = await call(A.user_id, 'select public.draft_daily_gains($1)', [D])
    const g = r.v
    const aRows = g.teams.filter((t) => t.member_id === A.id).sort((x, y) => x.day.localeCompare(y.day))
    rec('each day has the team’s cumulative points and gain', aRows.length === 3 && aRows.map((x) => Number(x.gain)).join() === '10,0,55' && aRows.map((x) => Number(x.points)).join() === '10,10,65', JSON.stringify(aRows.map((x) => [x.day, x.points, x.gain])))
    const mine = g.my_players
    rec('my players’ gains are listed per day, quiet days left out', mine.length === 3 && mine.filter((x) => x.day === '2026-12-03').map((x) => Number(x.gain)).sort((a, b) => b - a).join() === '30,25' && !mine.some((x) => x.day === '2026-12-02'), JSON.stringify(mine.map((x) => [x.day, x.name, x.gain])))
    rec('every team in the draft is listed', new Set(g.teams.map((t) => t.member_id)).size === 3)
    const out = await call(U[1] === A.user_id ? U[2] : U[1], 'select public.draft_daily_gains($1)', [D])
    rec('another member sees only their own players', !out.err && out.v.my_players.every((x) => ![P[0], P[5]].includes(x.player_id)), out.err)
    const stranger = u(); await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [stranger, 'md3-' + stranger.slice(0, 8) + '@example.invalid'])
    r = await call(stranger, 'select public.draft_daily_gains($1)', [D]); rec('an outsider cannot read it', /not in this draft/.test(r.err || ''), r.err)

    // ---- the auction room version
    const TYPE = pool
    const inv = (await q(`insert into player_inventory(inventory_type,player_id,player_name,player_type,base_price,team) values($1,'md-p0','P0','BAT',5000000,'T') returning id`, [TYPE])).rows[0].id
    const room = u()
    await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,player_inventory_type) values($1,'MD','MD-'||$2,'k',$3,'WAITING',$4)`, [room, room.slice(0, 6), U[0], TYPE])
    const ru = u()
    await q(`insert into room_users(id,room_id,user_id,username,display_name,is_admin) values($1,$2,$3,'x','x',true)`, [ru, room, U[0]])
    const rp = (await q(`insert into room_players(room_id,player_inventory_id,status) values($1,$2,'UNSOLD') returning id`, [room, inv])).rows[0].id
    await day('2026-12-04'); await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([40, 5, 0, 0, 0, 25])])
    await q('insert into user_squads(room_user_id,player_id,purchase_price) values($1,$2,100)', [ru, rp]) // bought at 40 points
    await call(null, 'select public.snapshot_auction_standings($1)', [TYPE])
    await day('2026-12-05'); await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([55, 5, 0, 0, 0, 25])])
    await call(null, 'select public.snapshot_auction_standings($1)', [TYPE])
    r = await call(U[0], 'select public.auction_daily_gains($1)', [room])
    const ag = r.v
    rec('auction rooms get day-by-day gains too', !r.err && ag.teams.some((t) => Number(t.gain) === 15), JSON.stringify(ag && ag.teams.map((t) => [t.day, t.gain])))
    rec('...and only count points after the sale', ag.my_players.length === 1 && Number(ag.my_players[0].gain) === 15, JSON.stringify(ag.my_players))
    r = await call(stranger, 'select public.auction_daily_gains($1)', [room]); rec('an outsider cannot read the auction version', /not in this room/.test(r.err || ''), r.err)
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
