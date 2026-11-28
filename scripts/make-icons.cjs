/**
 * Draw the app icons (public/icons/*.png) with a headless browser. Run once, or again to
 * change the design:   node scripts/make-icons.cjs
 * Uses your installed Chrome (set E2E_CHANNEL= to use Playwright's Chromium instead).
 */
const fs = require('fs')
const path = require('path')
const { chromium } = require('@playwright/test')

const out = path.join(__dirname, '..', 'public', 'icons')
fs.mkdirSync(out, { recursive: true })

/** `pad` keeps the artwork inside the safe zone for maskable icons. */
const html = (size, pad) => `<!doctype html><html><body style="margin:0">
<div style="width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;
 background:radial-gradient(circle at 30% 25%,#4f46e5 0,#1e1b4b 55%,#020617 100%);">
  <div style="font-size:${Math.round((size - 2 * pad) * 0.62)}px;line-height:1;filter:drop-shadow(0 ${Math.round(size / 40)}px ${Math.round(size / 30)}px rgba(0,0,0,.5))">🏏</div>
</div></body></html>`

const icons = [
  { file: 'icon-192.png', size: 192, pad: 8 },
  { file: 'icon-512.png', size: 512, pad: 20 },
  { file: 'icon-maskable-512.png', size: 512, pad: 90 },
  { file: 'apple-touch-icon.png', size: 180, pad: 0 },
]

;(async () => {
  const channel = process.env.E2E_CHANNEL === undefined ? 'chrome' : process.env.E2E_CHANNEL || undefined
  const browser = await chromium.launch({ channel })
  const page = await browser.newPage()
  for (const i of icons) {
    await page.setViewportSize({ width: i.size, height: i.size })
    await page.setContent(html(i.size, i.pad))
    await page.screenshot({ path: path.join(out, i.file) })
    console.log('wrote', i.file)
  }
  await browser.close()
})().catch((e) => {
  console.error('FAILED:', e.message)
  process.exit(1)
})
