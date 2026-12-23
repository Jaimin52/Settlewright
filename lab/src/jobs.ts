import { type DB, type Row, enqueue, audit } from './store.ts'
import { applyEvent, refresh, reconcile } from './engine.ts'
import { fixture } from './simulator.ts'

export function runJob(db: DB, job: Row) {
  const p = JSON.parse(job.payload)
  if (job.kind === 'webhook') {
    const row = db.one('SELECT * FROM inbox WHERE event=?', p.event)!
    const e = JSON.parse(row.payload)
    const added = applyEvent(db, e)
    db.run('UPDATE inbox SET processed=? WHERE event=?', Date.now(), e.event)
    refresh(db, e.oid)
    audit(
      db,
      e.oid,
      added ? 'Webhook applied' : 'Duplicate operation ignored',
      e.event + ' · ' + row.deliveries + ' deliveries',
      'Worker'
    )
    return added ? 'Applied ' + e.event : 'Already posted'
  }
  if (job.kind === 'generate') {
    const total = Math.min(100, p.remaining)
    for (let k = 0; k < total; k++)
      fixture(
        db,
        p.prefix + '-' + (p.remaining - k),
        k % 29 ? 'success' : 'short',
        Date.now() - 500,
        k + p.remaining,
        true
      )
    if (p.remaining > total) enqueue(db, 'generate', { ...p, remaining: p.remaining - total })
    return 'Created ' + total + ' orders'
  }
  if (job.kind === 'reconcile') {
    const rows = db.all('SELECT id FROM orders WHERE id>? ORDER BY id LIMIT 250', p.after || '')
    for (const row of rows) reconcile(db, row.id)
    const n = (p.n || 0) + rows.length
    if (rows.length === 250) enqueue(db, 'reconcile', { after: rows.at(-1)!.id, n })
    else {
      db.set('lastRun', String(Date.now()))
      audit(db, null, 'Reconciliation completed', n + ' orders reviewed', 'Worker')
    }
    return n + ' orders reviewed'
  }
  throw Error('Unknown job')
}
// A short lease survives process death. A stale worker cannot commit after a newer claim.
export function claim(db: DB, now = Date.now()) {
  return db.one(
    `UPDATE jobs SET state='running',attempts=attempts+1,due=?,updated=?
   WHERE id=(SELECT id FROM jobs WHERE state IN ('queued','running') AND due<=?
     ORDER BY due,id LIMIT 1) RETURNING *`,
    now + 5000,
    now,
    now
  )
}
export function tick(db: DB, now = Date.now(), afterClaim?: () => void) {
  if (db.setting('paused') === 'yes') return false
  if (!db.one("SELECT 1 FROM jobs WHERE state IN ('queued','running') AND due<=? LIMIT 1", now))
    return false
  const job = claim(db, now)
  if (!job) return false
  afterClaim?.()
  try {
    db.atomic(() => {
      if (
        !db.one(
          "SELECT 1 FROM jobs WHERE id=? AND state='running' AND attempts=?",
          job.id,
          job.attempts
        )
      )
        return
      const msg = runJob(db, job)
      db.run("UPDATE jobs SET state='done',message=?,updated=? WHERE id=?", msg, Date.now(), job.id)
    })
  } catch (e) {
    const state = job.attempts >= 4 ? 'dead' : 'queued'
    db.run(
      'UPDATE jobs SET state=?,message=?,due=?,updated=? WHERE id=? AND attempts=?',
      state,
      (e as Error).message,
      now + 500 * 2 ** (job.attempts - 1),
      now,
      job.id,
      job.attempts
    )
  }
  return true
}
