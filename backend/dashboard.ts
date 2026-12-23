import type { Query, Row } from './db.ts'
import { ensure, input, role } from './security.ts'

const DAY = 86400000,
  IST = 19800000
const batchSql = `SELECT b.*,r.note,r.reviewed,u.name AS reviewer_name FROM batches b
  LEFT JOIN reviews r ON b.org=r.org AND b.reference=r.reference
  LEFT JOIN users u ON u.id=r.reviewer WHERE b.org=?`
const statusSql = `CASE WHEN i.posted IS NULL THEN 'Unpaid' WHEN i.returned=i.amount THEN 'Refunded'
  WHEN i.returned>0 THEN 'Partial refund' ELSE 'Paid' END`

// Only server-owned fragments are interpolated. The customer scope always comes from the session.
function scope(person: string, org: string) {
  const party = org ? 'u.name' : 'o.name'
  const join = org ? ' LEFT JOIN users u ON i.customer=u.id' : ' JOIN organizations o ON i.org=o.id'
  const where = org ? 'i.org=?' : 'i.customer=?'
  const bills =
    'SELECT i.*,' +
    party +
    (org ? ' AS customer_name' : ' AS merchant') +
    ' FROM invoices i' +
    join +
    ' WHERE ' +
    where
  const payments = ' FROM payments p JOIN invoices i ON i.id=p.invoice AND i.org=p.org'
  const fields = org ? 'p.*' : 'p.invoice,p.id,p.kind,p.amount,p.created'
  return { id: org || person, party, join, where, bills, payments, fields }
}

async function list(
  q: Query,
  person: string,
  org: string,
  view: string,
  params: URLSearchParams,
  overview = false
) {
  const { id, party, join, where, bills, payments, fields } = scope(person, org)
  const size = overview ? 7 : 25
  const requested = Number(params.get('page') || 0)
  ensure(
    Number.isSafeInteger(requested) && requested >= 0 && requested <= 1_000_000,
    'Invalid page'
  )
  const term = overview ? '' : input(params.get('search') || '', 120, 0).toLowerCase()
  const args: (string | number)[] = [id]
  let select = 'i.*,' + party + (org ? ' AS customer_name' : ' AS merchant')
  let source = ' FROM invoices i' + join + ' WHERE ' + where
  let order = 'i.created DESC,i.id DESC'
  let search = `i.id||' '||i.title||' '||i.due||' '||i.amount||' '||coalesce(${party},'')||' '||${statusSql}`
  if (view === 'Invoices' || view === 'Unpaid') {
    const status = view === 'Unpaid' ? 'Unpaid' : overview ? 'All' : params.get('status') || 'All'
    ensure(
      ['All', 'Unpaid', 'Paid', 'Partial refund', 'Refunded'].includes(status),
      'Invalid status'
    )
    if (status === 'Unpaid') source += ' AND i.posted IS NULL'
    else if (status !== 'All') {
      source += ' AND ' + statusSql + '=?'
      args.push(status)
    }
    if (view === 'Unpaid') order = 'i.due,i.id'
  } else if (view === 'Payments') {
    select = fields
    // A composite foreign key already ties each payment to its invoice and organization.
    source = org && !term ? ' FROM payments p WHERE p.org=?' : payments + join + ' WHERE ' + where
    order = 'p.created DESC,p.id DESC'
    search +=
      `||' '||p.id||' '||p.kind||' '||p.amount||' '||p.created` +
      (org ? `||' '||coalesce(p.reference,'')||' '||p.fee` : '')
  } else if (view === 'Support') {
    select = 'r.*'
    source =
      ' FROM requests r JOIN invoices i ON r.invoice=i.id AND r.org=i.org' +
      join +
      ' WHERE ' +
      where
    order = 'r.created DESC,r.id DESC'
    search += "||' '||r.reason||' '||r.id||' '||r.status"
  } else {
    ensure(view === 'Activity' && org, 'Unknown view')
    select = 'a.*,u.name'
    source = ' FROM audit a JOIN users u ON u.id=a.actor WHERE a.org=?'
    order = 'a.created DESC,a.id DESC'
    search = "a.id||' '||a.action||' '||a.detail||' '||u.name||' '||a.created"
  }
  if (term) {
    source += ' AND (LOWER(' + search + ") LIKE ? ESCAPE '!'"
    args.push('%' + term.replace(/[!%_]/g, '!$&') + '%')
    const money = term.replace(/^₹\s*/, '').replaceAll(',', '')
    if (view !== 'Activity' && /^\d{1,12}(\.\d{1,2})?$/.test(money)) {
      source += view === 'Payments' ? ' OR p.amount=?' : ' OR i.amount=?'
      args.push(Math.round(Number(money) * 100))
    }
    source += ')'
  }
  const sql = 'SELECT ' + select + source + ' ORDER BY ' + order
  if (!overview && params.get('export') === '1') {
    ensure(view === 'Activity' || view === 'Payments', 'Unsupported export')
    return { rows: await (q.csv ?? q)(sql, ...args) }
  }
  const [{ total }] = await q('SELECT count(*) AS total' + source, ...args)
  const page = Math.min(requested, Math.max(0, Math.ceil(total / size) - 1))
  const rows = await q(sql + ' LIMIT ? OFFSET ?', ...args, size, page * size)
  const links = [...new Set(rows.flatMap((row) => (row.invoice ? [row.invoice] : [])))]
  const invoices = links.length
    ? await q(bills + ' AND i.id IN (' + links.map(() => '?').join(',') + ')', id, ...links)
    : []
  return { rows, invoices, total, page, size, view }
}

