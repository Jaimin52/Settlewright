import { Worker } from 'node:worker_threads'
import type { Database, Query, Row } from './db.ts'
import { code, ensure, input, role, Fault } from './security.ts'
import { providers, syncGateway } from './providers.ts'
import type { Check } from './matching.ts'

export async function enqueueRun(q: Query, person: string, b: Row) {
  const org = input(b.org)
  await role(q, org, person, 'analyst')
  const source = input(b.source),
    csv = b.csv || ''
  ensure(['Portal', 'CSV', ...providers(org)].includes(source), 'Source unavailable', 403)
  ensure(typeof csv === 'string' && Buffer.byteLength(csv) <= 2000000, 'Use a CSV up to 2 MB')
  ensure(source !== 'CSV' || csv.trim(), 'Choose a statement')
  ensure(source !== 'Portal' || !csv, 'Use the CSV option for imported records')
  const id = code('RUN')
  const added = await q(
    "INSERT INTO recon_runs VALUES(?,?,?,?,?,'Queued',0,0,?,'{}','') ON CONFLICT DO NOTHING RETURNING id",
    id,
    org,
    person,
    source,
    Date.now(),
    csv
  )
  ensure(added.length, 'A run is already in progress', 409)
  return { id }
}
async function snapshot(q: Query, org: string, portal: boolean) {
  const invoices = await q('SELECT id,amount,returned,posted FROM invoices WHERE org=?', org)
  const entries = portal
    ? await q(
        "SELECT 'Portal' AS source,id,invoice,reference,kind,amount,fee FROM payments WHERE org=?",
        org
      )
    : []
  if (portal)
    entries.push(
      ...(await q(
        "SELECT 'Bank' AS source,reference AS id,reference,'deposit' AS kind,received AS amount,0 AS fee FROM batches WHERE org=?",
        org
      ))
    )
  return { entries, invoices }
}
function compute(data: Row): Promise<{ checks: Check[]; summary: Row }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./matching.ts', import.meta.url), {
      workerData: { ...data, recon: true },
      env: {},
    })
    worker.once('message', (result) =>
      result.error ? reject(new Fault(400, result.error)) : resolve(result)
    )
    worker.once('error', reject)
    worker.once('exit', () => reject(Error('Reconciliation worker stopped')))
  })
}
export async function workOnce(db: Database) {
  const now = Date.now()
  const [job] = await db.query(
    `UPDATE recon_runs SET stage='Running',lease=?,attempts=attempts+1 WHERE id=(
    SELECT id FROM recon_runs WHERE stage IN ('Running','Queued') AND lease<=? ORDER BY created LIMIT 1
  ) AND stage IN ('Running','Queued') AND lease<=? RETURNING *`,
    now + 90000,
    now,
    now
  )
  if (!job) return false
  const { org, actor, id, source, attempts } = job
  const beat = setInterval(
    () =>
      db
        .query(
          "UPDATE recon_runs SET lease=? WHERE id=? AND stage='Running' AND attempts=?",
          Date.now() + 90000,
          id,
          attempts
        )
        .catch(() => {}),
    25000
  )
  try {
    ensure(attempts <= 3, 'Run interrupted repeatedly. Start a new run.')
    const gateway = !['Portal', 'CSV'].includes(source)
    const data = await db.read(async (q) => {
      await role(q, org, actor, 'analyst')
      return snapshot(q, org, source === 'Portal')
    })
    if (gateway) data.entries = await syncGateway(org, source)
    const { checks, summary } = await compute({ ...data, csv: job.payload, bankOnly: gateway })
    await db.tx(async (q) => {
      const claimed = await q(
        "UPDATE recon_runs SET stage='Complete',payload='',summary=? WHERE id=? AND stage='Running' AND attempts=? RETURNING id",
        JSON.stringify(summary),
        id,
        attempts
      )
      if (!claimed.length) return
      await role(q, org, actor, 'analyst')
      for (let i = 0; i < checks.length; i += 100) {
        const rows = checks.slice(i, i + 100)
        const values = rows.flatMap((c, k) => [
          org,
          id,
          i + k,
          c.category,
          c.subject,
          c.result,
          c.expected,
          c.actual,
          c.confidence,
          c.detail,
        ])
        await q(
          'INSERT INTO recon_checks(org,run,idx,category,subject,result,expected,actual,confidence,detail) VALUES ' +
            rows.map(() => '(?,?,?,?,?,?,?,?,?,?)').join(','),
          ...values
        )
      }
      await q(
        'INSERT INTO audit VALUES(?,?,?,?,?,?)',
        code('LOG'),
        org,
        actor,
        'Reconciliation completed',
        id + ' · ' + (checks.length - summary.matched) + ' exceptions',
        Date.now()
      )
    })
  } catch (e) {
    const message =
      e instanceof Fault ? e.message : 'Processing failed. Check the source and retry.'
    await db.query(
      "UPDATE recon_runs SET stage='Failed',payload='',issue=? WHERE id=? AND attempts=?",
      message,
      id,
      attempts
    )
  } finally {
    clearInterval(beat)
  }
  return true
}
export function runWorker(db: Database) {
  let pending: Promise<void> | undefined,
    closed = false
  function wake() {
    if (pending || closed) return
    pending = (async () => {
      while (!closed && (await workOnce(db))) {}
    })()
      .catch(() => console.warn('Reconciliation queue unavailable'))
      .finally(() => {
        pending = undefined
      })
  }
  const timer = setInterval(wake, 3000)
  timer.unref()
  return {
    wake,
    async close() {
      closed = true
      clearInterval(timer)
      await pending
    },
  }
}
export async function report(q: Query, person: string, org: string, params: URLSearchParams) {
  await role(q, org, person)
  const runs = await q(
    'SELECT id,source,stage,created,summary,issue FROM recon_runs WHERE org=? ORDER BY created DESC,id LIMIT 50',
    org
  )
  const run = params.get('run') || runs[0]?.id
  const result = {
    runs: runs.map((r) => ({ ...r, summary: JSON.parse(r.summary) })),
    providers: providers(org),
  }
  if (!run) return { ...result, rows: [], open: 0, total: 0, page: 0 }
  const args = [org, run]
  const [current] = await q('SELECT id FROM recon_runs WHERE org=? AND id=?', ...args)
  ensure(current, 'Unknown run', 404)
  let where = 'org=? AND run=?'
  const needs = "result<>'Matched' AND note IS NULL"
  const [open] = await q(
    'SELECT count(*) AS n FROM recon_checks WHERE ' + where + ' AND ' + needs,
    ...args
  )
  switch (params.get('filter')) {
    case 'Open':
      where += ' AND ' + needs
      break
    case 'Reviewed':
      where += ' AND note IS NOT NULL'
      break
    case 'Matched':
      where += " AND result='Matched'"
      break
  }
  const term = input(params.get('search') || '', 100, 0)
  if (term) {
    where += " AND LOWER(subject||' '||category||' '||result||' '||detail) LIKE ? ESCAPE '!'"
    args.push('%' + term.toLowerCase().replace(/[!_%]/g, '!$&') + '%')
  }
  const [count] = await q('SELECT count(*) AS n FROM recon_checks WHERE ' + where, ...args)
  const page = Math.max(
    0,
    Math.min(Math.ceil(count.n / 25) - 1, Math.floor(Number(params.get('page')) || 0))
  )
  const sql =
    'SELECT idx,category,subject,result,expected,actual,confidence,detail,note,reviewer,version FROM recon_checks WHERE ' +
    where +
    " ORDER BY CASE WHEN result='Matched' THEN 2 WHEN note IS NOT NULL THEN 1 ELSE 0 END,idx"
  const rows =
    params.get('export') === '1'
      ? await (q.csv ?? q)(sql, ...args)
      : await q(sql + ' LIMIT 25 OFFSET ?', ...args, page * 25)
  return { ...result, rows, open: open.n, total: count.n, page }
}
export async function reviewCheck(q: Query, person: string, b: Row) {
  const org = input(b.org)
  await role(q, org, person, 'analyst')
  const run = input(b.run)
  ensure(Number.isSafeInteger(b.idx) && Number.isSafeInteger(b.version), 'Choose a check')
  const note = input(b.note, 500, 4)
  const [r] = await q(
    `UPDATE recon_checks SET note=?,reviewer=?,version=version+1 WHERE org=? AND run=? AND idx=? AND version=?
    AND result<>'Matched' AND note IS ${b.reopen ? 'NOT ' : ''}NULL RETURNING subject`,
    b.reopen ? null : note,
    b.reopen ? null : person,
    org,
    run,
    b.idx,
    b.version
  )
  ensure(r, 'Check changed. Refresh and try again.', 409)
  await q(
    'INSERT INTO audit VALUES(?,?,?,?,?,?)',
    code('LOG'),
    org,
    person,
    b.reopen ? 'Exception reopened' : 'Exception reviewed',
    run + ' · ' + r.subject + ' · ' + note,
    Date.now()
  )
  return { ok: true }
}
