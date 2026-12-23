import { type DB, type Row, check, audit } from './store.ts'
import { applyEvent, order, deposit, refresh, reconcile } from './engine.ts'

export const formats: Row = {
  orders: 'id,merchant,provider,amount,fee,expected_refund,internal,created,batch',
  payments: 'event,oid,provider,op,kind,amount,occurred',
  bank: 'ref,merchant,provider,amount,received',
}
// Restricted spreadsheet format. Identifiers and labels never need embedded
// delimiters or line breaks. Reject complex quoted fields instead of guessing.
export function importRows(db: DB, kind: string, text: string, actor: string) {
  check(Object.hasOwn(formats, kind) && typeof text === 'string', 'Unsupported import')
  const lines = text.trim().split(/\r?\n/)
  check(lines.shift() === formats[kind], 'Expected header ' + formats[kind])
  check(lines.length > 0 && lines.length <= 2000, 'Use 1–2,000 rows')
  const keys = formats[kind].split(',')
  const ids = new Set<string>(),
    refs = new Set<string>()
  let count = 0
  for (const line of lines) {
    const fields = line.split(',')
    check(fields.length === keys.length, 'Wrong number of columns')
    const r: Row = {}
    keys.forEach((k: string, i: number) => {
      let v = fields[i].trim().replace(/^"([^"]*)"$/, '$1')
      if (['amount', 'fee', 'expected_refund'].includes(k)) {
        check(/^-?\d+$/.test(v), 'Use integer paise')
        r[k] = Number(v)
      } else if (['created', 'occurred', 'received'].includes(k)) {
        check(/(Z|[+-]\d\d:\d\d)$/.test(v), 'Use ISO dates with timezone')
        r[k] = Date.parse(v)
      } else r[k] = v
    })
    if (kind === 'orders') {
      order(db, r)
      ids.add(r.id)
      count++
    }
    if (kind === 'payments') {
      if (applyEvent(db, r)) count++
      ids.add(r.oid)
    }
    if (kind === 'bank') {
      if (deposit(db, r)) count++
      refs.add(r.ref)
    }
    if (kind === 'orders' && r.batch) refs.add(r.batch)
  }
  for (const id of ids) {
    const o = db.one('SELECT batch FROM orders WHERE id=?', id)!
    if (o.batch) refs.add(o.batch)
    else reconcile(db, id)
  }
  for (const ref of refs) {
    const o = db.one('SELECT id FROM orders WHERE batch=? LIMIT 1', ref)
    if (o) refresh(db, o.id)
  }
  audit(db, null, 'Imported ' + kind, count + ' new rows from ' + lines.length, actor)
  return count
}
export function csv(rows: Row[]) {
  const fields = [
    'id',
    'merchant',
    'provider',
    'amount',
    'fee',
    'expected_refund',
    'internal',
    'created',
    'batch',
    'captured',
    'refunded',
    'net',
    'status',
    'issue',
  ]
  return [
    fields.join(','),
    ...rows.map((row) =>
      fields
        .map((k) => {
          const v = k === 'created' ? new Date(row[k]).toISOString() : String(row[k] ?? '')
          return (
            '"' +
            (/^[=+@\t\r-]/.test(v) && typeof row[k] === 'string' ? "'" : '') +
            v.replaceAll('"', '""') +
            '"'
          )
        })
        .join(',')
    ),
  ].join('\r\n')
}
