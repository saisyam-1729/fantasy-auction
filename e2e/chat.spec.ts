import { test, expect } from '@playwright/test'
import { closeAll, roomName, signedInPlayers } from './helpers'
import { withDb } from './users'

/** Room chat extras and host controls: @mention, reactions, removing a message, removing a member. */
test('chat: mention, react, remove a message; host removes a member', async ({ browser }) => {
  const players = await signedInPlayers(browser, 3)
  const [a, b, c] = players
  try {
    // an auction room in its lobby: a hosts, b and c joined
    const roomId = await withDb(async (db) => {
      const ids = (await db.query('select id, email from auth.users where email = any($1)', [players.map((p) => p.user.email)])).rows
      const idOf = (email: string) => ids.find((r) => r.email === email).id as string
      const name = roomName('CHT')
      const room = (await db.query(
        `insert into rooms(room_name, room_id, room_key, admin_user_id, status, max_players, player_inventory_type) values($1, $1, '123456', $2, 'WAITING', 4, 'ILT20_2026') returning id`,
        [name, idOf(a.user.email)]
      )).rows[0].id as string
      for (const p of players) await db.query(`insert into room_users(room_id, user_id, username, display_name, is_admin) values($1, $2, $3, $3, $4)`, [room, idOf(p.user.email), p.user.username, p === a])
      return room
    })
    for (const p of [a, b]) {
      await p.page.goto(`/room/${roomId}`)
      await p.page.getByRole('button', { name: 'Chat', exact: true }).click()
    }
    const log = (p: typeof a) => p.page.getByRole('log', { name: 'Messages' })

    // b mentions a, picking the name from the suggestions
    const box = b.page.getByRole('textbox', { name: 'Message' })
    await box.fill('Nice squad @e2e')
    await b.page.getByRole('button', { name: new RegExp(`^${a.user.username} @${a.user.username}`) }).click()
    await expect(box).toHaveValue(`Nice squad @${a.user.username} `)
    await b.page.getByRole('button', { name: 'Send' }).click()
    await expect(log(a).getByText('@you')).toBeVisible({ timeout: 10_000 })

    // a reacts; b sees it live
    await log(a).getByRole('button', { name: /Nice squad/ }).click()
    await a.page.getByRole('button', { name: 'React 🔥' }).click()
    await expect(log(b).getByRole('button', { name: /🔥 1/ })).toBeVisible({ timeout: 10_000 })

    // the host removes b's message; b sees it go
    await log(a).getByRole('button', { name: /Nice squad/ }).click()
    await a.page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(log(b).getByText('Message removed')).toBeVisible({ timeout: 10_000 })
    await expect(log(b).getByText(/Nice squad/)).toHaveCount(0)

    // the host removes c from the room before the auction
    await a.page.getByRole('button', { name: 'Live Auction' }).click()
    await a.page.getByText('Members and hosts', { exact: true }).click()
    const row = a.page.locator('li', { hasText: c.user.username }).filter({ has: a.page.getByRole('button', { name: 'Remove' }) })
    await row.getByRole('button', { name: 'Remove' }).click()
    await a.page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await expect(a.page.getByText(`${c.user.username} was removed`)).toBeVisible()
    const left = await withDb(async (db) => (await db.query('select count(*)::int n from room_users where room_id = $1', [roomId])).rows[0].n)
    expect(left).toBe(2)
  } finally {
    await closeAll(players)
  }
})
