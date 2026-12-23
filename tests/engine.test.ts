import test from 'node:test'
import assert from 'node:assert/strict'
import { open, DAY, enqueue, type DB } from '../lab/src/store.ts'
import { simulate, fixture, scenarios } from '../lab/src/simulator.ts'
import { tick } from '../lab/src/jobs.ts'
import {
  applyEvent,
  deposit,
  ingest,
  review,
  refresh,
  reconcile,
  order,
} from '../lab/src/engine.ts'
import { detail, list, overview, records } from '../lab/src/reports.ts'
import { importRows, csv, formats } from '../lab/src/imports.ts'
import { explain, razorpay, signatureOK } from '../lab/src/integration.ts'
import { createHmac } from 'node:crypto'

function unit(name: string, fn: (db: DB) => void) {
  test(name, () => {
    const db = open(':memory:')
    try {
      fn(db)
    } finally {
      db.close()
    }
  })
}
const time = Date.now() - 1000
const O = {
  id: 'A',
  merchant: 'Shop',
  provider: 'Cashfree',
  amount: 10000,
  fee: 100,
  expected_refund: 0,
  internal: 'paid',
  created: time,
  batch: 'B',
}
const E = {
  event: 'e',
  oid: 'A',
  provider: 'Cashfree',
  kind: 'capture',
  amount: 10000,
  op: 'p',
  occurred: time,
}
const B = { merchant: 'Shop', provider: 'Cashfree', ref: 'B', amount: 9900, received: time }
function drain(db: DB) {
  for (let i = 0; i < 500; i++) if (!tick(db, Date.now() + 30000 + i * 10000)) return
  assert.fail('queue never drained')
}
const expected: Record<string, string> = {
  success: '',
  duplicates: '',
  double: 'Duplicate capture',
  delay: '',
  outage: '',
  reverse: '',
  refund: 'Refund mismatch',
  missing: 'Missing settlement',
  short: 'Settlement mismatch',
  ambiguous: 'Unlinked deposit',
  timeout: 'Status mismatch',
  poison: 'Awaiting capture',
  batch: '',
}
for (const scenario of scenarios)
  unit('simulation / ' + scenario, (db) => {
    const id = db.atomic(() => simulate(db, scenario, 'test'))
    drain(db)
    const d = detail(db, id)
    assert.equal(d.o.issue, expected[scenario])
    if (!d.o.issue) assert.equal(d.o.status, 'Matched')
    if (scenario === 'batch') {
      assert.equal(d.members.length, 3)
      assert.equal(d.batch!.expected, d.bank!.amount)
    }
    if (scenario === 'duplicates') {
      assert.equal(d.events[0].deliveries, 100)
      assert.equal(d.events.length, 1)
      assert.equal(d.entries.length, 3)
    }
    if (scenario === 'reverse')
      assert.deepEqual(
        d.events.map((e) => e.kind),
        ['authorized', 'capture']
      )
    if (scenario === 'poison')
      assert.equal(db.one("SELECT attempts FROM jobs WHERE state='dead'")!.attempts, 4)
  })
