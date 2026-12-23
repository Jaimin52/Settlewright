import type { Query, Row } from './db.ts'
import { code, ensure, input } from './security.ts'
import { planDeposits, type Deposit } from './deposits.ts'

const captureFee = (amount: number) => Math.round(amount * 0.02)
export async function log(q: Query, org: string, person: string, action: string, detail: string) {
  await q(
    'INSERT INTO audit VALUES (?,?,?,?,?,?)',
    code('LOG'),
    org,
    person,
    action,
    detail,
    Date.now()
  )
}
async function journal(
  q: Query,
  org: string,
  source: string,
  dr: string,
  cr: string,
  amount: number,
  at: number
) {
  if (amount)
    await q(
      'INSERT INTO journal VALUES(?,?,?,?,?,?,?)',
      code('JE'),
      org,
      source,
      amount > 0 ? dr : cr,
      amount > 0 ? cr : dr,
      Math.abs(amount),
      at
    )
}
export async function post(
  q: Query,
  inv: Row,
  kind: string,
  amount: number,
  operation: string,
  at = Date.now()
) {
  const id = code('PAY'),
    fee = kind === 'capture' ? captureFee(amount) : 0
  await q(
    'INSERT INTO payments VALUES(?,?,?,?,?,?,?,NULL,?)',
    id,
    inv.org,
    inv.id,
    kind,
    amount,
    fee,
    at,
    operation
  )
  await journal(q, inv.org, id, 'Gateway', 'Merchant', kind === 'capture' ? amount : -amount, at)
  await journal(q, inv.org, id + '-fee', 'Merchant', 'Gateway', fee, at)
  return id
}
export async function settle(
  q: Query,
  org: string,
  reference: string,
  ids: string[],
  received: number,
  now = Date.now()
) {
  const [entry] = await planDeposits(q, org, [{ reference, ids, received }], true)
  return recordDeposit(q, org, entry, now)
}
export async function recordDeposit(
  q: Query,
  org: string,
  { reference, ids, expected, received }: Deposit,
  now = Date.now()
) {
  const marks = ids.map(() => '?').join(',')
  await q('INSERT INTO batches VALUES(?,?,?,?,?)', org, reference, expected, received, now)
  const claimed = await q(
    `UPDATE payments SET reference=? WHERE org=? AND reference IS NULL AND id IN (${marks}) RETURNING id`,
    reference,
    org,
    ...ids
  )
  ensure(claimed.length === ids.length, 'Another operator assigned this payment', 409)
  await journal(q, org, 'Bank:' + reference, 'Bank', 'Gateway', received, now)
  return { expected, received }
}
export async function captureEvent(q: Query, org: string, b: Row) {
  const event = input(b.event, 80),
    id = input(b.invoice, 60)
  ensure(
    b.kind === 'capture' && Number.isSafeInteger(b.amount) && b.amount > 0,
    'Expected capture in paise'
  )
  // A supplied fee must agree with the sandbox contract used for posting and replay.
  ensure(
    b.fee === undefined || b.fee === captureFee(b.amount),
    'Expected the test gateway fee in paise'
  )
  const payload = JSON.stringify([id, b.amount, b.kind])
  const [row] = await q(
    `INSERT INTO deliveries VALUES(?,?,?,1,?)
    ON CONFLICT(org,event_id) DO UPDATE SET attempts=deliveries.attempts+1 RETURNING *`,
    org,
    event,
    payload,
    Date.now()
  )
  ensure(row.payload === payload, 'Event identifier conflict', 409)
  if (row.attempts > 1) return { added: false }
  const [inv] = await q(
    'UPDATE invoices SET posted=? WHERE org=? AND id=? AND posted IS NULL AND amount=? RETURNING *',
    Date.now(),
    org,
    id,
    b.amount
  )
  if (!inv) {
    const [prior] = await q('SELECT posted,amount FROM invoices WHERE org=? AND id=?', org, id)
    ensure(
      prior && prior.posted && prior.amount === b.amount,
      'Unknown invoice or amount mismatch',
      409
    )
    return { added: false }
  }
  await post(q, inv, 'capture', b.amount, id)
  const [owner] = await q('SELECT owner FROM organizations WHERE id=?', org)
  await log(q, org, owner.owner, 'Provider test event', event + ' · ' + id)
  return { added: true }
}
