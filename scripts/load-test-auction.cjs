/**
 * Live auction load test: 10 signed-in players in one real room, all bidding at once.
 *
 *   node scripts/load-test-auction.cjs            (30 seconds of bidding)
 *   node scripts/load-test-auction.cjs --seconds 60 --players 10
 *
 * Creates throwaway users (…@load.invalid) and a room on the live project, then deletes
 * them all, also when something fails. Measures:
 *   - how long a bid takes (the place_auction_bid call), accepted and refused
 *   - how long until every other player sees a bid (realtime), from when it was sent
 *   - that everyone ends on the same price, and that every accepted bid was recorded once
 */
const fs = require('fs')
const path = require('path')
const { Client } = require('pg')
const { createClient } = require('@supabase/supabase-js')
const dbUrl = require('./dbUrl.cjs')

const args = process.argv.slice(2)
const opt = (f, d) => (args.includes(f) ? Number(args[args.indexOf(f) + 1]) : d)
const SECONDS = opt('--seconds', 30)
const PLAYERS = Math.min(10, Math.max(3, opt('--players', 10)))
const DOMAIN = '@load.invalid'
const PASSWORD = 'Load-Test-Password-123'

const env = Object.fromEntries(
  fs.readFileSync(path.join(__dirname, '..', '.env.local'), 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')])
)
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY

// default bid steps (lib/bidSlabs.ts): the step from the current bid
const CR = 10_000_000, L = 100_000
const step = (bid) => (bid < 2 * CR ? 10 * L : bid < 5 * CR ? 20 * L : 25 * L)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pct = (xs, p) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] : NaN)
const ms = (x) => (Number.isFinite(x) ? `${Math.round(x)} ms` : '–')

async function db(fn) {
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } })
  await c.connect()
  try { return await fn(c) } finally { await c.end() }
}

async function cleanup() {
  await db(async (c) => {
    const ids = (await c.query('select id from auth.users where email like $1', ['%' + DOMAIN])).rows.map((r) => r.id)
    if (!ids.length) return
    await c.query('delete from public.rooms where admin_user_id = any($1::uuid[])', [ids]).catch(() => {})
    await c.query('delete from public.room_users where user_id = any($1::uuid[])', [ids]).catch(() => {})
    await c.query('delete from auth.identities where user_id = any($1::uuid[])', [ids]).catch(() => {})
    await c.query('delete from auth.users where id = any($1::uuid[])', [ids])
  })
}

async function createUsers(n) {
  await db(async (c) => {
    for (let i = 0; i < n; i++) {
      const id = (await c.query('select gen_random_uuid() id')).rows[0].id
      await c.query(
        `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                                 created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
         values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, crypt($3, gen_salt('bf')), now(),
                 '{"provider":"email","providers":["email"]}'::jsonb, $4::jsonb, now(), now(), '', '', '', '')`,
        [id, `load-${i}${DOMAIN}`, PASSWORD, JSON.stringify({ username: `load${i}` })]
      )
      await c.query(`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at) values ($1::text, $2::uuid, $3::jsonb, 'email', now(), now(), now())`, [id, id, JSON.stringify({ sub: id, email: `load-${i}${DOMAIN}`, email_verified: true })])
    }
  })
}

