// Run only on a loopback Compose deployment. Creates one synthetic account.
// Messages are fetched by recipient. Never print credentials or verification codes.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
async function run(app = 'http://127.0.0.1:4280', inbox = 'http://127.0.0.1:8025') {
  for (const url of [app, inbox]) assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
  const address = 'sw-check-' + crypto.randomUUID().slice(0, 12) + '@example.test'
  const password = crypto.randomUUID()
  // Only retry the read-only readiness probe. Never repeat a registration on a transport error.
  let failure
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const response = await fetch(app + '/health', {
        signal: AbortSignal.timeout(3000),
        redirect: 'error',
      })
      if (response.ok && (await response.json()).ok === true) {
        failure = undefined
        break
      }
      failure = 'HTTP ' + response.status
    } catch (error) {
      failure = error.cause?.code || error.message
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (failure)
    throw Error(
      'Settlewright at ' +
        app +
        ' did not pass its health check (' +
        failure +
        '). No signup was sent. Check docker compose ps and the app logs. If an upgrade is paused in a pager, press q and wait for COMMIT. For an older database use Verify-Private.cmd to back up and migrate first.'
    )
  assert.equal((await (await fetch(app + '/api/home')).json()).mailMode, 'mailpit')
  const deployed = await (await fetch(app + '/main.js')).text()
  assert.ok(
    deployed.includes('Mailpit accepted the message'),
    'The running container still uses the older client. Rebuild the app first.'
  )
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH })
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const box = await context.newPage()
    page.setDefaultTimeout(10000)
    await box.goto(inbox)
    await page.goto(app)
    const click = (label) => page.getByRole('button', { name: label, exact: true }).first().click()
    const fill = (name, value) => page.locator('[name=' + name + ']').fill(value)
    const submit = () => page.locator('dialog form button[type=submit]').click()
    await click('Create an account')
    await fill('email', address)
    const start = Date.now()
    const reg = page.waitForResponse((r) => r.url() === app + '/api/register')
    await submit()
    assert.equal((await reg).status(), 202)
    await page.locator('[name=code]').waitFor()
    let found
    for (let n = 0; n < 60 && !found; n++) {
      const list = await (await fetch(inbox + '/api/v1/messages')).json()
      found = list.messages.find(
        (m) =>
          m.Subject === 'Verify your Settlewright email' && m.To.some((t) => t.Address === address)
      )
      if (!found) await page.waitForTimeout(250)
    }
    assert.ok(found, 'No verification message for the test recipient')
    console.log('PASS · Dedicated signup message found in Mailpit in', Date.now() - start, 'ms')
    const raw = await (await fetch(inbox + '/api/v1/message/' + found.ID)).json()
    const code = raw.Text.match(/\b\d{8}\b/)?.[0]
    if (!code || !raw.HTML.includes(code)) throw Error('Missing verification code')
    await box.waitForTimeout(900)
    const visible = () => box.getByText(address, { exact: false }).first().isVisible()
    console.log('Test recipient in Mailpit tab opened before signup:', await visible())
    await box.reload()
    await box.waitForTimeout(1100)
    console.log('Test recipient after refreshing the Mailpit UI:', await visible())
    await fill('code', code)
    await fill('name', 'Local QA')
    await fill('password', password)
    await submit()
    await page.locator('.portal').waitFor()
    console.log('PASS · Live verification completed')
    if (!(await page.getByRole('button', { name: 'Sign out', exact: true }).first().isVisible()))
      await click('Account menu')
    await click('Sign out')
    await page.locator('.pitch').waitFor()
    await click('Sign in')
    await fill('email', address)
    await fill('password', password)
    await submit()
    await page.locator('.portal').waitFor()
    console.log('PASS · Signed in again with the verified local account')
    if (!(await page.getByRole('button', { name: 'Sign out', exact: true }).first().isVisible()))
      await click('Account menu')
    await click('Sign out')
    await page.locator('.pitch').waitFor()
    await click('Create an account')
    await fill('email', address)
    await submit()
    await page.locator('[name=code]').waitFor()
    await page.waitForTimeout(1700)
    const list = await (await fetch(inbox + '/api/v1/messages')).json()
    const ours = list.messages.filter((m) => m.To.some((t) => t.Address === address))
    console.log(
      'Own messages after repeat signup:',
      ours.map((m) => m.Subject)
    )
    assert.equal(ours.filter((m) => m.Subject === 'Verify your Settlewright email').length, 1)
    assert.ok(
      ours.some((m) => m.Subject === 'Your Settlewright account'),
      'Missing repeat signup instructions'
    )
  } finally {
    await browser.close()
  }
}
module.exports = run
if (require.main === module)
  run().catch((error) => {
    console.error(error.name, error.message.split('\n')[0])
    process.exitCode = 1
  })
