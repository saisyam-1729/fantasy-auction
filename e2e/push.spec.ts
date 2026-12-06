import { createECDH, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { login, roomName } from './helpers'
import { USERS, withDb } from './users'

/*
 * Automated browsers cannot register with a real push service, so these tests cover everything
 * around it with stand-ins:
 *   1. the app's side: turning notifications on saves a device, a draft pick on another screen
 *      makes the server pick the right person once per pick, and turning them off removes it;
 *   2. the service worker's side: its push handler turns a message into the right notification
 *      and its click handler opens the right page. Automated Chrome has no notification
 *      service, so the test replaces showNotification / openWindow and checks what they receive.
 * Whether a real phone receives the message is for a manual check after deploying.
 * Step 1 needs SUPABASE_SERVICE_ROLE_KEY in .env.local (the server uses it to find who to notify);
 * without it that part is skipped and only the device and preference steps run.
 */

const b64url = (b: Buffer) => b.toString('base64url')

/** Whether the dev server can use the service role (it reads .env.local itself). */
const hasServiceKey = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) || (existsSync('.env.local') && /^SUPABASE_SERVICE_ROLE_KEY=.+/m.test(readFileSync('.env.local', 'utf8')))

/** A fake push subscription with real-looking keys, installed before the app's own code runs. */
async function stubPushManager(page: Page) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const keys = { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) }
  await page.addInitScript((k) => {
    const STORE = '__e2e_push_endpoint'
    const make = (endpoint: string) => ({
      endpoint,
      toJSON: () => ({ endpoint, keys: k }),
      unsubscribe: async () => {
        localStorage.removeItem(STORE)
        return true
      },
    })
    PushManager.prototype.subscribe = async function () {
      const endpoint = 'https://push.example.invalid/e2e/' + Math.random().toString(36).slice(2)
      localStorage.setItem(STORE, endpoint)
      return make(endpoint) as unknown as PushSubscription
    }
    PushManager.prototype.getSubscription = async function () {
      const endpoint = localStorage.getItem(STORE)
      return endpoint ? (make(endpoint) as unknown as PushSubscription) : null
    }
  }, keys)
}

test('notifications: turn on, "your pick" reaches the server chain once per pick, turn off', async ({ browser }) => {
  test.setTimeout(240_000)
  const [a, b, c] = USERS
  const ctxA = await browser.newContext({ permissions: ['notifications'] })
  const ctxB = await browser.newContext()
  const ctxC = await browser.newContext()
  const [pa, pb, pc] = await Promise.all([ctxA.newPage(), ctxB.newPage(), ctxC.newPage()])
  try {
    await stubPushManager(pa)
    await login(pa, a)
    await login(pb, b)
    await login(pc, c)

    // ---- A turns notifications on and chooses what to get
    // the first-time guide only shows for users with no rooms yet (earlier tests may have made some)
    const dismiss = pa.getByRole('button', { name: 'Dismiss the guide' })
    if (await dismiss.isVisible()) await dismiss.click()
    await expect(pa.getByRole('button', { name: 'Turn on' })).toBeVisible({ timeout: 20_000 })
    await pa.getByRole('button', { name: 'Turn on' }).click()
    await expect(pa.getByRole('button', { name: 'Turn off' })).toBeVisible({ timeout: 20_000 })
    await expect(pa.getByLabel(/It’s my pick/)).toBeChecked()
    await pa.getByLabel(/Waivers and trades/).uncheck()
    await expect
      .poll(async () => withDb(async (db) => (await db.query(`select s.prefs from push_subscriptions s join auth.users u on u.id = s.user_id where u.email = $1`, [a.email])).rows[0]?.prefs), { timeout: 10_000 })
      .toEqual({ turn: true, recap: true, waivers: false, auction: true })

    // ---- a 3 person, 2 pick draft
    const name = roomName()
    await pa.goto('/events?e=ilt20-2026')
    await pa.getByRole('radio', { name: /Draft/ }).click()
    await pa.getByRole('button', { name: /Create draft room/ }).click()
    await pa.getByPlaceholder('e.g. Friends2026').fill(name)
    await pa.locator('input[type="number"]').nth(0).fill('2')
    await pa.locator('input[type="number"]').nth(1).fill('3')
    await pa.getByRole('button', { name: /Create draft room/ }).last().click()
    const mono = pa.locator('.font-mono')
    const code = (await mono.nth(0).textContent())!.trim()
    const key = (await mono.nth(1).textContent())!.trim()
    await pa.getByRole('button', { name: 'Enter draft room' }).click()
    await pa.waitForURL('**/draft/*')
    for (const p of [pb, pc]) {
      await p.goto(`/join#code=${encodeURIComponent(code)}&key=${key}`)
      await p.waitForURL('**/draft/*')
    }
    await expect(pa.getByRole('heading', { name: 'Teams (3)' })).toBeVisible()
    await pa.getByRole('button', { name: 'Spin the wheel' }).click()
    await expect(pa.getByText(/picks 1st/)).toBeVisible()
    await pa.getByRole('button', { name: 'Spin the wheel' }).click()
    await pa.getByRole('button', { name: 'Start draft' }).click()

    const pages = [pa, pb, pc]
    for (let pick = 1; pick <= 6; pick++) {
      let actor = pa
      await expect
        .poll(
          async () => {
            for (const p of pages) {
              if (await p.getByText('Your pick!', { exact: true }).first().isVisible().catch(() => false)) {
                actor = p
                return true
              }
            }
            return false
          },
          { timeout: 30_000 }
        )
        .toBe(true)
      await actor.getByRole('button', { name: 'Pick', exact: true }).first().click()
      await actor.getByRole('button', { name: 'Confirm' }).click()
      if (pick < 6) for (const p of pages) await expect(p.getByText(new RegExp(`overall ${pick + 1} of 6`))).toBeVisible({ timeout: 20_000 })
    }
    for (const p of pages) await expect(p.getByText('Draft complete')).toBeVisible({ timeout: 20_000 })

    // ---- A was on the clock right after somebody else's pick: the server picked A, once per pick
    if (hasServiceKey) await expect
      .poll(
        async () =>
          withDb(async (db) =>
            (await db.query(`select s.key from push_sent s join auth.users u on u.id = s.user_id where u.email = $1 and s.key like 'turn:%' order by s.key`, [a.email])).rows.map((r) => r.key as string)
          ),
        { timeout: 20_000 }
      )
      .not.toEqual([])
    if (hasServiceKey) {
      const keys = await withDb(async (db) => (await db.query(`select s.key from push_sent s join auth.users u on u.id = s.user_id where u.email = $1 and s.key like 'turn:%'`, [a.email])).rows.map((r) => r.key as string))
      expect(new Set(keys).size).toBe(keys.length) // once per pick
      const others = await withDb(async (db) => Number((await db.query(`select count(*)::int n from push_sent s join auth.users u on u.id = s.user_id where u.email = any($1)`, [[b.email, c.email]])).rows[0].n))
      expect(others).toBe(0) // B and C have no device, so nothing is claimed for them
    }

    // ---- turning notifications off removes the device
    await pa.goto('/dashboard')
    await pa.getByRole('button', { name: 'Turn off' }).click()
    await expect(pa.getByRole('button', { name: 'Turn on' })).toBeVisible({ timeout: 20_000 })
    const left = await withDb(async (db) => Number((await db.query(`select count(*)::int n from push_subscriptions s join auth.users u on u.id = s.user_id where u.email = $1`, [a.email])).rows[0].n))
    expect(left).toBe(0)
  } finally {
    await Promise.all([ctxA.close(), ctxB.close(), ctxC.close()])
  }
})

