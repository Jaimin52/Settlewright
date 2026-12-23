import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import serve from './serve.cjs'

export async function measure(url) {
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
  const demo = await fetch(url + '/api/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    redirect: 'error',
  })
  assert.equal(demo.status, 200)
  const cookie = demo.headers.get('set-cookie').split(';')[0]
  const read = async (path) => {
    const reply = await fetch(url + '/api/' + path, {
      headers: { cookie },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    assert.equal(reply.status, 200)
    return reply.json()
  }
  const { teams } = await read('home?view=Home')
  const org = teams[0].id
  const times = [],
    start = performance.now()
  await Promise.all(
    Array.from({ length: 8 }, async (_, j) => {
      for (let i = 0; i < 25; i++) {
        const t = performance.now()
        const details = (i + j) % 2
        const result = await read((details ? 'home?view=Home&' : 'ledger?') + 'org=' + org)
        assert.ok(
          details
            ? result.dashboard.activity.rows.length === 7 && result.dashboard.totals.invoices === 8
            : result.rows.length > 0
        )
        times.push(performance.now() - t)
      }
    })
  )
  times.sort((a, b) => a - b)
  console.log(
    'PASS · 200 authenticated reads, concurrency 8, p50 %d ms, p95 %d ms, max %d ms, %d reads/s',
    ...[times[99], times[189], times[199], 200000 / (performance.now() - start)].map(Math.round)
  )
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve()
  try {
    await measure(server.url)
  } finally {
    await server.close()
  }
}
