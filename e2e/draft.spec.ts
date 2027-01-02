import { expect, test, type Page } from '@playwright/test'
import { closeAll, roomName, signedInPlayers, type Player } from './helpers'
import { withDb } from './users'

const TEAMS = 3
const PICKS_EACH = 2

/** The overall pick number shown on the "on the clock" card, e.g. "overall 3 of 6". */
async function overall(page: Page): Promise<number | null> {
  const text = await page.getByText(/overall \d+ of \d+/).first().textContent({ timeout: 2000 }).catch(() => null)
  const m = text?.match(/overall (\d+) of/)
  return m ? Number(m[1]) : null
}

/** Wait until one of the players has the clock, and return them. */
async function whoIsOnTheClock(players: Player[]): Promise<Player> {
  let found: Player | undefined
  await expect
    .poll(
      async () => {
        for (const p of players) {
          if (await p.page.getByText('Your pick!', { exact: true }).first().isVisible().catch(() => false)) {
            found = p
            return true
          }
        }
        return false
      },
      { timeout: 30_000, intervals: [300, 500, 1000] }
    )
    .toBe(true)
  return found!
}

test('a full draft: create, invite, wheel, snake picks, leaderboard, waivers, delete', async ({ browser }) => {
  const players = await signedInPlayers(browser, TEAMS)
  const [host, b, c] = players
  const name = roomName()
  try {
    // ---- the host creates an ILT20 draft room
    await host.page.goto('/events?e=ilt20-2026')
    await host.page.getByRole('radio', { name: /Draft/ }).click()
    await host.page.getByRole('button', { name: /Create draft room/ }).click()
    await host.page.getByPlaceholder('e.g. Friends2026').fill(name)
    await host.page.locator('input[type="number"]').nth(0).fill(String(PICKS_EACH))
    await host.page.locator('input[type="number"]').nth(1).fill(String(TEAMS))
    await host.page.getByRole('button', { name: /Create draft room/ }).last().click()
    await expect(host.page.getByText('Draft room created')).toBeVisible()
    const mono = host.page.locator('.font-mono')
    const code = (await mono.nth(0).textContent())!.trim()
    const key = (await mono.nth(1).textContent())!.trim()
    expect(code).toMatch(new RegExp(`^${name}_\\d+$`))
    expect(key).toMatch(/^\d{6}$/)
    await host.page.getByRole('button', { name: 'Enter draft room' }).click()
    await host.page.waitForURL('**/draft/*')
    const draftUrl = host.page.url()

    // ---- the others join through an invite link
    for (const p of [b, c]) {
      await p.page.goto(`/join#code=${encodeURIComponent(code)}&key=${key}`)
      await p.page.waitForURL('**/draft/*')
      expect(p.page.url()).toBe(draftUrl)
    }
    await expect(host.page.getByRole('heading', { name: `Teams (${TEAMS})` })).toBeVisible()

    // ---- team identity
    await b.page.getByRole('button', { name: /My team/ }).click()
    await b.page.getByLabel('Team name').fill('Bee Hive')
    await b.page.getByRole('button', { name: '🦅' }).click()
    await b.page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(host.page.getByText('🦅 Bee Hive').first()).toBeVisible()

    // ---- the wheel and the start
    const spin = host.page.getByRole('button', { name: 'Spin the wheel' })
    await spin.click()
    await expect(host.page.getByText(/picks 1st/)).toBeVisible()
    await spin.click()
    await expect(host.page.getByRole('button', { name: 'Start draft' })).toBeVisible()
    await host.page.getByRole('button', { name: 'Start draft' }).click()
    for (const p of players) await expect(p.page.getByText(/overall 1 of 6/)).toBeVisible()

    // ---- tapping a player opens their profile: season form, where they stand in this draft, my list
    await host.page.getByRole('button', { name: /open profile/ }).first().click()
    const profile = host.page.getByRole('dialog', { name: /player profile/ })
    await expect(profile).toBeVisible()
    await expect(profile.getByText('Season pts')).toBeVisible()
    await expect(profile.getByText('Available')).toBeVisible()
    await expect(profile.getByRole('button', { name: 'Add to my list' })).toBeVisible()
    await host.page.keyboard.press('Escape')
    await expect(profile).toHaveCount(0)

    // ---- snake picks: whoever is on the clock picks the first available player
    const order: string[] = []
    for (let pick = 1; pick <= TEAMS * PICKS_EACH; pick++) {
      const actor = await whoIsOnTheClock(players)
      order.push(actor.user.username)
      await actor.page.getByRole('button', { name: 'Pick', exact: true }).first().click()
      await actor.page.getByRole('button', { name: 'Confirm' }).click()
      if (pick < TEAMS * PICKS_EACH) {
        // every screen moves on to the next pick (live updates, not a reload)
        for (const p of players) await expect.poll(() => overall(p.page), { timeout: 20_000 }).toBe(pick + 1)
      }
    }
    // snake order: 1,2,3,3,2,1 -> the middle pick of round 1 is the middle pick of round 2
    expect(order[0]).toBe(order[5])
    expect(order[1]).toBe(order[4])
    expect(order[2]).toBe(order[3])
    expect(new Set(order).size).toBe(TEAMS)
    for (const p of players) await expect(p.page.getByText('Draft complete')).toBeVisible({ timeout: 20_000 })
    await expect(host.page.getByText('Latest pick', { exact: false }).first()).toBeVisible()

    // ---- the leaderboard: everyone is on it, team identity shows
    await b.page.getByRole('link', { name: /Leaderboard/ }).last().click()
    await b.page.waitForURL('**/leaderboard/*')
    await expect(b.page.locator('ol > li')).toHaveCount(TEAMS)
    await expect(b.page.getByText('🦅 Bee Hive').first()).toBeVisible()
    await b.page.goBack()

    // ---- the activity feed: picks are listed, and reactions show up live on every screen
    await expect(host.page.getByRole('tab', { name: 'Activity' })).toBeVisible()
    await host.page.getByRole('tab', { name: 'Activity' }).click()
    await expect(host.page.getByText(/picked /).first()).toBeVisible()
    await host.page.getByLabel('Add a reaction').first().click()
    await host.page.getByRole('button', { name: 'React 🔥' }).first().click()
    await expect(host.page.getByRole('button', { name: /🔥 1/ }).first()).toBeVisible()
    await b.page.getByRole('tab', { name: 'Activity' }).click()
    await expect(b.page.getByRole('button', { name: /🔥 1/ }).first()).toBeVisible({ timeout: 30_000 })

    // ---- waivers: the host switches them on, a member files a claim, the host runs it
    await host.page.getByText('Host tools').click()
    await host.page.getByRole('button', { name: 'Switch waivers on' }).click()
    await expect(host.page.getByText('Waivers are on')).toBeVisible()

    await expect(c.page.getByRole('button', { name: /Waivers/ })).toBeVisible({ timeout: 30_000 })
    await c.page.getByRole('button', { name: /Waivers/ }).click()
    await c.page.getByLabel('Player to drop').selectOption({ index: 1 })
    await c.page.getByLabel('Free agent to add').selectOption({ index: 1 })
    await c.page.getByRole('button', { name: 'Add to my list' }).click()
    await c.page.getByRole('button', { name: 'Save claims' }).click()
    await expect(c.page.getByText('Claims saved')).toBeVisible()

    await host.page.getByRole('button', { name: 'Run claims now' }).click()
    await expect(host.page.getByText('1 swap made')).toBeVisible()
    const won = await withDb(async (db) =>
      Number(
        (
          await db.query(
            `select count(*)::int n from draft_waiver_claims w join draft_rooms d on d.id = w.draft_id where d.room_code = $1 and w.status = 'WON'`,
            [code]
          )
        ).rows[0].n
      )
    )
    expect(won).toBe(1)

    // ---- trades: the host switches them on, one team offers a swap, the other accepts
    await host.page.getByRole('button', { name: 'Switch trades on' }).click()
    await expect(host.page.getByText('Trades are on')).toBeVisible()
    await expect(b.page.getByRole('button', { name: /Trades/ })).toBeVisible({ timeout: 30_000 })
    await b.page.getByRole('button', { name: /Trades/ }).click()
    await b.page.getByLabel('Player to give').selectOption({ index: 1 })
    await b.page.getByLabel('Team to trade with').selectOption({ label: c.user.username })
    await b.page.getByLabel('Player to get').selectOption({ index: 1 })
    await b.page.getByRole('button', { name: 'Send proposal' }).click()
    await expect(b.page.getByText('Trade proposed')).toBeVisible()
    await expect(c.page.getByRole('button', { name: /Trades/ })).toBeVisible({ timeout: 30_000 })
    await c.page.getByRole('button', { name: /Trades/ }).click()
    await c.page.getByRole('button', { name: 'Accept' }).click()
    await expect(c.page.getByText('Trade done')).toBeVisible()
    const traded = await withDb(async (db) =>
      Number((await db.query(`select count(*)::int n from draft_trades t join draft_rooms d on d.id = t.draft_id where d.room_code = $1 and t.status = 'ACCEPTED'`, [code])).rows[0].n)
    )
    expect(traded).toBe(1)
    await expect(host.page.getByText(/traded .* to .* for /).first()).toBeVisible({ timeout: 30_000 })

    // ---- a season league: the host starts one and adds this draft, the others join by invite
    await host.page.goto('/leagues')
    await host.page.getByLabel('Name', { exact: true }).fill(name)
    await host.page.getByRole('button', { name: 'Create league' }).click()
    await host.page.waitForURL('**/leagues/*')
    const lmono = host.page.locator('.font-mono')
    const lcode = (await lmono.nth(0).textContent())!.trim()
    const lkey = (await lmono.nth(1).textContent())!.trim()
    const value = await host.page.getByLabel('Room to add').locator('option', { hasText: name }).first().getAttribute('value')
    await host.page.getByLabel('Room to add').selectOption(value!)
    await host.page.getByRole('button', { name: 'Add to league' }).click()
    await expect(host.page.getByText('Room added')).toBeVisible()
    for (const p of [b, c]) {
      await p.page.goto(`/leagues#code=${encodeURIComponent(lcode)}&key=${lkey}`)
      await p.page.waitForURL('**/leagues/*')
    }
    await host.page.reload()
    await expect(host.page.getByRole('table', { name: 'League table' }).locator('tbody tr')).toHaveCount(TEAMS)
    await expect(host.page.getByText('Champion')).toBeVisible()
    // all-time table and head-to-head playoffs (the owner picks the week; three members play a final)
    await expect(host.page.getByRole('heading', { name: 'All-time' })).toBeVisible()
    await expect(host.page.getByRole('table', { name: 'All-time table' }).locator('tbody tr')).toHaveCount(TEAMS)
    await host.page.getByLabel('Playoffs (owner):').selectOption({ index: 1 })
    await expect(host.page.getByText('Final', { exact: true })).toBeVisible({ timeout: 15_000 })
    await b.page.reload()
    await expect(b.page.getByText('Final', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(b.page.getByLabel('Playoffs (owner):')).toHaveCount(0)
    await host.page.getByRole('button', { name: 'Delete league' }).click()
    await host.page.getByRole('button', { name: 'Delete for everyone' }).click()
    await host.page.waitForURL('**/leagues')

    // ---- the draft is on the host's profile, with a finish
    await host.page.goto('/profile')
    await expect(host.page.getByText('Your rooms')).toBeVisible({ timeout: 20_000 })
    await expect(host.page.getByText(/of 3/).first()).toBeVisible()
    if (process.env.SHOTS) {
      await host.page.setViewportSize({ width: 390, height: 844 })
      await host.page.waitForTimeout(400)
      await host.page.screenshot({ path: 'test-results/shots/phone-profile-filled.png', fullPage: true })
      await host.page.setViewportSize({ width: 1280, height: 720 })
    }

    await host.page.goto(draftUrl)
    await host.page.getByText('Host tools').click()

    // ---- the host deletes the draft
    await host.page.getByRole('button', { name: 'Delete draft' }).click()
    await host.page.getByRole('button', { name: 'Delete for everyone' }).click()
    await host.page.waitForURL('**/dashboard')
    const left = await withDb(async (db) => Number((await db.query('select count(*)::int n from draft_rooms where room_code = $1', [code])).rows[0].n))
    expect(left).toBe(0)
  } finally {
    await closeAll(players)
  }
})