test('the service worker shows the pushed message and opens the right page when it is tapped', async ({ browser }) => {
  const context = await browser.newContext({ permissions: ['notifications'] })
  const page = await context.newPage()
  try {
    await login(page, USERS[0])
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
    })
    const sw = context.serviceWorkers().find((w) => w.url().endsWith('/sw.js')) ?? (await context.waitForEvent('serviceworker'))

    const result = await sw.evaluate(async () => {
      const g = self as unknown as {
        registration: { showNotification: (title: string, options?: Record<string, unknown>) => Promise<void> }
        dispatchEvent: (e: Event) => boolean
      }
      const shown: { title: string; options: Record<string, unknown> }[] = []
      const opened: string[] = []
      const closed: string[] = []
      // stand-ins for what the browser would do
      g.registration.showNotification = async (title, options) => {
        shown.push({ title, options: options ?? {} })
      }
      // `clients` is a getter on the worker's prototype; an own property shadows it
      Object.defineProperty(self, 'clients', {
        configurable: true,
        value: {
          matchAll: async () => [],
          openWindow: async (url: string) => {
            opened.push(url)
            return null
          },
          claim: async () => {},
        },
      })

      const push = (data: unknown) => {
        // @ts-expect-error PushEvent exists in a service worker
        g.dispatchEvent(new PushEvent('push', { data: typeof data === 'string' ? data : JSON.stringify(data) }))
      }
      push({ title: '🥇 ILT20 2026: your daily recap', body: '1st of 3 · +40 pts today', url: '/leaderboard', tag: 'recap-test' })
      push({ title: 'Evil', body: 'x', url: 'https://evil.example/phish' }) // an absolute address must not be followed
      push('not json at all') // a broken message must still show something sensible
      await new Promise((r) => setTimeout(r, 300))

      // tapping a notification opens its page (a plain event is enough: the handler only reads
      // event.notification and calls event.waitUntil)
      const pending: Promise<unknown>[] = []
      for (const url of ['/leaderboard', '/dashboard']) {
        const ev = new Event('notificationclick') as Event & { notification: unknown; waitUntil: (p: Promise<unknown>) => void }
        ev.notification = { data: { url }, close: () => closed.push(url) }
        ev.waitUntil = (p) => pending.push(p)
        g.dispatchEvent(ev)
      }
      await Promise.all(pending)
      return { shown, opened, closed }
    })

    expect(result.shown).toHaveLength(3)
    expect(result.shown[0]).toMatchObject({
      title: '🥇 ILT20 2026: your daily recap',
      options: { body: '1st of 3 · +40 pts today', tag: 'recap-test', icon: '/icons/icon-192.png', data: { url: '/leaderboard' } },
    })
    expect((result.shown[1].options.data as { url: string }).url).toBe('/dashboard') // off-site address replaced by Home
    expect(result.shown[2].title).toBe('Fantasy Cricket')
    expect(result.opened).toEqual(['/leaderboard', '/dashboard'])
    expect(result.closed).toEqual(['/leaderboard', '/dashboard'])
  } finally {
    await context.close()
  }
})
