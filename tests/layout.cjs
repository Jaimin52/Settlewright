// Read-only visual smoke test. All sample records live in a disposable SQLite database.
const serve = require('./serve.cjs')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')

async function check() {
  const service = await serve()
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH })
    const page = await browser.newPage({
      viewport: { width: 1440, height: 930 },
      reducedMotion: 'reduce',
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(10000)
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    async function inspect(label) {
      for (const width of [1440, 1024, 390, 320]) {
        await page.setViewportSize({ width, height: width === 1440 ? 930 : 844 })
        await page.evaluate(() => document.fonts.ready)
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth
        )
        assert.ok(
          overflow <= 0,
          label + ' extends ' + overflow + ' pixels beyond the ' + width + 'px viewport'
        )
        if (process.env.RF_SCREEN && [1440, 390].includes(width)) {
          await page.mouse.move(0, 0)
          await page.screenshot({
            path: process.env.RF_SCREEN + label + '-' + width + '.png',
            fullPage: true,
            animations: 'disabled',
          })
        }
      }
      await page.setViewportSize({ width: 1440, height: 930 })
      console.log('PASS · ' + label + ' at 1440, 1024, 390, and 320px')
    }
    await page.goto(service.url)
    await page.locator('.payment-graphic').waitFor()
    await inspect('Welcome')
    await click('Sign in')
    await inspect('Login')
    await click('Close')
    await click('Try the demo')
    await page.locator('.focus').waitFor()
    await inspect('Personal')
    await page.getByLabel('Switch workspace').selectOption({ label: 'Northline Studio' })
    await page.getByText('Workspace overview').waitFor()
    for (const name of [
      'Home',
      'Invoices',
      'Payments',
      'Support',
      'Reconcile',
      'Settlements',
      'Ledger',
      'Reports',
      'Team',
      'Activity',
    ]) {
      await page.locator('aside nav').getByRole('button', { name, exact: true }).click()
      await page
        .locator('.headline h1')
        .filter({ hasText: name === 'Home' ? 'Workspace overview' : name })
        .waitFor()
      if (name === 'Ledger') await page.locator('.pager').waitFor()
      await inspect(name)
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await service.close()
  }
}
check().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