export async function records(q: Query, person: string, org: string, params: URLSearchParams) {
  if (org) await role(q, org, person)
  return list(q, person, org, params.get('view') || 'Invoices', params)
}

export async function details(q: Query, person: string, org: string, params: URLSearchParams) {
  if (org) await role(q, org, person)
  const { id, bills, payments, fields, where } = scope(person, org)
  if (params.has('reference')) {
    ensure(org, 'Workspace required')
    const reference = input(params.get('reference'), 120)
    const [batch] = await q(batchSql + ' AND b.reference=?', org, reference)
    ensure(batch, 'Deposit unavailable', 404)
    const linked = await q(
      'SELECT p.*,i.title' +
        payments +
        ' WHERE p.org=? AND p.reference=? ORDER BY p.created DESC,p.id DESC',
      org,
      reference
    )
    return { ...batch, linked }
  }
  const invoice = input(params.get('invoice'), 60)
  const [bill] = await q(bills + ' AND i.id=?', id, invoice)
  ensure(bill, 'Invoice unavailable', 404)
  const linked = await q(
    'SELECT ' +
      fields +
      payments +
      ' WHERE ' +
      where +
      ' AND i.id=? ORDER BY p.created DESC,p.id DESC',
    id,
    invoice
  )
  const [support] = org
    ? []
    : await q(
        "SELECT id FROM requests WHERE customer=? AND invoice=? AND status='Open'",
        person,
        invoice
      )
  return { ...bill, linked, support }
}

