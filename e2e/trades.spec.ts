import { test, expect } from '@playwright/test'
import { closeAll, roomName, signedInPlayers } from './helpers'
import { withDb } from './users'

/** After an auction, the host switches trades on, one team offers a swap and the other accepts. */
test('auction trades: host switches on, offer, accept, players swap', async ({ browser }) => {
  const players = await signedInPlayers(browser, 2)
  const [a, b] = players
  try {
    // a finished ILT20 auction room: a and b own two players each
    const { roomId, names } = await withDb(async (c) => {
      const ids = (await c.query('select id, email from auth.users where email = any($1)', [[a.user.email, b.user.email]])).rows
      const idOf = (email: string) => ids.find((r) => r.email === email).id as string
      const name = roomName('TRD')
      const room = (await c.query(
        `insert into rooms(room_name, room_id, room_key, admin_user_id, status, max_players, player_inventory_type)
         values($1, $1, '123456', $2, 'WAITING', 4, 'ILT20_2026') returning id`,
        [name, idOf(a.user.email)]
      )).rows[0].id as string
      const ru: string[] = []
      for (const p of [a, b]) ru.push((await c.query(`insert into room_users(room_id, user_id, username, is_admin) values($1, $2, $3, $4) returning id`, [room, idOf(p.user.email), p.user.username, p === a])).rows[0].id)
      await c.query(`insert into live_auction_state(room_id, is_active) values($1, false) on conflict (room_id) do update set is_active = false`, [room])
      const inv = (await c.query(`select id, player_name from player_inventory where inventory_type = 'ILT20_2026' order by base_price desc, player_name limit 4`)).rows
      for (const [i, p] of inv.entries()) {
        const lot = (await c.query(`insert into room_players(room_id, player_inventory_id, status, sold_price, sold_to_user_id) values($1, $2, 'SOLD', 2000000, $3) returning id`, [room, p.id, ru[i % 2]])).rows[0].id
        await c.query(`insert into user_squads(room_user_id, player_id, purchase_price) values($1, $2, 2000000)`, [ru[i % 2], lot])
      }
      return { roomId: room, names: inv.map((p) => p.player_name as string) }
    })
    const [aGives, bGives] = [names[0], names[1]]

    await a.page.goto(`/leaderboard/auction/${roomId}`)
    await a.page.getByRole('button', { name: 'Switch trades on' }).click()
    await expect(a.page.getByRole('button', { name: 'Switch trades off' })).toBeVisible()
    const opt = async (labelText: string, starts: string) => {
      const sel = a.page.getByLabel(labelText)
      const value = await sel.locator('option').filter({ hasText: starts }).first().getAttribute('value')
      await sel.selectOption(value!)
    }
    await opt('You give', aGives)
    await opt('With team', b.user.username)
    await opt('You get', bGives)
    await a.page.getByRole('button', { name: 'Send offer' }).click()
    await expect(a.page.getByText('Offer sent')).toBeVisible()

    await b.page.goto(`/leaderboard/auction/${roomId}`)
    await expect(b.page.getByText(`offers ${aGives} for your ${bGives}`)).toBeVisible()
    await b.page.getByRole('button', { name: 'Accept' }).click()
    await expect(b.page.getByText('Trade done')).toBeVisible()
    await expect(b.page.getByText('Done deals')).toBeVisible()

    const owners = await withDb(async (c) =>
      (await c.query(
        `select pi.player_name, ru.username from user_squads us join room_users ru on ru.id = us.room_user_id join room_players rp on rp.id = us.player_id
         join player_inventory pi on pi.id = rp.player_inventory_id where ru.room_id = $1`,
        [roomId]
      )).rows
    )
    const ownerOf = (n: string) => owners.find((o) => o.player_name === n)?.username
    expect(ownerOf(aGives)).toBe(b.user.username)
    expect(ownerOf(bGives)).toBe(a.user.username)

    // ---- the host marks a player injured; the other member sees the badge
    for (const p of [a, b]) {
      await p.page.goto(`/room/${roomId}`)
      await p.page.getByRole('button', { name: 'All Players' }).click()
    }
    await a.page.getByRole('button', { name: new RegExp(`^${names[2]}`) }).first().click()
    await a.page.getByLabel('Availability note').fill('hamstring')
    await a.page.getByRole('button', { name: 'Injured', exact: true }).click()
    await expect(a.page.getByRole('button', { name: 'Fit again' })).toBeVisible()
    await a.page.keyboard.press('Escape')
    await expect(b.page.getByText('✚ Injured').first()).toBeVisible({ timeout: 10_000 })
  } finally {
    await closeAll(players)
  }
})
