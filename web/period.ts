type Item = Record<string, any>
const day = 86400000
const key = (value: number) => new Date(value + 19800000).toISOString().slice(0, 10)
export function period(payments: Item[], batches: Item[], days: number, now = Date.now()) {
  const rows = Array.from({ length: days }, (_, i) => ({
    day_ist: key(now - (days - i - 1) * day),
    payments: 0,
    captured_paise: 0,
    refunds_paise: 0,
    fees_paise: 0,
    net_paise: 0,
    deposited_paise: 0,
    variance_paise: 0,
    open_discrepancies: 0,
  }))
  const map = new Map(rows.map((r) => [r.day_ist, r]))
  for (const p of payments) {
    const row = map.get(key(p.created))
    if (!row || p.created > now) continue
    if (p.kind === 'capture') {
      row.captured_paise += p.amount
      row.payments += p.operations ?? 1
    } else row.refunds_paise += p.amount
    row.fees_paise += p.fee
    row.net_paise = row.captured_paise - row.refunds_paise - row.fees_paise
  }
  for (const b of batches) {
    const row = map.get(key(b.created))
    if (!row || b.created > now) continue
    row.deposited_paise += b.received
    row.variance_paise += b.received - b.expected
    row.open_discrepancies += b.issues ?? (!b.reviewed && b.received !== b.expected ? 1 : 0)
  }
  return rows
}
