/**
 * Database rule test: the draft activity feed and reactions.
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
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_admin.sql', 'draft_teams.sql', 'draft_waivers.sql', 'squad_rules.sql', 'draft_trades.sql', 'draft_banter.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))

    const pool = 'TESTBN_' + u().slice(0, 6)
    const P = []
    for (let i = 0; i < 10; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name,role) values($1,$2::int,'T'||$2::text,'P'||$2::text,'Bowler') returning id`, [pool, i])).rows[0].id))
    const U = [u(), u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'bn-' + id.slice(0, 8) + '@example.invalid'])

    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('Banter',2,3,$1,null,'{}'::jsonb)`, [pool])).rows[0]; const D = d.id
    for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])
    await call(U[0], 'select public.draft_set_trades_enabled($1,true)', [D])
    const feed = async (uid) => (await call(uid, 'select public.draft_feed($1)', [D])).v || []
    rec('a lobby has an empty feed', (await feed(U[0])).length === 0)

    for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [D])
    await call(U[0], 'select public.draft_start($1)', [D])
    let f = await feed(U[1])
    rec('starting the draft is announced', f.length === 1 && f[0].kind === 'started', JSON.stringify(f.map((x) => x.kind)))

    const order = (await q('select id, user_id from draft_members where draft_id=$1 order by order_pos', [D])).rows
    const A = order[0], B = order[1], C = order[2]
    await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [D, P[0], 0])
    f = await feed(U[1])
    rec('a pick appears in the feed', f.length === 2 && f[0].kind === 'pick' && f[0].payload.member_id === A.id && Number(f[0].payload.player_id) === P[0], JSON.stringify(f[0]))
    await call(U[0], 'select public.draft_undo_pick($1)', [D])
    f = await feed(U[1])
    rec('an undone pick leaves the feed', f.length === 1 && f[0].kind === 'started', JSON.stringify(f.map((x) => x.kind)))

    const plan = [[A, 0], [B, 1], [C, 2], [C, 3], [B, 4], [A, 5]]
    for (let i = 0; i < plan.length; i++) await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [D, P[plan[i][1]], i])
    f = await feed(U[1])
    rec('every pick and the finish are in the feed, newest first', f.length === 8 && f[0].kind === 'finished' && f[1].kind === 'pick' && Number(f[1].payload.pick_no) === 5, JSON.stringify(f.map((x) => x.kind)))
    rec('the feed is ordered newest first', f.every((x, i) => i === 0 || Number(f[i - 1].id) > Number(x.id)))

    r = await call(U[3], 'select public.draft_feed($1)', [D]); var r
    rec('an outsider cannot read the feed', /not in this draft/.test(r.err || ''), r.err)
    const seen = async (uid) => { await as(uid); await q('savepoint z'); await q('set local role authenticated'); const n = (await q('select count(*)::int n from draft_activity')).rows[0].n; await q('rollback to savepoint z'); return n }
    rec('browsers read the feed only as members', (await seen(U[1])) === 8 && (await seen(U[3])) === 0, JSON.stringify([await seen(U[1]), await seen(U[3])]))

    // ---- reactions
    const top = f[1].id
    r = await call(B.user_id, 'select public.draft_react($1,$2)', [top, '🔥']); rec('a member can react', r.v === true, r.err)
    r = await call(C.user_id, 'select public.draft_react($1,$2)', [top, '🔥']); await call(C.user_id, 'select public.draft_react($1,$2)', [top, '😂'])
    f = await feed(B.user_id)
    const row = f.find((x) => x.id === top)
    rec('reactions are counted and mine are marked', row.reactions['🔥'] === 2 && row.reactions['😂'] === 1 && row.mine.length === 1 && row.mine[0] === '🔥', JSON.stringify(row))
    r = await call(B.user_id, 'select public.draft_react($1,$2)', [top, '🔥']); rec('reacting again takes it back', r.v === false, r.err)
    r = await call(B.user_id, 'select public.draft_react($1,$2)', [top, '🍕']); rec('only the offered emoji are allowed', /not available/.test(r.err || ''), r.err)
    for (const e of ['🔥', '😂', '👏']) await call(A.user_id, 'select public.draft_react($1,$2)', [top, e])
    r = await call(A.user_id, 'select public.draft_react($1,$2)', [top, '😬']); rec('at most 3 reactions per event each', /at most 3/.test(r.err || ''), r.err)
    r = await call(U[3], 'select public.draft_react($1,$2)', [top, '🔥']); rec('an outsider cannot react', /not in this draft/.test(r.err || ''), r.err)

    // ---- a trade is announced and does not look like picks
    const before = (await feed(A.user_id)).length
    r = await call(A.user_id, 'select public.draft_propose_trade($1,$2,$3)', [D, P[5], P[1]])
    rec('proposing a trade adds nothing to the feed', (await feed(A.user_id)).length === before, r.err)
    const T = r.v
    r = await call(B.user_id, 'select public.draft_respond_trade($1,true)', [T]); rec('the trade is accepted', r.v === 'ACCEPTED', r.err)
    f = await feed(A.user_id)
    rec('an accepted trade shows once, with both players, and no phantom picks', f.length === before + 1 && f[0].kind === 'trade' && Number(f[0].payload.give_player) === P[5] && Number(f[0].payload.get_player) === P[1] && f.filter((x) => x.kind === 'pick').length === 6, JSON.stringify(f.map((x) => x.kind)))
    rec('reactions on earlier picks survive a trade', f.find((x) => x.id === top).reactions['🔥'] === 2)

    // ---- a swap (waiver win) and a host correction
    await q(`insert into draft_waiver_claims(draft_id,member_id,add_player_id,drop_player_id,rank,status) values($1,$2,$3,$4,1,'PENDING')`, [D, A.id, P[8], P[1]])
    await q(`update draft_waiver_claims set status='WON' where draft_id=$1`, [D])
    f = await feed(A.user_id)
    rec('a waiver swap is announced', f[0].kind === 'swap' && Number(f[0].payload.add_player_id) === P[8] && Number(f[0].payload.drop_player_id) === P[1], JSON.stringify(f[0]))
    r = await call(U[0], 'select public.draft_host_replace_pick($1,$2,$3)', [D, 0, P[9]])
    f = await feed(A.user_id)
    rec('a host correction rewrites the pick in the feed', !r.err && f.some((x) => x.kind === 'pick' && Number(x.payload.pick_no) === 0 && Number(x.payload.player_id) === P[9]), r.err)

    // ---- direct writes are blocked
    await as(A.user_id); await q('savepoint z'); let blocked = false
    try { await q('set local role authenticated'); await q('insert into draft_activity(draft_id,kind) values($1,$2)', [D, 'pick']) } catch (e) { blocked = /permission denied/.test(e.message) }
    await q('rollback to savepoint z')
    await as(A.user_id); await q('savepoint z'); let blocked2 = false
    try { await q('set local role authenticated'); await q('delete from draft_reactions') } catch (e) { blocked2 = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('browsers cannot write the feed or reactions directly', blocked && blocked2)
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
