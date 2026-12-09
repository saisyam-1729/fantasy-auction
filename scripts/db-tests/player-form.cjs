/**
 * Database rule test: player form for the profile sheet (season points, daily history, who may see it).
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
    for (const f of ['draft.sql', 'fantasy_points.sql', 'security_hardening.sql', 'auction_fantasy.sql', 'player_form.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))
    const TYPE = 'TESTPF_' + u().slice(0, 6)

    const inv = (await q(`insert into player_inventory(inventory_type,player_id,player_name,player_type,base_price,team) values($1,'pf-1','Echo Five','BAT',5000000,'Test XI') returning id`, [TYPE])).rows[0].id
    const pp = Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name,role) values($1,1,'Test XI','Echo Five','Batter') returning id`, [TYPE])).rows[0].id)
    await q(`insert into player_points(player_id,pool,points,matches) values($1,$2,140,3)`, [pp, TYPE])
    // 12 nightly snapshots: only the latest 11 come back, oldest first
    for (let d = 1; d <= 12; d++) await q(`insert into player_points_daily(player_id,day,points) values($1, date '2026-11-30' + $2::int, $3)`, [pp, d, d * 10])

    const U = [u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'pf-' + id.slice(0, 8) + '@example.invalid'])

    let r = await call(U[0], 'select public.player_form($1)', [pp])
    rec('a signed-in user gets season points and matches', r.v && Number(r.v.points) === 140 && r.v.matches === 3, JSON.stringify(r.v && { points: r.v.points, matches: r.v.matches }))
    rec('...and the last 11 nightly totals, oldest first', r.v && r.v.days.length === 11 && Number(r.v.days[0].total) === 20 && Number(r.v.days[10].total) === 120, JSON.stringify(r.v && r.v.days.map((d) => d.total)))
    r = await call(null, 'select public.player_form($1)', [pp]); rec('nobody signed in gets nothing', r.v === null || r.v === undefined, JSON.stringify(r.v ?? r.err))
    r = await call(U[0], 'select public.player_form($1)', [999999999]); rec('an unknown player has zero points and no history', r.v && Number(r.v.points) === 0 && r.v.days.length === 0)

    // an auction room with that player as a lot; only U[0] is a member
    const room = u()
    await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,player_inventory_type) values($1,'PF','PF-'||$2,'k',$3,'WAITING',$4)`, [room, room.slice(0, 6), U[0], TYPE])
    await q(`insert into room_users(id,room_id,user_id,username,display_name,is_admin) values($1,$2,$3,'pfa','pfa',true)`, [u(), room, U[0]])
    const rp = (await q(`insert into room_players(room_id,player_inventory_id,status) values($1,$2,'UNSOLD') returning id`, [room, inv])).rows[0].id

    r = await call(U[0], 'select public.auction_player_form($1)', [rp]); rec('a room member sees the form of a lot', r.v && Number(r.v.points) === 140, JSON.stringify(r.v ?? r.err))
    r = await call(U[1], 'select public.auction_player_form($1)', [rp]); rec('someone outside the room does not', r.v === null || r.v === undefined, JSON.stringify(r.v ?? r.err))
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
