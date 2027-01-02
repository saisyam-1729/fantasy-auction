/**
 * Database rule test: the owner dashboard. One transaction, always rolled back.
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
    await q(`select set_config('request.jwt.claim.sub',$1,true), set_config('request.jwt.claims',$2,true)`, [uid, JSON.stringify({ sub: uid, role: 'authenticated' })])
    await q('savepoint z'); await q('set local role authenticated')
    try { return { rows: (await q(sql, params)).rows } } catch (e) { return { err: e.message } } finally { await q('rollback to savepoint z') }
  }
  try {
    await q('begin')
    await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', 'owner.sql'), 'utf8'))
    const [owner, other] = [u(), u()]
    for (const id of [owner, other]) await q(`insert into auth.users(id,aud,role,email,created_at) values($1,'authenticated','authenticated',$2,now())`, [id, 'ow-' + id.slice(0, 8) + '@example.invalid'])
    await q('insert into app_admins(user_id) values($1)', [owner])
    await q(`select public.app_error_add('Boom','/room/x','window',null)`)
    let r = await asUser(other, 'select public.owner_overview() v')
    rec('someone who is not an owner is refused', /Owners only/.test(r.err || ''), r.err)
    r = await asUser(other, 'select public.is_app_admin() v')
    rec('is_app_admin is false for others', r.rows[0].v === false)
    r = await asUser(owner, 'select public.owner_overview() v')
    const v = r.rows?.[0]?.v
    rec('the owner gets the overview', v && v.users.this_week >= 2 && v.errors.recent[0].message === 'Boom' && Array.isArray(v.sync), r.err || JSON.stringify(v && { users: v.users.this_week, e: v.errors.day }))
    r = await asUser(other, 'select count(*) from app_errors')
    rec('errors and owners are not readable directly', /permission denied/.test(r.err || ''), r.err)
    r = await asUser(other, `select public.app_error_add('x','/','x',null)`)
    rec('users cannot write errors themselves', /permission denied/.test(r.err || ''), r.err)
    r = await asUser(other, 'insert into app_admins(user_id) values(auth.uid())')
    rec('nobody can make themselves an owner', /permission denied/.test(r.err || ''), r.err)
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
