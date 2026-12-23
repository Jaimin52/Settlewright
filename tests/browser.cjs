const { chromium } = require('playwright')
const serve = require('./serve.cjs')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
async function run(url, inbox, peer) {
  const srv = url ? { url, close: async () => {} } : await serve()
  let browser
  const errors = []
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH })
    const make = async () => {
      const p = await browser.newPage({ viewport: { width: 1440, height: 930 } })
      p.setDefaultTimeout(8000)
      p.on('pageerror', (e) => {
        errors.push(e.message)
        console.error(e)
      })
      p.on('response', (r) => {
        if (r.status() >= 400) console.log(r.status(), r.url())
      })
      await p.goto(srv.url)
      await p.locator('.pitch').waitFor()
      return p
    }
    const see = (p, s) => p.locator(s).first().waitFor()
    const button = (p, n) => p.getByRole('button', { name: n, exact: true }).first().click()
    const fill = (p, n, v) => p.locator('[name=' + n + ']').fill(v)
    const submit = (p) => p.locator('dialog form button:not([type=button])').first().click()
    const snap = async (p, f) => {
      if (process.env.RF_SCREEN)
        await p.screenshot({ path: process.env.RF_SCREEN + f + '.png', fullPage: true })
    }
    const checkWidth = async (p) =>
      assert.equal(await p.evaluate(() => document.body.scrollWidth <= innerWidth), true)
    const a = await make()
    await a.evaluate(() => document.fonts.ready)
    assert.ok(
      await a.evaluate(
        () => document.fonts.check('600 16px Manrope') && document.fonts.check('500 14px Inter')
      )
    )
    await snap(a, 'welcome')
    await see(a, '.payment-graphic')
    assert.equal(await a.locator('.payment-graphic .gross').textContent(), '₹1,250')
    for (const width of [1024, 768, 390, 320, 1440]) {
      await a.setViewportSize({ width, height: 930 })
      await checkWidth(a)
    }
    const trail = await make()
    assert.equal(await trail.locator('.shortfall strong').textContent(), '₹25 short')
    await button(trail, 'Next payment')
    assert.equal(
      await trail.locator('.payment-graphic .gross').textContent(),
      await trail.locator('.stop strong').first().textContent()
    )
    assert.equal(await trail.locator('.settled strong').textContent(), 'Matched')
    await button(trail, 'Previous payment')
    await button(trail, 'How it works')
    await see(trail, '#explanation')
    assert.match(await trail.locator('#explanation').innerText(), /₹1,225/)
    await button(trail, 'Inspect deposit in demo')
    await trail.getByRole('heading', { name: 'Deposit investigation' }).waitFor()
    await trail.locator('dialog .deposit-summary').waitFor()
    await trail.locator('dialog button.text').first().waitFor()
    assert.match(await trail.locator('dialog').innerText(), /DEP-2004/)
    await snap(trail, 'investigation')
    await trail.close()
    await button(a, 'For teams')
    await a.getByText('Team workspace', { exact: true }).waitFor()
    await button(a, 'For customers')
    await button(a, 'Sign in')
    await a.mouse.move(0, 0)
    await snap(a, 'login')
    await button(a, 'Close')
    await button(a, 'Try the demo')
    await see(a, '.focus')
    await a.mouse.move(0, 0)
    for (const n of [7, 30, 14]) {
      await a.getByLabel('Activity period').selectOption(String(n))
      assert.equal(await a.locator('.bar').count(), n)
    }
    await a.getByRole('button', { name: 'Next page' }).click()
    await a.getByText('8–8 of 8 entries').waitFor()
    assert.equal(await a.locator('button.entry').count(), 1)
    await a.getByRole('button', { name: 'Previous page' }).click()
    await a.getByText('1–7 of 8 entries').waitFor()
    await a.locator('.book-tabs button').nth(1).click()
    await see(a, '.entry .Unpaid')
    await a.locator('.entry .Paid').first().waitFor({ state: 'hidden' })
    assert.ok((await a.locator('.entry .Unpaid').count()) > 0)
    assert.equal(await a.locator('.entry .Paid').count(), 0)
    await a.locator('.book-tabs button').last().click()
    await see(a, '.entry .Payment')
    assert.ok((await a.locator('.entry .Payment').count()) > 0)
    await a.locator('.book-tabs button').first().click()
    await a.locator('.book-tabs button').first().and(a.locator('[aria-pressed=true]')).waitFor()
    await button(a, 'Count')
    assert.equal(
      await a.getByRole('button', { name: 'Count', exact: true }).getAttribute('aria-pressed'),
      'true'
    )
    await button(a, 'Volume')
    await a.mouse.move(0, 0)
    await snap(a, 'inbox')
    await a.keyboard.press('Control+k')
    await a.getByLabel('Search pages and invoices').waitFor()
    await a.keyboard.type('studio membership')
    assert.equal(await a.getByLabel('Search pages and invoices').inputValue(), 'studio membership')
    await see(a, '.quick-results button')
    assert.equal(await a.locator('.quick-results button').count(), 1)
    await a.keyboard.press('Enter')
    await a.locator('dialog .receipt').getByText('Studio membership').waitFor()
    await a.keyboard.press('Escape')
    await a.locator('dialog').waitFor({ state: 'hidden' })
    await button(a, 'Quick search')
    await a.keyboard.type('invoices')
    await a.keyboard.press('Enter')
    await a.getByLabel('Invoice status').waitFor()
    await snap(a, 'invoices')
    await button(a, 'Home')
    await a.locator('.book-tabs button').nth(1).click()
    await a.locator('.book-tabs button').nth(1).and(a.locator('[aria-pressed=true]')).waitFor()
    await button(a, 'View all')
    await see(a, '.invoice .Unpaid')
    assert.equal(await a.getByLabel('Invoice status').inputValue(), 'Unpaid')
    assert.equal(await a.locator('.invoice .Paid').count(), 0)
    await a.setViewportSize({ width: 320, height: 780 })
    await checkWidth(a)
    await button(a, 'Menu')
    await a.getByLabel('Switch workspace').selectOption({ label: 'Northline Studio' })
    await a.getByText('Workspace overview').waitFor()
    await checkWidth(a)
    await button(a, 'Menu')
    await button(a, 'Payments')
    await see(a, '.records')
    await checkWidth(a)
    await a.setViewportSize({ width: 1440, height: 930 })
    await a.getByLabel('Switch workspace').selectOption({ label: 'Personal' })
    await a.getByText('Welcome, Aarav').waitFor()
    await a.getByLabel('Switch workspace').selectOption({ label: 'Northline Studio' })
    await a.getByText('Workspace overview').waitFor()
    await snap(a, 'workspace')
    for (const page of [
      'Invoices',
      'Payments',
      'Support',
      'Reconcile',
      'Settlements',
      'Ledger',
      'Reports',
      'Team',
      'Activity',
      'Home',
    ]) {
      await a.locator('aside nav').getByRole('button', { name: page, exact: true }).click()
      await a
        .locator('.headline h1')
        .filter({ hasText: page === 'Home' ? 'Workspace overview' : page })
        .waitFor()
      if (page === 'Ledger') await see(a, '.pager')
      await checkWidth(a)
      await snap(a, 'team-' + page.toLowerCase())
      for (const width of [1024, 390, 320]) {
        await a.setViewportSize({ width, height: 820 })
        await checkWidth(a)
        if (width === 390) await snap(a, 'phone-' + page.toLowerCase())
      }
      await a.setViewportSize({ width: 1440, height: 930 })
    }
    console.log('PASS · all ten workspace pages at 320, 390, 1024 and 1440 pixels')
    await a.getByLabel('Switch workspace').selectOption({ label: 'Personal' })
    await a.getByText('Welcome, Aarav').waitFor()
    await see(a, '.focus')
    for (const width of [1024, 768, 320]) {
      await a.setViewportSize({ width, height: 800 })
      await checkWidth(a)
    }
    console.log(
      'PASS · local fonts, deposit walkthrough, activity filters and periods, keyboard search and responsive workspaces'
    )
    await a.setViewportSize({ width: 390, height: 844 })
    await checkWidth(a)
    await snap(a, 'mobile')
    await button(a, 'Review invoice')
    await button(a, 'Test checkout')
    await submit(a)
    await see(a, '.records')
    await button(a, 'Menu')
    await button(a, 'Sign out')
    await see(a, '.pitch')
    assert.equal(await a.title(), 'Settlewright · Payments')
    await a.locator('header .brand').filter({ hasText: 'Settlewright' }).first().waitFor()
    await checkWidth(a)
    await a.mouse.move(0, 0)
    await snap(a, 'small')
    await a.setViewportSize({ width: 1440, height: 930 })
    async function mailCode(email, subject) {
      for (let n = 0; n < 80; n++) {
        const list = await (await fetch(inbox + '/api/v1/messages')).json()
        const mail = list.messages.find(
          (m) => m.Subject.includes(subject) && m.To.some((to) => to.Address === email)
        )
        if (mail) {
          const content = await (await fetch(inbox + '/api/v1/message/' + mail.ID)).json()
          if (subject === 'invitation') return content.Text.match(/#join=([a-zA-Z0-9_-]+)/)[1]
          const code = content.Text.match(/\b\d{8}\b/)?.[0]
          assert.ok(code && content.HTML.includes(code))
          return code
        }
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      throw Error('Authentication message did not reach the test inbox')
    }
    async function post(target, path, body) {
      return fetch(target + '/api/' + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    }
    async function register(p, name) {
      const email = randomUUID() + '@example.org',
        password = randomUUID()
      await button(p, 'Create an account')
      await fill(p, 'email', email)
      if (inbox) {
        await submit(p)
        await p.getByRole('heading', { name: 'Verify your email' }).waitFor()
        assert.equal(
          (await p.context().cookies()).some((c) => c.name === 'rf2'),
          false
        )
        await snap(p, 'verify')
        await p.getByText('Mailpit accepted the message', { exact: true }).waitFor()
        const code = await mailCode(email, 'Verify')
        await fill(p, 'code', code)
      }
      await fill(p, 'name', name)
      await fill(p, 'password', password)
      await submit(p)
      await see(p, '.portal')
      return { email, password }
    }
    const owner = await register(a, 'Owner Test')
    await button(a, 'Account menu')
    await button(a, 'New workspace')
    await fill(a, 'name', 'Team North')
    await submit(a)
    await button(a, 'New invoice')
    await fill(a, 'title', 'Photography course')
    await fill(a, 'amount', '1999.50')
    await submit(a)
    const link = await a.getByRole('textbox', { name: 'Private link' }).inputValue()
    await button(a, 'Close')
    const b = await make()
    await register(b, 'Customer Test')
    await b.goto(link)
    await button(b, 'Accept link')
    await b.locator('.invoice').first().click()
    await button(b, 'Test checkout')
    await submit(b)
    await see(b, '.records')
    await button(b, 'Photography course')
    await button(b, 'Get help')
    await fill(b, 'body', 'Can you refund part of the invoice?')
    await submit(b)
    await see(b, '.conversation article')
    await button(b, 'Close')
    await button(a, 'Refresh')
    await a.locator('aside button').filter({ hasText: 'Support' }).click()
    await a.locator('.invoice').first().click()
    await see(a, '.conversation article')
    await a.locator('textarea').fill('Checking it now')
    await submit(a)
    await a.locator('.agent').waitFor()
    await button(a, 'Close')
    await button(a, 'Invoices')
    await a.locator('.invoice').first().click()
    await button(a, 'Refund')
    await fill(a, 'amount', '99.50')
    await submit(a)
    await see(a, '.Partial')
    await button(a, 'Settlements')
    await a.locator('input[type=checkbox]').first().check()
    await a.locator('input[type=checkbox]').last().check()
    await a.getByRole('button', { name: /^Record batch/ }).click()
    await a.getByText('Matches the expected amount').waitFor()
    await fill(a, 'reference', 'DEPOSIT-1')
    await fill(a, 'amount', '1860')
    await a.getByText('₹0.01 short · Needs review').waitFor()
    await submit(a)
    await see(a, '.Mismatch')
    await button(a, 'DEPOSIT-1')
    await fill(a, 'note', 'Review the one paise difference')
    await submit(a)
    await see(a, '.Reviewed')
    await button(a, 'Needs review')
    await a.getByText('No matching deposits').waitFor()
    await button(a, 'Reviewed')
    await see(a, '.Reviewed')
    await button(a, 'All')
    await button(a, 'Invoices')
    await a.locator('.invoice').first().click()
    await button(a, 'Refund')
    await fill(a, 'amount', '1.25')
    await submit(a)
    await a.locator('dialog').waitFor({ state: 'hidden' })
    await button(a, 'Settlements')
    const payment = (await a.getByRole('checkbox').getAttribute('aria-label')).slice(
      'Select '.length
    )
    async function preview() {
      await button(a, 'Import CSV')
      await a.locator('input[type=file]').setInputFiles({
        name: 'deposits.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('reference,amount,payment_ids\nDEPOSIT-2,-1.24,' + payment),
      })
      await button(a, 'Preview deposits')
      await a.getByText('1 deposit · 1 mismatch').waitFor()
      assert.match(await a.locator('dialog .variance').innerText(), /0\.01/)
    }
    await preview()
    await snap(a, 'preview')
    await button(a, 'Close')
    assert.equal(await a.getByRole('checkbox').count(), 1)
    await preview()
    await button(a, 'Import and reconcile')
    await see(a, '.Mismatch')
    assert.equal(await a.getByRole('checkbox').count(), 0)
    await a.getByLabel('Search bank references').fill('sit-2')
    await a.locator('.deposits .Reviewed').waitFor({ state: 'hidden' })
    await a.getByText('1 of 2 deposits').waitFor()
    assert.equal(await a.locator('.deposits .Reviewed').count(), 0)
    await a.getByLabel('Search bank references').clear()
    await a.getByLabel('Search bank references').blur()
    await a.locator('.toast').waitFor({ state: 'hidden' })
    await snap(a, 'settle')
    await a.setViewportSize({ width: 375, height: 812 })
    await checkWidth(a)
    await snap(a, 'deposits-mobile')
    await a.setViewportSize({ width: 1440, height: 930 })
    await button(a, 'Ledger')
    await a.getByLabel('Search records').fill('bank:deposit-2')
    await a.getByText('1–1 of 1 entries').waitFor()
    const downloaded = a.waitForEvent('download')
    await button(a, 'Export CSV')
    const file = await downloaded
    assert.equal(file.suggestedFilename(), 'settlewright-Ledger.csv')
    const csv = require('node:fs').readFileSync(await file.path(), 'utf8')
    assert.ok(csv.includes('Bank:DEPOSIT-2') && !csv.includes('Bank:DEPOSIT-1'))
    await button(a, 'Reconcile')
    await button(a, 'Run reconciliation')
    await see(a, '.check-summary')
    await snap(a, 'reconciliation')
    await a.getByLabel('Check status').selectOption('Open')
    await a.locator('.check-row').first().click()
    await fill(a, 'note', 'Checked bank statement and notified finance')
    await submit(a)
    await a.locator('dialog').waitFor({ state: 'hidden' })
    await a.getByLabel('Check status').selectOption('Reviewed')
    await see(a, '.check-row .Reviewed')
    const checked = a.waitForEvent('download')
    await button(a, 'Export checks')
    assert.match(
      require('node:fs').readFileSync(await (await checked).path(), 'utf8'),
      /notified finance/
    )
    await a.getByLabel('Evidence source').selectOption('CSV')
    await a.locator('input[type=file]').setInputFiles({
      name: 'statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(
        'source,id,invoice,reference,kind,amount,fee\nGateway,G1,,B1,capture,30,1\nBank,D1,,B1,deposit,29,0'
      ),
    })
    await button(a, 'Run reconciliation')
    await a.getByText('Unlinked operation', { exact: true }).waitFor()
    await a.setViewportSize({ width: 375, height: 812 })
    await checkWidth(a)
    await snap(a, 'checks-mobile')
    await a.setViewportSize({ width: 1440, height: 930 })
    await button(a, 'Reports')
    await a.getByLabel('Reporting period').selectOption('7')
    const daily = a.waitForEvent('download')
    await button(a, 'Export daily CSV')
    const dailyRows = require('node:fs').readFileSync(await (await daily).path(), 'utf8')
    assert.ok(dailyRows.includes('199950') && dailyRows.includes('10075'))
    await snap(a, 'reports')
    await button(a, 'Notifications')
    await button(a, 'Mark all read')
    await a.locator('dialog').waitFor({ state: 'hidden' })
    await button(a, 'Team')
    await button(a, 'Invite teammate')
    await submit(a)
    const invitation = await a.getByRole('textbox', { name: 'Private link' }).inputValue()
    await button(a, 'Close')
    await b.goto(invitation)
    await button(b, 'Accept link')
    await b.getByText('Team North · viewer').waitFor()
    assert.equal(await b.locator('.lab').count(), 0)
    if (inbox) {
      const duplicate = await make()
      await button(duplicate, 'Create an account')
      await fill(duplicate, 'email', owner.email)
      await submit(duplicate)
      await duplicate.getByText('Mailpit accepted the message', { exact: true }).waitFor()
      const messages = await (await fetch(inbox + '/api/v1/messages')).json()
      const notice = messages.messages.find(
        (m) =>
          m.Subject === 'Your Settlewright account' && m.To.some((t) => t.Address === owner.email)
      )
      assert.ok(notice)
      const help = await (await fetch(inbox + '/api/v1/message/' + notice.ID)).json()
      assert.match(help.Text, /already registered/)
      assert.doesNotMatch(help.Text, /\b\d{8}\b/)
      await duplicate.close()
      const invited = await make()
      const recipient = await register(invited, 'Invited member')
      await button(a, 'Invite teammate')
      await fill(a, 'email', recipient.email)
      await submit(a)
      const key = await mailCode(recipient.email, 'invitation')
      const denied = await b.request.post(url + '/api/claim', { data: { key } })
      assert.equal(denied.status(), 403)
      await invited.goto(url + '/#join=' + key)
      await button(invited, 'Accept link')
      await invited.getByText('Team North · viewer').waitFor()
      console.log('PASS · emailed invitation is bound to its recipient')
    }
    await a.locator('.lab').click()
    await see(a, '.graph')
    await snap(a, 'lab')
    await a.getByRole('link', { name: 'Playground' }).click()
    await a.locator('[data-sim="short"]').click()
    await a.getByRole('heading', { name: 'Settlement mismatch', exact: true }).waitFor()
    await a.getByLabel('Review note').fill('Short deposit verified against test evidence')
    await button(a, 'Mark resolved')
    await a.locator('dialog .Resolved').waitFor()
    await button(a, 'Close')
    await a.locator('a.brand').click()
    await see(a, '.portal')
    if (inbox) {
      const old = (await a.context().cookies()).find((c) => c.name === 'rf2')
      assert.ok(old?.httpOnly)
      const peerHome = async () =>
        (await fetch(peer + '/api/home', { headers: { cookie: 'rf2=' + old.value } })).json()
      assert.equal((await peerHome()).me.email, owner.email)
      const secondary = await post(peer, 'login', owner)
      assert.equal(secondary.status, 200)
      const cookie = secondary.headers.get('set-cookie').split(';')[0]
      await button(a, 'Account menu')
      await button(a, 'Account security')
      await a.getByText('2 active sessions').waitFor()
      await button(a, 'Sign out other devices')
      await a.locator('dialog').waitFor({ state: 'hidden' })
      assert.equal(
        (await (await fetch(peer + '/api/home', { headers: { cookie } })).json()).me,
        undefined
      )
      assert.equal((await peerHome()).me.email, owner.email)
      const other = await make()
      await other.setViewportSize({ width: 375, height: 812 })
      await button(other, 'Sign in')
      await button(other, 'Forgot password?')
      await fill(other, 'email', owner.email)
      await submit(other)
      const code = await mailCode(owner.email, 'Reset')
      await see(other, '[name=code]')
      await checkWidth(other)
      await snap(other, 'reset')
      const password = randomUUID()
      await fill(other, 'code', code)
      await fill(other, 'password', password)
      await submit(other)
      await other.getByText(/Password updated/).waitFor()
      assert.equal((await peerHome()).me, undefined)
      assert.equal((await post(peer, 'login', owner)).status, 401)
      assert.equal((await post(peer, 'reset', { email: owner.email, password, code })).status, 400)
      await fill(other, 'password', password)
      await submit(other)
      await see(other, '.portal')
      await button(other, 'Menu')
      await button(other, 'Account security')
      await fill(other, 'current', password)
      const changed = randomUUID()
      await fill(other, 'password', changed)
      await button(other, 'Change password')
      await other.locator('dialog').waitFor({ state: 'hidden' })
      assert.equal((await post(peer, 'login', { email: owner.email, password })).status, 401)
      assert.equal(
        (await post(peer, 'login', { email: owner.email, password: changed })).status,
        200
      )
      const { TOTP } = await import('otpauth')
      await button(other, 'Menu')
      await button(other, 'Account security')
      await button(other, 'Set up two-step sign-in')
      await fill(other, 'current', changed)
      await submit(other)
      const secret = await other.locator('.auth-secret').innerText()
      await fill(other, 'code', new TOTP({ secret }).generate())
      await submit(other)
      const recovery = await other.locator('.recovery code').first().innerText()
      await button(other, 'I saved my codes')
      await button(other, 'Menu')
      await button(other, 'Sign out')
      await see(other, '.pitch')
      await button(other, 'Sign in')
      await fill(other, 'email', owner.email)
      await fill(other, 'password', changed)
      await submit(other)
      await other.getByRole('heading', { name: 'Two-step sign-in' }).waitFor()
      assert.equal(
        (await other.context().cookies()).some((c) => c.name === 'rf2'),
        false
      )
      await fill(other, 'code', recovery)
      await submit(other)
      await see(other, '.portal')
      const pending = await post(peer, 'login', { email: owner.email, password: changed })
      assert.equal(pending.status, 202)
      const { second: ticket } = await pending.json()
      assert.equal((await post(url, 'second', { ticket, code: recovery })).status, 401)
      const fresh = new TOTP({ secret }).generate({ timestamp: Date.now() + 30000 })
      assert.equal((await post(url, 'second', { ticket, code: fresh })).status, 200)
      assert.equal((await post(peer, 'second', { ticket, code: fresh })).status, 401)
      console.log(
        'PASS · authenticator setup, two-step login, single-use recovery and cross-replica challenge'
      )
      const email = randomUUID() + '@example.org'
      const start = await post(peer, 'register', { email })
      assert.equal(start.status, 202)
      const deliveryResult = await start.json()
      assert.deepEqual(Object.keys(deliveryResult).sort(), ['challenge', 'delivery'])
      assert.equal(deliveryResult.challenge, 'signup')
      assert.equal(deliveryResult.delivery.state, 'accepted')
      assert.ok(deliveryResult.delivery.retryAfter > 0 && deliveryResult.delivery.retryAfter <= 30)
      const again = await post(url, 'resend', { email, purpose: 'signup' })
      assert.equal(again.status, 202)
      assert.equal((await again.json()).delivery.state, 'recent')
      const verify = {
        email,
        password,
        name: 'Replica Test',
        code: await mailCode(email, 'Verify'),
      }
      const pair = await Promise.all([post(url, 'verify', verify), post(peer, 'verify', verify)])
      assert.deepEqual(pair.map((r) => r.status).sort(), [200, 400])
      console.log(
        'PASS · inbox delivery, cross-replica verification, reset, session revocation and single use'
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'PASS · demo, two accounts, links, payment, support, refunds, deposits, CSV preview and import, ledger export, viewer and lab review'
    )
  } finally {
    await browser?.close()
    await srv.close()
  }
}
module.exports = run
if (require.main === module)
  run().catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
