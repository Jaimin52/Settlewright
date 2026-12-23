import { httpMetrics } from './telemetry.ts'
import { timingSafeEqual } from 'node:crypto'
import type { Database } from './db.ts'
import { ensure, digest } from './security.ts'

export async function metrics(db: Database, authorization?: string) {
  const token = process.env.RF_METRICS_TOKEN
  ensure(token && token.length >= 32, 'Unavailable', 404)
  ensure(
    timingSafeEqual(
      Buffer.from(digest(authorization || '')),
      Buffer.from(digest('Bearer ' + token))
    ),
    'Unauthorized',
    401
  )
  const now = Date.now()
  const [counts] = await db.query(
    `SELECT
    (SELECT count(*) FROM recon_runs WHERE stage='Queued') AS queued_runs,
    (SELECT count(*) FROM recon_runs WHERE stage='Running') AS running_runs,
    (SELECT count(*) FROM recon_runs WHERE stage='Running' AND lease<?) AS stale_runs,
    (SELECT count(*) FROM recon_runs WHERE stage='Failed' AND created>=?) AS failed_runs_24h,
    (SELECT count(*) FROM auth_mail WHERE next_send IS NOT NULL AND expires>?) AS pending_codes,
    (SELECT count(*) FROM invite_mail m JOIN tokens t ON m.digest=t.digest
      WHERE m.next_send IS NOT NULL AND t.expired=0 AND t.used_by IS NULL AND t.expires>?) AS pending_invites`,
    now,
    now - 86400000,
    now,
    now
  )
  const [storage] =
    db.backend === 'PostgreSQL'
      ? await db.query(`SELECT pg_database_size(current_database()) AS postgres_bytes,
    (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()) AS postgres_connections,
    (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock') AS postgres_lock_waiters`)
      : [{}]
  const values = {
    ...storage,
    ...counts,
    uptime_seconds: Math.floor(process.uptime()),
    resident_memory_bytes: process.memoryUsage().rss,
  }
  return (
    httpMetrics() +
    Object.entries(values)
      .map(
        ([name, value]) =>
          '# TYPE settlewright_' + name + ' gauge\nsettlewright_' + name + ' ' + value + '\n'
      )
      .join('')
  )
}