async function dashboard(q: Query, person: string, org: string, params: URLSearchParams) {
  const tab = params.get('tab') || 'Invoices'
  ensure(['Invoices', 'Payments', 'Unpaid'].includes(tab), 'Unknown activity tab')
  const { id, bills, where, payments } = scope(person, org)
  const paymentScope = org ? ' FROM payments p WHERE p.org=?' : payments + ' WHERE ' + where
  const activity = await list(q, person, org, tab, params, true)
  // Aggregates cover the complete scope, independently of the active page.
  const [summary] = await q(
    `SELECT count(*) AS invoices,count(*)-count(i.posted) AS unpaid,
    coalesce(sum(CASE WHEN i.posted IS NULL THEN i.amount ELSE 0 END),0) AS outstanding,
    coalesce(sum(CASE WHEN i.posted IS NULL THEN 0 ELSE i.amount-i.returned END),0) AS paid,
    coalesce(sum(i.returned),0) AS refunds FROM invoices i WHERE ${where}`,
    id
  )
  const due = await q(bills + ' AND i.posted IS NULL ORDER BY i.due,i.id LIMIT 3', id)
  const now = Date.now(),
    start = (Math.floor((now + IST) / DAY) - 29) * DAY - IST
  const trend = await q(
    `SELECT (p.created+19800000)/86400000 AS bucket,
    CAST(sum(p.amount) AS BIGINT) AS amount,count(*) AS captures
    ${paymentScope} AND p.kind='capture' AND p.created BETWEEN ? AND ?
    GROUP BY (p.created+19800000)/86400000 ORDER BY bucket`,
    id,
    start,
    now
  )
  const [volume] = await q(
    `SELECT count(*) AS payments` +
      (org
        ? `,
    count(*)-count(p.reference) AS pending,
    coalesce(sum(CASE WHEN p.reference IS NOT NULL THEN 0 WHEN p.kind='capture'
      THEN p.amount-p.fee ELSE -p.amount END),0) AS awaiting`
        : '') +
      paymentScope,
    id
  )
  const [deposits] = org
    ? await q(
        `SELECT count(*) AS batches,coalesce(sum(b.received),0) AS received,
    count(CASE WHEN b.expected<>b.received AND r.reviewed IS NULL THEN 1 END) AS issues
    FROM batches b LEFT JOIN reviews r ON r.org=b.org AND r.reference=b.reference WHERE b.org=?`,
        org
      )
    : [{}]
  const [issue] = deposits.issues
    ? await q(
        batchSql +
          ' AND b.expected<>b.received AND r.reviewed IS NULL ORDER BY b.created DESC,b.reference LIMIT 1',
        org
      )
    : []
  const totals: Row = { ...summary, ...volume, ...deposits }
  // PostgreSQL SUM(bigint) returns NUMERIC. Never silently round large monetary totals.
  for (const key of Object.keys(totals)) {
    totals[key] = Number(totals[key])
    ensure(Number.isSafeInteger(totals[key]), 'Dashboard total exceeds the supported range', 422)
  }
  return {
    totals,
    due,
    issue,
    activity,
    trend: trend.map((t) => ({
      created: t.bucket * DAY - IST,
      kind: 'capture',
      amount: t.amount,
      captures: t.captures,
    })),
  }
}

