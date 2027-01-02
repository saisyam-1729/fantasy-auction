/**
 * Database rule test: trades in auction rooms, once the auction is over.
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
    for (const f of ['auction_fantasy.sql', 'auction_trades.sql', 'career.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))

    // an event list with four players, each with season points
    const TYPE = 'TESTAT_' + u().slice(0, 6)
    const PP = [], LOTS = []
    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'at-' + id.slice(0, 8) + '@example.invalid'])
    const room = u()
    await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,max_players,player_inventory_type) values($1,'AT'||$2,'AT-'||$2,'123456',$3,'WAITING',10,$4)`, [room, room.slice(0, 6), U[0], TYPE])
    const RU = []
    for (const [i, id] of U.entries()) RU.push((await q(`insert into room_users(room_id,user_id,username,display_name) values($1,$2,$3,$3) returning id`, [room, id, 'team' + i])).rows[0].id)
    await q(`insert into live_auction_state(room_id,is_active) values($1,true)`, [room])
    for (let i = 0; i < 4; i++) {
      const pid = Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name) values($1,$2::int,'T','P'||$2::text) returning id`, [TYPE, i])).rows[0].id)
      PP.push(pid)
      await q(`insert into player_points(pool,player_id,points,matches) values($1,$2,$3,1)`, [TYPE, pid, 100])
      const inv = (await q(`insert into player_inventory(inventory_type,player_id,player_name,player_type,base_price,team) values($1,$2,'P'||$3::text,'BAT',2000000,'T') returning id`, [TYPE, TYPE + i, i])).rows[0].id
      LOTS.push((await q(`insert into room_players(room_id,player_inventory_id,status) values($1,$2,'UNSOLD') returning id`, [room, inv])).rows[0].id)
    }
    // team0 buys P0, P1; team1 buys P2, P3 (at 100 points each: they count from here)
    const sell = async (lot, ru) => { await q(`insert into user_squads(room_user_id,player_id,purchase_price) values($1,$2,2000000)`, [ru, lot]); await q(`update room_players set status='SOLD', sold_to_user_id=$2, sold_price=2000000 where id=$1`, [lot, ru]) }
    await sell(LOTS[0], RU[0]); await sell(LOTS[1], RU[0]); await sell(LOTS[2], RU[1]); await sell(LOTS[3], RU[1])
    // matches played: P0 +50, P2 +10
    await q(`update player_points set points = points + 50 where player_id=$1`, [PP[0]])
    await q(`update player_points set points = points + 10 where player_id=$1`, [PP[2]])
    const standings = async () => Object.fromEntries((await q('select room_user_id, points from public._auction_current_standings($1)', [room])).rows.map((r) => [r.room_user_id, Number(r.points)]))
    let s = await standings()
    rec('teams start with what their players earned since the sale', s[RU[0]] === 50 && s[RU[1]] === 10, JSON.stringify(s))

    let r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[0], LOTS[2]])
    rec('trades are off until the host switches them on', /not switched on/.test(r.err || ''), r.err)
    r = await call(U[1], 'select public.auction_set_trades_enabled($1,true)', [room]); rec('only the host switches trades on', /Only the host/.test(r.err || ''), r.err)
    await call(U[0], 'select public.auction_set_trades_enabled($1,true)', [room])
    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[0], LOTS[2]])
    rec('no trades while the auction is running', /once the auction is over/.test(r.err || ''), r.err)
    await q(`update live_auction_state set is_active=true, is_paused=true, pause_reason='closed' where room_id=$1`, [room])

    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[2], LOTS[0]]); rec('you cannot offer a player you do not own', /your own players/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[0], LOTS[1]]); rec('you cannot ask for your own player', /already on your team/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[0], LOTS[2]]); const T = r.v
    rec('a team proposes a swap once the auction is closed', !r.err && T, r.err)
    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[1], LOTS[2]]); rec('a player already in a pending trade cannot be offered again', /pending trade/.test(r.err || ''), r.err)
    const visible = async (uid) => { await as(uid); await q('savepoint z'); await q('set local role authenticated'); const n = (await q('select count(*)::int n from auction_trades where room_id=$1', [room])).rows[0].n; await q('rollback to savepoint z'); return n }
    rec('a pending trade is visible to the two teams only', (await visible(U[1])) === 1 && (await visible(U[2])) === 0)
    r = await call(U[0], 'select public.auction_respond_trade($1,true)', [T]); rec('the proposer cannot accept their own offer', /Only the team that was offered/.test(r.err || ''), r.err)

    // the nightly snapshot before the trade, for "points since the trade"
    await q(`insert into player_points_daily(player_id, day, points) select player_id, (now() at time zone 'Asia/Kolkata')::date, points from player_points where pool = $1 on conflict do nothing`, [TYPE])
    r = await call(U[1], 'select public.auction_respond_trade($1,true)', [T]); rec('the other team accepts', !r.err, r.err)
    const owner = async (lot) => (await q('select room_user_id from user_squads where player_id=$1', [lot])).rows[0].room_user_id
    const soldTo = async (lot) => (await q('select sold_to_user_id from room_players where id=$1', [lot])).rows[0].sold_to_user_id
    rec('the players swap teams', (await owner(LOTS[0])) === RU[1] && (await owner(LOTS[2])) === RU[0] && (await soldTo(LOTS[0])) === RU[1] && (await soldTo(LOTS[2])) === RU[0])
    s = await standings()
    rec('each team keeps what its departing player earned', s[RU[0]] === 50 && s[RU[1]] === 10, JSON.stringify(s))
    // more matches: P0 +30 (now team1's), P2 +5 (now team0's)
    await q(`update player_points set points = points + 30 where player_id=$1`, [PP[0]])
    await q(`update player_points set points = points + 5 where player_id=$1`, [PP[2]])
    s = await standings()
    rec('incoming players count only from the swap', s[RU[0]] === 55 && s[RU[1]] === 40, JSON.stringify(s))
    rec('an accepted trade is visible to the whole room', (await visible(U[2])) === 1)
    await as(U[0])
    const mine = (await q('select got, gave, got_points::int gp, gave_points::int vp from public.my_trades()')).rows
    rec('my_trades shows who I got and gave, with points since the trade', mine.length === 1 && mine[0].got === 'P2' && mine[0].gave === 'P0' && mine[0].gp === 5 && mine[0].vp === 30, JSON.stringify(mine))
    await as(U[2])
    rec('my_trades is empty for someone not in the trade', (await q('select count(*)::int n from public.my_trades()')).rows[0].n === 0)

    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[1], LOTS[3]]); const T2 = r.v
    r = await call(U[1], 'select public.auction_cancel_trade($1)', [T2]); rec('only the proposer can cancel', /Only the team that proposed/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.auction_cancel_trade($1)', [T2]); rec('the proposer cancels', !r.err, r.err)
    r = await call(U[0], 'select public.auction_propose_trade($1,$2,$3)', [room, LOTS[1], LOTS[3]]); const T3 = r.v
    await call(U[0], 'select public.auction_set_trades_enabled($1,false)', [room])
    rec('switching trades off cancels pending offers', (await q('select status from auction_trades where id=$1', [T3])).rows[0].status === 'CANCELLED')
    await as(U[1]); await q('savepoint z'); await q('set local role authenticated'); let blocked = false
    try { await q('update auction_trades set status=$2 where id=$1', [T3, 'ACCEPTED']) } catch (e) { blocked = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('nobody edits trades directly', blocked)
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
