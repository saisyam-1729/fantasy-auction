/**
 * Database rule test: squad rules (min / max per role, max per real team) on picks, auto-picks and waivers.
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
    for (const f of ['draft.sql', 'fantasy_points.sql', 'draft_extras.sql', 'draft_teams.sql', 'draft_waivers.sql', 'squad_rules.sql']) await q(fs.readFileSync(path.join(__dirname, '..', '..', 'supabase', f), 'utf8'))

    const pool = 'TESTSR_' + u().slice(0, 6)
    // role, team
    const spec = [
      ['Wicketkeeper', 'A'], ['WK-Batter', 'A'], ['Wicketkeeper', 'B'],   // 0 1 2
      ['Batter', 'A'], ['Batter', 'B'], ['Batter', 'C'],                  // 3 4 5
      ['All-rounder', 'A'], ['All-rounder', 'B'], ['All-rounder', 'C'],   // 6 7 8
      ['Bowler', 'A'], ['Bowler', 'B'], ['Bowler', 'C'],                  // 9 10 11
      [null, 'C'], [null, 'C'],                                           // 12 13 (no known role)
    ]
    const P = []
    for (let i = 0; i < spec.length; i++) P.push(Number((await q(`insert into draft_pool_players(pool,sort_no,team,player_name,role) values($1,$2::int,$3,'P'||$2::text,$4) returning id`, [pool, i, spec[i][1], spec[i][0]])).rows[0].id))
    const U = [u(), u(), u(), u()]
    for (const id of U) await q(`insert into auth.users(id,aud,role,email) values($1,'authenticated','authenticated',$2)`, [id, 'sr-' + id.slice(0, 8) + '@example.invalid'])
    const RULES = { min: { WK: 1, BAT: 1 }, max: { WK: 2 }, max_per_team: 2 }

    // ---- validating rules
    const create = (uid, picks, rules, secs = null) => call(uid, `select * from public.create_draft_room('Rules',$1,3,$2,$3,$4::jsonb)`, [picks, pool, secs, rules == null ? null : JSON.stringify(rules)])
    let r = await create(U[0], 4, { colour: 1 }); rec('an unknown rule is rejected', /Unknown squad rule/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { KEEPER: 1 } }); rec('an unknown role is rejected', /Unknown role/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { WK: -1 } }); rec('negative numbers are rejected', /whole number/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { WK: 1.5 } }); rec('fractions are rejected', /whole number/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { WK: 3, BAT: 2 } }); rec('minimums must fit in a squad', /more than the 4 picks/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { WK: 2 }, max: { WK: 1 } }); rec('a maximum cannot be below its minimum', /cannot be below/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { max_per_team: 0 }); rec('max per team must be at least 1', /max_per_team/.test(r.err || ''), r.err)
    r = await create(U[0], 4, 'nope'); rec('rules must be an object', /must be an object/.test(r.err || '') || /Squad rules/.test(r.err || ''), r.err)
    r = await create(U[0], 4, { min: { WK: 0, BAT: 1 } })
    rec('zeros are dropped when stored', !r.err && JSON.stringify((await q('select squad_rules from draft_rooms where id=$1', [r.rows[0].id])).rows[0].squad_rules) === JSON.stringify({ min: { BAT: 1 } }), r.err)
    r = await create(U[0], 4, null); rec('rules are optional', !r.err && JSON.stringify((await q('select squad_rules from draft_rooms where id=$1', [r.rows[0].id])).rows[0].squad_rules) === '{}', r.err)

    // ---- a draft with rules
    r = await create(U[0], 4, RULES)
    const d = r.rows[0]; const D = d.id
    for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d.room_code, d.room_key])
    r = await call(U[1], 'select public.draft_set_rules($1,$2::jsonb)', [D, JSON.stringify({ min: { BWL: 1 } })]); rec('only the host edits rules', /Only the host/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.draft_set_rules($1,$2::jsonb)', [D, JSON.stringify({ min: { BWL: 1 } })]); rec('the host edits rules in the lobby', !r.err, r.err)
    r = await call(U[0], 'select public.draft_set_rules($1,$2::jsonb)', [D, JSON.stringify(RULES)]); rec('...and puts them back', !r.err, r.err)
    for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [D])
    await call(U[0], 'select public.draft_start($1)', [D])
    r = await call(U[0], 'select public.draft_set_rules($1,$2::jsonb)', [D, '{}']); rec('rules are locked once the draft starts', /locked/.test(r.err || ''), r.err)

    // the host picks for whoever is on the clock
    let no = 0
    const pick = async (player) => { const r = await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [D, player, no]); if (!r.err) no++; return r }
    const order = (await q('select id, user_id, order_pos from draft_members where draft_id=$1 order by order_pos', [D])).rows
    const squad = async (slot) => (await q('select player_id::int p from draft_picks where draft_id=$1 and member_id=$2 order by pick_no', [D, order[slot - 1].id])).rows.map((x) => x.p)

    for (const p of [6, 7, 8, 9, 10, 11]) { r = await pick(P[p]); if (r.err) console.log('  unexpected', r.err) }   // everyone: an all-rounder and a bowler
    rec('early picks (even with no role needs met) are allowed while there is room', no === 6)
    // slot 1 (pick 6): has AR+BWL, two picks left, still needs WK and BAT
    r = await pick(P[12]); rec('a pick that makes the minimums impossible is refused', /short of: 1 wicketkeeper, 1 batter/.test(r.err || ''), r.err)
    r = await pick(P[0]); rec('a wicketkeeper is fine', !r.err, r.err)
    // slot 2 (pick 7): holds two players from team B, so a third is refused
    r = await pick(P[4]); rec('the per-team cap refuses a third player from one team', /At most 2 players from one team/.test(r.err || ''), r.err)
    r = await pick(P[1]); rec('another team’s player is fine', !r.err, r.err)
    r = await pick(P[2]); rec('(slot 3) wicketkeeper', !r.err, r.err)       // pick 8
    r = await pick(P[4]); rec('(slot 3) batter completes the squad needs', !r.err, r.err)   // pick 9
    r = await pick(P[13]); rec('an unknown-role player cannot take a needed slot', /short of: 1 batter/.test(r.err || ''), r.err) // pick 10, slot 2
    r = await pick(P[3]); rec('(slot 2) the batter', !r.err, r.err)
    r = await pick(P[5]); rec('(slot 1) the last needed batter', !r.err, r.err)     // pick 11
    rec('the draft finished with every squad meeting the rules', (await q('select status from draft_rooms where id=$1', [D])).rows[0].status === 'DONE')
    const roleCount = async (slot, code) => (await q(`select count(*)::int n from draft_pool_players where id = any($1::bigint[]) and public._role_code(role)=$2`, [await squad(slot), code])).rows[0].n
    let okAll = true
    for (const s of [1, 2, 3]) okAll = okAll && (await roleCount(s, 'WK')) >= 1 && (await roleCount(s, 'BAT')) >= 1 && (await roleCount(s, 'WK')) <= 2
    rec('every squad has a wicketkeeper and a batter, and at most two keepers', okAll)

    // ---- waivers respect the rules
    await call(U[0], 'select public.draft_set_waivers_enabled($1,true)', [D])
    const s3 = await squad(3)
    // slot 3 has exactly one keeper (P2): dropping him for a no-role free agent would break "min 1 WK"
    r = await call(order[2].user_id, 'select public.draft_set_waiver_claims($1,$2::bigint[],$3::bigint[])', [D, [P[13]], [P[2]]])
    // slot 2 drops a bowler for a no-role free agent: still fine
    const s2 = await squad(2)
    const bowler2 = s2.find((p) => p === P[10])
    r = await call(order[1].user_id, 'select public.draft_set_waiver_claims($1,$2::bigint[],$3::bigint[])', [D, [P[12]], [bowler2]])
    r = await call(U[0], 'select public.draft_host_run_waivers($1)', [D])
    const claims = (await q('select member_id, status, note from draft_waiver_claims where draft_id=$1', [D])).rows
    const c3 = claims.find((x) => x.member_id === order[2].id), c2 = claims.find((x) => x.member_id === order[1].id)
    rec('a waiver swap that would break the rules is not granted', c3 && c3.status === 'LOST' && /short of: 1 wicketkeeper/.test(c3.note || ''), JSON.stringify(c3))
    rec('a swap that keeps the rules is granted', c2 && c2.status === 'WON', JSON.stringify(c2))
    rec('the refused team still has its keeper', (await squad(3)).includes(P[2]))

    // ---- auto-pick skips players the rules forbid
    r = await create(U[0], 2, { min: { WK: 1 } }, 30)
    const d2 = r.rows[0]; const E = d2.id
    for (const x of [U[1], U[2]]) await call(x, 'select public.join_draft_room($1,$2)', [d2.room_code, d2.room_key])
    for (let i = 0; i < 2; i++) await call(U[0], 'select public.draft_spin_wheel($1)', [E])
    await call(U[0], 'select public.draft_start($1)', [E])
    const order2 = (await q('select id, user_id from draft_members where draft_id=$1 order by order_pos', [E])).rows
    let n2 = 0
    for (const p of [P[6], P[7], P[8]]) { await call(U[0], 'select public.draft_make_pick($1,$2,$3)', [E, p, n2]); n2++ }
    // pick 3 belongs to slot 3 again; its one pick left must be a keeper. Its wishlist puts a bowler first.
    await call(order2[2].user_id, 'select public.draft_set_wishlist($1,$2::bigint[])', [E, [P[9], P[0]]])
    await q(`update draft_rooms set turn_started_at = now() - interval '31 seconds' where id=$1`, [E])
    r = await call(U[0], 'select public.draft_auto_pick($1,3)', [E])
    rec('auto-pick skips a wishlist player the rules forbid and takes the keeper', !r.err && Number(r.v) === P[0], String(r.v ?? r.err))
    // pick 4 is slot 2's last pick: it holds only an all-rounder, so it must take a keeper
    r = await call(U[0], 'select public.draft_make_pick($1,$2,4)', [E, P[9]]); rec('a team still needing a keeper cannot take a bowler with its last pick', /short of: 1 wicketkeeper/.test(r.err || ''), r.err)
    r = await call(U[0], 'select public.draft_make_pick($1,$2,4)', [E, P[1]]); rec('...but can take the keeper', !r.err, r.err)
    // pick 5 is slot 1's last: it also needs a keeper
    r = await call(U[0], 'select public.draft_make_pick($1,$2,5)', [E, P[11]]); rec('the same holds for the third team', /short of: 1 wicketkeeper/.test(r.err || ''), r.err)

    // ---- host override still works
    r = await call(U[0], 'select public.draft_host_replace_pick($1,0,$2)', [D, P[13]]); rec('a host can still replace a pick by hand', !r.err || /already been picked/.test(r.err), r.err)
  } catch (e) {
    console.log('HARNESS ERROR', e.message.replace(env, '***')); results.push(false)
  } finally {
    try { await c.query('rollback') } catch {}
    await c.end()
  }
  console.log(results.filter(Boolean).length + '/' + results.length + ' passed')
  process.exitCode = results.length > 0 && results.every(Boolean) ? 0 : 1
})()