// Called after the home query has resolved the current user's memberships in this snapshot.
export async function workspaceView(
  q: Query,
  person: string,
  org: string,
  access: string,
  params: URLSearchParams
) {
  const requested = params.get('view') || 'Home'
  const view =
    org || ['Home', 'Invoices', 'Payments', 'Support'].includes(requested) ? requested : 'Home'
  const [{ requests }] = await q(
    'SELECT count(*) AS requests FROM requests WHERE ' +
      (org ? 'org' : 'customer') +
      "=? AND status='Open'",
    org || person
  )
  const alerts = org
    ? await q(
        'SELECT id,created,action,detail FROM audit WHERE org=? ORDER BY created DESC,id DESC LIMIT 15',
        org
      )
    : await q(
        `SELECT m.id,m.created,'Support update' AS action,r.reason AS detail FROM messages m
      JOIN requests r ON m.request_id=r.id WHERE r.customer=? AND m.sender='Team'
      UNION ALL SELECT p.id,p.created,CASE WHEN p.kind='capture' THEN 'Payment recorded' ELSE 'Refund recorded' END,p.invoice
      FROM payments p JOIN invoices i ON p.invoice=i.id WHERE i.customer=? ORDER BY 2 DESC,1 DESC LIMIT 15`,
        person,
        person
      )
  const team: Row = { access }
  if (view === 'Team') {
    team.members = await q(
      'SELECT m.person,m.access_level,u.name FROM members m JOIN users u ON m.person=u.id WHERE m.org=?',
      org
    )
    if (access === 'owner')
      team.invites = await q(
        "SELECT t.digest,t.purpose,t.expires,m.email,m.next_send,m.sends FROM tokens t LEFT JOIN invite_mail m ON t.digest=m.digest WHERE org=? AND used_by IS NULL AND expired=0 AND expires>? AND purpose<>'invoice'",
        org,
        Date.now()
      )
  } else if (view === 'Reconcile') {
    team.invoices = await q(
      'SELECT * FROM invoices WHERE org=? ORDER BY (posted IS NULL),created DESC,id DESC LIMIT 1',
      org
    )
  } else if (view === 'Settlements') {
    const [open] = await q(
      `SELECT count(*) AS pending,CAST(coalesce(sum(CASE WHEN kind='capture' THEN amount-fee ELSE -amount END),0) AS BIGINT) AS net FROM payments WHERE org=? AND reference IS NULL`,
      org
    )
    const from =
      ' FROM batches b LEFT JOIN reviews r ON b.org=r.org AND b.reference=r.reference WHERE b.org=?'
    const [summary] = await q(
      `SELECT count(*) AS deposits,CAST(coalesce(sum(b.received),0) AS BIGINT) AS received,
      count(CASE WHEN b.expected<>b.received AND r.reviewed IS NULL THEN 1 END) AS missing,
      count(CASE WHEN b.expected<>b.received AND r.reviewed IS NOT NULL THEN 1 END) AS reviewed` +
        from,
      org
    )
    const filter = params.get('filter') || 'All'
    const filters: Record<string, string> = {
      All: '',
      Mismatch: ' AND b.received<>b.expected AND r.reviewed IS NULL',
      Reviewed: ' AND b.received<>b.expected AND r.reviewed IS NOT NULL',
      Matched: ' AND b.expected=b.received',
    }
    ensure(Object.hasOwn(filters, filter), 'Unknown status')
    const term = input(params.get('search') || '', 120, 0).toLowerCase()
    const args = [org],
      size = 25
    let condition = filters[filter]
    if (term) {
      condition += " AND lower(b.reference) LIKE ? ESCAPE '!'"
      args.push('%' + term.replace(/[!%_]/g, '!$&') + '%')
    }
    const [{ total }] = condition
      ? await q('SELECT count(*) AS total' + from + condition, ...args)
      : [{ total: summary.deposits }]
    function page(name: string, n: number) {
      const requested = Number(params.get(name) || 0)
      ensure(
        Number.isSafeInteger(requested) && requested >= 0 && requested <= 1000000,
        'Invalid page'
      )
      return Math.min(requested, Math.max(0, Math.ceil(n / size) - 1))
    }
    const pay = page('pay', open.pending),
      bank = page('bank', total)
    team.summary = { ...summary, ...open }
    team.pendingPage = {
      size,
      total: open.pending,
      page: pay,
      rows: await q(
        `SELECT p.*,i.title FROM payments p JOIN invoices i ON i.id=p.invoice AND i.org=p.org
      WHERE p.org=? AND p.reference IS NULL ORDER BY p.created DESC,p.id DESC LIMIT ? OFFSET ?`,
        org,
        size,
        pay * size
      ),
    }
    team.depositPage = {
      size,
      total,
      page: bank,
      rows: await q(
        batchSql + condition + ' ORDER BY b.created DESC,b.reference LIMIT ? OFFSET ?',
        ...args,
        size,
        bank * size
      ),
    }
  } else if (view === 'Reports') {
    const now = Date.now(),
      cutoff = (Math.floor((now + IST) / DAY) - 179) * DAY - IST
    team.payments = await q(
      `SELECT ((created+19800000)/86400000)*86400000-19800000 AS created,kind,
      count(*) AS operations,CAST(sum(amount) AS BIGINT) AS amount,CAST(sum(fee) AS BIGINT) AS fee
      FROM payments WHERE org=? AND created BETWEEN ? AND ? GROUP BY (created+19800000)/86400000,kind`,
      org,
      cutoff,
      now
    )
    team.batches = await q(
      `SELECT ((b.created+19800000)/86400000)*86400000-19800000 AS created,
      CAST(sum(b.expected) AS BIGINT) AS expected,CAST(sum(b.received) AS BIGINT) AS received,
      count(CASE WHEN r.reviewed IS NULL AND b.received<>b.expected THEN 1 END) AS issues
      FROM batches b LEFT JOIN reviews r ON r.org=b.org AND r.reference=b.reference
      WHERE b.org=? AND b.created BETWEEN ? AND ? GROUP BY (b.created+19800000)/86400000`,
      org,
      cutoff,
      now
    )
  } else
    ensure(
      ['Home', 'Ledger', 'Invoices', 'Payments', 'Support', 'Activity'].includes(view),
      'Unknown view'
    )
  return {
    view,
    requests,
    alerts,
    team,
    dashboard: view === 'Home' ? await dashboard(q, person, org, params) : undefined,
  }
}
