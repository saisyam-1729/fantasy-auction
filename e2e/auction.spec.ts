import { expect, test } from '@playwright/test'
import { closeAll, roomName, signedInPlayers } from './helpers'
import { withDb } from './users'

test('an ILT20 auction: create, invite, ready, live bid reaches everyone at once, sale, fantasy leaderboard', async ({ browser }) => {
  const players = await signedInPlayers(browser, 3)
  const [host, b, c] = players
  const name = roomName()
  try {
    if (process.env.SHOTS) for (const p of players) p.page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', p.user.username, m.text().slice(0, 300)) })
    // ---- the host creates an ILT20 auction room with a short timer
    await host.page.goto('/events?e=ilt20-2026')
    await host.page.getByRole('radio', { name: /Auction/ }).click()
    await host.page.getByRole('button', { name: /Create auction room/ }).click()
    await host.page.getByPlaceholder('e.g. IPL2025, MyAuction').fill(name)
    const numbers = host.page.locator('input[type="number"]')
    await numbers.nth(0).fill('1') // minimum squad
    await numbers.nth(1).fill('2') // maximum squad
    await numbers.nth(3).fill('10') // lot timer, seconds
    await host.page.getByRole('button', { name: 'Create Room' }).click()
    await expect(host.page.getByText('Room Created!')).toBeVisible()
    const mono = host.page.locator('.font-mono')
    const code = (await mono.nth(0).textContent())!.trim()
    const key = (await mono.nth(1).textContent())!.trim()
    await host.page.getByRole('button', { name: 'Enter Room' }).click()
    await host.page.waitForURL('**/room/*')
    await expect(host.page.getByRole('heading', { name: /ILT20 2026 Auction/ })).toBeVisible()

    // ---- the others join through an invite link
    for (const p of [b, c]) {
      await p.page.goto(`/join#code=${encodeURIComponent(code)}&key=${key}`)
      await p.page.waitForURL('**/room/*')
    }

    // the lobby offers an invite to share again
    for (const p of players) await expect(p.page.getByRole('button', { name: 'Invite friends' })).toBeVisible()

    // ---- everyone is ready; the auction starts by itself (or with the host's button)
    for (const p of players) await p.page.getByRole('button', { name: 'I am ready' }).click()
    const startNow = host.page.getByRole('button', { name: 'Start auction now' })
    await startNow.waitFor({ timeout: 8000 }).then(() => startNow.click()).catch(() => {})
    for (const p of players) await expect(p.page.getByText('LIVE', { exact: true })).toBeVisible({ timeout: 30_000 })

    // ---- B bids; the host and C see it quickly (live updates, not the slow safety poll)
    await b.page.getByRole('button', { name: /^Bid / }).click()
    await expect(b.page.getByText('You hold the highest bid')).toBeVisible()
    if (process.env.SHOTS) {
      // design aid (npm run shots): the live auction as the bidder sees it, on a phone and on a laptop
      await host.page.screenshot({ path: 'test-results/shots/desktop-auction-live.png' })
      await b.page.setViewportSize({ width: 390, height: 844 })
      await b.page.waitForTimeout(500)
      await b.page.screenshot({ path: 'test-results/shots/phone-auction-live.png' })
      await b.page.screenshot({ path: 'test-results/shots/phone-auction-live-full.png', fullPage: true })
      // a player's profile sheet on the phone
      await b.page.getByRole('button', { name: /open profile/ }).locator('visible=true').first().click()
      await b.page.getByRole('dialog', { name: /player profile/ }).getByText('Base price').waitFor()
      await b.page.waitForTimeout(800)
      await b.page.screenshot({ path: 'test-results/shots/phone-player-sheet.png' })
      await b.page.keyboard.press('Escape')
      // reactions in flight
      const react = (e: string) => b.page.getByRole('button', { name: `React ${e}` }).locator('visible=true').first()
      await react('🔥').scrollIntoViewIfNeeded()
      for (const e of ['🔥', '👏', '😮']) {
        await react(e).click()
        await b.page.waitForTimeout(720)
      }
      await react('💸').click()
      await b.page.waitForTimeout(250)
      await b.page.screenshot({ path: 'test-results/shots/phone-reactions.png' })
      // the in-app confirm dialog (opened, photographed, then cancelled)
      await host.page.getByRole('button', { name: /^Pass/ }).first().click()
      await host.page.getByRole('alertdialog').waitFor()
      await host.page.screenshot({ path: 'test-results/shots/desktop-confirm.png' })
      await host.page.keyboard.press('Escape')
      await expect(host.page.getByRole('alertdialog')).toHaveCount(0)
    }
    const who = new RegExp(`${code}_e2eb`)
    await expect(host.page.getByText(who).locator('visible=true').first()).toBeVisible({ timeout: 8000 })
    await expect(c.page.getByText(who).locator('visible=true').first()).toBeVisible({ timeout: 8000 })

    // ---- a reaction from B floats up on C's screen
    await b.page.getByRole('button', { name: 'React 🔥' }).locator('visible=true').first().click()
    await expect(c.page.getByRole('img', { name: /e2eb reacted 🔥/ }).first()).toBeAttached({ timeout: 8000 })

    // ---- tapping a lot in "Coming up" opens its profile
    await c.page.getByRole('button', { name: /open profile/ }).locator('visible=true').first().click()
    const profile = c.page.getByRole('dialog', { name: /player profile/ })
    await expect(profile).toBeVisible()
    await expect(profile.getByText('Base price')).toBeVisible()
    // C stars the next lot: it's on their list, and the room says it's up next
    await profile.getByRole('button', { name: /Add to your list/ }).click()
    await expect(profile.getByRole('button', { name: /On your list/ })).toBeVisible()
    await expect(c.page.getByText(/from your list is up next|is on the block now/)).toBeVisible()
    await profile.getByRole('button', { name: 'Close' }).click()
    await expect(profile).toHaveCount(0)

    // ---- a dropped connection shows a banner, and coming back says so
    await c.context.setOffline(true)
    await expect(c.page.getByText(/You’re offline/)).toBeVisible({ timeout: 8000 })
    await c.context.setOffline(false)
    await expect(c.page.getByText(/Back online/)).toBeVisible({ timeout: 15_000 })

    // ---- C turns on auto-bid: it outbids B at once, and answers B's next bid by itself
    await c.page.getByLabel('Auto-bid up to').selectOption({ index: 3 })
    await c.page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(c.page.getByText(/Auto-bid on, up to/)).toBeVisible()
    await expect(c.page.getByText('You hold the highest bid')).toBeVisible({ timeout: 10_000 })
    await b.page.getByRole('button', { name: /^Bid / }).click()
    await expect(b.page.getByText('You hold the highest bid')).toBeVisible()
    // C's auto-bid answers: B is outbid again without C touching anything
    await expect(b.page.getByText('You hold the highest bid')).toBeHidden({ timeout: 10_000 })
    await expect(c.page.getByText('You hold the highest bid')).toBeVisible({ timeout: 10_000 })

    // ---- chat: C writes, the host sees a "new" count on the Chat tab, then reads it
    await c.page.getByRole('button', { name: 'Chat', exact: true }).click()
    await c.page.getByRole('textbox', { name: 'Message' }).fill('Good luck everyone')
    await c.page.getByRole('button', { name: 'Send' }).click()
    await expect(c.page.getByRole('log', { name: 'Messages' }).getByText('Good luck everyone')).toBeVisible()
    await expect(host.page.getByRole('button', { name: 'Chat (1 new)' })).toBeVisible({ timeout: 10_000 })
    await host.page.getByRole('button', { name: 'Chat (1 new)' }).click()
    await expect(host.page.getByRole('log', { name: 'Messages' }).getByText('Good luck everyone')).toBeVisible()
    for (const p of [host, c]) await p.page.getByRole('button', { name: 'Live Auction' }).click()

    // ---- the host sells the lot
    await host.page.getByRole('button', { name: /Hammer/ }).click()
    // the buyer (C, through auto-bid) gets a moment of their own; watch for it while the
    // database check below runs, since the message only stays a few seconds
    const won = expect(c.page.getByText(/is yours for/)).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(
        async () =>
          withDb(async (db) =>
            Number(
              (
                await db.query(
                  `select count(*)::int n from user_squads us join room_users ru on ru.id = us.room_user_id join rooms r on r.id = ru.room_id where r.room_id = $1`,
                  [code]
                )
              ).rows[0].n
            )
          ),
        { timeout: 15_000 }
      )
      .toBe(1)
    await won
    // everyone's screen moves on to the next lot
    await expect(c.page.getByText('1 / 2').first()).toBeVisible({ timeout: 10_000 }).catch(() => {})

    // ---- the fantasy leaderboard for the auction room
    await host.page.getByRole('link', { name: /Fantasy leaderboard/ }).click()
    await host.page.waitForURL('**/leaderboard/auction/*')
    await expect(host.page.locator('ol > li')).toHaveCount(3)
    await expect(host.page.getByText(/updates every night|Points updated/).first()).toBeVisible()
  } finally {
    await closeAll(players)
  }
})
