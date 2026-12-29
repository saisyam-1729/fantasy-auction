import { test, expect } from '@playwright/test'
import { login } from './helpers'
import { USERS } from './users'

/** A practice auction runs against computer teams in the browser and ends with results. */
test('practice auction: bid, computer teams answer, pass, results', async ({ page }) => {
  await login(page, USERS[0])
  await page.goto('/events?e=ipl-2026')
  await page.getByRole('link', { name: /Practice against computer teams/ }).click()
  await expect(page.getByRole('heading', { name: 'Practice auction' })).toBeVisible()
  await page.getByRole('tab', { name: 'Quick' }).click()
  await page.getByRole('button', { name: 'Start practice' }).click()

  // the first lot opens; you bid, and a computer team usually answers within a few seconds
  const bid = page.getByRole('button', { name: /^Bid ₹/ })
  await expect(bid).toBeEnabled({ timeout: 15_000 })
  await bid.click()
  await expect(page.getByText('You hold the highest bid')).toBeVisible()
  await expect(page.getByText(/ leads$/)).toBeVisible({ timeout: 15_000 })

  // passing settles the lot among the computer teams and moves on
  await page.getByRole('button', { name: 'Pass' }).click()
  await expect(page.getByText(/^Lot 2 of /)).toBeVisible()

  await page.getByRole('button', { name: 'Skip to the end' }).click()
  await expect(page.getByRole('heading', { name: 'Practice results' })).toBeVisible()
  await expect(page.getByRole('row', { name: /Chennai Chargers/ })).toBeVisible()
  await page.getByRole('button', { name: 'Practice again' }).click()
  await expect(page.getByRole('button', { name: 'Start practice' })).toBeVisible()
})
