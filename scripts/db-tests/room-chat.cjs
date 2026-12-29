/**
 * Database rule test: room chat in drafts and auction rooms.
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
  // what a signed-in user can read directly from the table
  const read = async (uid, where, params) => {
    await as(uid); await q('savepoint z'); await q('set local role authenticated')
    try { return (await q(`select name, body from room_chat where ${where} order by id`, params)).rows } finally { await q('rollback to savepoint z') }
  }
  try {
    await q('begin')
    for (const f of ['draft.sql', 'draft_extras.sql', 'draft_teams.sql', 'squad_rules.sql', 'room_chat.sql', 'cohost.sql', 'room_controls.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))
    const U = [u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email,raw_user_meta_data) values($1,'authenticated','authenticated',$2,$3)`, [id, 'ch-' + id.slice(0, 8) + '@example.invalid', JSON.stringify({ username: 'ch' + id.slice(0, 4) })])

    // ---- a draft: U0 hosts, U1 joins, U2 is outside
    const pool = 'TESTCH_' + u().slice(0, 6)
    await q(`insert into draft_pool_players(pool,sort_no,team,player_name) values($1,1,'T','P1'),($1,2,'T','P2')`, [pool])
    await as(U[0])
    const d = (await q(`select * from public.create_draft_room('Chat',2,3,$1,null,'{}'::jsonb)`, [pool])).rows[0]
    await call(U[1], 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])

    let r = await call(U[1], `select public.chat_send('draft',$1,'  good   luck all ')`, [d.id])
    rec('a member sends a message', !r.err && Number(r.v) > 0, r.err)
    let rows = await read(U[0], 'draft_id=$1', [d.id])
    rec('other members read it, tidied', rows.length === 1 && rows[0].body === 'good luck all', JSON.stringify(rows))
    rec('it is signed with their name', rows[0] && rows[0].name.length > 0, JSON.stringify(rows))
    rows = await read(U[2], 'draft_id=$1', [d.id])
    rec('an outsider cannot read it', rows.length === 0)
    r = await call(U[2], `select public.chat_send('draft',$1,'hi')`, [d.id])
    rec('an outsider cannot send', /not in this room/.test(r.err || ''), r.err)
    r = await call(U[1], `select public.chat_send('draft',$1,'   ')`, [d.id])
    rec('an empty message is refused', /Write a message/.test(r.err || ''), r.err)
    r = await call(U[1], `select public.chat_send('draft',$1,$2)`, [d.id, 'x'.repeat(281)])
    rec('a long message is refused', /280/.test(r.err || ''), r.err)
    for (let i = 0; i < 4; i++) await call(U[1], `select public.chat_send('draft',$1,$2)`, [d.id, 'msg ' + i])
    r = await call(U[1], `select public.chat_send('draft',$1,'one too many')`, [d.id])
    rec('flooding is slowed down', /Slow down/.test(r.err || ''), r.err)
    await as(U[1]); await q('savepoint z'); await q('set local role authenticated'); let denied = false
    try { await q(`insert into room_chat(draft_id,user_id,name,body) values($1,$2,'Host','fake')`, [d.id, U[1]]) } catch (e) { denied = /permission denied/.test(e.message) }
    await q('rollback to savepoint z'); rec('nobody writes the table directly (no faked names)', denied)

    // ---- an auction room: U0 hosts, U1 member
    const room = u()
    await q(`insert into rooms(id,room_name,room_id,room_key,admin_user_id,status,max_players) values($1,'CH'||$2,'CH-'||$2,'123456',$3,'WAITING',10)`, [room, room.slice(0, 6), U[0]])
    await q(`insert into room_users(room_id,user_id,username,display_name) values($1,$2,'hosty','x_hosty'),($1,$3,'membo','x_membo')`, [room, U[0], U[1]])
    r = await call(U[0], `select public.chat_send('auction',$1,'Bids open soon')`, [room])
    rec('an auction member sends a message', !r.err, r.err)
    rows = await read(U[1], 'auction_room_id=$1', [room])
    rec('the room reads it with the sender’s name', rows.length === 1 && rows[0].name === 'hosty', JSON.stringify(rows))
    rows = await read(U[2], 'auction_room_id=$1', [room])
    rec('outsiders cannot read auction chat', rows.length === 0)
    r = await call(U[2], `select public.chat_send('auction',$1,'hi')`, [room])
    rec('outsiders cannot send to an auction room', /not in this room/.test(r.err || ''), r.err)

    // ---- mentions, reactions, removing messages
    await q(`update room_users set team_name='Royal Strikers' where room_id=$1 and user_id=$2`, [room, U[1]])
    await q(`delete from room_chat where auction_room_id=$1`, [room])
    r = await call(U[0], `select public.chat_send('auction',$1,'@MEMBO and @royalstrikers and @hosty and @nobody')`, [room]); const M = r.v
    let row = (await q('select mentions from room_chat where id=$1', [M])).rows[0]
    rec('@username and @teamname reach a member once; yourself and strangers are skipped', row.mentions.length === 1 && row.mentions[0] === U[1], JSON.stringify(row))
    r = await call(U[1], `select public.chat_react($1,'🔥')`, [M]); await call(U[0], `select public.chat_react($1,'🔥')`, [M])
    rec('reactions collect who reacted', JSON.stringify(Object.keys(r.v)) === '["🔥"]' && (await q('select reactions from room_chat where id=$1', [M])).rows[0].reactions['🔥'].length === 2)
    r = await call(U[1], `select public.chat_react($1,'🔥')`, [M])
    rec('reacting again takes it back', r.v['🔥'].length === 1 && r.v['🔥'][0] === U[0], JSON.stringify(r.v))
    await call(U[0], `select public.chat_react($1,'🔥')`, [M])
    rec('the last reaction removes the emoji', JSON.stringify((await q('select reactions from room_chat where id=$1', [M])).rows[0].reactions) === '{}')
    r = await call(U[1], `select public.chat_react($1,'💩')`, [M]); rec('only the offered emoji are allowed', /not available/.test(r.err || ''), r.err)
    r = await call(U[2], `select public.chat_react($1,'👍')`, [M]); rec('outsiders cannot react', /No such message/.test(r.err || ''), r.err)
    r = await call(U[1], 'select public.chat_send($1,$2,$3)', ['auction', room, 'my own words']); const M2 = r.v
    r = await call(U[1], 'select public.chat_delete($1)', [M]); rec('a member cannot remove someone else’s message', /author or a host/.test(r.err || ''), r.err)
    r = await call(U[1], 'select public.chat_delete($1)', [M2]); rec('the author removes their own message', !r.err, r.err)
    r = await call(U[0], 'select public.chat_delete($1)', [M]); rec('a host removes any message', !r.err, r.err)
    rows = await read(U[1], 'auction_room_id=$1', [room])
    rec('removed messages keep no text', rows.length === 2 && rows.every((x) => x.body === ''), JSON.stringify(rows))

    // ---- host controls: removing a member, handing over a draft
    r = await call(U[1], 'select public.admin_remove_member($1,(select id from room_users where room_id=$1 and user_id=$2))', [room, U[0]])
    rec('a member cannot remove anyone', /Only a host/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.admin_remove_member($1,(select id from room_users where room_id=$1 and user_id=$2))', [room, U[1]])
    rec('the host removes a member before the auction', !r.err && (await q('select count(*)::int n from room_users where room_id=$1', [room])).rows[0].n === 1, r.err)
    r = await call(U[0], 'select public.draft_transfer_host($1,(select id from draft_members where draft_id=$1 and user_id=$2))', [d.id, U[1]])
    const dr = (await q('select owner_id, (select bool_and(is_host) from draft_members where draft_id=$1) both from draft_rooms where id=$1', [d.id])).rows[0]
    rec('a draft host hands the draft over and stays a host', !r.err && dr.owner_id === U[1] && dr.both, r.err)
  } catch (e) {
    console.log('HARNESS ERROR', e.message); results.push(false)
  } finally {
    try { await q('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exit(results.every(Boolean) ? 0 : 1)
})()
