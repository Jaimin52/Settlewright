import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { get } from 'node:https'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import { chromium } from 'playwright'
import { TOTP } from 'otpauth'
import { sessionDigest } from '../backend/auth.ts'
import { docker } from '../scripts/docker.mjs'

const secret = () => randomBytes(32).toString('hex')
const project = 'sw-drill-' + secret().slice(0, 16)
const socket = createServer()
await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const env = {
  ...process.env,
  COMPOSE_DISABLE_ENV_FILE: '1',
  SW_DATABASE: 'settlewright',
  PG_ROOT_PASSWORD: secret(),
  RF_AUTH_SECRET: secret(),
  RF_APP_PASSWORD: secret(),
  RF_METRICS_TOKEN: secret(),
  RF_GRAFANA_PASSWORD: secret(),
  RF_EDGE_PORT: String(port),
  RF_GRAFANA_PORT: '0',
  RF_INBOX_PORT: '0',
}
const sessions = Array.from({ length: 100 }, secret)
env.RF_TEST_SESSIONS = JSON.stringify(sessions)
function compose(args, capture = false) {
  assert.match(project, /^sw-drill-[a-f0-9]{16}$/)
  return docker(
    [
      'compose',
      '-p',
      project,
      '-f',
      'compose.yaml',
      '-f',
      'ops/stack.yaml',
      '-f',
      'tests/ops.yaml',
      ...args,
    ],
    { env, stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' }
  )
}
const address = (service, p) => {
  const url = compose(['port', service, p], true).trim()
  assert.match(url, /^127\.0\.0\.1:\d+$/)
  return 'http://' + url
}
async function wait(label, check, timeout = 50000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check().catch(() => false)) return
    await delay(500)
  }
  throw Error('Timed out waiting for ' + label)
}
const url = 'https://localhost:' + port
let browser, db
try {
  compose(['up', '-d', '--build', '--wait', '--wait-timeout', '160'])
  const root = compose(
    ['exec', '-T', 'edge', 'cat', '/data/caddy/pki/authorities/local/root.crt'],
    true
  )
  const inbox = address('mailpit', '8025'),
    monitor = address('prometheus', '9090'),
    logs = address('loki', '3100'),
    grafana = address('grafana', '3000')
  const tls = (expected = 200) =>
    new Promise((resolve, reject) => {
      get(url + '/health', { ca: root, family: 4, timeout: 4000 }, (r) => {
        r.resume()
        resolve(
          r.statusCode === expected &&
            r.socket.authorized &&
            !!r.headers['strict-transport-security']
        )
      })
        .on('error', reject)
        .on('timeout', function () {
          this.destroy()
        })
    })
  await wait('CA-verified TLS and HSTS', tls)
  console.log('PASS · private CA, hostname and TLS validation')
  // The isolated Chromium profile does not use the operating system trust store.
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH })
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const call = async (path, data, expected = 200) => {
    const res = await context.request.fetch(url + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      data,
      headers: { origin: url },
    })
    assert.equal(res.status(), expected, path + ' HTTP ' + res.status())
    return res.json()
  }
  const email = secret().slice(0, 14) + '@example.test',
    password = secret()
  await call('demo', {}, 403)
  await call('register', { email }, 202)
  let message
  await wait('isolated inbox', async () => {
    message = (await (await fetch(inbox + '/api/v1/messages')).json()).messages.find(
      (m) => m.To[0].Address === email
    )
    return message
  })
  const code = (await (await fetch(inbox + '/api/v1/message/' + message.ID)).json()).Text.match(
    /\b\d{8}\b/
  )[0]
  await call('verify', { name: 'Drill', email, password, code })
  const cookie = (await context.cookies()).find((r) => r.name === '__Host-rf2')
  assert.ok(cookie?.secure && cookie.httpOnly)
  await call('organization', { name: 'Bypass' }, 403)
  await page.goto(url)
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('button', { name: 'New workspace', exact: true }).first().click()
  await page.locator('[name=current]').fill(password)
  await page.locator('dialog form button:not([type=button])').first().click()
  const key = await page.locator('.auth-secret').innerText()
  await page.locator('[name=code]').fill(new TOTP({ secret: key }).generate())
  await page.locator('dialog form button:not([type=button])').first().click()
  const recovery = await page.locator('.recovery code').first().innerText()
  await page.getByRole('button', { name: 'I saved my codes' }).click()
  const { org } = await call('organization', { name: 'Required MFA' })
  await call('factor-disable', { current: password, code: recovery }, 403)
  await call('logout', {})
  const login = await call('login', { email, password }, 202)
  assert.ok(login.second)
  assert.ok(!(await call('home')).me)
  await call('second', { ticket: login.second, code: recovery })
  console.log(
    'PASS · secure cookies, mandatory owner MFA, setup UI, recovery login and disable guard'
  )

  const cfg = {
    host: '127.0.0.1',
    port: Number(new URL(address('db', '5432')).port),
    user: 'rf_app',
    password: env.RF_APP_PASSWORD,
    database: 'settlewright',
  }
  db = new pg.Client(cfg)
  await db.connect()
  const query = (s, args) => db.query(s, args).then((r) => r.rows)
  // Hold an invoice read to deterministically interrupt a leased job on this scratch database.
  await query('BEGIN')
  await query('LOCK TABLE invoices IN ACCESS EXCLUSIVE MODE')
  const { id: job } = await call('reconcile', { org, source: 'Portal' }, 202)
  await wait(
    'worker claim',
    async () =>
      (await query('SELECT stage FROM recon_runs WHERE id=$1', [job]))[0].stage === 'Running'
  )
  compose(['kill', '-s', 'SIGKILL', 'app'])
  await query('ROLLBACK')
  compose(['up', '-d', '--no-deps', '--wait', 'app'])
  await wait('worker restart', tls)
  console.log('PASS · interrupted an active worker after lease acquisition and restarted the app')

  await db.query(readFileSync(new URL('./volume.sql', import.meta.url), 'utf8'))
  await query(
    "INSERT INTO sessions SELECT s,'viewer-'||i,(extract(epoch from now())*1000)::bigint+3600000 FROM unnest($1::text[]) WITH ORDINALITY AS fixture(s,i)",
    [
      sessions.map((value) =>
        sessionDigest({ enabled: true, secret: env.RF_AUTH_SECRET, mode: 'mailpit' }, value)
      ),
    ]
  )
  for (const [variant, source] of [
    ['joined', 'payments p JOIN invoices i ON i.id=p.invoice AND i.org=p.org WHERE i.org'],
    ['direct', 'payments p WHERE p.org'],
  ]) {
    const result = await query(
      'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT count(*),sum(p.amount) FROM ' +
        source +
        "='LOAD'"
    )
    const report = result[0]['QUERY PLAN'][0]
    console.log(
      'Payment aggregate',
      variant,
      report['Execution Time'],
      'ms',
      report.Plan['Shared Hit Blocks'],
      'buffer hits'
    )
  }
  const plan = await query(
    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT * FROM journal WHERE org='LOAD' ORDER BY created DESC,id DESC LIMIT 25"
  )
  assert.ok(JSON.stringify(plan).includes('rf_ledger_page'))
  console.log('PASS · 100,000 posted transactions, 208,000 journal entries, indexed ledger plan')
  await call('home?view=Settlements&org=LOAD&bank=-1', undefined, 400)
  await call('home?view=Settlements&org=LOAD&pay=0.5', undefined, 400)
  await call('home?view=Settlements&org=LOAD&filter=bad', undefined, 400)
  await call('export?view=Unknown&org=LOAD', undefined, 400)
  assert.equal((await context.request.get(url + '/metrics')).status(), 404)
  const list = await call('home?view=Settlements&org=LOAD&bank=2&pay=3')
  assert.equal(list.team.pendingPage.page, 3)
  assert.equal(list.team.depositPage.page, 2)
  assert.equal(list.team.summary.received, 784000000)
  assert.equal(list.team.summary.net, 196000000)
  assert.equal(list.team.depositPage.rows.length, 25)
  assert.equal(list.team.pendingPage.rows.length, 25)
  assert.equal(
    (await call('home?view=Settlements&org=LOAD&filter=Mismatch')).team.depositPage.total,
    0
  )
  assert.equal(
    (await call('home?view=Reports&org=LOAD')).team.payments.reduce((a, p) => a + p.operations, 0),
    100000
  )
  await page.reload()
  await page.getByLabel('Switch workspace').selectOption('LOAD')
  await page.getByText('Workspace overview').waitFor()
  await page.getByRole('button', { name: 'Settlements', exact: true }).click()
  await page.locator('.awaiting input[type=checkbox]').first().check()
  await page.locator('.awaiting [aria-label="Next page"]').click()
  await page.locator('.awaiting').getByText('26–50 of 20000 entries').waitFor()
  await page.locator('.awaiting input[type=checkbox]').first().check()
  await page.getByText(/2 of 20000 selected/).waitFor()
  await page.getByRole('button', { name: /Record batch/ }).click()
  await page.getByRole('button', { name: 'Record deposit' }).waitFor()
  assert.deepEqual(errors, [])
  const auth = (await context.cookies()).find((c) => c.name === '__Host-rf2')
  await new Promise((resolve, reject) => {
    get(
      url + '/api/export?view=Payments&org=LOAD',
      { ca: root, family: 4, headers: { Cookie: auth.name + '=' + auth.value } },
      (r) => {
        let lines = 0
        r.on('data', (chunk) => {
          for (const n of chunk) if (n === 10) lines++
        })
        r.on('error', reject)
        r.on('end', () => {
          try {
            assert.equal(r.statusCode, 200)
            assert.equal(lines, 100001)
            resolve()
          } catch (e) {
            reject(e)
          }
        })
      }
    ).on('error', reject)
  })
  console.log(
    'PASS · settlement paging, cross-page selection, report totals and 100,000-row streamed CSV'
  )
  for (const n of [10, 50, 100]) {
    env.RF_VUS = String(n)
    console.log('k6 concurrent users', n)
    compose(['run', '--rm', '--no-deps', '-T', 'load'])
  }
  await wait(
    'expired lease recovery',
    async () =>
      (
        await query('SELECT stage,attempts FROM recon_runs WHERE id=$1', [job])
      ).some((r) => r.stage === 'Complete' && r.attempts === 2),
    110000
  )
  assert.equal(
    (await query("SELECT id FROM audit WHERE org=$1 AND action='Reconciliation completed'", [org]))
      .length,
    1
  )
  console.log('PASS · expired lease retried once with one committed completion')
  const prom = async (q) =>
    (await (await fetch(monitor + '/api/v1/query?query=' + encodeURIComponent(q))).json()).data
      .result
  await wait(
    'Prometheus',
    async () => Number((await prom('settlewright_postgres_connections'))[0].value[1]) > 0
  )
  assert.equal(
    (await (await fetch(monitor + '/api/v1/rules')).json()).data.groups[0].rules.length,
    6
  )
  await wait('Loki ingestion', async () => {
    const r = await (
      await fetch(
        logs + '/loki/api/v1/query_range?query=' + encodeURIComponent('{service="settlewright"}')
      )
    ).json()
    return r.data.result.length > 0 && !JSON.stringify(r).includes(email)
  })
  const headers = {
    Authorization: 'Basic ' + Buffer.from('admin:' + env.RF_GRAFANA_PASSWORD).toString('base64'),
  }
  await wait(
    'Grafana dashboard',
    async () =>
      (
        await (await fetch(grafana + '/api/dashboards/uid/settlewright', { headers })).json()
      ).dashboard.panels.length === 8
  )
  console.log('PASS · Prometheus queries and alert rules, Loki logs, Grafana dashboard')
  await db.end()
  db = null
  compose(['stop', 'db'])
  await wait('HTTP 503 while the database is offline', () => tls(503))
  compose(['start', 'db'])
  await wait('PostgreSQL connection pool recovery', tls)
  const restored = (await call('home?view=Home&org=LOAD')).dashboard.totals
  assert.equal(restored.payments, 100000)
  assert.equal(restored.received, 784000000)
  assert.equal(restored.awaiting, 196000000)
  assert.equal(restored.paid, 1000000000)
  console.log('PASS · database outage reported and all records available after reconnect')
} catch (error) {
  for (const service of ['app', 'loki', 'edge', 'prometheus', 'grafana']) {
    try {
      const logs = compose(['logs', '--tail', '18', service], true)
      console.log(
        service,
        logs
          .split('\n')
          .filter((x) => /error|failed|warning/i.test(x))
          .map((x) => x.slice(0, 155))
          .slice(-2)
      )
    } catch {}
  }
  throw error
} finally {
  if (db) await db.end().catch(() => {})
  await browser?.close()
  compose(['down', '--volumes', '--rmi', 'local'])
}
