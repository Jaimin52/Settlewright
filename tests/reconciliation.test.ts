import test from 'node:test'
import assert from 'node:assert/strict'
import { header, parseStatement, reconcile } from '../backend/matching.ts'
import { providers, syncGateway } from '../backend/providers.ts'
import { period } from '../web/period.ts'
import { connect } from '../backend/db.ts'
import { enqueueRun, report, workOnce } from '../backend/reconciliation.ts'

const entries = (...rows: string[]) => parseStatement([header, ...rows].join('\n'))
const inv = { id: 'INV1', amount: 10000, returned: 1400, posted: 1 }
test('two captures settle one invoice with a partial refund, exact fees and a duplicate excluded', () => {
  const result = reconcile(
    [inv],
    entries(
      'Gateway,G1,INV1,B1,capture,75.00,1.50',
      'Gateway,G2,INV1,B1,capture,25,0.50',
      'Gateway,R1,INV1,B1,refund,14,0',
      'Gateway,G1,INV1,B1,capture,75,1.50',
      'Bank,D1,,B1,deposit,84,0'
    )
  )
  assert.deepEqual(result.summary, {
    captures: 10000,
    refunds: 1400,
    fees: 200,
    net: 8400,
    operations: 3,
    matched: 3,
    total: 4,
    duplicates: 1,
  })
})
test('partial, missing, excess, duplicate and amount-only matches stay open', () => {
  const result = reconcile(
    [inv, { ...inv, id: 'INV2', amount: 3000 }],
    entries(
      'Stripe,G1,INV1,DEP,capture,50,1',
      'Stripe,G2,INV1,DEP,refund,70,0',
      'Gateway,G3,,S,capture,30,0',
      'Bank,D1,,DEP,deposit,-21,0',
      'Bank,D2,,DEP,deposit,-21,0',
      'Bank,D3,,B,deposit,30,0'
    )
  )
  for (const problem of [
    'Partial payment',
    'Excess refund',
    'Duplicate bank reference',
    'Missing gateway payment',
    'Unlinked operation',
    'Missing deposit',
    'Unlinked deposit',
  ])
    assert.ok(
      result.checks.some((c) => c.result === problem),
      problem
    )
  assert.equal(result.checks.filter((c) => c.confidence === 65).length, 2)
  assert.equal(result.summary.matched, 0)
})
test('bounded plain CSV parsing with exact paise and bank-only provider uploads', () => {
  const line = 'Stripe,G1,,D,capture,23,0'
  for (const row of [
    'Bank,D,,,deposit,20,0',
    line + '00.001',
    line + ',0',
    'Stripe,S1,,,capture,-1,0',
  ])
    assert.throws(() => entries(row), /Line 2/)
  assert.throws(() => parseStatement(header + '\n' + line, true))
  const large = Array.from({ length: 10000 }, (_, i) => 'Gateway,C' + i + ',I,R,capture,1,0')
  assert.equal(reconcile([], entries(...large)).summary.captures, 1000000)
  assert.throws(() => entries(...large, line))
})
test('fees must be nonnegative whole paise below the gross amount, even outside CSV', () => {
  for (const fee of ['-0.01', '1', '1.01', '0.001'])
    assert.throws(() => entries('Gateway,P,I,R,capture,1,' + fee), /Line 2/)
  const [valid] = entries('Gateway,P,I,R,capture,1,0.99')
  assert.equal(reconcile([], [valid]).summary.net, 1)
  for (const fee of [-1, 0.5, 100, 101, NaN])
    assert.throws(() => reconcile([], [{ ...valid, fee }]), /fee/)
  assert.equal(reconcile([], [{ ...valid, fee: null }]).summary.net, null)
})
test('test gateway adapters restrict keys, workspace, live responses, INR, fee data and pagination', async () => {
  const env = {
    RF_GATEWAY_ORG: 'A',
    STRIPE_TEST_KEY: 'sk_test_mock',
    RAZORPAY_TEST_ID: 'rzp_test_mock',
    RAZORPAY_TEST_SECRET: 'mock',
  }
  assert.deepEqual(providers('B', env), [])
  assert.deepEqual(
    providers('A', { ...env, STRIPE_TEST_KEY: 'sk_live_mock', RAZORPAY_TEST_ID: 'rzp_live_mock' }),
    []
  )
  const row = {
    id: 'ch_0',
    captured: true,
    livemode: false,
    amount_captured: 2500,
    amount_refunded: 101,
    currency: 'inr',
    balance_transaction: { fee: 25, currency: 'inr' },
    metadata: { invoice_id: 'INV1', bank_reference: 'D' },
  }
  let page = 0
  await assert.rejects(
    syncGateway('A', 'Stripe', env, async () =>
      Response.json({ data: [{ ...row, balance_transaction: { currency: 'INR', fee: 2500 } }] })
    ),
    /fee/
  )
  await assert.rejects(
    syncGateway('A', 'Razorpay', env, async () =>
      Response.json({ items: [{ ...row, amount: 300, fee: 301 }] })
    ),
    /fee/
  )
  const stripe = await syncGateway('A', 'Stripe', env, async (url, init) => {
    assert.equal(new Headers(init!.headers).get('authorization'), 'Bearer sk_test_mock')
    if (page++) {
      assert.ok(String(url).endsWith('&starting_after=ch_0'))
      return Response.json({ data: [], has_more: false })
    }
    return Response.json({ data: [{ ...row, currency: 'usd' }, row], has_more: true })
  })
  assert.deepEqual(
    stripe.map((r) => [r.invoice, r.reference, r.kind, r.amount, r.fee]),
    [
      ['INV1', 'D', 'capture', 2500, 25],
      ['INV1', 'D', 'refund', 101, 0],
    ]
  )
  await assert.rejects(
    syncGateway('A', 'Stripe', env, async () =>
      Response.json({ data: [{ ...row, livemode: true }] })
    )
  )
  const razor = await syncGateway('A', 'Razorpay', env, async (url, init) => {
    assert.match(String(url), /^https:\/\/api.razorpay.com\//)
    assert.match(new Headers(init!.headers).get('authorization')!, /^Basic /)
    return Response.json({ items: [{ ...row, amount: 1000, fee: null, notes: row.metadata }] })
  })
  assert.equal(reconcile([inv], razor).summary.net, null)
})
test('daily reporting separates recording dates at IST midnight and uses posted deposit differences', () => {
  const now = Date.parse('2026-01-03T00:00:00+05:30')
  const rows = period(
    [
      { created: now - 1, kind: 'capture', amount: 2000, fee: 40 },
      { created: now, kind: 'refund', amount: 60, fee: 0 },
    ],
    [{ created: now, received: 1959, expected: 1960 }],
    2,
    now
  )
  assert.deepEqual(
    rows.map((r) => [r.day_ist, r.net_paise, r.open_discrepancies, r.variance_paise]),
    [
      ['2026-01-02', 1960, 0, 0],
      ['2026-01-03', -60, 1, -1],
    ]
  )
})
test('stale run lease is recovered once, bad file fails atomically, raw input cleared', async () => {
  process.env.RF_DB = ':memory:'
  const db = await connect(true)
  try {
    await db.query("INSERT INTO users VALUES('u','a@example.org','User','disabled',1)")
    await db.query("INSERT INTO organizations VALUES('A','Team','u',0,1)")
    await db.query("INSERT INTO members VALUES('A','u','owner')")
    const submit = () =>
      db.tx((q) => enqueueRun(q, 'u', { org: 'A', source: 'CSV', csv: header + '\nbad' }))
    await submit()
    await assert.rejects(submit(), /in progress/)
    await db.query("UPDATE recon_runs SET stage='Running',lease=1,attempts=1")
    const result = await Promise.all([workOnce(db), workOnce(db)])
    assert.equal(result.filter(Boolean).length, 1)
    const data = await db.read((q) => report(q, 'u', 'A', new URLSearchParams()))
    assert.equal(data.total, 0)
    const [run] = await db.query('SELECT * FROM recon_runs')
    assert.equal(run.stage, 'Failed')
    assert.equal(run.attempts, 2)
    assert.equal(run.payload, '')
    assert.match(run.issue, /Line 2/)
  } finally {
    await db.close()
  }
})
