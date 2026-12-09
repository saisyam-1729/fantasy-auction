import { test } from '@playwright/test'
import { login } from './helpers'
import { USERS } from './users'

/**
 * A design aid, not a test: saves full-page screenshots of the main screens at phone and
 * desktop width into test-results/shots. Only runs with SHOTS=1 (npm run shots).
 */
test.skip(!process.env.SHOTS, 'screenshots only on request (SHOTS=1)')

const PAGES: [string, string][] = [
  ['auth', '/auth'],
  ['dashboard', '/dashboard'],
  ['events', '/events'],
  ['leagues', '/leagues'],
  ['leaderboard', '/leaderboard'],
  ['help', '/help'],
  ['profile', '/profile'],
  ['draft-drafting', '/dev/draft-preview?state=drafting'],
  ['draft-lobby', '/dev/draft-preview?state=lobby'],
  ['draft-done', '/dev/draft-preview?state=done'],
]

for (const [label, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1366, height: 800 }]] as const) {
  test(`screens at ${label} width`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1 })
    const page = await context.newPage()
    await page.goto('/auth')
    await page.screenshot({ path: `test-results/shots/${label}-auth.png`, fullPage: false })
    await login(page, USERS[0])
    for (const [name, path] of PAGES.slice(1)) {
      await page.goto(path)
      await page.waitForLoadState('networkidle').catch(() => {})
      await page.waitForTimeout(600)
      await page.screenshot({ path: `test-results/shots/${label}-${name}.png`, fullPage: false })
      if (label === 'phone') {
        const wide = await page.evaluate(() => {
          const w = document.documentElement.clientWidth
          return [...document.querySelectorAll('body *')]
            .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1) })
            .slice(0, 6)
            .map((e) => `${e.tagName}.${String(e.className).slice(0, 70)} right=${Math.round(e.getBoundingClientRect().right)}`)
        })
        if (wide.length) console.log('OVERFLOW', name, JSON.stringify(wide))
      }
    }
    await context.close()
  })
}

test('welcome tour on a phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await login(page, USERS[0], { tour: true })
  // the tour is only for people with no rooms; in a full run the other tests may have made some
  const shown = await page
    .getByRole('dialog', { name: 'Welcome tour' })
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false)
  test.skip(!shown, 'this user already has rooms, so there is no tour to photograph')
  await page.screenshot({ path: 'test-results/shots/phone-tour-1.png' })
  for (let i = 0; i < 3; i++) await page.getByRole('dialog', { name: 'Welcome tour' }).getByRole('button', { name: 'Next' }).click()
  await page.screenshot({ path: 'test-results/shots/phone-tour-4.png' })
  await page.getByRole('button', { name: 'Skip' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'test-results/shots/phone-checklist.png' })
  await context.close()
})
