/**
 * Database check: the IPL draft pool works end to end (create, join, start, pick) and an
 * IPL auction lot finds its pool player for points. Rolled back, so nothing persists.
 * Run all with: npm run db:test
 */
const { Client } = require('pg'), crypto = require('crypto')
const env = require('../dbUrl.cjs')()
const u = () => crypto.randomUUID()
const results = []
const rec = (n, ok, d) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' - ' + d : '')) }
;(async () => {
  const c = new Client({ connectionString: env, ssl: { rejectUnauthorized: false } })
  await c.connect()
  const q = (s, p) => c.query(s, p)
  const as = (uid) => q(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })])
  try {
    await q('begin')
    const n = Number((await q(`select count(*) n from draft_pool_players where pool='IPL'`)).rows[0].n)
    rec('the IPL pool is loaded', n >= 250, String(n))
    const inv = Number((await q(`select count(*) n from player_inventory pi where inventory_type='IPL' and not exists (select 1 from draft_pool_players dp where dp.pool='IPL' and lower(dp.team)=lower(pi.team) and lower(dp.player_name)=lower(pi.player_name))`)).rows[0].n)
    rec('every IPL auction player has a pool player (for points)', inv === 0, String(inv))
    const src = (await q(`select espn_league from fantasy_sources where pool='IPL'`)).rows[0]
    rec('IPL points come from ESPN', src && src.espn_league === '8048')

    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'ipl-' + id.slice(0, 8) + '@example.invalid'])
    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('IPLTest',2,3,'IPL',null,'{}'::jsonb)`)).rows[0]
    for (const x of [U[1], U[2]]) { await as(x); await q('select public.join_draft_room($1,$2)', [d.room_code, d.room_key]) }
    await as(U[0])
    for (let i = 0; i < 2; i++) await q('select public.draft_spin_wheel($1)', [d.id])
    await q('select public.draft_start($1)', [d.id])
    const first = (await q(`select user_id from draft_members where draft_id=$1 order by order_pos limit 1`, [d.id])).rows[0].user_id
    const player = (await q(`select id from draft_pool_players where pool='IPL' order by sort_no limit 1`)).rows[0].id
    await as(first)
    await q('select public.draft_make_pick($1,$2,$3)', [d.id, player, 0])
    const picks = Number((await q('select count(*) n from draft_picks where draft_id=$1', [d.id])).rows[0].n)
    rec('an IPL draft starts and takes a pick', picks === 1)
  } catch (e) {
    rec('run', false, e.message)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
