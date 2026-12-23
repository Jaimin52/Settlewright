import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { ensure, Fault, paise } from './security.ts'
import type { Row } from './db.ts'

export type Entry = {
  source: string
  id: string
  invoice: string
  reference: string
  kind: string
  amount: number
  fee: number | null
}
export type Check = {
  category: string
  subject: string
  result: string
  expected: number | null
  actual: number | null
  confidence: number
  detail: string
}
export const header = 'source,id,invoice,reference,kind,amount,fee'
const identifier = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/

export function validateFee(amount: number, fee: number | null) {
  ensure(Number.isSafeInteger(amount) && amount > 0, 'Use a positive gateway amount in paise')
  ensure(
    fee === null || (Number.isSafeInteger(fee) && fee >= 0 && fee < amount),
    'The fee must be at least zero and less than the transaction amount'
  )
}
export function parseStatement(csv: string, bankOnly = false): Entry[] {
  const lines = csv.trim().split(/\r?\n/)
  ensure(
    lines.shift() === header && lines.length > 0 && lines.length <= 10000,
    'Use the template header and 1–10,000 rows'
  )
  return lines.map((line, i) => {
    try {
      const fields = line.split(',').map((s) => s.trim())
      const [source, id, invoice, reference, kind, value, cost] = fields
      ensure(
        fields.length === 7 &&
          identifier.test(id) &&
          (!invoice || identifier.test(invoice)) &&
          (!reference || identifier.test(reference)),
        'Check the seven columns and IDs'
      )
      const amount = paise(value, true),
        fee = paise(cost, true)
      if (source === 'Bank')
        ensure(
          kind === 'deposit' && !invoice && reference && fee === 0,
          'Bank deposits require a reference, blank invoice and zero fee'
        )
      else {
        ensure(
          !bankOnly &&
            ['Stripe', 'Razorpay', 'Gateway'].includes(source) &&
            ['capture', 'refund'].includes(kind),
          'Check the gateway and transaction kind'
        )
        validateFee(amount, fee)
      }
      return { source, id, invoice, reference, kind, amount, fee }
    } catch (e) {
      throw new Fault(400, 'Line ' + (i + 2) + ' · ' + (e as Error).message)
    }
  })
}
function group<T>(map: Map<string, T[]>, key: string, value: T) {
  if (!map.has(key)) map.set(key, [])
  map.get(key)!.push(value)
}
const total = (ops: Entry[], kind: string) =>
  ops.reduce((n, p) => n + (p.kind === kind ? p.amount : 0), 0)
const evidence = (ops: Entry[]) =>
  ops.length +
  ' operations · ' +
  ops
    .slice(0, 4)
    .map((p) => p.source + ' ' + p.id)
    .join(', ') +
  (ops.length > 4 ? ' …' : '')

