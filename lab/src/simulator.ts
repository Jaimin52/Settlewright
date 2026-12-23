import { randomUUID } from 'node:crypto'
import { audit, DAY, type DB, type Row } from './store.ts'
import { applyEvent, deposit, ingest, order, reconcile } from './engine.ts'

export const scenarios = [
  'success',
  'duplicates',
  'double',
  'delay',
  'outage',
  'reverse',
  'refund',
  'missing',
  'short',
  'ambiguous',
  'timeout',
  'poison',
  'batch',
]
const merchants = [
  'Orbit Supply',
  'Nexa Labs',
  'Bloom Studio',
  'Atlas Sports',
  'Pine & Co',
  'Copper Lane',
  'Elevate',
  'Fold Books',
]
const gateways = ['Razorpay', 'Cashfree', 'Stripe']
export const midnight = (time = Date.now()) => Math.floor((time + 19800000) / DAY) * DAY - 19800000
export function fixture(
  db: DB,
  id: string,
  scenario: string,
  t: number,
  i: number,
  direct = false,
  group?: string
) {
  const amount = (400 + ((i * 7919) % 4500)) * 100,
    fee = Math.round(amount * 0.02)
  const merchant = merchants[i % merchants.length],
    provider = gateways[i % 3]
  const refund = scenario === 'refund' ? Math.floor(amount / 4) : 0
  const batch = group || 'UTR-' + id
  const base = {
    id,
    merchant,
    provider,
    amount,
    fee,
    internal: scenario === 'timeout' ? 'failed' : 'paid',
    expected_refund: scenario === 'refund' && !direct ? refund * 2 : refund,
    created: t,
    batch: scenario === 'ambiguous' ? null : batch,
  }
  order(db, base)
  const capture = {
    oid: id,
    provider,
    event: 'evt-' + id,
    op: 'pay-' + id,
    kind: 'capture',
    amount,
    occurred: t + 100,
  }
  function send(e: Row, delay = 0) {
    if (direct) applyEvent(db, e)
    else ingest(db, e, delay)
  }
  if (scenario === 'poison') {
    send({ ...capture, provider: 'Offline' })
  } else {
    send(capture, scenario === 'delay' ? 8000 : scenario === 'outage' ? 16000 : 0)
  }
  if (scenario === 'duplicates') {
    for (let k = 0; k < 99; k++) send(capture)
    send({ ...capture, event: 'alt-' + id })
  }
  if (scenario === 'double')
    send({ ...capture, event: 'second-' + id, op: 'again-' + id, occurred: t + 200 })
  if (scenario === 'reverse')
    send({ ...capture, kind: 'authorized', occurred: t + 25, event: 'early-' + id }, 1700)
  if (refund)
    send({
      ...capture,
      kind: 'refund',
      amount: refund,
      op: 'rf-' + id,
      event: 'refund-' + id,
      occurred: t + 190,
    })
  const net = (amount - fee) * (scenario === 'double' ? 2 : 1) - refund
  const bank = {
    merchant,
    provider,
    amount: scenario === 'short' ? net - 12500 : net,
    received: t + 300,
    ref: batch,
  }
  if (!group && scenario !== 'missing') {
    deposit(db, bank)
    if (scenario === 'ambiguous') deposit(db, { ...bank, ref: batch + '-B' })
  }
  if (!group) reconcile(db, id)
  return bank
}
export function simulate(db: DB, scenario: string, actor: string) {
  const prefix = 'SW-' + randomUUID().slice(0, 8).toUpperCase(),
    now = Date.now() - 500
  const i = Math.floor(Math.random() * 10000)
  if (scenario === 'batch') {
    const ref = 'SET-' + prefix
    const rows = [0, 24, 48].map((n, k) =>
      fixture(db, prefix + '-' + k, 'success', now, i + n, false, ref)
    )
    deposit(db, { ...rows[0], amount: rows.reduce((s, r) => s + r.amount, 0) })
  } else fixture(db, prefix, scenario, scenario === 'missing' ? now - 3 * DAY : now, i)
  const id = scenario === 'batch' ? prefix + '-0' : prefix
  audit(db, id, 'Scenario started', scenario, actor)
  return id
}
// Deterministic day-to-day variation for a reproducible dashboard. Historical fixtures
// load through the same posting code without queuing thousands of HTTP requests.
export function seed(db: DB) {
  if (db.setting('initialized')) return
  db.atomic(() => {
    const today = midnight(),
      now = Date.now() - 1000
    let i = 10000
    for (let d = 59; d >= 0; d--) {
      const size = Math.round(
        95 + (60 - d) * 1.45 + Math.sin(d * 1.53) * 29 + Math.cos(d * 0.62) * 24
      )
      const start = today - d * DAY,
        span = Math.min(DAY - 1000, now - start)
      for (let j = 0; j < size; j++) {
        i++
        const t = Math.round(start + (span * (j + 1)) / size)
        let kind =
          i % 79 === 0
            ? 'double'
            : i % 61 === 0
            ? 'timeout'
            : i % 53 === 0
            ? 'short'
            : i % 131 === 0
            ? 'ambiguous'
            : i % 17 === 0
            ? 'refund'
            : 'success'
        if ((d < 2 && i % 4 === 0) || i % 93 === 0) kind = 'missing'
        if (d === 0 && j >= size - 5)
          kind = ['short', 'timeout', 'missing', 'double', 'ambiguous'][j - size + 5]
        fixture(db, 'SW-' + i, kind, t, i, true)
      }
    }
    db.set('initialized', 'yes')
    db.set('lastRun', String(Date.now()))
    audit(db, null, 'Sandbox initialized', String(i - 10000) + ' synthetic orders')
  })
}
