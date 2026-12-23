import { audit, check, DAY, enqueue, type DB, type Row } from './store.ts'

export const idOK = (v: unknown) =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,69}$/.test(v)
export const moneyOK = (v: unknown) =>
  Number.isSafeInteger(v) && Math.abs(Number(v)) <= 1_000_000_000
const validTime = (t: number) =>
  Number.isSafeInteger(t) && t > 946684800000 && t <= Date.now() + 60_000
const party = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 .&_-]{0,49}$/.test(v)
export function order(db: DB, o: Row) {
  check(
    idOK(o.id) && party(o.merchant) && party(o.provider) && validTime(o.created),
    'Invalid order identifier, party or time'
  )
  check(
    [o.amount, o.fee, o.expected_refund].every(moneyOK) &&
      o.amount > 0 &&
      o.fee >= 0 &&
      o.fee < o.amount &&
      o.expected_refund >= 0 &&
      o.expected_refund <= o.amount,
    'Invalid paise amounts'
  )
  check(
    ['paid', 'failed', 'pending'].includes(o.internal) && (!o.batch || idOK(o.batch)),
    'Invalid status or settlement reference'
  )
  if (o.batch) {
    const prior = db.one(
      'SELECT merchant,provider FROM orders WHERE batch=? UNION ALL SELECT merchant,provider FROM deposits WHERE ref=? LIMIT 1',
      o.batch,
      o.batch
    )
    check(
      !prior || (prior.merchant === o.merchant && prior.provider === o.provider),
      'Settlement belongs to another merchant or provider'
    )
  }
  db.run(
    `INSERT INTO orders(id,merchant,provider,amount,fee,expected_refund,internal,created,batch,changed)
    VALUES(?,?,?,?,?,?,?,?,?,?)`,
    o.id,
    o.merchant,
    o.provider,
    o.amount,
    o.fee,
    o.expected_refund,
    o.internal,
    o.created,
    o.batch || null,
    o.created
  )
}
function post(
  db: DB,
  ref: string,
  oid: string | null,
  batch: string | null,
  dr: string,
  cr: string,
  amount: number,
  time: number
) {
  if (amount)
    db.run(
      'INSERT INTO journal(ref,oid,batch,dr,cr,amount,created) VALUES(?,?,?,?,?,?,?)',
      ref,
      oid,
      batch,
      amount > 0 ? dr : cr,
      amount > 0 ? cr : dr,
      Math.abs(amount),
      time
    )
}
export function deposit(db: DB, b: Row) {
  check(
    idOK(b.ref) &&
      party(b.provider) &&
      party(b.merchant) &&
      moneyOK(b.amount) &&
      validTime(b.received),
    'Invalid bank record'
  )
  const other = db.one('SELECT * FROM orders WHERE batch=? LIMIT 1', b.ref)
  check(
    !other || (other.provider === b.provider && other.merchant === b.merchant),
    'Mismatched batch identity'
  )
  const prior = db.one('SELECT * FROM deposits WHERE ref=?', b.ref)
  if (prior) {
    check(
      prior.amount === b.amount && prior.provider === b.provider && prior.merchant === b.merchant,
      'Conflicting bank reference'
    )
    return false
  }
  db.run(
    'INSERT INTO deposits VALUES(?,?,?,?,?)',
    b.ref,
    b.merchant,
    b.provider,
    b.amount,
    b.received
  )
  post(db, 'bank:' + b.ref, null, b.ref, 'Bank', 'Gateway', b.amount, b.received)
  return true
}
export function validate(e: Row) {
  check(
    e && [e.event, e.oid, e.op].every(idOK) && party(e.provider) && validTime(e.occurred),
    'Invalid event identifiers or timestamp'
  )
  check(
    ['capture', 'refund', 'failed', 'authorized'].includes(e.kind) &&
      moneyOK(e.amount) &&
      e.amount > 0,
    'Invalid operation or amount'
  )
}
// The inbox row and its durable work item are committed in the same transaction.
export function ingest(db: DB, e: Row, delay = 0) {
  validate(e)
  const payload = JSON.stringify(e, Object.keys(e).sort())
  const prior = db.one('SELECT payload FROM inbox WHERE event=?', e.event)
  if (prior) {
    check(prior.payload === payload, 'Event ID reused with different content')
    db.run('UPDATE inbox SET deliveries=deliveries+1 WHERE event=?', e.event)
    return false
  }
  db.run('INSERT INTO inbox(event,payload,received) VALUES(?,?,?)', e.event, payload, Date.now())
  enqueue(db, 'webhook', { event: e.event }, delay)
  return true
}
export function applyEvent(db: DB, e: Row) {
  validate(e)
  const o = db.one('SELECT * FROM orders WHERE id=?', e.oid)
  check(o && o.provider === e.provider, 'Waiting for corresponding order and provider')
  const prior = db.one(
    'SELECT * FROM operations WHERE provider=? AND kind=? AND op=?',
    e.provider,
    e.kind,
    e.op
  )
  if (prior) {
    check(prior.amount === e.amount && prior.oid === e.oid, 'Conflicting operation ID')
    return false
  }
  if (e.kind === 'capture')
    check(o.fee < e.amount, 'The order fee must be less than the captured amount')
  db.run(
    'INSERT INTO operations VALUES(?,?,?,?,?,?,?)',
    e.provider,
    e.op,
    e.oid,
    e.kind,
    e.amount,
    e.event,
    e.occurred
  )
  const key = e.provider + ':' + e.kind + ':' + e.op
  if (e.kind === 'capture') {
    post(db, key, o.id, null, 'Gateway', 'Merchant', e.amount, e.occurred)
    post(db, key + ':fee', o.id, null, 'Merchant', 'Gateway', o.fee, e.occurred)
  }
  if (e.kind === 'refund') post(db, key, o.id, null, 'Merchant', 'Gateway', e.amount, e.occurred)
  // Authorization / failure are evidence, never a downgrade of a captured payment.
  const cap = e.kind === 'capture' ? e.amount : 0,
    refund = e.kind === 'refund' ? e.amount : 0
  db.run(
    'UPDATE orders SET captured=captured+?, refunded=refunded+?, net=net+? WHERE id=?',
    cap,
    refund,
    cap - refund - (cap ? o.fee : 0),
    o.id
  )
  return true
}
export function batchInfo(db: DB, ref: string) {
  return db.one(
    `SELECT count(*) members,coalesce(sum(net),0) expected,
    sum(captured=0) waiting,(SELECT amount FROM deposits WHERE ref=?) actual FROM orders WHERE batch=?`,
    ref,
    ref
  )!
}
export function classify(o: Row, b: Row, now: number) {
  if (o.captures > 1) return 'Duplicate capture'
  if (o.refunded > o.captured) return 'Excess refund'
  if (!o.captured) return now - o.created < 30 * 60000 ? 'Awaiting capture' : 'Missing capture'
  if (o.internal !== 'paid') return 'Status mismatch'
  if (o.amount !== o.captured) return 'Amount mismatch'
  if (o.expected_refund !== o.refunded) return 'Refund mismatch'
  if (!o.batch) return 'Unlinked deposit'
  if (b.actual == null)
    return now - o.created < 2 * DAY ? 'Awaiting settlement' : 'Missing settlement'
  if (b.waiting) return 'Incomplete batch'
  if (b.expected !== b.actual) return 'Settlement mismatch'
  return ''
}
export function reconcile(db: DB, id: string, now = Date.now()) {
  const o = db.one(
    `SELECT *, (SELECT count(*) FROM operations WHERE oid=orders.id AND kind='capture') captures FROM orders WHERE id=?`,
    id
  )!
  const b = o.batch ? batchInfo(db, o.batch) : {}
  const issue = classify(o, b, now)
  const fp = JSON.stringify([
    issue,
    o.captured,
    o.refunded,
    o.captures,
    o.batch,
    b.expected,
    b.actual,
    b.members,
  ])
  if (o.fingerprint === fp) return o.status
  const status = !issue ? 'Matched' : issue.startsWith('Awaiting') ? 'Pending' : 'Exception'
  db.run(
    'UPDATE orders SET status=?,issue=?,fingerprint=?,changed=? WHERE id=?',
    status,
    issue,
    fp,
    now,
    id
  )
  if (o.fingerprint) audit(db, id, 'Reconciled', issue || 'All sources agree', 'System', now)
  return status
}
export function refresh(db: DB, id: string) {
  const o = db.one('SELECT batch FROM orders WHERE id=?', id)!
  if (!o.batch) return reconcile(db, id)
  for (const row of db.all('SELECT id FROM orders WHERE batch=?', o.batch)) reconcile(db, row.id)
}
export function candidates(db: DB, o: Row) {
  if (o.batch || !o.captured) return []
  return db.all(
    `SELECT * FROM deposits d WHERE merchant=? AND provider=? AND amount=?
    AND received BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM orders WHERE batch=d.ref)
    ORDER BY received,ref LIMIT 6`,
    o.merchant,
    o.provider,
    o.net,
    o.created,
    o.created + 7 * DAY
  )
}
export function review(
  db: DB,
  id: string,
  action: string,
  note: string,
  actor: string,
  version: string,
  ref?: string
) {
  const o = db.one('SELECT * FROM orders WHERE id=?', id)
  check(o && o.fingerprint === version, 'Evidence changed. Refresh and review again.')
  check(
    typeof note === 'string' && note.trim().length >= 4 && note.length <= 500,
    'Add a review note (4–500 characters)'
  )
  if (action === 'link') {
    check(
      candidates(db, o).some((b) => b.ref === ref),
      'Candidate is no longer available'
    )
    db.run('UPDATE orders SET batch=? WHERE id=?', ref, id)
    reconcile(db, id)
    audit(db, id, 'Linked ' + ref, note, actor)
    return
  }
  const close = action === 'resolve'
  check(
    close ? o.status === 'Exception' : action === 'reopen' && o.status === 'Resolved',
    'Case state has changed'
  )
  db.run(
    'UPDATE orders SET status=?,changed=? WHERE id=?',
    close ? 'Resolved' : 'Exception',
    Date.now(),
    id
  )
  audit(db, id, close ? 'Resolved' : 'Reopened', note, actor)
}
