/**
 * Database rule test: season leagues (membership, which rooms count, F1-style table, freezing).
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
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_teams.sql', 'draft_waivers.sql', 'squad_rules.sql', 'auction_fantasy.sql', 'leagues.sql', 'league_h2h.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))

    const pool = 'TESTLG_' + u().slice(0, 6)
    const P = []
    for (let i = 0; i < 8; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name,role) values($1,$2::int,'T'||$2::text,'P'||$2::text,'Batter') returning id`, [pool, i])).rows[0].id))
    const U = [u(), u(), u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'lg-' + id.slice(0, 8) + '@example.invalid'])
    const setPts = (pairs) => call(null, 'select public.sync_player_points($1,$2::jsonb)', [pool, JSON.stringify(pairs.map(([i, pts]) => ({ player_id: P[i], points: pts, matches: 1 })))])

    // a finished one-pick-each draft among U[0..2]; returns the room and the members by pick order
    const draft = async (picks) => {
      await as(U[0])
      const d = (await q(`select * from public.create_draft_room('LeagueDraft',1,3,$1,null,'{}'::jsonb)`, [pool])).rows[0]
      for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])
      for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [d.id])
      await call(U[0], 'select public.draft_start($1)', [d.id])
      const order = (await q('select id, user_id from draft_members where draft_id=$1 order by order_pos', [d.id])).rows
      for (let i = 0; i < 3; i++) await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [d.id, P[picks[i]], i])
      return { id: d.id, order, code: d.room_code, key: d.room_key }
    }
    const D1 = await draft([0, 1, 2]), D2 = await draft([3, 4, 5])
    const lobby = (await (async () => { await as(U[0]); return (await q(`select * from public.create_draft_room('LobbyRoom',1,3,$1,null,'{}'::jsonb)`, [pool])).rows[0] })())

    // ---- creating and joining
    let r = await call(U[0], 'select public.create_league($1)', ['  ']); rec('a league needs a name', /Give the league a name/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.create_league($1)', ['Friends']); const L = r.v
    rec('a league is made with a code and a key', !r.err && L.id && /^[0-9A-F]{6}$/.test(L.code) && /^\d{6}$/.test(L.key), JSON.stringify(L))
    r = await call(U[1], 'select public.join_league($1,$2)', [L.code, 'wrong']); rec('a wrong key is refused', /Invalid league/.test(r.err || ''), r.err)
    for (const x of [U[1], U[2], U[4]]) await call(x, 'select public.join_league($1,$2)', [L.code.toLowerCase(), L.key])
    r = await call(U[1], 'select public.join_league($1,$2)', [L.code, L.key]); rec('joining twice is harmless', r.v === L.id, r.err)
    rec('four people are in the league', (await q('select count(*)::int n from league_members where league_id=$1', [L.id])).rows[0].n === 4)
    r = await call(U[3], 'select public.league_standings($1)', [L.id]); rec('an outsider cannot read the table', /not in this league/.test(r.err || ''), r.err)
    const seen = async (uid) => { await as(uid); await q('savepoint z'); await q('set local role authenticated'); const n = (await q('select count(*)::int n from leagues')).rows[0].n; await q('rollback to savepoint z'); return n }
    rec('browsers see a league only as a member', (await seen(U[1])) === 1 && (await seen(U[3])) === 0)
    r = await call(U[1], 'select count(*)::int n from public.my_leagues()'); rec('my_leagues lists it for members', r.v === 1)

    // ---- attaching rooms
    r = await call(U[3], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', D1.id]); rec('an outsider cannot add a room', /not in this league/.test(r.err || ''), r.err)
    r = await call(U[4], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', D1.id]); rec('you can only add a room you are in', /you are in/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', lobby.id]); rec('a draft that has not started cannot be added', /not started/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.league_attach_room($1,$2,$3)', [L.id, 'cricket', D1.id]); rec('only drafts and auctions can be added', /Unknown kind/.test(r.err || ''), r.err)
    rec('the table starts at zero', ((await call(U[0], 'select public.league_standings($1)', [L.id])).v.table).every((x) => x.league_points === 0 && x.events === 0))
    r = await call(U[1], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', D1.id]); rec('a member who is in the draft can add it', !r.err, r.err)

    // ---- head to head: weekly gains per member from the nightly standings
    await q('delete from draft_standings_daily where draft_id=$1', [D1.id])
    const snap = (day, member, pts) => q('insert into draft_standings_daily(draft_id, member_id, day, points, rank) values($1,$2,$3::date,$4,1)', [D1.id, member, day, pts])
    await snap('2026-12-08', D1.order[0].id, 10); await snap('2026-12-10', D1.order[0].id, 40); await snap('2026-12-15', D1.order[0].id, 45)
    await snap('2026-12-08', D1.order[1].id, 20); await snap('2026-12-15', D1.order[1].id, 21)
    const wk = (await call(U[1], 'select public.league_weekly_points($1)', [L.id])).v
    const pt = (week, uid) => Number((wk.weeks.find((w) => w.week === week && w.user_id === uid) || {}).points ?? NaN)
    rec('weekly points add up a member\'s gains within each Monday-Sunday week',
      pt('2026-12-07', D1.order[0].user_id) === 40 && pt('2026-12-14', D1.order[0].user_id) === 5 && pt('2026-12-07', D1.order[1].user_id) === 20 && pt('2026-12-14', D1.order[1].user_id) === 1,
      JSON.stringify(wk.weeks))
    rec('weekly points list the members and the latest update', wk.members.length === 4 && wk.latest_day === '2026-12-15')
    r = await call(U[3], 'select public.league_weekly_points($1)', [L.id]); rec('an outsider cannot read the weekly points', /not in this league/.test(r.err || ''), r.err)
    const monday = (await q(`select (date_trunc('week', now() at time zone 'Asia/Kolkata')::date + 7)::text d`)).rows[0].d
    r = await call(U[1], 'select public.set_league_playoffs($1,$2::date)', [L.id, monday]); rec('only the owner sets the playoffs', /Only the league owner/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.set_league_playoffs($1,($2::date + 1))`, [L.id, monday]); rec('playoffs start on a Monday', /Monday/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.set_league_playoffs($1,($2::date - 28))`, [L.id, monday]); rec('playoffs cannot start in the past', /this week or a later/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.set_league_playoffs($1,$2::date)', [L.id, monday])
    const wk2 = (await call(U[1], 'select public.league_weekly_points($1)', [L.id])).v
    rec('the owner sets the playoff week and members see it', !r.err && wk2.playoffs_start === monday, r.err || JSON.stringify(wk2.playoffs_start))
    await call(U[1], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', D1.id])
    rec('adding twice does nothing more', (await q('select count(*)::int n from league_rooms where league_id=$1', [L.id])).rows[0].n === 1)

    // ---- the table: draft 1 points by pick order (o0 10, o1 30, o2 20)
    const [o0, o1, o2] = D1.order.map((m) => m.user_id)
    await setPts([[0, 10], [1, 30], [2, 20]])
    let st = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    const row = (t, uid) => t.find((x) => x.user_id === uid)
    rec('1st, 2nd and 3rd earn 25, 18 and 15', row(st.table, o1).league_points === 25 && row(st.table, o2).league_points === 18 && row(st.table, o0).league_points === 15, JSON.stringify(st.table.map((x) => [x.username.slice(0, 4), x.league_points])))
    rec('a member who did not play has no events', row(st.table, U[4]).events === 0 && row(st.table, U[4]).league_points === 0)
    rec('the winner is rank 1 with a win', row(st.table, o1).rank === 1 && row(st.table, o1).wins === 1)
    rec('the room lists each result with place and points', st.rooms.length === 1 && st.rooms[0].counts === true && st.rooms[0].results[0].place === 1 && Number(st.rooms[0].results[0].points) === 30)

    // ---- a second draft: o0 50, o1 5, o2 5 (a tie for second)
    await call(U[0], 'select public.league_attach_room($1,$2,$3)', [L.id, 'draft', D2.id])
    const [p0, p1, p2] = D2.order.map((m) => m.user_id)
    await setPts([[3, 50], [4, 5], [5, 5]])
    st = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    const d2 = st.rooms.find((x) => x.room_id === D2.id)
    const tie = d2.results.filter((x) => x.user_id !== p0)
    rec('a tie shares the place and its points', tie.length === 2 && tie.every((x) => x.place === 2 && x.league_points === 18), JSON.stringify(tie.map((x) => [x.place, x.league_points])))
    const total = (uid) => row(st.table, uid).league_points
    rec('points add up across rooms', total(p0) === (p0 === o0 ? 15 : p0 === o1 ? 25 : 18) + 25, JSON.stringify(st.table.map((x) => [x.username.slice(0, 4), x.league_points, x.events])))
    rec('the table is ordered, with the leader first', st.table.every((x, i) => i === 0 || st.table[i - 1].league_points >= x.league_points) && st.table[0].rank === 1)
    rec('everyone who played has 2 events', [o0, o1, o2].every((x) => row(st.table, x).events === 2))

    // ---- freezing
    await call(U[1], 'select public.league_freeze_room($1,$2,$3,true)', [L.id, 'draft', D2.id]).then((x) => rec('only the owner can freeze a result', /Only the league owner/.test(x.err || ''), x.err))
    r = await call(U[0], 'select public.league_freeze_room($1,$2,$3,true)', [L.id, 'draft', D2.id]); rec('the owner can freeze a room', !r.err, r.err)
    await setPts([[3, 0], [4, 99], [5, 5]])
    const st2 = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    rec('a frozen room ignores later point changes', JSON.stringify(st2.rooms.find((x) => x.room_id === D2.id).results) === JSON.stringify(d2.results) && st2.rooms.find((x) => x.room_id === D2.id).frozen === true)
    await call(U[0], 'select public.league_freeze_room($1,$2,$3,false)', [L.id, 'draft', D2.id])
    const st3 = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    rec('unfreezing follows the live points again', st3.rooms.find((x) => x.room_id === D2.id).frozen === false && row(st3.rooms.find((x) => x.room_id === D2.id).results, p1).place === 1)

    // ---- an auction room with a single league member does not count
    const ar = u()
    await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,player_inventory_type) values($1,'AR','AR-'||$2,'k',$3,'WAITING',$4)`, [ar, ar.slice(0, 6), U[0], pool])
    await q(`insert into room_users(id,room_id,user_id,username,display_name,is_admin) values($1,$2,$3,'solo','solo',true)`, [u(), ar, U[0]])
    r = await call(U[0], 'select public.league_attach_room($1,$2,$3)', [L.id, 'auction', ar]); rec('an auction can be added', !r.err, r.err)
    st = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    rec('a room with one league member does not count', st.rooms.find((x) => x.room_id === ar).counts === false && row(st.table, U[0]).events === row(st3.table, U[0]).events)

    // ---- taking rooms out, leaving, deleting
    r = await call(U[1], 'select public.league_detach_room($1,$2,$3)', [L.id, 'auction', ar]); rec('only the owner can take a room out', /Only the league owner/.test(r.err || ''), r.err)
    await call(U[0], 'select public.league_detach_room($1,$2,$3)', [L.id, 'auction', ar])
    rec('the owner can take it out', (await q('select count(*)::int n from league_rooms where league_id=$1', [L.id])).rows[0].n === 2)
    r = await call(U[0], 'select public.leave_league($1)', [L.id]); rec('the owner cannot leave', /cannot leave/.test(r.err || ''), r.err)
    await call(U[4], 'select public.leave_league($1)', [L.id])
    st = (await call(U[0], 'select public.league_standings($1)', [L.id])).v
    rec('someone who left is off the table', !st.table.some((x) => x.user_id === U[4]) && st.table.length === 3)
    r = await call(U[1], 'select public.delete_league($1)', [L.id]); rec('only the owner can delete', /Only the owner/.test(r.err || ''), r.err)

    // ---- direct writes are blocked
    await as(U[0]); await q('savepoint z'); let blocked = false
    try { await q('set local role authenticated'); await q(`update leagues set name='x'`) } catch (e) { blocked = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('browsers cannot edit leagues directly', blocked)
    r = await call(U[0], 'select public.delete_league($1)', [L.id]); rec('the owner can delete the league', !r.err, r.err)
    rec('deleting removes members and rooms', (await q('select (select count(*) from league_members where league_id=$1)::int + (select count(*) from league_rooms where league_id=$1)::int n', [L.id])).rows[0].n === 0)
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
