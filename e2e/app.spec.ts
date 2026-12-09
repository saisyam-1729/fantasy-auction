import { expect, test } from '@playwright/test'
import { login } from './helpers'
import { USERS } from './users'

test('the app is installable: manifest, icons and service worker are served', async ({ request }) => {
  const manifest = await request.get('/manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  const json = await manifest.json()
  expect(json.display).toBe('standalone')
  expect(json.start_url).toBe('/dashboard')
  for (const icon of json.icons as { src: string }[]) expect((await request.get(icon.src)).ok(), icon.src).toBe(true)
  const sw = await request.get('/sw.js')
  expect(sw.ok()).toBe(true)
  expect(await sw.text()).toContain('addEventListener(\'push\'')
})

test('a new user sees the guide on Home and can read Help', async ({ page }) => {
  await login(page, USERS[0])
  await expect(page.getByText('Here’s how to get going')).toBeVisible()
  await expect(page.getByText('App and notifications')).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss the guide' }).click()
  await expect(page.getByText('Here’s how to get going')).toBeHidden()

  await page.getByRole('link', { name: /Help/ }).first().click()
  await expect(page.getByRole('heading', { name: 'How it works' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Waivers (free agency)' })).toBeVisible()
})

test('a first-time player gets a welcome tour once, and a checklist that tracks progress', async ({ page }) => {
  await login(page, USERS[0], { tour: true })
  const tour = page.getByRole('dialog', { name: 'Welcome tour' })
  await expect(tour).toBeVisible()
  await expect(tour.getByText('Fantasy cricket with your friends')).toBeVisible()
  await tour.getByRole('button', { name: 'Next' }).click()
  await expect(tour.getByText('Draft or auction')).toBeVisible()
  await tour.getByRole('button', { name: 'Back' }).click()
  await expect(tour.getByText('Fantasy cricket with your friends')).toBeVisible()
  await tour.getByRole('button', { name: 'Next' }).click()
  await tour.getByRole('button', { name: 'Next' }).click()
  await tour.getByRole('button', { name: 'Next' }).click()
  await expect(tour.getByRole('button', { name: 'Create a room' })).toBeVisible()
  await expect(tour.getByRole('button', { name: 'Join a room' })).toBeVisible()
  await tour.getByRole('button', { name: 'Skip' }).click()
  await expect(tour).toBeHidden()

  // seen once: it does not come back
  await page.reload()
  await expect(page.getByText('Hi, e2ea')).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Welcome tour' })).toHaveCount(0)

  // the checklist shows real progress
  await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toBeVisible()
  await expect(page.getByText('Play your first room')).toBeVisible()
})

test('the profile page shows your record and lets you sign out on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, USERS[0])
  await page.getByRole('link', { name: 'Your profile' }).click()
  await page.waitForURL('**/profile')
  await expect(page.getByRole('heading', { name: 'e2ea' })).toBeVisible()
  await expect(page.getByText(/Your rooms|No rooms yet/).first()).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL('**/auth')
})

test('the festive look is on over the holidays, can be turned off, and is gone after 5 January', async ({ browser }) => {
  const html = (p: import('@playwright/test').Page) => p.locator('html')

  // 20 December: on, with the greeting on Home
  const winter = await browser.newContext()
  const page = await winter.newPage()
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12, 0))
  await login(page, USERS[0])
  await expect(html(page)).toHaveAttribute('data-season', 'xmas')
  await expect(page.getByText('The IPL auction is here')).toBeVisible()

  // a player can switch it off for their device
  await page.getByRole('link', { name: 'Your profile' }).click()
  await page.getByRole('button', { name: 'Turn off' }).click()
  await expect(html(page)).not.toHaveAttribute('data-season', 'xmas')
  await page.getByRole('button', { name: 'Turn on' }).click()
  await expect(html(page)).toHaveAttribute('data-season', 'xmas')
  await winter.close()

  // 6 January: back to the usual look, nothing to switch
  const after = await browser.newContext()
  const later = await after.newPage()
  await later.clock.setFixedTime(new Date(2027, 0, 6, 9, 0))
  await login(later, USERS[0])
  await expect(html(later)).not.toHaveAttribute('data-season', 'xmas')
  await expect(later.getByText('The IPL auction is here')).toHaveCount(0)
  await later.goto('/profile')
  await expect(later.getByText('Festive look')).toHaveCount(0)
  await after.close()
})

test('Home comes back instantly from another tab, and pull-to-refresh reloads it on a phone', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await login(page, USERS[0])
  const rooms = page.locator('section', { has: page.getByRole('heading', { name: 'Your rooms' }) })
  await expect(rooms.getByText(/Nothing yet|Pick an event/).or(rooms.getByRole('link').first())).toBeVisible({ timeout: 20_000 })
  const before = (await rooms.textContent()) ?? ''

  // slow the room lists right down: the remembered view must still show at once
  await page.route('**/rest/v1/draft_rooms**', async (route) => {
    await new Promise((r) => setTimeout(r, 6000))
    await route.continue().catch(() => {})
  })
  await page.getByRole('link', { name: 'Leagues', exact: true }).click()
  await page.waitForURL('**/leagues')
  await page.getByRole('link', { name: 'Fantasy Cricket home' }).click()
  await page.waitForURL('**/dashboard')
  await expect(rooms).toHaveText(before, { timeout: 1500 })
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // pull down from the top with a finger
  await page.evaluate(() => window.scrollTo(0, 0))
  const cdp = await ctx.newCDPSession(page)
  const touch = (type: string, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] } as never)
  const reloaded = page.waitForRequest((r) => r.url().includes('/rest/v1/draft_rooms'), { timeout: 10_000 })
  await touch('touchStart', 140)
  for (let y = 160; y <= 420; y += 20) await touch('touchMove', y)
  await expect(page.getByText('Release to refresh')).toBeVisible()
  await touch('touchEnd', 420)
  await reloaded
  await expect(page.getByText(/Refreshing/)).toHaveCount(0, { timeout: 15_000 })
  await ctx.close()
})
