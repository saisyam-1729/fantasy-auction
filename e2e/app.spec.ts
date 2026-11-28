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
