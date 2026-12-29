/**
 * Load the IPL squads after the IPL auction, as a new season's player list for auctions
 * and drafts (inventory_type and draft pool `IPL_<season>`). The 2026 list and every room
 * built on it stay as they are.
 *
 *   npm run import:ipl-squads -- "C:\path\to\IPL-2027.xlsx"            check only (nothing written)
 *   npm run import:ipl-squads -- "C:\path\to\IPL-2027.xlsx" --apply    write it
 *   options: --season 2027 (default), --rollback (do everything, then undo: a full rehearsal)
 *
 * The sheet needs a player name and team column; role and base price (crores, like the 2026
 * sheet's "Set") are taken from the 2026 list by name when missing. Teams may be codes (CSK)
 * or full names (Chennai Super Kings).
 *
 * Players are matched by name, so re-running with a corrected sheet updates them in place:
 * team, role and price change; a player no longer in the sheet is removed unless a room
 * already uses him. Photos carry over from the 2026 list. The ESPN points source moves to
 * the new list, so its auction and draft rooms get the season's points.
 *
 * Afterwards: commit lib/iplSquads.generated.json (written by --apply) and deploy, so the
 * Events page opens IPL <season>.
 */
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')
const { Client } = require('pg')
const dbUrl = require('./dbUrl.cjs')

const args = process.argv.slice(2)
const flag = (f) => args.includes(f)
const opt = (f, d) => (args.includes(f) ? args[args.indexOf(f) + 1] : d)
const file = args.find((a) => !a.startsWith('--') && a !== opt('--season'))
const season = opt('--season', '2027')
const apply = flag('--apply') || flag('--rollback')
const rollback = flag('--rollback')
const TYPE = `IPL_${season}`

const TEAMS = {
  CSK: 'chennai super kings', MI: 'mumbai indians', RCB: 'royal challengers bengaluru', KKR: 'kolkata knight riders',
  DC: 'delhi capitals', SRH: 'sunrisers hyderabad', RR: 'rajasthan royals', PBKS: 'punjab kings',
  LSG: 'lucknow super giants', GT: 'gujarat titans',
}
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim()
function teamCode(t) {
  const n = norm(t)
  if (!n) return null
  const code = n.toUpperCase().replace(/\s/g, '')
  if (TEAMS[code]) return code
  if (n === 'royal challengers bangalore' || n === 'kings xi punjab') return n.startsWith('royal') ? 'RCB' : 'PBKS'
  return Object.keys(TEAMS).find((k) => TEAMS[k] === n) ?? null
}
function roleCode(r) {
  const n = norm(r)
  if (!n) return null
  if (/wk|wicket|keeper/.test(n)) return 'WK'
  if (/all/.test(n)) return 'ALL'
  if (/bowl/.test(n)) return 'BOWL'
  if (/bat/.test(n)) return 'BAT'
  return null
}
const ROLE_NAME = { BAT: 'Batter', BOWL: 'Bowler', ALL: 'All-rounder', WK: 'WK-Batter' }
const slug = (name) => norm(name).replace(/\s/g, '-')

function readSheet(p) {
  const wb = XLSX.readFile(p)
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '', raw: false })
  const get = (row, names) => {
    const m = {}
    for (const k of Object.keys(row)) m[norm(k)] = row[k]
    for (const n of names) if (String(m[norm(n)] ?? '').trim()) return String(m[norm(n)]).trim()
    return ''
  }
  return rows.map((row, i) => ({
    line: i + 2,
    name: get(row, ['Player Name', 'Player', 'Name']).replace(/\s+/g, ' '),
    teamRaw: get(row, ['Team', 'IPL Team', 'Franchise']),
    roleRaw: get(row, ['Player Type', 'Type', 'Role']),
    priceRaw: get(row, ['Base Price', 'Set', 'Base', 'Price']),
  })).filter((r) => r.name)
}

