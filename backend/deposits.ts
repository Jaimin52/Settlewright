import type { Query } from './db.ts'
import { ensure, paise, Fault } from './security.ts'

type Entry = { reference: string; received: number; ids: string[]; line?: number }

export function parseDeposits(csv: unknown): Entry[] {
  ensure(typeof csv === 'string' && Buffer.byteLength(csv) <= 200000, 'Limit bank files to 200 KB')
  const lines = csv.trim().split(/\r?\n/)
  ensure(
    lines.shift() === 'reference,amount,payment_ids' && lines.length && lines.length <= 100,
    'Expected reference,amount,payment_ids and 1–100 rows'
  )
  return lines.map((text, index) => {
    const line = index + 2
    const fields = text.split(',').map((s) => s.trim())
    ensure(fields.length === 3, 'Line ' + line + ' · Three columns required')
    const [reference, amount, list] = fields
    try {
      return { reference, received: paise(amount, true), ids: list.split('|'), line }
    } catch (e) {
      if (e instanceof Fault) throw new Fault(e.status, 'Line ' + line + ' · ' + e.message)
      throw e
    }
  })
}

const marks = (values: string[]) => values.map(() => '?').join(',')

// Preview and commit use the same checks. Only commit locks pending payments.
export async function planDeposits(q: Query, org: string, entries: Entry[], commit: boolean) {
  const references = new Set<string>(),
    payments = new Set<string>()
  for (const { reference, ids, line } of entries) {
    const prefix = line ? 'Line ' + line + ' · ' : ''
    ensure(
      /^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,64}$/.test(reference),
      prefix + 'Use a 3–65 character bank reference'
    )
    ensure(!references.has(reference), prefix + 'Duplicate bank reference', 409)
    references.add(reference)
    ensure(
      Array.isArray(ids) && ids.length > 0 && ids.length <= 200,
      prefix + 'Select 1–200 pending entries'
    )
    for (const id of ids) {
      ensure(
        typeof id === 'string' && id.length > 0 && id.length <= 100,
        prefix + 'Invalid payment ID'
      )
      ensure(!payments.has(id), prefix + 'Payment used more than once', 409)
      payments.add(id)
    }
    ensure(payments.size <= 1000, 'Limit imports to 1,000 payments')
  }
  const ids = [...payments],
    refs = [...references]
  const used = await q(
    `SELECT reference FROM batches WHERE org=? AND reference IN (${marks(refs)})`,
    org,
    ...refs
  )
  const taken = new Set(used.map((r) => r.reference))
  // Same order across files even when two operators list payments in reverse.
  const lock = commit ? q.forUpdate || '' : ''
  const pending = await q(
    `SELECT id,kind,amount,fee FROM payments
    WHERE org=? AND reference IS NULL AND id IN (${marks(ids)}) ORDER BY id` + lock,
    org,
    ...ids
  )
  const net = new Map(
    pending.map((p) => [p.id, p.kind === 'capture' ? p.amount - p.fee : -p.amount])
  )
  return entries.map((entry) => {
    const { reference, ids, line } = entry
    const prefix = line ? 'Line ' + line + ' · ' : ''
    ensure(!taken.has(reference), prefix + 'Bank reference already recorded', 409)
    ensure(
      ids.every((id) => net.has(id)),
      prefix + 'Payment missing or already assigned. Refresh and retry.',
      409
    )
    return { ...entry, expected: ids.reduce((total, id) => total + net.get(id)!, 0) }
  })
}

export type Deposit = Awaited<ReturnType<typeof planDeposits>>[number]
