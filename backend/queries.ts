import type { Query } from './db.ts'
import { role, input, ensure } from './security.ts'

import { workspaceView } from './dashboard.ts'

export async function home(q: Query, person: string, workspace = '', params?: URLSearchParams) {
  const [me] = await q('SELECT id,name,email FROM users WHERE id=?', person)
  const teams = await q(
    `SELECT o.id,o.name,o.sample,m.access_level AS role FROM members m
    JOIN organizations o ON m.org=o.id WHERE m.person=? ORDER BY o.created DESC`,
    person
  )
  const org = teams.some((t) => t.id === workspace) ? workspace : ''
  const [marker] = await q(
    'SELECT seen FROM notification_reads WHERE person=? AND scope=?',
    person,
    org
  )
  const seen = marker?.seen || 0
  if (params?.has('view')) {
    const access = teams.find((t) => t.id === org)?.role || ''
    return {
      me,
      teams,
      workspace: org,
      seen,
      ...(await workspaceView(q, person, org, access, params)),
    }
  }
  if (org) {
    const detail = await team(q, org, person, false)
    return { me, teams, workspace, team: detail, seen, alerts: detail.audit.slice(0, 15) }
  }
  const invoices = await q(
    `SELECT i.*,o.name AS merchant FROM invoices i JOIN organizations o ON i.org=o.id
    WHERE customer=? ORDER BY i.created DESC`,
    person
  )
  const activity = await q(
    `SELECT p.invoice,p.id,p.kind,p.amount,p.created FROM payments p
    JOIN invoices i ON p.invoice=i.id WHERE i.customer=? ORDER BY p.created DESC`,
    person
  )
  const cases = await q('SELECT * FROM requests WHERE customer=? ORDER BY created DESC', person)
  const replies = await q(
    `SELECT m.id,m.created,'Support update' AS action,r.reason AS detail FROM messages m
    JOIN requests r ON m.request_id=r.id WHERE r.customer=? AND m.sender='Team' ORDER BY m.created DESC LIMIT 15`,
    person
  )
  const alerts = [
    ...replies,
    ...activity.slice(0, 15).map((p) => ({
      id: p.id,
      created: p.created,
      action: p.kind === 'capture' ? 'Payment recorded' : 'Refund recorded',
      detail: p.invoice,
    })),
  ]
    .sort((a, b) => b.created - a.created)
    .slice(0, 15)
  return { me, teams, invoices, activity, cases, seen, alerts }
}
export async function team(q: Query, org: string, person: string, includeLedger = true) {
  const access = await role(q, org, person)
  const invoices = await q(
    `SELECT i.*,u.name AS customer_name FROM invoices i LEFT JOIN users u ON i.customer=u.id
    WHERE i.org=? ORDER BY i.created DESC`,
    org
  )
  const payments = await q('SELECT * FROM payments WHERE org=? ORDER BY created DESC', org)
  const batches = await q(
    'SELECT b.*,r.note,r.reviewed,u.name AS reviewer_name FROM batches b LEFT JOIN reviews r ON b.org=r.org AND b.reference=r.reference LEFT JOIN users u ON u.id=r.reviewer WHERE b.org=? ORDER BY b.created DESC,b.reference',
    org
  )
  const cases = await q('SELECT * FROM requests WHERE org=? ORDER BY created DESC', org)
  const journalRows = includeLedger
    ? await q('SELECT * FROM journal WHERE org=? ORDER BY created DESC,id DESC', org)
    : undefined
  const audit = await q(
    `SELECT a.*,u.name FROM audit a JOIN users u ON u.id=a.actor WHERE org=? ORDER BY created DESC LIMIT 200`,
    org
  )
  const members = await q(
    `SELECT m.person,m.access_level,u.name FROM members m JOIN users u ON m.person=u.id WHERE m.org=?`,
    org
  )
  const invites =
    access === 'owner'
      ? await q(
          "SELECT t.digest,t.purpose,t.expires,m.email,m.next_send,m.sends FROM tokens t LEFT JOIN invite_mail m ON t.digest=m.digest WHERE org=? AND used_by IS NULL AND expired=0 AND expires>? AND purpose<>'invoice'",
          org,
          Date.now()
        )
      : []
  return {
    access,
    invoices,
    payments,
    batches,
    cases,
    journal: journalRows,
    audit,
    members,
    invites,
  }
}
export async function ledger(q: Query, org: string, person: string, params: URLSearchParams) {
  await role(q, org, person)
  const page = Number(params.get('page') || 0),
    size = 25
  ensure(Number.isSafeInteger(page) && page >= 0 && page <= 1_000_000, 'Invalid page')
  const term = input(params.get('search') || '', 120, 0).toLowerCase()
  const args = [org]
  let source = ' FROM journal j WHERE j.org=?'
  if (term) {
    // Always join within this workspace, including the fee leg of each payment.
    source = ` FROM journal j LEFT JOIN payments p ON p.org=j.org AND
      p.id=CASE WHEN substr(j.source,length(j.source)-3,4)='-fee' THEN substr(j.source,1,length(j.source)-4) ELSE j.source END
      WHERE j.org=? AND (LOWER(j.id||' '||j.org||' '||j.source||' '||j.debit||' '||j.credit||' '||
      j.amount||' '||j.created||' '||coalesce(p.invoice,'')||' '||coalesce(p.reference,'')) LIKE ? ESCAPE '!'`
    args.push('%' + term.replace(/[!%_]/g, '!$&') + '%')
    const money = term.replace(/^₹\s*/, '').replaceAll(',', '')
    if (/^\d{1,12}(\.\d{1,2})?$/.test(money)) {
      source += ' OR j.amount=?'
      args.push(String(Math.round(Number(money) * 100)))
    }
    source += ')'
  }
  const sql = 'SELECT j.*' + source + ' ORDER BY j.created DESC,j.id DESC'
  if (params.get('export') === '1') return { rows: await (q.csv ?? q)(sql, ...args) }
  const [count] = await q('SELECT COUNT(*) AS total' + source, ...args)
  const current = Math.min(page, Math.max(0, Math.ceil(count.total / size) - 1))
  const rows = await q(sql + ' LIMIT ? OFFSET ?', ...args, size, current * size)
  return { rows, total: count.total, page: current, size }
}
export async function thread(q: Query, person: string, id: string, org?: string, write = false) {
  const [r] = await q('SELECT * FROM requests WHERE id=?' + (write ? q.forUpdate || '' : ''), id)
  ensure(r, 'Case unavailable', 404)
  if (org) {
    ensure(r.org === org, 'Case unavailable', 404)
    await role(q, org, person, write ? 'analyst' : 'viewer')
  } else ensure(r.customer === person, 'Case unavailable', 404)
  return {
    request: r,
    messages: await q(
      'SELECT sender,body,created FROM messages WHERE request_id=? ORDER BY created,id',
      id
    ),
  }
}
