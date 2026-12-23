import http from 'k6/http'
import { check } from 'k6'
const sessions = JSON.parse(__ENV.SESSIONS)
const vus = Number(__ENV.VUS)
export const options = {
  scenarios: { reads: { executor: 'per-vu-iterations', vus, iterations: 6, maxDuration: '4m' } },
  thresholds: {
    http_reqs: ['count==' + vus * 6],
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
  },
  summaryTrendStats: ['med', 'p(95)', 'max'],
}
export default function () {
  const index = (__VU + __ITER) % 6
  const paths = [
    'home?view=Home',
    'records?view=Payments&page=33',
    'ledger?page=150',
    'home?view=Settlements&pay=10&bank=20',
    'records?view=Invoices&page=12',
    'home?view=Home&tab=Payments&page=4',
  ]
  const res = http.get('http://app:4280/api/' + paths[index] + '&org=LOAD', {
    headers: { Host: __ENV.EDGE_HOST, Cookie: '__Host-rf2=' + sessions[__VU - 1] },
    timeout: '40s',
  })
  check(res, {
    'scoped page and totals': (r) => {
      if (r.status !== 200) {
        console.error('Unexpected status', r.status, 'endpoint', index)
        return false
      }
      const d = r.json()
      if (index === 0 || index === 5)
        return d.dashboard.totals.payments === 100000 && d.dashboard.activity.rows.length === 7
      if (index === 3)
        return d.team.pendingPage.total === 20000 && d.team.depositPage.total === 8000
      return d.total === (index === 2 ? 208000 : 100000) && d.rows.length === 25
    },
  })
}
