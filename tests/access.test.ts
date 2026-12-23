import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import serve from './serve.cjs'
import { connect } from '../backend/db.ts'
import { captureEvent, mutate } from '../backend/service.ts'
import { paise, passwordHash } from '../backend/security.ts'

let url: string, file: string, stop: () => Promise<void>
const pw = randomUUID()
type Obj = Record<string, any>
function client() {
  let cookie = ''
  const email = randomUUID() + '@example.org'
  async function call(path: string, body?: Obj, status: number | number[] = 200) {
    const r = await fetch(url + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0]
    const json = (await r.json()) as Obj
    assert.ok(
      [status].flat().includes(r.status),
      path + ' returned ' + r.status + ' ' + (json.error || 'unexpected status')
    )
    return json
  }
  const api = (p: string, b?: Obj, s?: number | number[]) => call('/api/' + p, b, s)
  const signup = async (name: string) => {
    await api('register', { email, password: pw, name })
    return (await api('home')).me.id
  }
  return { api, call, signup, email }
}
const owner = client(),
  alice = client(),
  staff = client(),
  outside = client(),
  guest = client()
let org: string, other: string, invoice: string, claim: string, staffId: string, request: string
const bill = { title: 'Course', amount: '1000.00', due: '2027-04-20' }
before(async () => {
  const server = await serve()
  url = server.url
  stop = server.close
  file = server.file
  await owner.signup('Founder')
  await alice.signup('Alice')
  staffId = await staff.signup('Associate')
  await outside.signup('Outside')
  org = (await owner.api('organization', { name: 'One' })).org
  other = (await outside.api('organization', { name: 'Two' })).org
  const r = await owner.api('invoice', { ...bill, org })
  invoice = r.invoice
  claim = r.key
})
after(async () => {
  await stop?.()
})
test('server starts with selected database', async () => {
  const d = await alice.api('home')
  assert.equal(d.backend, process.env.RF_TEST_PG === '1' ? 'PostgreSQL' : 'SQLite local')
  assert.deepEqual(d.teams, [])
  assert.deepEqual(d.invoices, [])
  assert.equal(d.me.password_hash, undefined)
})
test('no anonymous team or lab access', async () => {
  await guest.api('team?org=' + org, undefined, 401)
  await guest.call('/lab/' + org + '/api/orders', undefined, 401)
})
test('owner of another organization cannot read or change this workspace', async () => {
  await outside.api('team?org=' + org, undefined, 403)
  await outside.api('invoice', { org, ...bill }, 403)
  await outside.api('refund', { org, invoice, amount: '1', key: 'x' }, 403)
  await outside.call('/lab/' + org + '/api/overview', undefined, 403)
})
test('lab validation exposes useful, controlled errors', async () => {
  const result = await owner.call(
    '/lab/' + org + '/api/import',
    { kind: 'orders', csv: 'wrong' },
    400
  )
  assert.match(result.error, /^Expected header id,merchant/)
  assert.equal(
    (await owner.call('/lab/' + org + '/api/overview?days=3', undefined, 400)).error,
    'Unsupported period'
  )
})
test('private link is single use', async () => {
  await alice.api('claim', { key: claim })
  await outside.api('claim', { key: claim }, 409)
  assert.equal((await alice.api('home')).invoices[0].id, invoice)
  assert.equal((await outside.api('home')).invoices.length, 0)
})
test('cross-account checkout and support requests rejected', async () => {
  await outside.api('pay', { invoice }, 404)
  await outside.api('request', { invoice, reason: 'Refund', body: 'Example' }, 404)
})
test('50 simultaneous checkouts make one capture and two balanced journal rows', async () => {
  const results = await Promise.all(Array.from({ length: 50 }, () => alice.api('pay', { invoice })))
  assert.equal(results.filter((r) => r.paid).length, 1)
  const { payments, journal } = await owner.api('team?org=' + org)
  assert.equal(payments.length, 1)
  assert.equal(journal.length, 2)
  assert.ok(journal.every((r: Obj) => r.debit !== r.credit && r.amount > 0))
})
test('revoked invitation and self-escalation blocked', async () => {
  const link = await owner.api('invite', { org, role: 'analyst' })
  const t = await owner.api('team?org=' + org)
  await owner.api('revoke', { org, digest: t.invites[0].digest })
  await staff.api('claim', { key: link.key }, 409)
  await owner.api('invite', { org, role: 'owner' }, 400)
})
test('viewers can read and cannot refund, invite or enter the lab', async () => {
  const invite = await owner.api('invite', { org, role: 'viewer' })
  await staff.api('claim', { key: invite.key })
  assert.equal((await staff.api('team?org=' + org)).access, 'viewer')
  await staff.api('refund', { org, invoice, amount: '2', key: 'x' }, 403)
  await staff.api('invite', { org, role: 'analyst' }, 403)
  await staff.api('bankpreview', { org, csv: 'invalid' }, 403)
  await staff.api('reconcile', { org, source: 'Portal' }, 403)
  await staff.api('check-review', { org }, 403)
  await outside.api('reconciliation?org=' + org, undefined, 403)
  await outside.api('seen', { org, seen: Date.now() }, 403)
  await owner.api('reconcile', { org, source: 'Stripe' }, 403)
  assert.equal((await staff.api('ledger?org=' + org)).total, 2)
  await staff.call('/lab/' + org + '/api/overview', undefined, 403)
})
test('analyst can respond but cannot manage members', async () => {
  await owner.api('member', { org, role: 'analyst', person: staffId })
  await staff.api('member', { org, role: 'owner', person: staffId }, 403)
  request = (await alice.api('request', { invoice, reason: 'Refund', body: 'Check the amount' })).id
  await staff.api('reply', { org, id: request, body: 'Confirmed' })
  assert.equal((await alice.api('thread?id=' + request)).messages.length, 2)
})
test('reconciliation is scoped and concurrent reviews preserve the winning note', async () => {
  const csv =
    'source,id,invoice,reference,kind,amount,fee\nGateway,P1,' +
    invoice +
    ',B,capture,100,2\nBank,D,,B,deposit,98,0'
  const { id: run } = await owner.api('reconcile', { org, source: 'CSV', csv }, 202)
  const path = 'reconciliation?org=' + org + '&run=' + run
  let result: Obj = {}
  for (let i = 0; i < 100; i++) {
    result = await staff.api(path + '&filter=Open')
    if (result.runs[0]?.stage === 'Complete' || result.runs[0]?.stage === 'Failed') break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(result.runs[0].stage, 'Complete', result.runs[0].issue)
  assert.equal(result.open, 1)
  assert.equal(result.rows[0].result, 'Partial payment')
  await outside.api('reconciliation?org=' + other + '&run=' + run, undefined, 404)
  const target = { org, run, idx: result.rows[0].idx, version: 0 }
  const pair = await Promise.all(
    [owner, staff].map((c, i) =>
      c.api('check-review', { ...target, note: 'Review ' + i }, [200, 409])
    )
  )
  assert.equal(pair.filter((r) => r.ok).length, 1)
  const reviewed = await staff.api(path + '&filter=Reviewed')
  assert.equal(reviewed.rows[0].version, 1)
  await staff.api('check-review', { ...target, version: 1, reopen: true, note: 'Follow up' })
  assert.equal((await owner.api(path)).open, 1)
  const seen = (await staff.api('home?org=' + org)).alerts[0].created
  await staff.api('seen', { org, seen })
  assert.equal((await staff.api('home?org=' + org)).seen, seen)
  assert.equal((await owner.api('home?org=' + org)).seen, 0)
})
test('case thread is restricted to customer and corresponding org', async () => {
  await outside.api('thread?id=' + request, undefined, 404)
  await outside.api('thread?id=' + request + '&org=' + other, undefined, 404)
  await outside.api('reply', { org: other, id: request, body: 'Hello' }, 404)
  await alice.api('case', { id: request, body: 'Closed' }, 403)
  await staff.api('case', { org, id: request, body: 'Reviewed' })
  await owner.api('case', { org, id: request, status: 'Open', body: 'Stale decision' }, 409)
  assert.equal((await owner.api('thread?id=' + request + '&org=' + org)).request.status, 'Closed')
  await alice.api('reply', { id: request, body: 'More' }, 409)
})
test('conflicting refund rolls back and leaves balance intact', async () => {
  const payload = { org, invoice, amount: '125.25', key: randomUUID() }
  await staff.api('refund', payload)
  await staff.api('refund', payload, 409)
  await owner.api('refund', { ...payload, key: randomUUID(), amount: '875' }, 409)
  assert.equal((await alice.api('home')).invoices[0].returned, 12525)
})
test('atomic batch settlement and cross-tenant prevention', async () => {
  const { payments } = await owner.api('team?org=' + org)
  const ids = payments.map((r: Obj) => r.id)
  await outside.api('settle', { org: other, ids, reference: 'A123', amount: '855' }, 409)
  const result = await owner.api('settle', { org, ids, reference: 'A123', amount: '855' })
  assert.equal(result.expected, 85475)
  assert.equal(result.received, 85500)
  await owner.api('settle', { org, ids, reference: 'A124', amount: '855' }, 409)
})
test('investigation notes survive reopening in audit history', async () => {
  const payload = { org, reference: 'A123', note: 'Check external advice' }
  await outside.api('review', payload, 403)
  await staff.api('review', payload)
  const { batches } = await owner.api('team?org=' + org)
  assert.equal(batches[0].note, payload.note)
  await owner.api('review', { ...payload, reopen: true, reviewed: batches[0].reviewed })
  const d = await owner.api('team?org=' + org)
  assert.equal(d.batches[0].note, null)
  assert.ok(d.audit.some((r: Obj) => r.detail.includes(payload.note)))
})
test('malformed second CSV deposit rolls back the first, then a corrected file matches', async () => {
  const bill2 = await owner.api('invoice', { org, ...bill })
  await alice.api('claim', { key: bill2.key })
  await alice.api('pay', { invoice: bill2.invoice })
  const find = (r: Obj) => r.invoice === bill2.invoice
  const p = (await owner.api('team?org=' + org)).payments.find(find)
  const csv = 'reference,amount,payment_ids\nSETB,980.00,' + p.id
  await owner.api('bankfile', { org, csv: csv + '\nSETC,1.00,PAY-bad' }, 409)
  assert.equal((await owner.api('team?org=' + org)).payments.find(find).reference, null)
  const result = await owner.api('bankfile', { org, csv })
  assert.equal(result.mismatches, 0)
  assert.equal(result.count, 1)
})
test('member removal applies without a new login', async () => {
  await owner.api('member', { org, person: staffId, role: 'remove' })
  await staff.api('team?org=' + org, undefined, 403)
  await staff.api('invoice', { org, ...bill }, 403)
  await staff.api('ledger?org=' + org + '&export=1', undefined, 403)
  assert.equal((await staff.api('home?org=' + org)).team, undefined)
})
test('demo isolation, no global demo state', async () => {
  await guest.api('demo', {})
  const first = await guest.api('home')
  assert.equal(first.teams[0].role, 'viewer')
  await guest.api('organization', { name: 'New team' }, 403)
  await guest.api('demo', {})
  const second = await guest.api('home')
  assert.notEqual(first.teams[0].id, second.teams[0].id)
  await guest.api('team?org=' + first.teams[0].id, undefined, 403)
})
test('sign out, reject bad credentials and sign back in', async () => {
  await alice.api('logout', {})
  assert.equal((await alice.api('home')).me, undefined)
  await alice.api('login', { email: alice.email, password: randomUUID() }, 401)
  await alice.api('login', { email: alice.email, password: pw })
  assert.equal((await alice.api('home')).invoices.length, 2)
})
test('unsigned incoming captures are disabled', async () => {
  await guest.call('/hooks/capture', {}, 401)
})
test('exact decimal amounts only', () => {
  assert.equal(paise('10.09'), 1009)
  for (const v of ['0', '2.354', '2e7', '-1', '10000000000', 'NaN']) assert.throws(() => paise(v))
})
test('provider delivery replay and immutable storage', async () => {
  if (!process.env.RF_TEST_PG) process.env.RF_DB = ':memory:'
  const db = await connect(process.env.RF_TEST_PG !== '1')
  try {
    const uid = randomUUID()
    await db.query(
      'INSERT INTO users VALUES(?,?,?,?,?)',
      uid,
      uid + '@example.org',
      'Demo',
      'disabled',
      Date.now()
    )
    const { org: o } = (await db.tx((q) =>
      mutate(q, uid, 'organization', { name: 'Records' })
    )) as Obj
    const { invoice: id } = (await db.tx((q) =>
      mutate(q, uid, 'invoice', { org: o, ...bill })
    )) as Obj
    const e = { invoice: id, kind: 'capture', event: 'event-1', amount: 100000 }
    await assert.rejects(
      db.tx((q) => captureEvent(q, o, { ...e, fee: e.amount })),
      /fee/
    )
    assert.ok((await db.tx((q) => captureEvent(q, o, e))).added)
    assert.ok(!(await db.tx((q) => captureEvent(q, o, e))).added)
    assert.ok(!(await db.tx((q) => captureEvent(q, o, { ...e, event: 'event-2' }))).added)
    await assert.rejects(db.tx((q) => captureEvent(q, o, { ...e, amount: 1 })))
    await assert.rejects(db.query('DELETE FROM journal WHERE org=?', o))
    assert.equal((await db.query('SELECT * FROM journal WHERE org=?', o)).length, 2)
  } finally {
    await db.close()
  }
})

test('workspace snapshot omits personal history and full ledger, legacy API keeps both', async () => {
  const h = await owner.api('home?org=' + org)
  assert.equal(h.workspace, org)
  assert.equal(h.team.access, 'owner')
  assert.equal(h.invoices, undefined)
  assert.equal(h.team.journal, undefined)
  assert.ok((await owner.api('team?org=' + org)).journal.length)
  assert.ok(Array.isArray((await owner.api('home')).invoices))
  assert.equal((await outside.api('home?org=' + org)).team, undefined)
  await outside.api('ledger?org=' + org, undefined, 403)
  await owner.api('ledger?org=' + org + '&page=-1', undefined, 400)
})
const header = 'reference,amount,payment_ids\n'
async function newCapture(workspace: string) {
  const issued = await owner.api('invoice', { org: workspace, ...bill })
  await alice.api('claim', { key: issued.key })
  await alice.api('pay', { invoice: issued.invoice })
  const data = await owner.api('team?org=' + workspace)
  return data.payments.find((p: Obj) => p.invoice === issued.invoice)
}
test('preview is scoped, reports line errors, and makes no postings', async () => {
  const { org: id } = await owner.api('organization', { name: 'CSV test' })
  const p = await newCapture(id)
  const csv = header + 'BANK-001,979.99,' + p.id
  const before = await owner.api('team?org=' + id)
  const preview = await owner.api('bankpreview', { org: id, csv: '\uFEFF' + csv })
  assert.deepEqual(preview, {
    count: 1,
    mismatches: 1,
    rows: [{ reference: 'BANK-001', operations: 1, received: 97999, expected: 98000 }],
  })
  await outside.api('bankpreview', { org: other, csv }, 409)
  for (const [line, status] of [
    ['BANK-002,1.00,' + p.id, 409],
    ['BANK-001,2.00,X', 409],
    ['BANK-002,bad,X', 400],
    ['bad', 400],
  ] as const) {
    const err = await owner.api('bankpreview', { org: id, csv: csv + '\n' + line }, status)
    assert.match(err.error, /Line 3/)
  }
  await owner.api('bankpreview', { org: id, csv: csv + ' '.repeat(200000) }, 400)
  const after = await owner.api('team?org=' + id)
  for (const key of ['batches', 'payments', 'journal', 'audit'])
    assert.deepEqual(after[key], before[key])
  await owner.api('settle', { org: id, reference: 'OTHER-001', ids: [p.id], amount: '980' })
  await owner.api('bankfile', { org: id, csv }, 409)
  assert.equal((await owner.api('team?org=' + id)).batches.length, 1)
})
test('competing files in opposite payment order commit once and remain atomic', async () => {
  const { org: id } = await owner.api('organization', { name: 'Concurrent import' })
  const p = await newCapture(id),
    r = await newCapture(id)
  const a = header + 'DEP-A,980,' + p.id + '\nDEP-B,980,' + r.id
  const b = header + 'DEP-C,980,' + r.id + '\nDEP-D,980,' + p.id
  assert.equal((await owner.api('bankpreview', { org: id, csv: a })).count, 2)
  const results = await Promise.all(
    [a, b].map((csv) => owner.api('bankfile', { org: id, csv }, [200, 409]))
  )
  assert.equal(results.filter((r) => r.count === 2).length, 1)
  const data = await owner.api('team?org=' + id)
  assert.equal(data.batches.length, 2)
  assert.equal(data.journal.length, 6)
  assert.equal(data.audit.filter((r: Obj) => r.action === 'Bank file reconciled').length, 1)
})
test('ledger pages and full filtered export agree, including literal wildcard characters', async () => {
  const { org: id } = await owner.api('organization', { name: 'Ledger pages' })
  const p = await newCapture(id)
  for (let i = 0; i < 25; i++)
    await owner.api('refund', { org: id, invoice: p.invoice, key: randomUUID(), amount: '1' })
  const path = 'ledger?org=' + id
  const page1 = await owner.api(path),
    page2 = await owner.api(path + '&page=1')
  assert.equal(page1.total, 27)
  assert.equal(page1.rows.length, 25)
  assert.equal(page2.rows.length, 2)
  const all = await owner.api(path + '&export=1&search=gATeway')
  assert.deepEqual(all.rows, [...page1.rows, ...page2.rows])
  assert.equal(new Set(all.rows.map((r: Obj) => r.id)).size, 27)
  assert.equal((await owner.api(path + '&search=' + p.id)).total, 2)
  assert.equal((await owner.api(path + '&search=' + p.invoice.toLowerCase())).total, 27)
  assert.equal((await owner.api(path + '&search=1.00')).total, 25)
  assert.equal((await owner.api(path + '&search=20.00&export=1')).rows.length, 1)
  for (const term of ['_', '%25', '!'])
    assert.equal((await owner.api(path + '&search=' + term)).total, 0)
})
test('dashboard pages preserve complete totals, receipts, search, exports and access boundaries', async () => {
  const demo = client()
  await demo.api('demo', {})
  const personal = await demo.api('home?view=Home')
  const workspace = personal.teams[0].id
  const legacy = await demo.api('team?org=' + workspace)
  assert.equal(personal.dashboard.totals.invoices, 8)
  assert.equal(personal.dashboard.activity.rows.length, 7)
  assert.equal(personal.dashboard.due.length, 2)
  assert.equal(personal.activity, undefined)
  const base = 'home?view=Home&org=' + workspace
  const home = await demo.api(base)
  assert.equal(home.team.invoices, undefined)
  assert.equal(home.team.payments, undefined)
  const end = await demo.api(base + '&page=999')
  assert.equal(end.dashboard.activity.page, 1)
  assert.deepEqual(end.dashboard.totals, home.dashboard.totals)
  const ids = [...home.dashboard.activity.rows, ...end.dashboard.activity.rows].map(
    (r: Obj) => r.id
  )
  assert.equal(new Set(ids).size, 8)
  const { totals, trend } = home.dashboard
  assert.equal(
    totals.paid,
    legacy.invoices.reduce((n: number, i: Obj) => n + (i.posted ? i.amount - i.returned : 0), 0)
  )
  assert.equal(
    totals.received,
    legacy.batches.reduce((n: number, b: Obj) => n + b.received, 0)
  )
  assert.equal(totals.issues, 1)
  assert.equal(
    trend.reduce((n: number, d: Obj) => n + d.captures, 0),
    legacy.payments.length
  )
  assert.equal((await demo.api(base + '&tab=Unpaid')).dashboard.activity.total, 2)
  const payments = await demo.api(base + '&tab=Payments')
  assert.equal(payments.dashboard.activity.invoices.length, legacy.payments.length)
  const last = ids.at(-1)
  assert.equal((await demo.api('records?view=Invoices&search=' + last)).rows[0].id, last)
  const receipt = await demo.api('details?invoice=' + last)
  assert.equal(receipt.linked.length, 1)
  assert.equal(receipt.linked[0].fee, undefined)
  const deposit = 'details?org=' + workspace + '&reference=' + home.dashboard.issue.reference
  assert.ok((await demo.api(deposit)).linked.length)
  await outside.api(deposit, undefined, 403)
  await outside.api('details?invoice=' + last, undefined, 404)
  await outside.api('records?view=Payments&org=' + workspace, undefined, 403)
  await demo.api(base + '&page=-1', undefined, 400)
  await demo.api(base + '&tab=Unknown', undefined, 400)
  await demo.api('records?view=Activity', undefined, 400)
  const { org: id } = await owner.api('organization', { name: 'History pages' })
  const payment = await newCapture(id)
  for (let i = 0; i < 25; i++)
    await owner.api('refund', { org: id, invoice: payment.invoice, key: randomUUID(), amount: '1' })
  const history = 'records?view=Payments&org=' + id + '&search=' + payment.invoice
  const first = await owner.api(history),
    lastPage = await owner.api(history + '&page=1')
  assert.equal(first.total, 26)
  assert.equal(lastPage.rows.length, 1)
  assert.deepEqual((await owner.api(history + '&export=1')).rows, [...first.rows, ...lastPage.rows])
  assert.equal(
    (await owner.api('details?invoice=' + payment.invoice + '&org=' + id)).linked.length,
    26
  )
  assert.equal((await owner.api('home?view=Home&org=' + id)).dashboard.totals.awaiting, 95500)
})
test('signed HTTP capture and customer checkout race posts one payment', async () => {
  const { org: id } = await owner.api('organization', { name: 'Webhook test' })
  const issued = await owner.api('invoice', { org: id, ...bill })
  await alice.api('claim', { key: issued.key })
  const secret = randomUUID()
  const hook = await serve({ file, org: id, secret })
  try {
    const event = { event: 'delivery', invoice: issued.invoice, kind: 'capture', amount: 100000 }
    async function send(body: unknown, status = 200) {
      const raw = JSON.stringify(body)
      const signature = createHmac('sha256', secret).update(raw).digest('hex')
      const r = await fetch(hook.url + '/hooks/capture', {
        method: 'POST',
        body: raw,
        headers: {
          'content-type': 'application/json',
          'x-signature': signature,
        },
      })
      assert.equal(r.status, status)
      return (await r.json()) as Obj
    }
    await send(null, 400)
    await send({ ...event, invoice }, 409)
    const [provider, checkout] = await Promise.all([
      send(event),
      alice.api('pay', { invoice: issued.invoice }),
    ])
    assert.equal(Number(!!provider.added) + Number(!!checkout.paid), 1)
    assert.equal((await send(event)).added, false)
    await send({ ...event, amount: 1 }, 409)
    const data = await owner.api('team?org=' + id)
    assert.equal(data.payments.length, 1)
    assert.equal(data.journal.length, 2)
  } finally {
    await hook.close()
  }
})

if (process.env.RF_TEST_PG === '1')
  test('PostgreSQL read snapshot stays consistent while another client commits', async () => {
    const db = await connect(false)
    try {
      const name = 'Snapshot ' + randomUUID()
      await db.read(async (q) => {
        const find = () => q('SELECT id FROM organizations WHERE name=?', name)
        assert.equal((await find()).length, 0)
        await owner.api('organization', { name })
        assert.equal((await find()).length, 0)
      })
      assert.equal((await db.query('SELECT id FROM organizations WHERE name=?', name)).length, 1)
    } finally {
      await db.close()
    }
  })

if (process.env.RF_TEST_PG === '1')
  test('production host, origin, cookies and disabled sandbox routes', async () => {
    const db = await connect(false)
    const email = randomUUID() + '@example.org',
      id = randomUUID()
    try {
      await db.query(
        'INSERT INTO users VALUES(?,?,?,?,?)',
        id,
        email,
        'Production fixture',
        await passwordHash(pw),
        Date.now()
      )
      await db.query('INSERT INTO verified_emails VALUES(?,?,?,?)', id, email, 'resend', Date.now())
    } finally {
      await db.close()
    }
    const prod = await serve({ production: true })
    function call(path: string, body?: Obj, headers: Record<string, string> = {}) {
      return new Promise<{ status: number; headers: IncomingHttpHeaders; data: Obj }>(
        (resolve, reject) => {
          const r = httpRequest(
            prod.url + path,
            {
              method: body ? 'POST' : 'GET',
              headers: {
                host: 'app.example.org',
                origin: 'https://app.example.org',
                'content-type': 'application/json',
                ...headers,
              },
            },
            (res) => {
              let raw = ''
              res.on('data', (chunk) => {
                raw += chunk
              })
              res.on('end', () =>
                resolve({ status: res.statusCode!, headers: res.headers, data: JSON.parse(raw) })
              )
            }
          )
          r.once('error', reject)
          r.end(body ? JSON.stringify(body) : undefined)
        }
      )
    }
    try {
      assert.equal(
        (await call('/api/home', undefined, { host: 'unknown.example.org' })).status,
        403
      )
      assert.equal(
        (await call('/health', undefined, { host: 'healthcheck.railway.app' })).status,
        200
      )
      assert.equal(
        (await call('/api/login', { email, password: pw }, { origin: 'https://other.example.org' }))
          .status,
        403
      )
      assert.equal((await call('/api/demo', {})).status, 403)
      const session = await call('/api/login', { email, password: pw })
      assert.equal(session.status, 200)
      const cookie = session.headers['set-cookie']![0]
      assert.match(cookie, /^__Host-rf2=/)
      for (const flag of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'])
        assert.ok(cookie.includes(flag))
      assert.ok(session.headers['strict-transport-security'])
      const home = await call('/api/home', undefined, { cookie: cookie.split(';')[0] })
      assert.equal(home.data.me.email, email)
      assert.equal(home.data.lab, false)
    } finally {
      await prod.close()
    }
  })
