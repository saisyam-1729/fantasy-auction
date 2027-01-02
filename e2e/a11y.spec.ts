import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { login } from './helpers'
import { USERS } from './users'

/**
 * Accessibility: run axe (WCAG 2.1 A and AA rules) on the main screens, at phone and desktop
 * width and with the festive look both on and off. Fails on any serious or critical problem
 * and prints every problem found, so new screens stay usable with a keyboard and screen reader.
 */
const PAGES: [string, string][] = [
  ['dashboard', '/dashboard'],
  ['events', '/events'],
  ['leagues', '/leagues'],
  ['leaderboard', '/leaderboard'],
  ['help', '/help'],
  ['profile', '/profile'],
  ['draft lobby', '/dev/draft-preview?state=lobby'],
  ['draft picking', '/dev/draft-preview?state=drafting'],
  ['draft done', '/dev/draft-preview?state=done'],
  ['leaderboard board', '/dev/leaderboard-preview'],
  ['recap', '/dev/recap-preview'],
]

async function audit(page: Page, name: string): Promise<string[]> {
  const run = async () => {
    await page.waitForLoadState('networkidle').catch(() => {})
    await page.waitForTimeout(500)
    return new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // falling snow is decoration, hidden from screen readers
      .exclude('.snowfall')
      .analyze()
  }
  // the dev server sometimes reloads a page right after compiling it: check again once it settles
  const { violations } = await run().catch((e: Error) => {
    if (!/Execution context was destroyed|navigation/.test(e.message)) throw e
    return run()
  })
  const lines = violations.map(
    (v) => `${name}: [${v.impact}] ${v.id} - ${v.help} (${v.nodes.length}x) e.g. ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`
  )
  for (const l of lines) console.log(l)
  if (process.env.A11Y_DETAIL) {
    for (const v of violations) for (const n of v.nodes.slice(0, 4)) console.log(`  DETAIL ${name} ${v.id}: ${n.html.slice(0, 160)} :: ${(n.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 260)}`)
  }
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${name}: ${v.id}`)
}

for (const [label, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1366, height: 800 }]] as const) {
  for (const festive of [true, false]) {
    test(`accessibility at ${label} width, festive look ${festive ? 'on' : 'off'}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: size, reducedMotion: 'reduce' })
      const page = await context.newPage()
      await page.addInitScript((on) => localStorage.setItem('festive-look', on ? 'on' : 'off'), festive)
      await page.goto('/auth')
      const problems = await audit(page, 'sign in')
      await login(page, USERS[0])
      for (const [name, path] of PAGES) {
        await page.goto(path)
        problems.push(...(await audit(page, name)))
      }
      await context.close()
      expect(problems, problems.join('\n')).toEqual([])
    })
  }
}