unit('claim then crash, lease expires, effects commit once', (db) => {
  const id = simulate(db, 'success', 'test')
  const t = Date.now() + 1
  assert.throws(() =>
    tick(db, t, () => {
      throw Error('simulated death')
    })
  )
  assert.equal(tick(db, t + 4999), false)
  assert.equal(tick(db, t + 5001), true)
  assert.equal(detail(db, id).events.length, 1)
  assert.equal(db.one('SELECT attempts FROM jobs')!.attempts, 2)
})
unit('recovery with an order imported after the webhook', (db) => {
  ingest(db, E)
  tick(db, Date.now() + 5)
  assert.equal(db.one('SELECT state FROM jobs')!.state, 'queued')
  order(db, O)
  deposit(db, B)
  drain(db)
  assert.equal(detail(db, 'A').o.status, 'Matched')
})
unit('paused queue does not claim', (db) => {
  simulate(db, 'success', 'test')
  db.set('paused', 'yes')
  assert.equal(tick(db), false)
  db.set('paused', 'no')
  drain(db)
  assert.equal(db.one('SELECT state FROM jobs')!.state, 'done')
})
unit('conflicting payload for existing event is rejected', (db) => {
  ingest(db, E)
  assert.throws(() => ingest(db, { ...E, amount: 999 }))
})
unit('event and job both roll back on failed commit', (db) => {
  assert.throws(() =>
    db.atomic(() => {
      ingest(db, E)
      throw Error('cancel')
    })
  )
  assert.equal(db.one('SELECT * FROM inbox'), undefined)
  assert.equal(db.one('SELECT * FROM jobs'), undefined)
})
unit('two identifiers for the same financial operation post once', (db) => {
  order(db, O)
  applyEvent(db, E)
  assert.equal(applyEvent(db, { ...E, event: 'e2' }), false)
  assert.equal(detail(db, 'A').o.captured, 10000)
})
unit('conflicting operation rejected', (db) => {
  order(db, O)
  applyEvent(db, E)
  assert.throws(() => applyEvent(db, { ...E, amount: 100 }))
})
unit('duplicate bank import is a no-op', (db) => {
  deposit(db, B)
  assert.equal(deposit(db, B), false)
  assert.throws(() => deposit(db, { ...B, amount: 7 }))
})
unit('no cross-merchant deposits', (db) => {
  order(db, O)
  assert.throws(() => deposit(db, { ...B, merchant: 'Other' }))
})
unit('no cross-provider members', (db) => {
  order(db, O)
  assert.throws(() => order(db, { ...O, id: 'other', provider: 'Other' }))
})
unit('refund arriving first does not mask a missing capture', (db) => {
  order(db, { ...O, expected_refund: 1000 })
  applyEvent(db, { ...E, kind: 'refund', op: 'rf', amount: 1000 })
  assert.equal(reconcile(db, 'A'), 'Exception')
  applyEvent(db, E)
  deposit(db, { ...B, amount: 8900 })
  assert.equal(reconcile(db, 'A'), 'Matched')
})
unit('short bank transfer flags the entire pool', (db) => {
  for (const id of ['A', 'C']) {
    order(db, { ...O, id })
    applyEvent(db, { ...E, oid: id, op: id })
  }
  deposit(db, B)
  refresh(db, 'A')
  assert.equal(list(db, { issue: 'Settlement mismatch' }).total, 2)
})
unit('30 minute capture boundary', (db) => {
  order(db, O)
  assert.equal(reconcile(db, 'A', time + 1799999), 'Pending')
  assert.equal(reconcile(db, 'A', time + 1800000), 'Exception')
})
unit('48 hour bank boundary', (db) => {
  order(db, O)
  applyEvent(db, E)
  assert.equal(reconcile(db, 'A', time + 2 * DAY - 1), 'Pending')
  assert.equal(reconcile(db, 'A', time + 2 * DAY), 'Exception')
})
unit('amount mismatch cannot auto-close', (db) => {
  order(db, O)
  applyEvent(db, { ...E, amount: 9900 })
  deposit(db, { ...B, amount: 9800 })
  refresh(db, 'A')
  assert.equal(detail(db, 'A').o.issue, 'Amount mismatch')
})
unit('candidate review binds one specific reference', (db) => {
  const id = simulate(db, 'ambiguous', 'test')
  drain(db)
  const d = detail(db, id)
  assert.equal(d.candidates.length, 2)
  assert.throws(() => review(db, id, 'link', 'checked', 'test', d.o.fingerprint, 'wrong'))
  review(db, id, 'link', 'checked', 'test', d.o.fingerprint, d.candidates[1].ref)
  assert.equal(detail(db, id).o.status, 'Matched')
  assert.equal(records(db, { view: 'bank', free: '1' }).rows.length, 1)
})
unit('review stays closed until new evidence arrives', (db) => {
  const id = simulate(db, 'double', 'test')
  drain(db)
  const d = detail(db, id)
  review(db, id, 'resolve', 'checked', 'test', d.o.fingerprint)
  assert.equal(reconcile(db, id), 'Resolved')
  applyEvent(db, {
    ...E,
    oid: id,
    provider: d.o.provider,
    op: 'refund',
    kind: 'refund',
    amount: 123,
  })
  assert.equal(reconcile(db, id), 'Exception')
  assert.throws(() => review(db, id, 'resolve', 'stale', 'test', d.o.fingerprint))
})
unit('operator can reopen with note only', (db) => {
  const id = simulate(db, 'timeout', 'test')
  drain(db)
  const fp = detail(db, id).o.fingerprint
  assert.throws(() => review(db, id, 'resolve', '   ', 'test', fp))
  review(db, id, 'resolve', 'checked', 'test', fp)
  review(db, id, 'reopen', 'look again', 'test', fp)
  assert.equal(detail(db, id).history.at(-1)!.title, 'Reopened')
})
unit('postings cannot be mutated or removed', (db) => {
  deposit(db, B)
  assert.throws(() => db.run('DELETE FROM journal'))
  assert.throws(() => db.run('UPDATE journal SET amount=1'))
})
unit('balanced ledger and independently expected balances', (db) => {
  order(db, O)
  deposit(db, B)
  applyEvent(db, E)
  const { balances } = records(db, { view: 'ledger' })
  const results = (search: string) => records(db, { view: 'ledger', search }).rows.length
  assert.equal(results('GaTeWa'), 3)
  assert.equal(results('merchant'), 2)
  assert.equal(results('99.00'), 1)
  for (const term of ['_', '%', '!']) assert.equal(results(term), 0)
  assert.deepEqual(Object.fromEntries(balances.map((b) => [b.account, b.debit - b.credit])), {
    Gateway: 0,
    Merchant: -9900,
    Bank: 9900,
  })
})
for (const amount of [0, -1, 0.1, Infinity, NaN, 1000000001])
  unit('reject invalid capture ' + amount, (db) => {
    order(db, O)
    assert.throws(() => applyEvent(db, { ...E, amount }))
  })
