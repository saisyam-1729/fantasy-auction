/**
 * Database rule test: hosts mark players doubtful / injured / out in their room.
 * Runs inside ONE transaction that is always rolled back, so nothing persists.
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
    try { const r = await q(sql, params); await q('release savepoint k'); return { v: r.rows[0] && Object.values(r.rows[0])[0] } }
    catch (e) { await q('rollback to savepoint k'); return { err: e.message } }
  }
  const read = async (uid, where, params) => {
    await as(uid); await q('savepoint z'); await q('set local role authenticated')
    try { return (await q(`select player_key, status, note from player_status where ${where}`, params)).rows } finally { await q('rollback to savepoint z') }
  }
  try {
    await q('begin')
    for (const f of ['draft.sql', 'player_status.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))
    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email,raw_user_meta_data) values($1,'authenticated','authenticated',$2,$3)`, [id, 'ps-' + id.slice(0, 8) + '@example.invalid', JSON.stringify({ username: 'ps' + id.slice(0, 4) })])
    const pool = 'TESTPS_' + u().slice(0, 6)
    const P = (await q(`insert into draft_pool_players(pool,sort_no,team,player_name) values($1,1,'T','P1') returning id`, [pool])).rows[0].id
    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('PSroom',2,3,$1,null,'{}'::jsonb)`, [pool])).rows[0]
    await call(U[1], 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])

    let r = await call(U[1], `select public.set_player_status('draft',$1,$2,'injured','hamstring')`, [d.id, String(P)])
    rec('a member cannot mark players', /Only the host/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.set_player_status('draft',$1,$2,'injured','hamstring')`, [d.id, String(P)])
    rec('the host marks a player injured', !r.err, r.err)
    let rows = await read(U[1], 'draft_id=$1', [d.id])
    rec('members see the mark and the note', rows.length === 1 && rows[0].status === 'injured' && rows[0].note === 'hamstring', JSON.stringify(rows))
    rec('outsiders do not', (await read(U[2], 'draft_id=$1', [d.id])).length === 0)
    r = await call(U[0], `select public.set_player_status('draft',$1,$2,'out',null)`, [d.id, String(P)])
    rows = await read(U[1], 'draft_id=$1', [d.id])
    rec('marking again replaces it', rows.length === 1 && rows[0].status === 'out' && rows[0].note === null, JSON.stringify(rows))
    r = await call(U[0], `select public.set_player_status('draft',$1,$2,null,null)`, [d.id, String(P)])
    rows = await read(U[1], 'draft_id=$1', [d.id])
    rec('clearing sets the player fit', rows.length === 1 && rows[0].status === 'fit', JSON.stringify(rows))
    r = await call(U[0], `select public.set_player_status('draft',$1,'999999999','out',null)`, [d.id])
    rec('a player from another list is refused', /not in this draft/.test(r.err || ''), r.err)
    r = await call(U[0], `select public.set_player_status('draft',$1,$2,'broken',null)`, [d.id, String(P)])
    rec('unknown statuses are refused', /doubtful, injured or out/.test(r.err || ''), r.err)
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