;(async () => {
  if (!file || !fs.existsSync(file)) {
    console.error('Give the squads spreadsheet: npm run import:ipl-squads -- "C:\\path\\to\\IPL-2027.xlsx" [--apply]')
    process.exit(1)
  }
  const sheet = readSheet(path.resolve(file))
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } })
  await c.connect()
  const problems = []
  try {
    const old = (await c.query(`select player_name, team, player_type, base_price, image_url, country from player_inventory where inventory_type='IPL'`)).rows
    const oldBy = new Map(old.map((o) => [norm(o.player_name), o]))

    // ---- check the sheet
    const players = []
    const seen = new Set()
    for (const r of sheet) {
      const prev = oldBy.get(norm(r.name))
      const team = teamCode(r.teamRaw)
      const role = roleCode(r.roleRaw) ?? (prev ? prev.player_type : null)
      const cr = parseFloat(r.priceRaw.replace(/[^0-9.]/g, ''))
      const price = Number.isFinite(cr) && cr > 0 ? Math.round(cr * 1e7) : prev ? Number(prev.base_price) : null
      if (!team) problems.push(`line ${r.line}: ${r.name}: unknown team "${r.teamRaw}"`)
      if (!role) problems.push(`line ${r.line}: ${r.name}: no role (and not in the 2026 list)`)
      if (price == null) problems.push(`line ${r.line}: ${r.name}: no base price (and not in the 2026 list)`)
      if (seen.has(norm(r.name))) problems.push(`line ${r.line}: ${r.name}: listed twice`)
      seen.add(norm(r.name))
      players.push({ name: r.name, team, role, price, image: prev?.image_url ?? null, country: prev?.country ?? null, prev })
    }

    const byTeam = {}
    for (const p of players) byTeam[p.team ?? '?'] = (byTeam[p.team ?? '?'] ?? 0) + 1
    const moved = players.filter((p) => p.prev && p.prev.team !== p.team)
    const added = players.filter((p) => !p.prev)
    const gone = old.filter((o) => !seen.has(norm(o.player_name)))
    console.log(`IPL ${season}: ${players.length} players in the sheet`)
    console.log('  per team: ' + Object.entries(byTeam).sort().map(([t, n]) => `${t} ${n}`).join(', '))
    console.log(`  new to the list: ${added.length}${added.length ? ' (' + added.slice(0, 15).map((p) => p.name).join(', ') + (added.length > 15 ? ', ...' : '') + ')' : ''}`)
    console.log(`  changed team: ${moved.length}${moved.length ? ' (' + moved.slice(0, 15).map((p) => `${p.name} ${p.prev.team}->${p.team}`).join(', ') + (moved.length > 15 ? ', ...' : '') + ')' : ''}`)
    console.log(`  in 2026 but not in this sheet: ${gone.length}`)
    // a "new" name close to a 2026 name is probably a spelling difference
    for (const p of added) {
      const words = norm(p.name).split(' ')
      const near = old.filter((o) => {
        const w = norm(o.player_name).split(' ')
        return w[w.length - 1] === words[words.length - 1] && w[0][0] === words[0][0] && !seen.has(norm(o.player_name))
      })
      if (near.length) console.log(`  check spelling: "${p.name}" vs 2026 "${near.map((n) => n.player_name).join('", "')}"`)
    }
    if (Object.keys(byTeam).filter((t) => t !== '?').length !== 10) problems.push(`expected 10 teams, found ${Object.keys(byTeam).length}`)
    if (problems.length) {
      console.log('\nFix these in the sheet first:\n  ' + problems.join('\n  '))
      process.exitCode = 1
      return
    }
    if (!apply) {
      console.log('\nLooks good. Nothing written: run again with --apply to load it.')
      return
    }

    // ---- write it, all or nothing
    await c.query('begin')
    for (const p of players) {
      await c.query(
        `insert into player_inventory (inventory_type, player_id, player_name, player_type, base_price, image_url, team, country)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (inventory_type, player_id) do update set player_name = excluded.player_name, player_type = excluded.player_type,
           base_price = excluded.base_price, team = excluded.team,
           image_url = coalesce(player_inventory.image_url, excluded.image_url), country = coalesce(player_inventory.country, excluded.country)`,
        [TYPE, `ipl${season}-${slug(p.name)}`, p.name, p.role, p.price, p.image, p.team, p.country]
      )
    }
    const keepIds = players.map((p) => `ipl${season}-${slug(p.name)}`)
    const dropInv = await c.query(
      `delete from player_inventory pi where inventory_type = $1 and player_id <> all($2::text[])
         and not exists (select 1 from room_players rp where rp.player_inventory_id = pi.id) returning player_name`,
      [TYPE, keepIds]
    )
    const keptInv = await c.query(`select count(*)::int n from player_inventory where inventory_type = $1 and player_id <> all($2::text[])`, [TYPE, keepIds])

    // draft pool: same players, matched by name
    const pool = (await c.query(`select id, player_name from draft_pool_players where pool = $1`, [TYPE])).rows
    const poolBy = new Map(pool.map((d) => [norm(d.player_name), d.id]))
    let sort = Number((await c.query(`select coalesce(max(sort_no), 0) n from draft_pool_players where pool = $1`, [TYPE])).rows[0].n)
    for (const p of [...players].sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name))) {
      const id = poolBy.get(norm(p.name))
      if (id) await c.query(`update draft_pool_players set player_name = $2, team = $3, role = $4, image_url = coalesce(image_url, $5) where id = $1`, [id, p.name, p.team, ROLE_NAME[p.role], p.image])
      else await c.query(`insert into draft_pool_players (pool, sort_no, team, player_name, role, image_url) values ($1, $2, $3, $4, $5, $6)`, [TYPE, ++sort, p.team, p.name, ROLE_NAME[p.role], p.image])
    }
    const dropPool = await c.query(
      `delete from draft_pool_players dp where pool = $1 and lower(player_name) <> all($2::text[])
         and not exists (select 1 from draft_picks pk where pk.player_id = dp.id) and not exists (select 1 from player_points pp where pp.player_id = dp.id)
       returning player_name`,
      [TYPE, players.map((p) => p.name.toLowerCase())]
    )

    // the season's points follow the new list
    const src = await c.query(`update fantasy_sources set pool = $1 where pool = 'IPL' and not exists (select 1 from fantasy_sources where pool = $1) returning pool`, [TYPE])

    console.log(`\nWrote ${players.length} players to ${TYPE} (auction list and draft pool).`)
    if (dropInv.rowCount || dropPool.rowCount) console.log(`  removed ${dropInv.rowCount + dropPool.rowCount} rows of players no longer in the sheet`)
    if (keptInv.rows[0].n) console.log(`  kept ${keptInv.rows[0].n} players no longer in the sheet: rooms already use them`)
    if (src.rowCount) console.log(`  ESPN points now go to ${TYPE}`)

    if (rollback) {
      await c.query('rollback')
      console.log('\n--rollback: undone, nothing changed.')
      return
    }
    await c.query('commit')
    const teams = new Set(players.map((p) => p.team)).size
    fs.writeFileSync(path.join(__dirname, '..', 'lib', 'iplSquads.generated.json'), JSON.stringify({ season: Number(season), players: players.length, teams }, null, 2) + '\n')
    console.log('Updated lib/iplSquads.generated.json: commit it and deploy so the Events page opens IPL ' + season + '.')
  } catch (e) {
    try { await c.query('rollback') } catch {}
    console.error('Failed, nothing written:', e.message)
    process.exitCode = 1
  } finally {
    await c.end()
  }
})()