unit('a smaller capture cannot post a fee equal to or above its amount', (db) => {
  order(db, O)
  for (const amount of [O.fee, O.fee - 1])
    assert.throws(() => applyEvent(db, { ...E, amount }), /fee/)
  assert.equal(db.all('SELECT * FROM operations').length, 0)
  assert.equal(db.all('SELECT * FROM journal').length, 0)
  assert.ok(applyEvent(db, { ...E, amount: O.fee + 1 }))
})
unit('CSV sources reconcile correctly', (db) => {
  const t = new Date(time).toISOString()
  importRows(
    db,
    'orders',
    formats.orders + '\nA,Shop,Cashfree,10000,100,0,paid,' + t + ',B',
    'test'
  )
  importRows(db, 'payments', formats.payments + '\ne,A,Cashfree,p,capture,10000,' + t, 'test')
  importRows(db, 'bank', formats.bank + '\nB,Shop,Cashfree,9900,' + t, 'test')
  assert.equal(detail(db, 'A').o.status, 'Matched')
})
unit('invalid CSV rolls back the whole import', (db) => {
  const line = 'B,Shop,Cashfree,9900,' + new Date(time).toISOString()
  assert.throws(() =>
    db.atomic(() => importRows(db, 'bank', formats.bank + '\n' + line + '\nmalformed', 'test'))
  )
  assert.equal(db.one('SELECT * FROM deposits'), undefined)
})
unit('protect exported labels from formula interpretation', () => {
  assert.ok(csv([{ merchant: '=1+1', created: time }]).includes("'=1+1"))
})
unit('filter merchant, amount and operation', (db) => {
  order(db, O)
  applyEvent(db, E)
  assert.equal(list(db, { search: 'p', merchant: 'Shop', min: '100', max: '100' }).total, 1)
  assert.equal(list(db, { max: '99' }).total, 0)
})
unit('large batches and paged rescan preserve count', (db) => {
  enqueue(db, 'generate', { prefix: 'G', remaining: 503 })
  drain(db)
  enqueue(db, 'reconcile')
  drain(db)
  assert.equal(list(db, {}).total, 503)
  assert.equal(overview(db, 14).series.at(-1)!.n, 503)
  assert.equal(list(db, { page: 25 }).rows.length, 3)
})
test('verify exact raw webhook bytes', () => {
  const raw = Buffer.from('{"x":1}')
  const sig = createHmac('sha256', 'example').update(raw).digest('hex')
  assert.ok(signatureOK(raw, sig, 'example'))
  assert.ok(!signatureOK(Buffer.from('{"x": 1}'), sig, 'example'))
  assert.ok(!signatureOK(raw, sig, ''))
})
test('Razorpay event normalization', () => {
  const payload = {
    payment: { entity: { id: 'pay', order_id: 'A', currency: 'INR', amount: 10000 } },
  }
  assert.equal(razorpay({ payload, event: 'payment.captured', created_at: 123 }, 'event').op, 'pay')
  assert.throws(() => razorpay({ payload, event: 'order.paid' }, 'event'))
})
test('AI request excludes notes, IDs and merchant names', async () => {
  const answer = await explain(
    { ...O, merchant: 'PRIVATE_VENDOR', note: 'PRIVATE_NOTE', id: 'PRIVATE_ID' },
    null,
    async (_, init) => {
      assert.ok(!String(init!.body).includes('PRIVATE'))
      return Response.json({
        output: [{ content: [{ type: 'output_text', text: 'Verify the capture' }] }],
      })
    }
  )
  assert.equal(answer, 'Verify the capture')
})
unit('daily rollup equals source rows after review, rescan and rollback', (db) => {
  const id = simulate(db, 'double', 'test')
  simulate(db, 'success', 'test')
  simulate(db, 'delay', 'test')
  drain(db)
  const o = detail(db, id).o
  review(db, id, 'resolve', 'verified', 'operator', o.fingerprint)
  assert.throws(() =>
    db.atomic(() => {
      simulate(db, 'success', 'test')
      throw Error('cancel')
    })
  )
  enqueue(db, 'reconcile')
  drain(db)
  const a = overview(db, 7).series.at(-1)!
  assert.equal(a.n, 3)
  assert.equal(a.resolved, 1)
  assert.equal(a.matched, 2)
  assert.equal(a.volume, db.one('SELECT sum(amount) s FROM orders')!.s)
  assert.equal(a.exceptions, 0)
})
unit('distributed example CSV reconciles one pool and exposes a short deposit', (db) => {
  for (const kind of ['orders', 'payments', 'bank']) {
    importRows(
      db,
      kind,
      readFileSync(new URL('../lab/examples/' + kind + '.csv', import.meta.url), 'utf8'),
      'test'
    )
  }
  const a = detail(db, 'WEB-901'),
    b = detail(db, 'WEB-903')
  assert.equal(a.batch!.expected, 137000)
  assert.equal(a.o.status, 'Matched')
  assert.equal(b.bank!.amount - b.batch!.expected, -1400)
  assert.equal(b.o.issue, 'Settlement mismatch')
})
import { readFileSync } from 'node:fs'
