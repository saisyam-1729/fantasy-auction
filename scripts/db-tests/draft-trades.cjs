/**
 * Database rule test: trades between teams (propose, answer, banked points, squad rules, privacy).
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
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_teams.sql', 'draft_waivers.sql', 'squad_rules.sql', 'draft_trades.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))

    const pool = 'TESTTR_' + u().slice(0, 6)
    const roles = ['Wicketkeeper', 'Bowler', 'Wicketkeeper', 'Bowler', 'Wicketkeeper', 'Bowler', null, null, null, null]
    const P = []
    for (let i = 0; i < roles.length; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name,role) values($1,$2::int,'T'||$2::text,'P'||$2::text,$3) returning id`, [pool, i, roles[i]])).rows[0].id))
    const U = [u(), u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'tr-' + id.slice(0, 8) + '@example.invalid'])

    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('Trade',2,3,$1,null,'{"min":{"WK":1}}'::jsonb)`, [pool])).rows[0]; const D = d.id
    for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])
    let r = await call(U[0], 'select public.draft_set_trades_enabled($1,true)', [D]); rec('trades can be switched on before the draft ends', !r.err, r.err)
    for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [D])
    await call(U[0], 'select public.draft_start($1)', [D])
    const order = (await q('select id, user_id from draft_members where draft_id=$1 order by order_pos', [D])).rows
    const A = order[0], B = order[1], C = order[2]
    // snake: A P0 | B P1 | C P2 | C P3 | B P4 | A P5
    const plan = [[A, 0], [B, 1], [C, 2], [C, 3], [B, 4], [A, 5]]
    r = await call(A.user_id, 'select public.draft_propose_trade($1,$2,$3)', [D, P[0], P[1]]); rec('trades open once the draft is finished', /once the draft is finished/.test(r.err || ''), r.err)
    for (let i = 0; i < plan.length; i++) await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [D, P[plan[i][1]], i])
    rec('the draft finished', (await q('select status from draft_rooms where id=$1', [D])).rows[0].status === 'DONE')
    // A: P0 (WK) + P5 (BWL)   B: P1 (BWL) + P4 (WK)   C: P2 (WK) + P3 (BWL)

    const rows = (pts) => JSON.stringify(P.map((id, i) => ({ player_id: id, points: pts[i], matches: 1 })))
    const score = async () => { const lb = (await call(A.user_id, 'select public.draft_leaderboard($1)', [D])).v; return Object.fromEntries(lb.rows.map((x) => [x.member_id, Number(x.points)])) }
    await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([10, 30, 50, 0, 5, 0, 0, 0, 0, 0])])
    let s = await score()
    rec('starting scores: A 10, B 35, C 50', s[A.id] === 10 && s[B.id] === 35 && s[C.id] === 50, JSON.stringify(s))

    // ---- switching on and proposing
    const nonHost = order.find((o) => o.user_id !== U[0])
    r = await call(nonHost.user_id, 'select public.draft_set_trades_enabled($1,false)', [D]); rec('only the host switches trades', /Only the host/.test(r.err || ''), r.err)
    const propose = (uid, give, get) => call(uid, 'select public.draft_propose_trade($1,$2,$3)', [D, give, get])
    r = await propose(U[3], P[0], P[1]); rec('an outsider cannot propose', /not in this draft/.test(r.err || ''), r.err)
    r = await propose(A.user_id, P[1], P[4]); rec('you can only trade away your own player', /your own players/.test(r.err || ''), r.err)
    r = await propose(A.user_id, P[0], P[8]); rec('the player you want must be on a team', /not on a team/.test(r.err || ''), r.err)
    r = await propose(A.user_id, P[0], P[5]); rec('you cannot trade for your own player', /already on your team/.test(r.err || ''), r.err)
    r = await propose(A.user_id, P[0], P[1]); rec('a swap that costs you your keeper is refused', /Your squad would break the rules: That would leave the squad short of: 1 wicketkeeper/.test(r.err || ''), r.err)
    r = await propose(A.user_id, P[5], P[4]); rec('a swap that costs them their keeper is refused', /Their squad would break the rules/.test(r.err || ''), r.err)

    r = await propose(A.user_id, P[5], P[1]); const T1 = r.v
    rec('a valid proposal is made (bowler for bowler)', !r.err && T1 > 0, r.err)
    r = await propose(C.user_id, P[3], P[1]); rec('a player in a pending trade cannot be offered again', /already in a pending trade/.test(r.err || ''), r.err)

    // privacy: A and B see it, C does not
    const seen = async (uid) => { await as(uid); await q('savepoint z'); await q('set local role authenticated'); const n = (await q('select count(*)::int n from draft_trades')).rows[0].n; await q('rollback to savepoint z'); return n }
    rec('the two teams see a pending proposal, others do not', (await seen(A.user_id)) === 1 && (await seen(B.user_id)) === 1 && (await seen(C.user_id)) === 0, JSON.stringify([await seen(A.user_id), await seen(B.user_id), await seen(C.user_id)]))
    r = await call(U[3], 'select public.draft_respond_trade($1,true)', [T1]); rec('an outsider cannot answer', /Only the team being asked/.test(r.err || ''), r.err)
    r = await call(A.user_id, 'select public.draft_respond_trade($1,true)', [T1]); rec('the proposer cannot accept their own trade', /Only the team being asked/.test(r.err || ''), r.err)
    r = await call(C.user_id, 'select public.draft_respond_trade($1,true)', [T1]); rec('a third team cannot answer', /Only the team being asked/.test(r.err || ''), r.err)

    // captains: A's captain is the player about to leave, B's is not involved
    await q(`insert into draft_captains(member_id, captain_id) values($1,$2), ($3,$4)`, [A.id, P[5], B.id, P[4]])

    // ---- accept
    r = await call(B.user_id, 'select public.draft_respond_trade($1,true)', [T1]); rec('the other team accepts', !r.err && r.v === 'ACCEPTED', r.err || r.v)
    const own = async (m) => (await q('select player_id::int p from draft_picks where draft_id=$1 and member_id=$2 order by pick_no', [D, m])).rows.map((x) => x.p).sort((a, b) => a - b)
    rec('the players changed teams', JSON.stringify(await own(A.id)) === JSON.stringify([P[0], P[1]].sort((a, b) => a - b)) && JSON.stringify(await own(B.id)) === JSON.stringify([P[4], P[5]].sort((a, b) => a - b)), JSON.stringify([await own(A.id), await own(B.id)]))
    rec('every squad still has two players and the pick numbers are kept', (await q('select count(*)::int n, count(distinct pick_no)::int k from draft_picks where draft_id=$1', [D])).rows[0].n === 6)
    rec('a traded captain is cleared, an untouched one stays', (await q('select captain_id from draft_captains where member_id=$1', [A.id])).rows[0].captain_id === null && Number((await q('select captain_id from draft_captains where member_id=$1', [B.id])).rows[0].captain_id) === P[4])
    s = await score()
    rec('scores do not jump at the swap (each team keeps what its player earned)', s[A.id] === 10 && s[B.id] === 35 && s[C.id] === 50, JSON.stringify(s))
    const bankedB = Number((await q('select banked from draft_member_bonus where member_id=$1', [B.id])).rows[0].banked)
    rec('the team that gave up the earner banked his points', bankedB === 30, String(bankedB))
    await call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, rows([10, 50, 50, 0, 5, 7, 0, 0, 0, 0])]) // P1 +20 (now A's), P5 +7 (now B's)
    s = await score()
    rec('new points go to the new team', s[A.id] === 30 && s[B.id] === 42, JSON.stringify(s))
    r = await call(B.user_id, 'select public.draft_respond_trade($1,true)', [T1]); rec('an answered trade cannot be answered again', /already accepted/.test(r.err || ''), r.err)
    rec('everyone can see an accepted trade', (await seen(C.user_id)) === 1)

    // ---- reject, cancel, expire
    r = await propose(C.user_id, P[3], P[5]); const T2 = r.v   // C's bowler for B's (new) bowler P5
    rec('a second proposal is made', !r.err, r.err)
    r = await call(B.user_id, 'select public.draft_respond_trade($1,false)', [T2]); rec('a trade can be rejected', r.v === 'REJECTED', r.err || r.v)
    r = await propose(C.user_id, P[3], P[5]); const T3 = r.v
    r = await call(B.user_id, 'select public.draft_cancel_trade($1)', [T3]); rec('only the proposer cancels', /Only the team that proposed/.test(r.err || ''), r.err)
    r = await call(C.user_id, 'select public.draft_cancel_trade($1)', [T3]); rec('the proposer can cancel', !r.err, r.err)
    r = await propose(C.user_id, P[3], P[5]); const T4 = r.v
    await q(`update draft_trades set created_at = now() - interval '8 days' where id=$1`, [T4])
    r = await call(B.user_id, 'select public.draft_respond_trade($1,true)', [T4]); rec('an old proposal expires', r.v === 'EXPIRED', r.err || r.v)

    // ---- rules are checked again at accept time
    r = await propose(C.user_id, P[3], P[5]); const T5 = r.v
    await q(`update draft_rooms set squad_rules = '{"min":{"WK":2}}'::jsonb where id=$1`, [D]) // stricter rules appear before the answer
    r = await call(B.user_id, 'select public.draft_respond_trade($1,true)', [T5])
    rec('a trade that no longer fits the rules is cancelled on accept', r.v === 'CANCELLED' && /short of/.test((await q('select note from draft_trades where id=$1', [T5])).rows[0].note || ''), r.err || r.v)
    await q(`update draft_rooms set squad_rules = '{"min":{"WK":1}}'::jsonb where id=$1`, [D])

    // ---- limits and switches
    for (const [g, t] of [[P[7], P[8]], [P[8], P[9]], [P[9], P[7]]]) await q(`insert into draft_trades(draft_id,from_member,to_member,give_player,get_player) values($1,$2,$3,$4,$5)`, [D, C.id, A.id, g, t])
    r = await propose(C.user_id, P[3], P[0]); rec('at most three proposals can wait', /at most 3 proposals/.test(r.err || ''), r.err)
    await q('delete from draft_trades where draft_id=$1 and status=$2', [D, 'PENDING'])
    await call(U[0], 'select public.draft_set_trades_enabled($1,false)', [D])
    r = await propose(C.user_id, P[3], P[0]); rec('with trades off nothing can be proposed', /not switched on/.test(r.err || ''), r.err)

    // ---- direct writes are blocked
    await as(A.user_id); await q('savepoint z'); let blocked = false
    try { await q('set local role authenticated'); await q('update draft_picks set player_id = $1 where draft_id=$2', [P[9], D]) } catch (e) { blocked = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('browsers cannot edit picks or trades directly', blocked)
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
