/**
 * Database rule test: the alerts inbox. One transaction, always rolled back.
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
  const asUser = async (uid, sql, params) => {
    await as(uid); await q('savepoint z'); await q('set local role authenticated')
    try { return { rows: (await q(sql, params)).rows } } catch (e) { return { err: e.message } } finally { await q('rollback to savepoint z') }
  }
  try {
    await q('begin')
    await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'inbox.sql'), 'utf8'))
    const U = [u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'ib-' + id.slice(0, 8) + '@example.invalid'])
    let r = (await q(`select public.inbox_add($1,'auction','outbid:1','You were outbid','Rohit went 2 Cr','/room/x') v`, [U[0]])).rows[0].v
    const again = (await q(`select public.inbox_add($1,'auction','outbid:1','You were outbid','Rohit went 2 Cr','/room/x') v`, [U[0]])).rows[0].v
    rec('an alert is added once per key', r === true && again === false)
    await q(`select public.inbox_add($1,'turn','t:1','Your pick','','https://evil.example')`, [U[0]])
    let mine = await asUser(U[0], 'select title, url, read_at from inbox order by id')
    rec('you read your own alerts; outside links are dropped', mine.rows.length === 2 && mine.rows[1].url === null && mine.rows[0].url === '/room/x', JSON.stringify(mine.rows))
    rec('others cannot read them', (await asUser(U[1], 'select * from inbox')).rows.length === 0)
    const blocked = await asUser(U[0], `select public.inbox_add($1,'x','k','t','b','/')`, [U[0]])
    rec('users cannot add alerts themselves', /permission denied/.test(blocked.err || ''), blocked.err)
    await as(U[0]); await q('select public.inbox_mark_read((select min(id) from inbox where user_id = $1))', [U[0]])
    mine = await asUser(U[0], 'select read_at from inbox order by id')
    rec('marking one read', mine.rows[0].read_at && !mine.rows[1].read_at)
    await as(U[1]); await q('select public.inbox_mark_read(null)')
    mine = await asUser(U[0], 'select read_at from inbox order by id')
    rec("marking all read touches only your own", !mine.rows[1].read_at)
    await as(U[0]); await q('select public.inbox_mark_read(null)')
    mine = await asUser(U[0], 'select read_at from inbox order by id')
    rec('marking all read', mine.rows.every((x) => x.read_at))
    for (let i = 0; i < 105; i++) await q(`select public.inbox_add($1,'recap',$2,'Recap','','/')`, [U[1], 'r' + i])
    rec('each person keeps their latest 100', (await q('select count(*)::int n from inbox where user_id=$1', [U[1]])).rows[0].n === 100)
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
