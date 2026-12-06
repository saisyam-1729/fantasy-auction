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
