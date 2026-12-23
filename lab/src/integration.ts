import { createHmac, timingSafeEqual } from 'node:crypto'
import { check, type Row } from './store.ts'

export function signatureOK(raw: Buffer, sig: string, secret: string) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(sig)) return false
  return timingSafeEqual(Buffer.from(sig, 'hex'), createHmac('sha256', secret).update(raw).digest())
}
export function razorpay(data: Row, event: string) {
  const kind = (
    {
      'payment.captured': 'capture',
      'payment.authorized': 'authorized',
      'payment.failed': 'failed',
      'refund.processed': 'refund',
    } as Row
  )[data.event]
  const payment = data.payload?.payment?.entity
  const op = kind === 'refund' ? data.payload?.refund?.entity : payment
  check(
    kind && payment?.order_id && op?.id && op.currency === 'INR' && payment.currency === 'INR',
    'Expected INR test event with payment and order reference'
  )
  if (kind === 'refund')
    check(op.payment_id === payment.id, 'Refund does not reference this payment')
  return {
    kind,
    provider: 'Razorpay',
    oid: payment.order_id,
    op: op.id,
    amount: op.amount,
    event,
    occurred: data.created_at * 1000,
  }
}
// No arbitrary user input, merchant names, identifiers, notes or tools reach the model.
export async function explain(o: Row, batch: Row | null, request: typeof fetch = fetch) {
  const evidence = {
    issue: o.issue,
    internal: o.internal,
    order: o.amount,
    captured: o.captured,
    refund: o.refunded,
    expectedRefund: o.expected_refund,
    expectedNet: o.net,
    batchExpected: batch?.expected,
    bank: batch?.actual,
  }
  const r = await request('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.RF_OPENAI_KEY,
    },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      model: process.env.RF_MODEL || 'gpt-4.1-mini',
      store: false,
      max_output_tokens: 350,
      instructions:
        'Explain this reconciliation case to a reviewer in 3 short sentences. Amounts are integer INR paise. Cite field names. Suggest a verification step. Do not assume why it happened or recommend moving money.',
      input: JSON.stringify(evidence),
    }),
  })
  check(r.ok, 'Model service unavailable')
  const response = (await r.json()) as Row
  const answer = response.output
    ?.flatMap((m: Row) => m.content || [])
    .filter((c: Row) => c.type === 'output_text')
    .map((c: Row) => c.text)
    .join(' ')
  check(answer, 'No explanation returned')
  return answer
}