export function reconcile(invoices: Row[], entries: Entry[]) {
  const checks: Check[] = [],
    seen = new Set<string>(),
    invoiceMap = new Map(invoices.map((i) => [i.id, i]))
  const byInvoice = new Map<string, Entry[]>(),
    byRef = new Map<string, Entry[]>(),
    deposits = new Map<string, Entry[]>()
  const operations: Entry[] = [],
    unknown: Entry[] = []
  const add = (
    category: string,
    subject: string,
    result: string,
    expected: number | null,
    actual: number | null,
    confidence: number,
    detail: string
  ) => checks.push({ category, subject, result, expected, actual, confidence, detail })
  for (const p of entries) {
    if (p.kind === 'deposit') ensure(p.fee === 0, 'Bank deposits require zero fee')
    else validateFee(p.amount, p.fee)
    const identity = p.source + ':' + p.id
    if (seen.has(identity)) {
      add(
        'Duplicate',
        identity,
        'Repeated ID',
        null,
        p.amount,
        0,
        'Only the first row counts toward totals. Compare the original export before posting.'
      )
      continue
    }
    seen.add(identity)
    if (p.kind === 'deposit') {
      group(deposits, p.reference, p)
      continue
    }
    operations.push(p)
    if (invoiceMap.has(p.invoice)) group(byInvoice, p.invoice, p)
    else unknown.push(p)
    if (p.reference) group(byRef, p.reference, p)
    else
      add(
        'Bank',
        p.id,
        'No settlement reference',
        null,
        null,
        0,
        'Obtain the settlement advice for this gateway operation.'
      )
  }
  const unmatchedInvoices = new Map<string, string[]>()
  for (const inv of invoices) {
    const ops = byInvoice.get(inv.id) || []
    if (!ops.length) {
      group(unmatchedInvoices, String(inv.amount), inv.id)
      if (inv.posted)
        add(
          'Invoice',
          inv.id,
          'Missing gateway payment',
          inv.amount,
          0,
          0,
          'Posted in Settlewright without a matching capture in this snapshot.'
        )
      continue
    }
    const paid = total(ops, 'capture'),
      refund = total(ops, 'refund')
    const reason =
      paid === 0
        ? 'Missing capture'
        : paid < inv.amount
        ? 'Partial payment'
        : paid > inv.amount
        ? 'Excess capture'
        : !inv.posted
        ? 'Not posted in portal'
        : 'Matched'
    add('Invoice', inv.id, reason, inv.amount, paid, reason === 'Matched' ? 100 : 60, evidence(ops))
    if (refund || inv.returned) {
      const status =
        refund > paid ? 'Excess refund' : refund !== inv.returned ? 'Refund mismatch' : 'Matched'
      add(
        'Refund',
        inv.id,
        status,
        inv.returned,
        refund,
        status === 'Matched' ? 100 : 60,
        evidence(ops.filter((p) => p.kind === 'refund'))
      )
    }
  }
  for (const op of unknown) {
    const choices = op.kind === 'capture' ? unmatchedInvoices.get(String(op.amount)) || [] : []
    add(
      'Invoice',
      op.id,
      'Unlinked operation',
      null,
      op.amount,
      choices.length === 1 ? 65 : 0,
      choices.length === 1
        ? 'Amount only. Check invoice ' + choices[0]
        : choices.length
        ? 'Several invoices have this amount.'
        : 'Check the gateway invoice ID.'
    )
  }
  const free = new Map<string, string[]>()
  for (const [ref, rows] of deposits)
    if (!byRef.has(ref) && rows.length === 1) group(free, String(rows[0].amount), ref)
  for (const [ref, ops] of byRef) {
    const bank = deposits.get(ref) || []
    const expected = ops.some((p) => p.fee === null)
      ? null
      : ops.reduce((n, p) => n + (p.kind === 'refund' ? -p.amount : p.amount) - p.fee!, 0)
    const actual = bank.length === 1 ? bank[0].amount : null
    const choices = free.get(String(expected)) || []
    const result =
      bank.length > 1
        ? 'Duplicate bank reference'
        : expected === null
        ? 'Unknown gateway fee'
        : actual === null
        ? 'Missing deposit'
        : expected === actual
        ? 'Matched'
        : actual < expected
        ? 'Short deposit'
        : 'Excess deposit'
    const suggest = bank.length === 0 && choices.length === 1
    add(
      'Bank',
      ref,
      result,
      expected,
      actual,
      result === 'Matched' ? 100 : suggest ? 65 : bank.length === 1 ? 60 : 0,
      (suggest ? 'Amount only. Check bank reference ' + choices[0] + '. ' : '') + evidence(ops)
    )
  }
  for (const [ref, rows] of deposits)
    if (!byRef.has(ref))
      add(
        'Bank',
        ref,
        rows.length === 1 ? 'Unlinked deposit' : 'Duplicate bank reference',
        null,
        rows.length === 1 ? rows[0].amount : null,
        0,
        evidence(rows)
      )
  const captures = total(operations, 'capture'),
    refunds = total(operations, 'refund')
  const fees = operations.some((p) => p.fee === null)
    ? null
    : operations.reduce((n, p) => n + p.fee!, 0)
  const matched = checks.filter((c) => c.result === 'Matched').length
  return {
    checks,
    summary: {
      captures,
      refunds,
      fees,
      net: fees === null ? null : captures - refunds - fees,
      operations: operations.length,
      matched,
      total: checks.length,
      duplicates: checks.filter((c) => c.category === 'Duplicate').length,
    },
  }
}

if (!isMainThread && workerData?.recon) {
  try {
    const { invoices, entries, csv, bankOnly } = workerData
    const rows = csv ? parseStatement(csv, bankOnly) : []
    parentPort!.postMessage(reconcile(invoices, [...entries, ...rows]))
  } catch (e) {
    parentPort!.postMessage({
      error: e instanceof Fault ? e.message : 'Could not process the statement',
    })
  }
}
