import type { IncomingMessage, ServerResponse } from 'node:http'
import { hostname } from 'node:os'
const bounds = [0.025, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, Infinity]
const buckets = bounds.map(() => 0)
let requests = 0,
  total = 0,
  errors = 0,
  limited = 0,
  dropped = 0
const endpoint = process.env.RF_LOKI_URL
const queue: [string, string][] = []
let writing = false
async function flush() {
  if (!endpoint || writing || !queue.length) return
  writing = true
  const batch = queue.splice(0, 200)
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
      body: JSON.stringify({
        streams: [{ stream: { service: 'settlewright', instance: hostname() }, values: batch }],
      }),
    })
    if (!response.ok) throw Error('Log sink unavailable')
  } catch {
    dropped += batch.length
  } finally {
    writing = false
  }
}
if (endpoint) setInterval(flush, 1000).unref()
export function observe(req: IncomingMessage, res: ServerResponse) {
  const start = performance.now()
  // Fixed route names only. No query parameters, IPs, body, credentials or dynamic IDs.
  const path = req.url?.split('?')[0]
  const route =
    path &&
    /^\/(health|metrics|api\/(home|ledger|export|records|reconcile|reconciliation|pay|invoice|settle|login|register|verify|second|reset|refund))$/.test(
      path
    )
      ? path
      : 'other'
  res.once('finish', () => {
    const seconds = (performance.now() - start) / 1000
    requests++
    total += seconds
    if (res.statusCode >= 500) errors++
    if (res.statusCode === 429) limited++
    bounds.forEach((n, i) => {
      if (seconds <= n) buckets[i]++
    })
    if (!endpoint || route === '/metrics') return
    if (queue.length >= 1000) {
      dropped++
      return
    }
    queue.push([
      String(Date.now()) + '000000',
      JSON.stringify({ route, status: res.statusCode, ms: Math.round(seconds * 1000) }),
    ])
  })
}
export function httpMetrics() {
  return (
    [
      '# TYPE settlewright_http_duration_seconds histogram',
      ...bounds.map(
        (n, i) =>
          'settlewright_http_duration_seconds_bucket{le="' +
          (Number.isFinite(n) ? n : '+Inf') +
          '"} ' +
          buckets[i]
      ),
      'settlewright_http_duration_seconds_sum ' + total,
      'settlewright_http_duration_seconds_count ' + requests,
      'settlewright_http_errors_total ' + errors,
      'settlewright_http_limited_total ' + limited,
      'settlewright_logs_dropped_total ' + dropped,
    ].join('\n') + '\n'
  )
}
