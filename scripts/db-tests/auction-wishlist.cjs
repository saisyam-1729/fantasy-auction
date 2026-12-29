/**
 * Database rule test: the auction wishlist is private and limited to rooms you're in.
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
  const asUser = async (uid, sql, params) => {
    await q('savepoint x')
    try {
      await q(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })])
      await q('set local role authenticated')
      const r = await q(sql, params)
      await q('reset role'); await q('release savepoint x')
      return { rows: r.rows, count: r.rowCount }
    } catch (e) {
      await q('rollback to savepoint x')
      return { err: e.message }
    }
  }
  try {
    await q('begin')
    await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'auction_wishlist.sql'), 'utf8'))
    const A = u(), B = u(), C = u()
    for (const id of [A, B, C]) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'wl-' + id.slice(0, 8) + '@example.invalid'])
    const room = u(), other = u()
    for (const [id, admin] of [[room, A], [other, C]]) {
      await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,max_players) values($1,'WL'||$2,'WL-'||$2,'123456',$3,'WAITING',10)`, [id, id.slice(0, 6), admin])
    }
    await q(`insert into room_users(room_id,user_id,username,display_name) values($1,$2,'a','a'),($1,$3,'b','b'),($4,$5,'c','c')`, [room, A, B, other, C])
    const iv = u()
    await q(`insert into player_inventory(id,inventory_type,player_id,player_name,player_type,base_price) values($1,'WL',$2,'P','BAT',2000000)`, [iv, 'wl' + iv.slice(0, 6)])
    const lot = (await q(`insert into room_players(room_id,player_inventory_id,status) values($1,$2,'UNSOLD') returning id`, [room, iv])).rows[0].id
    const lot2 = (await q(`insert into room_players(room_id,player_inventory_id,status) values($1,$2,'UNSOLD') returning id`, [other, iv])).rows[0].id

    let r = await asUser(B, `insert into auction_wishlist(room_id,room_player_id) values($1,$2)`, [room, lot])
    rec('a member stars a player of their room', !r.err, r.err)
    r = await asUser(B, `select count(*)::int n from auction_wishlist`, [])
    rec('they see their own list', r.rows?.[0]?.n === 1)
    r = await asUser(A, `select count(*)::int n from auction_wishlist`, [])
    rec('another member cannot see it', r.rows?.[0]?.n === 0)
    r = await asUser(C, `insert into auction_wishlist(room_id,room_player_id) values($1,$2)`, [room, lot])
    rec('an outsider cannot star in a room they are not in', !!r.err, r.err || 'allowed!')
    r = await asUser(C, `insert into auction_wishlist(room_id,room_player_id) values($1,$2)`, [other, lot])
    rec('a player from another room cannot be starred', !!r.err, r.err || 'allowed!')
    r = await asUser(B, `insert into auction_wishlist(user_id,room_id,room_player_id) values($1,$2,$3)`, [A, room, lot])
    rec('nobody stars on someone else’s behalf', !!r.err, r.err || 'allowed!')
    r = await asUser(A, `delete from auction_wishlist where room_player_id=$1`, [lot])
    rec('another member cannot remove it', !r.err && r.count === 0)
    r = await asUser(B, `delete from auction_wishlist where room_player_id=$1`, [lot])
    rec('the owner removes it', !r.err && r.count === 1)
    void lot2
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
