/**
 * Database rule test: push subscriptions, preferences, de-duplication and the recap / waiver feeds.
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
  const asRole = async (uid, role, sql, params) => {
    await as(uid); await q('savepoint z')
    try { await q(`set local role ${role}`); const r = await q(sql, params); await q('rollback to savepoint z'); return { rows: r.rows } }
    catch (e) { await q('rollback to savepoint z'); return { err: e.message } }
  }
  try {
    await q('begin')
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_teams.sql', 'draft_waivers.sql', 'auction_fantasy.sql', 'push.sql', 'squad_rules.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))
    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'pu-' + id.slice(0, 8) + '@example.invalid'])
    const EP = (n) => 'https://push.example.invalid/send/' + n

    let r = await call(null, `select public.push_save_subscription($1,'p','a')`, [EP(1)]); rec('signed-out callers cannot subscribe', /Not authenticated/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.push_save_subscription('http://insecure.example','p','a')`); rec('a non-https endpoint is rejected', /Invalid push subscription/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.push_save_subscription($1,'','a')`, [EP(1)]); rec('missing keys are rejected', /Invalid push subscription/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.push_save_subscription($1,'p1','a1','Chrome')`, [EP(1)]); rec('a user subscribes a device', !r.err, r.err)
    await call(U[0], `select public.push_save_subscription($1,'p1b','a1b','Chrome')`, [EP(1)])
    rec('subscribing again updates, not duplicates', (await q('select count(*)::int n from push_subscriptions where endpoint=$1', [EP(1)])).rows[0].n === 1)
    await call(U[0], `select public.push_save_subscription($1,'p2','a2')`, [EP(2)])

    r = await call(U[0], 'select public.push_get_prefs($1)', [EP(1)]); rec('new subscriptions want everything', r.v && r.v.turn === true && r.v.recap === true && r.v.waivers === true, JSON.stringify(r.v))
    r = await call(U[1], 'select public.push_get_prefs($1)', [EP(1)]); rec('you cannot read someone else’s preferences', r.v === null || r.v === undefined)
    await call(U[0], 'select public.push_set_prefs($1,false,true,true)', [EP(1)])
    r = await call(U[0], 'select public.push_get_prefs($1)', [EP(1)]); rec('preferences can be changed', r.v.turn === false && r.v.recap === true, JSON.stringify(r.v))
    rec('...and the auction choice is kept when not given', r.v.auction === true, JSON.stringify(r.v))
    await call(U[0], 'select public.push_set_prefs($1,false,true,true,false)', [EP(1)])
    r = await call(U[0], 'select public.push_get_prefs($1)', [EP(1)]); rec('auction messages can be turned off', r.v.auction === false, JSON.stringify(r.v))
    r = await call(null, 'select count(*)::int n from public.push_targets($1::uuid[], $2)', [[U[0]], 'auction']); rec('...and then skip that device', r.v === 1, String(r.v ?? r.err))
    await call(U[0], 'select public.push_set_prefs($1,false,true,true,true)', [EP(1)])
    await call(U[1], 'select public.push_set_prefs($1,true,false,false)', [EP(1)])
    r = await call(U[0], 'select public.push_get_prefs($1)', [EP(1)]); rec('...but only by their owner', r.v.turn === false && r.v.recap === true)

    // the server side
    r = await asRole(U[0], 'authenticated', 'select * from push_subscriptions'); rec('browsers cannot read subscriptions directly', /permission denied/.test(r.err || ''), r.err)
    r = await asRole(U[0], 'authenticated', 'select * from public.push_targets($1::uuid[], $2)', [[U[0]], 'turn']); rec('browsers cannot list push targets', /permission denied/.test(r.err || ''), r.err)
    r = await asRole(U[0], 'authenticated', 'select public.push_claim($1, $2)', [U[0], 'x']); rec('browsers cannot record sends', /permission denied/.test(r.err || ''), r.err)
    r = await call(null, 'select count(*)::int n from public.push_targets($1::uuid[], $2)', [[U[0]], 'turn'])
    rec('targets respect each device’s choices (turn is off on device 1)', r.v === 1, String(r.v ?? r.err))
    r = await call(null, 'select count(*)::int n from public.push_targets($1::uuid[], $2)', [[U[0]], 'recap'])
    rec('...and a kind both devices want reaches both', r.v === 2, String(r.v ?? r.err))
    r = await call(null, 'select count(*)::int n from public.push_targets($1::uuid[], $2)', [[U[1], U[2]], 'recap']); rec('users with no device get nothing', r.v === 0)

    r = await call(null, 'select public.push_claim($1,$2)', [U[0], 'turn:d:5']); const first = r.v
    r = await call(null, 'select public.push_claim($1,$2)', [U[0], 'turn:d:5']); rec('a message is claimed once', first === true && r.v === false, JSON.stringify([first, r.v]))
    r = await call(null, 'select public.push_claim($1,$2)', [U[1], 'turn:d:5']); rec('...per user', r.v === true)

    // a different person signs in on the same browser: the subscription follows them
    await call(U[2], `select public.push_save_subscription($1,'p2','a2')`, [EP(2)])
    rec('a shared browser’s subscription moves to the person signed in', (await q('select user_id from push_subscriptions where endpoint=$1', [EP(2)])).rows[0].user_id === U[2])
    await call(U[2], 'select public.push_remove_subscription($1)', [EP(2)])
    rec('a user can remove their device', (await q('select count(*)::int n from push_subscriptions where endpoint=$1', [EP(2)])).rows[0].n === 0)
    await call(U[1], 'select public.push_remove_subscription($1)', [EP(1)])
    rec('...but not someone else’s', (await q('select count(*)::int n from push_subscriptions where endpoint=$1', [EP(1)])).rows[0].n === 1)
    await call(null, 'select public.push_drop($1)', [EP(1)])
    rec('the server drops a dead subscription', (await q('select count(*)::int n from push_subscriptions where endpoint=$1', [EP(1)])).rows[0].n === 0)
    await q(`update push_sent set sent_at = now() - interval '90 days' where key='turn:d:5' and user_id=$1`, [U[0]])
    r = await call(null, 'select public.push_prune()'); rec('old send records are pruned', r.v === 1, String(r.v ?? r.err))

    // recap feed: a draft with two days of standings
    const pool = 'TESTPU_' + u().slice(0, 6)
    const P = []
    for (let i = 0; i < 2; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name) values($1,$2::int,'T','P'||$2::text) returning id`, [pool, i])).rows[0].id))
    const room = u()
    await q(`insert into draft_rooms(id,room_code,room_key,name,pool,owner_id,status,picks_per_team) values($1,'PU_'||$2,'1','PuDraft',$3,$4,'DRAFTING',1)`, [room, room.slice(0, 6), pool, U[0]])
    const M = [u(), u()]
    for (let i = 0; i < 2; i++) await q(`insert into draft_members(id,draft_id,user_id,username,order_pos) values($1,$2,$3,$4,$5)`, [M[i], room, U[i], 'm' + i, i + 1])
    await q(`create or replace function public._points_day() returns date language sql stable as $$ select date '2026-12-02' $$`)
    await q(`insert into draft_standings_daily(draft_id,member_id,day,points,rank) values ($1,$2,date '2026-12-01',10,1),($1,$3,date '2026-12-01',5,2),($1,$2,date '2026-12-02',12,2),($1,$3,date '2026-12-02',40,1)`, [room, M[0], M[1]])
    r = await call(null, 'select * from public.daily_recap_rows($1) order by rank', [pool])
    const rows = r.rows || []
    rec('the recap feed has everyone’s rank now and yesterday', rows.length === 2 && rows[0].user_id === U[1] && rows[0].rank === 1 && rows[0].prev_rank === 2 && Number(rows[0].points) - Number(rows[0].prev_points) === 35 && rows[0].teams === 2 && rows[0].kind === 'draft', JSON.stringify(rows.map((x) => [x.rank, x.prev_rank, x.points])))
    r = await asRole(U[0], 'authenticated', 'select * from public.daily_recap_rows($1)', [pool]); rec('browsers cannot read the recap feed', /permission denied/.test(r.err || ''), r.err)

    // waiver results feed
    await q(`insert into draft_waiver_claims(draft_id,member_id,add_player_id,drop_player_id,rank,status,note,processed_at) values($1,$2,$3,$4,1,'WON',null,now()), ($1,$5,$4,$3,1,'LOST','That player was already taken', now() - interval '3 hours')`, [room, M[0], P[0], P[1], M[1]])
    r = await call(null, 'select * from public.recent_waiver_results(30)')
    rec('recent waiver results list only fresh decisions', (r.rows || []).length === 1 && r.rows[0].status === 'WON' && r.rows[0].user_id === U[0] && r.rows[0].add_name === 'P0' && r.rows[0].room_name === 'PuDraft', JSON.stringify(r.rows))
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
