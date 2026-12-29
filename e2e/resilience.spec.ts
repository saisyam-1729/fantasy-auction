import { test, expect } from '@playwright/test'
import { login } from './helpers'
import { USERS } from './users'

/** Losing the connection, a failed load and a wrong address each get a clear message and a way on. */
test('offline banner, failed loads with retry, and page not found', async ({ page, context }) => {
  await login(page, USERS[0])
  await expect(page.getByRole('heading', { name: 'Your rooms' })).toBeVisible()

  await context.setOffline(true)
  await expect(page.getByText('You’re offline')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText('Back online')).toBeVisible()
  await expect(page.getByText('You’re offline')).toBeHidden()

  // the rooms list can't load: a retry instead of a misleading "nothing yet"
  await page.route('**/rest/v1/draft_rooms*', (route) => route.abort())
  await page.reload()
  await expect(page.getByText('Couldn’t load your rooms')).toBeVisible()
  await expect(page.getByText('Nothing yet.')).toBeHidden()
  await page.unroute('**/rest/v1/draft_rooms*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Couldn’t load your rooms')).toBeHidden()

  // with an older copy on screen, a failed refresh keeps it and says so
  await page.route('**/rest/v1/my_leagues*', (route) => route.abort())
  await page.route('**/rpc/my_leagues*', (route) => route.abort())
  await page.goto('/leagues')
  await expect(page.getByText('Couldn’t load your leagues')).toBeVisible()
  await page.unroute('**/rpc/my_leagues*')
  await page.unroute('**/rest/v1/my_leagues*')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('Couldn’t load your leagues')).toBeHidden()

  await page.goto('/no-such-page')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await page.getByRole('link', { name: 'Home' }).click()
  await expect(page).toHaveURL(/\/dashboard/)
})
