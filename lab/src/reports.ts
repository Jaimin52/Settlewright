import { type DB, type Row, DAY, check } from './store.ts'
import { midnight } from './simulator.ts'
import { batchInfo, candidates } from './engine.ts'

export function overview(db: DB, days: number) {
  check([7, 14, 30].includes(days), 'Unsupported period')
  const start = midnight() - (days * 2 - 1) * DAY
  const rows = db.all(
    `SELECT (day-?)/? idx,sum(n) n,sum(volume) volume,
    sum(n*(status='Matched')) matched,sum(n*(status='Pending')) pending,sum(n*(status='Resolved')) resolved,
    sum(n*(status='Exception')) exceptions,sum(volume*(status='Exception')) exposure,
    sum(volume*(status='Matched')) matchedVolume
    FROM daily WHERE day>=? GROUP BY day`,
    start,
    DAY,
    start
  )
  const series = Array.from({ length: days * 2 }, (_, i) => ({
    time: start + i * DAY,
    n: 0,
    volume: 0,
    matched: 0,
    pending: 0,
    resolved: 0,
    exceptions: 0,
    exposure: 0,
    matchedVolume: 0,
    ...rows.find((r) => r.idx === i),
  }))
  return {
    series,
    lastRun: Number(db.setting('lastRun')),
    paused: db.setting('paused') === 'yes',
    open: db.one("SELECT coalesce(sum(n),0) n FROM daily WHERE status='Exception'")!.n,
    dead: db.one("SELECT count(*) n FROM jobs WHERE state='dead'")!.n,
    active: db.one("SELECT count(*) n FROM jobs WHERE state IN ('queued','running')")!.n,
    recent: db.all(
      "SELECT * FROM orders WHERE status='Exception' AND created>=? ORDER BY created DESC,id DESC LIMIT 6",
      start + days * DAY
    ),
  }
}
export function list(db: DB, q: Row, download = false) {
  const where = ['1=1'],
    args: any[] = []
  for (const key of ['status', 'merchant', 'provider', 'issue']) {
    if (q[key]) {
      where.push(key + '=?')
      args.push(q[key])
    }
  }
  if (q.cases) {
    where.push("status IN ('Exception','Resolved')")
  }
  if (q.search) {
    where.push(
      "(instr(lower(id||' '||merchant||' '||coalesce(batch,'')),lower(?))>0 OR id IN (SELECT oid FROM operations WHERE op=? OR event=?))"
    )
    args.push(q.search, q.search, q.search)
  }
  if (q.days) {
    where.push('created>=?')
    args.push(midnight() - (Number(q.days) - 1) * DAY)
  }
  for (const key of ['from', 'to', 'min', 'max']) {
    if (q[key]) {
      const t =
        key === 'from' || key === 'to'
          ? Date.parse(q[key] + 'T00:00:00+05:30') + (key === 'to' ? DAY - 1 : 0)
          : Math.round(Number(q[key]) * 100)
      check(Number.isSafeInteger(t), 'Invalid filter')
      where.push(
        ({ from: 'created>=?', to: 'created<=?', min: 'amount>=?', max: 'amount<=?' } as Row)[key]
      )
      args.push(t)
    }
  }
  const sql = ' FROM orders WHERE ' + where.join(' AND ')
  const size = download ? 25000 : 20,
    page = Math.max(0, parseInt(q.page) || 0)
  const total = db.one('SELECT count(*) n' + sql, ...args)!.n
  check(!download || total <= size, 'Limit export to 25,000 rows using filters')
  const sort = q.sort === 'amount' ? 'amount DESC,' : q.sort === 'oldest' ? 'created ASC,' : ''
  const rows = db.all(
    'SELECT *' + sql + ' ORDER BY ' + sort + 'created DESC,id DESC LIMIT ? OFFSET ?',
    ...args,
    size,
    download ? 0 : page * size
  )
  return {
    rows,
    total,
    page,
    size,
    merchants: db
      .all('SELECT DISTINCT merchant FROM orders ORDER BY merchant')
      .map((r) => r.merchant),
    providers: db
      .all('SELECT DISTINCT provider FROM orders ORDER BY provider')
      .map((r) => r.provider),
    issues: db
      .all("SELECT DISTINCT issue FROM orders WHERE issue<>'' ORDER BY issue")
      .map((r) => r.issue),
  }
}
export function detail(db: DB, id: string) {
  const o = db.one('SELECT * FROM orders WHERE id=?', id)
  check(o, 'Order not found')
  const bank = db.one('SELECT * FROM deposits WHERE ref=?', o.batch)
  const events = db.all(
    `SELECT a.*,i.deliveries,i.received,i.processed FROM operations a LEFT JOIN inbox i ON i.event=a.event
    WHERE a.oid=? ORDER BY occurred`,
    id
  )
  const history = db.all('SELECT * FROM history WHERE oid=? ORDER BY created', id)
  const entries = db.all(
    'SELECT * FROM journal WHERE oid=? OR batch=? ORDER BY created',
    id,
    o.batch
  )
  return {
    o,
    bank,
    events,
    history,
    entries,
    candidates: candidates(db, o),
    batch: o.batch ? batchInfo(db, o.batch) : null,
    members: db.all('SELECT id,net FROM orders WHERE batch=? LIMIT 50', o.batch),
  }
}
export function records(db: DB, q: Row) {
  const page = Math.max(0, parseInt(q.page) || 0),
    args: any[] = []
  const queries: Row = {
    ledger: 'SELECT * FROM journal ORDER BY id DESC',
    audit: 'SELECT * FROM history ORDER BY id DESC',
    jobs: `SELECT j.id,j.kind,j.state,j.attempts,j.message,j.updated,
      json_extract(i.payload,'$.oid') oid FROM jobs j
      LEFT JOIN inbox i ON i.event=json_extract(j.payload,'$.event')
      ORDER BY j.state='dead' DESC,j.state!='done' DESC,j.id DESC`,
    bank:
      `SELECT d.*,(SELECT count(*) FROM orders WHERE batch=d.ref) members,
      (SELECT sum(net) FROM orders WHERE batch=d.ref) expected FROM deposits d ` +
      (q.free ? 'WHERE NOT EXISTS(SELECT 1 FROM orders WHERE batch=d.ref) ' : '') +
      'ORDER BY received DESC',
  }
  check(Object.hasOwn(queries, q.view), 'Unknown report')
  let sql = queries[q.view]
  if (q.search && q.view === 'ledger') {
    check(typeof q.search === 'string' && q.search.length <= 120, 'Use up to 120 search characters')
    sql = `SELECT * FROM journal WHERE instr(lower(id||' '||coalesce(oid,'')||' '||coalesce(batch,'')||
      ' '||ref||' '||dr||' '||cr||' '||printf('%.2f',amount/100.0)),lower(?))>0 ORDER BY id DESC`
    args.push(q.search.trim())
  }
  const rows = db.all(sql + ' LIMIT 26 OFFSET ?', ...args, page * 25)
  const balances =
    q.view === 'ledger'
      ? db.all(`SELECT account,sum(d) debit,sum(c) credit FROM (
    SELECT dr account,amount d,0 c FROM journal UNION ALL SELECT cr,0,amount FROM journal) GROUP BY account`)
      : []
  return { rows: rows.slice(0, 25), next: rows.length > 25, page, balances }
}