;(async () => {
  let failed = false
  try {
    await cleanup()
    console.log(`Setting up ${PLAYERS} players…`)
    await createUsers(PLAYERS)
    const players = []
    for (let i = 0; i < PLAYERS; i++) {
      const sb = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
      const { data, error } = await sb.auth.signInWithPassword({ email: `load-${i}${DOMAIN}`, password: PASSWORD })
      if (error) throw new Error('sign in: ' + error.message)
      // the realtime socket needs the sign-in token too, or row security hides every update
      await sb.realtime.setAuth(data.session.access_token)
      players.push({ i, sb, user: data.user, seen: new Map(), last: null, memberId: null })
    }

    // the host makes a room the way the app does (components/auction/CreateAuctionRoom.tsx)
    const host = players[0]
    const code = 'Load' + Date.now().toString(36)
    const { data: room, error: re } = await host.sb.from('rooms').insert({ room_name: code, room_id: code, room_key: '424242', admin_user_id: host.user.id, player_inventory_type: 'IPL', status: 'WAITING', max_players: 10, min_squad_size: 1, max_squad_size: 25, auto_hammer: false, budget: 1000 * CR, bid_timer_seconds: 120 }).select().single()
    if (re) throw new Error('room: ' + re.message)
    const ok = (r, what) => { if (r.error) throw new Error(what + ': ' + r.error.message); return r.data }
    ok(await host.sb.from('room_users').insert({ room_id: room.id, user_id: host.user.id, username: 'load0', is_admin: true, display_name: `${code}_load0`, ready_to_start: false }), 'host joins')
    ok(await host.sb.from('live_auction_state').insert({ room_id: room.id, is_active: false }), 'live state')
    ok(await host.sb.rpc('initialize_room_players', { p_room_id: room.id, p_inventory_type: 'IPL' }), 'players')
    for (const p of players.slice(1)) ok(await p.sb.rpc('join_room', { p_room_id: code, p_room_key: '424242' }), 'join')
    for (const p of players) {
      const me = ok(await p.sb.from('room_users').select('id').eq('room_id', room.id).eq('user_id', p.user.id).single(), 'member')
      p.memberId = me.id
      ok(await p.sb.from('room_users').update({ ready_to_start: true }).eq('id', me.id), 'ready')
    }

    // everyone listens to the live state, like the room page
    await Promise.all(players.map((p) => new Promise((resolve, reject) => {
      p.ch = p.sb.channel(`load_${room.id}_${p.i}`).on('postgres_changes', { event: '*', schema: 'public', table: 'live_auction_state', filter: `room_id=eq.${room.id}` }, ({ new: s }) => {
        p.last = s
        if (s.current_bid != null && !p.seen.has(Number(s.current_bid))) p.seen.set(Number(s.current_bid), Date.now())
      }).subscribe((status) => {
        if (status === 'SUBSCRIBED') resolve()
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') reject(new Error('realtime: ' + status))
      })
    })))
    ok(await host.sb.rpc('auction_start_first_lot', { p_room_id: room.id }), 'start')
    const first = ok(await host.sb.from('live_auction_state').select('*').eq('room_id', room.id).single(), 'state')
    for (const p of players) p.last = p.last ?? first
    console.log(`Room ready, lot open at ${first.current_bid / L} L. Bidding for ${SECONDS} s…`)

    // ---- the storm: everyone bids on what they last saw, every 150–700 ms
    const calls = []
    const end = Date.now() + SECONDS * 1000
    await Promise.all(players.map(async (p) => {
      while (Date.now() < end) {
        await sleep(150 + Math.random() * 550)
        const s = p.last
        if (!s || s.top_bidder_id === p.memberId) continue
        const bid = Number(s.current_bid)
        const t0 = Date.now()
        const { error } = await p.sb.rpc('place_auction_bid', { p_room_id: room.id, p_increment: step(bid) })
        calls.push({ who: p.i, amount: bid + step(bid), sent: t0, took: Date.now() - t0, ok: !error, err: error?.message })
      }
    }))
    await sleep(3000) // let the last updates arrive

    // ---- results
    const final = ok(await host.sb.from('live_auction_state').select('current_bid, top_bidder_id').eq('room_id', room.id).single(), 'final')
    const history = await db(async (c) => (await c.query('select amount from bid_history where room_id = $1', [room.id])).rows.map((r) => Number(r.amount)))
    const accepted = calls.filter((c) => c.ok)
    const refused = calls.filter((c) => !c.ok)
    const reasons = {}
    for (const r of refused) reasons[r.err] = (reasons[r.err] ?? 0) + 1
    const delays = []
    let missed = 0
    for (const a of accepted)
      for (const p of players) {
        if (p.i === a.who) continue
        const t = p.seen.get(a.amount)
        if (t == null) missed++
        else delays.push(t - a.sent)
      }
    const sameEnd = players.every((p) => Number(p.last?.current_bid) === Number(final.current_bid))
    const dupes = history.length - new Set(history).size

    console.log(`\nBids sent: ${calls.length} (${(calls.length / SECONDS).toFixed(1)} a second), accepted ${accepted.length}, refused ${refused.length}`)
    for (const [why, n] of Object.entries(reasons)) console.log(`  refused ${n}×: ${why}`)
    console.log(`Bid call time: accepted p50 ${ms(pct(accepted.map((c) => c.took), 50))}, p95 ${ms(pct(accepted.map((c) => c.took), 95))}, max ${ms(Math.max(...accepted.map((c) => c.took)))}`)
    console.log(`Seen by the others after sending: p50 ${ms(pct(delays, 50))}, p95 ${ms(pct(delays, 95))}, max ${ms(Math.max(...delays))}; updates never seen: ${missed} of ${missed + delays.length}`)
    console.log(`Final price ₹${(final.current_bid / L).toFixed(0)} L; every player shows it: ${sameEnd ? 'yes' : 'NO'}`)
    console.log(`Bid history: ${history.length} rows for ${accepted.length} accepted bids, duplicate prices: ${dupes}`)
    const problems = []
    if (!sameEnd) problems.push('players ended on different prices')
    if (history.length !== accepted.length) problems.push('bid history does not match the accepted bids')
    if (dupes) problems.push('two bids were accepted at the same price')
    if (missed > (missed + delays.length) * 0.02) problems.push('more than 2% of bid updates never reached a player')
    if (problems.length) { failed = true; console.log('\nPROBLEMS:\n  ' + problems.join('\n  ')) } else console.log('\nAll consistent.')
    for (const p of players) await p.sb.removeChannel(p.ch)
  } catch (e) {
    failed = true
    console.error('Load test failed:', e.message)
  } finally {
    await cleanup().catch((e) => console.error('cleanup:', e.message))
    console.log('Cleaned up the test users and room.')
    process.exit(failed ? 1 : 0)
  }
})()
