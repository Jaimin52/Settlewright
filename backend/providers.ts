import { ensure } from './security.ts'
import { validateFee, type Entry } from './matching.ts'
import type { Row } from './db.ts'

// Connections are bound by the operator to exactly one workspace. Only test keys are accepted.
export function providers(org: string, env = process.env) {
  if (!org || org !== env.RF_GATEWAY_ORG) return []
  return [
    env.STRIPE_TEST_KEY?.startsWith('sk_test_') ? 'Stripe' : '',
    env.RAZORPAY_TEST_ID?.startsWith('rzp_test_') && env.RAZORPAY_TEST_SECRET ? 'Razorpay' : '',
  ].filter(Boolean)
}
function ref(x: unknown) {
  return typeof x === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(x) ? x : ''
}
function amount(n: unknown) {
  ensure(
    Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) < 100000000000,
    'Unexpected test gateway amount'
  )
  return Number(n)
}
// Charges carry the cumulative refunded amount. Each run is an independent snapshot.
export async function syncGateway(
  org: string,
  source: string,
  env = process.env,
  request: typeof fetch = fetch
) {
  ensure(
    providers(org, env).includes(source),
    'Connect test credentials for this workspace first',
    403
  )
  const stripe = source === 'Stripe'
  const authorization = stripe
    ? 'Bearer ' + env.STRIPE_TEST_KEY
    : 'Basic ' +
      Buffer.from(env.RAZORPAY_TEST_ID + ':' + env.RAZORPAY_TEST_SECRET).toString('base64')
  const result: Entry[] = []
  let cursor = ''
  for (let page = 0; page < 50; page++) {
    const url = stripe
      ? 'https://api.stripe.com/v1/charges?limit=100&expand[]=data.balance_transaction' +
        (cursor ? '&starting_after=' + encodeURIComponent(cursor) : '')
      : 'https://api.razorpay.com/v1/payments?count=100&skip=' + page * 100
    const response = await request(url, {
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    })
    ensure(response.ok, 'Test gateway refused the request. Check test credentials and API limits.')
    const body = (await response.json()) as Row,
      rows: Row[] = stripe ? body.data : body.items
    ensure(Array.isArray(rows), 'Unexpected provider response')
    for (const r of rows) {
      ensure(!stripe || r.livemode === false, 'Only test charges are supported')
      if (String(r.currency).toUpperCase() !== 'INR' || !r.captured) continue
      const meta = stripe ? r.metadata : r.notes
      const id = ref(r.id)
      ensure(id, 'No gateway identifier')
      const common = {
        source,
        id,
        invoice: ref(meta?.invoice_id),
        reference: ref(meta?.bank_reference),
      }
      // Stripe may settle an INR charge in a different currency. Don't combine unlike units.
      const cost = stripe
        ? String(r.balance_transaction?.currency).toUpperCase() === 'INR'
          ? r.balance_transaction.fee
          : null
        : r.fee
      const captured = amount(stripe ? r.amount_captured : r.amount)
      const fee = cost == null ? null : amount(cost)
      validateFee(captured, fee)
      result.push({ ...common, kind: 'capture', amount: captured, fee })
      const refund = amount(r.amount_refunded ?? 0)
      if (refund)
        result.push({ ...common, id: id + '.refund', kind: 'refund', amount: refund, fee: 0 })
    }
    if (stripe ? !body.has_more : rows.length < 100) return result
    cursor = ref(rows.at(-1)?.id)
    ensure(cursor && page < 49, 'Export a smaller statement. Test sync is limited to 50 pages.')
  }
  return result
}
