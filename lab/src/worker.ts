import { parentPort, workerData } from 'node:worker_threads'
import { open, enqueue } from './store.ts'
import { tick } from './jobs.ts'
const db = open(workerData)
let last = 0
function work() {
  const now = Date.now()
  if (now - last > 60000) {
    last = now
    if (
      now - Number(db.setting('lastRun') || 0) > 3600000 &&
      !db.one("SELECT 1 FROM jobs WHERE kind='reconcile' AND state IN ('queued','running')")
    )
      enqueue(db, 'reconcile')
  }
  let n = 0
  while (n < 20 && tick(db)) n++
  if (n) parentPort?.postMessage(n)
  setTimeout(work, n ? 25 : 220)
}
work()
