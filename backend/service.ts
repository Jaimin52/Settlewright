import { invitationKey, validMailbox, type MailConfig } from './mail.ts'
import { accountEmail, code, digest, token, input, ensure, role, paise } from './security.ts'
import type { Query, Row } from './db.ts'
import { studioInvoices } from './sample.ts'
import { parseDeposits, planDeposits } from './deposits.ts'
import { log, post, recordDeposit, settle } from './postings.ts'
import { thread } from './queries.ts'
export { captureEvent } from './postings.ts'
export { home, team, thread, ledger } from './queries.ts'
const DAY = 86400000
export const isoDay = (t = Date.now()) => new Date(t + 19800000).toISOString().slice(0, 10)
async function issue(q: Query, org: string, purpose: string, invoice: string | null) {
  const key = token()
  await q(
    'INSERT INTO tokens(digest,org,invoice,purpose,expires) VALUES(?,?,?,?,?)',
    digest(key),
    org,
    invoice,
    purpose,
    Date.now() + 7 * DAY
  )
  return { key }
}
async function organization(q: Query, person: string, name: string, sample = false) {
  const id = code('ORG')
  await q('INSERT INTO organizations VALUES(?,?,?,?,?)', id, name, person, +sample, Date.now())
  await q("INSERT INTO members VALUES(?,?,'owner')", id, person)
  await log(q, id, person, 'Workspace created', name)
  return id
}
export async function sample(q: Query, person: string) {
  const now = Date.now(),
    owner = code('BOT')
  await q(
    'INSERT INTO users VALUES(?,?,?,?,?)',
    owner,
    owner + '@demo.invalid',
    'Northline team',
    'disabled',
    now
  )
  const org = await organization(q, owner, 'Northline Studio', true)
  await q("INSERT INTO members VALUES(?,?,'viewer')", org, person)
  for (const [i, { amount, title, reference, received }] of studioInvoices.entries()) {
    const id = code('INV'),
      t = now - (i * 3 + 1) * DAY
    await q(
      'INSERT INTO invoices VALUES(?,?,?,?,?,?,?,?,0)',
      id,
      org,
      person,
      title,
      amount,
      isoDay(t + 6 * DAY),
      t,
      i > 1 ? t + 3600000 : null
    )
    if (i > 1) {
      const p = await post(q, { id, org }, 'capture', amount, id, t + 3600000)
      if (reference) await settle(q, org, reference, [p], received, t + DAY)
    }
  }
}
async function message(q: Query, person: string, id: string, body: string, sender: string) {
  await q(
    'INSERT INTO messages VALUES(?,?,?,?,?,?)',
    code('MSG'),
    id,
    person,
    body,
    Date.now(),
    sender
  )
}
export async function mutate(q: Query, person: string, path: string, b: Row, config?: MailConfig) {
  if (path === 'seen') {
    const scope = b.org ? input(b.org) : ''
    if (scope) await role(q, scope, person)
    ensure(
      Number.isSafeInteger(b.seen) && b.seen > 0 && b.seen <= Date.now() + 5000,
      'Invalid notification'
    )
    await q(
      `INSERT INTO notification_reads VALUES(?,?,?) ON CONFLICT(person,scope)
      DO UPDATE SET seen=excluded.seen WHERE notification_reads.seen<excluded.seen`,
      person,
      scope,
      b.seen
    )
    return { ok: true }
  }
  if (path === 'organization') {
    const id = await organization(q, person, input(b.name, 60, 2))
    return { org: id }
  }
  if (path === 'claim') {
    const hash = digest(input(b.key, 100))
    const [t] = await q(
      'UPDATE tokens SET used_by=? WHERE digest=? AND expired=0 AND used_by IS NULL AND expires>? RETURNING *',
      person,
      hash,
      Date.now()
    )
    ensure(t, 'This link is invalid, expired or already used', 409)
    const [recipient] = await q('SELECT email,issuer FROM invite_mail WHERE digest=?', hash)
    if (recipient) {
      const [verified] = await q(
        'SELECT person FROM verified_emails WHERE person=? AND email=? AND issuer=?',
        person,
        recipient.email,
        recipient.issuer
      )
      ensure(
        verified && config?.mode === recipient.issuer,
        'Use the verified email this invitation was sent to.',
        403
      )
    }
    if (t.invoice) {
      const rows = await q(
        'UPDATE invoices SET customer=? WHERE org=? AND id=? AND customer IS NULL RETURNING id',
        person,
        t.org,
        t.invoice
      )
      ensure(rows.length, 'Invoice already linked', 409)
      await log(q, t.org, person, 'Invoice claimed', t.invoice)
      return { invoice: t.invoice }
    }
    const rows = await q(
      'INSERT INTO members VALUES(?,?,?) ON CONFLICT DO NOTHING RETURNING person',
      t.org,
      person,
      t.purpose
    )
    ensure(rows.length, 'You are already on this team', 409)
    await log(q, t.org, person, 'Team member joined', t.purpose)
    return { org: t.org }
  }
  if (path === 'pay') {
    const invoice = input(b.invoice)
    const [inv] = await q(
      'UPDATE invoices SET posted=? WHERE id=? AND customer=? AND posted IS NULL RETURNING *',
      Date.now(),
      invoice,
      person
    )
    if (!inv) {
      const [prior] = await q(
        'SELECT id FROM invoices WHERE id=? AND customer=? AND posted IS NOT NULL',
        invoice,
        person
      )
      ensure(prior, 'Invoice unavailable', 404)
      return { alreadyPaid: true }
    }
    await post(q, inv, 'capture', inv.amount, inv.id)
    await log(q, inv.org, person, 'Test payment captured', invoice)
    return { paid: true }
  }
  if (path === 'request') {
    const [inv] = await q(
      'SELECT * FROM invoices WHERE id=? AND customer=?',
      input(b.invoice),
      person
    )
    ensure(inv, 'Invoice unavailable', 404)
    const id = code('REQ'),
      reason = input(b.reason, 48)
    await q(
      "INSERT INTO requests VALUES(?,?,?,?,?,'Open',?)",
      id,
      inv.org,
      inv.id,
      person,
      reason,
      Date.now()
    )
    await message(q, person, id, input(b.body, 1500), 'Customer')
    await log(q, inv.org, person, 'Case opened', id)
    return { id }
  }
  if (path === 'reply' || path === 'case') {
    const { request: r } = await thread(q, person, input(b.id), b.org, true)
    if (path === 'case') {
      ensure(b.org, 'Only team members can close cases', 403)
      ensure(
        b.status === undefined || b.status === r.status,
        'Case changed. Refresh messages before continuing.',
        409
      )
      const next = r.status === 'Open' ? 'Closed' : 'Open'
      const rows = await q(
        'UPDATE requests SET status=? WHERE id=? AND status=? RETURNING id',
        next,
        r.id,
        r.status
      )
      ensure(rows.length, 'Case changed. Refresh.', 409)
      await log(q, r.org, person, 'Case ' + next.toLowerCase(), r.id)
      await message(q, person, r.id, next + ' · ' + input(b.body, 1500), 'Team')
    } else {
      ensure(r.status === 'Open', 'Case closed', 409)
      await message(q, person, r.id, input(b.body, 1500), b.org ? 'Team' : 'Customer')
      await log(q, r.org, person, 'Case reply', r.id)
    }
    return { id: r.id }
  }
  const org = input(b.org)
  await role(q, org, person, ['invite', 'revoke', 'member'].includes(path) ? 'owner' : 'analyst')
  switch (path) {
    case 'invite': {
      ensure(['analyst', 'viewer'].includes(b.role), 'Invalid role')
      await log(q, org, person, 'Invitation created', b.role)
      if (b.email) {
        ensure(config?.enabled, 'Email invitations require email delivery', 400)
        const email = accountEmail(b.email)
        ensure(validMailbox(email), 'Enter a valid email address')
        const nonce = token(),
          hash = digest(invitationKey(config, nonce))
        await q(
          'INSERT INTO tokens(digest,org,purpose,expires) VALUES(?,?,?,?)',
          hash,
          org,
          b.role,
          Date.now() + 7 * DAY
        )
        await q(
          'INSERT INTO invite_mail(digest,email,nonce,issuer,next_send) VALUES(?,?,?,?,?)',
          hash,
          email,
          nonce,
          config.mode,
          Date.now()
        )
        return { emailed: true }
      }
      return issue(q, org, b.role, null)
    }
    case 'revoke':
      await q('UPDATE tokens SET expired=1 WHERE org=? AND digest=?', org, input(b.digest))
      await log(q, org, person, 'Invitation revoked', 'Unused link')
      break
    case 'member': {
      ensure(['analyst', 'viewer', 'remove'].includes(b.role), 'Invalid role')
      const id = input(b.person)
      const rows =
        b.role === 'remove'
          ? await q(
              "DELETE FROM members WHERE org=? AND person=? AND access_level<>'owner' RETURNING person",
              org,
              id
            )
          : await q(
              "UPDATE members SET access_level=? WHERE org=? AND person=? AND access_level<>'owner' RETURNING person",
              b.role,
              org,
              id
            )
      ensure(rows.length, 'Cannot modify that membership', 403)
      await log(q, org, person, 'Member access changed', id + ' · ' + b.role)
      break
    }
    case 'invoice': {
      const id = code('INV'),
        due = input(b.due, 10)
      ensure(
        /^\d{4}-\d{2}-\d{2}$/.test(due) &&
          Number.isFinite(Date.parse(due)) &&
          new Date(due).toISOString().startsWith(due),
        'Invalid due date'
      )
      await q(
        'INSERT INTO invoices VALUES(?,?,NULL,?,?,?,?,NULL,0)',
        id,
        org,
        input(b.title, 100),
        paise(b.amount),
        due,
        Date.now()
      )
      await log(q, org, person, 'Invoice issued', id)
      return { invoice: id, ...(await issue(q, org, 'invoice', id)) }
    }
    case 'reissue': {
      const id = input(b.invoice)
      const [inv] = await q(
        'SELECT * FROM invoices WHERE id=? AND org=? AND customer IS NULL',
        id,
        org
      )
      ensure(inv, 'Invoice already claimed', 409)
      await q('UPDATE tokens SET expired=1 WHERE org=? AND invoice=?', org, id)
      await log(q, org, person, 'Invoice link rotated', id)
      return issue(q, org, 'invoice', id)
    }
    case 'refund': {
      const key = input(b.key, 80),
        id = input(b.invoice),
        amount = paise(b.amount)
      const [inv] = await q(
        'UPDATE invoices SET returned=returned+? WHERE id=? AND org=? AND posted IS NOT NULL AND returned+?<=amount RETURNING *',
        amount,
        id,
        org,
        amount
      )
      ensure(inv, 'Check available balance and invoice ownership', 409)
      await post(q, inv, 'refund', amount, 'refund-' + key)
      await log(q, org, person, 'Test refund', id + ' · ' + amount + ' paise')
      break
    }
    case 'review': {
      const ref = input(b.reference, 65)
      const [batch] = await q('SELECT * FROM batches WHERE org=? AND reference=?', org, ref)
      ensure(batch && batch.expected !== batch.received, 'This deposit is not a discrepancy', 409)
      if (b.reopen) {
        const rows = await q(
          'DELETE FROM reviews WHERE org=? AND reference=? AND reviewed=? RETURNING note',
          org,
          ref,
          b.reviewed
        )
        ensure(rows.length, 'Review has changed', 409)
        await log(q, org, person, 'Review reopened', ref + ' · ' + rows[0].note)
      } else {
        const note = input(b.note, 500, 4)
        await q('INSERT INTO reviews VALUES(?,?,?,?,?)', org, ref, person, note, Date.now())
        await log(q, org, person, 'Discrepancy reviewed', ref + ' · ' + note)
      }
      break
    }
    case 'bankpreview':
    case 'bankfile': {
      const rows = await planDeposits(q, org, parseDeposits(b.csv), path === 'bankfile')
      const mismatches = rows.filter((r) => r.expected !== r.received).length
      if (path === 'bankpreview')
        return {
          count: rows.length,
          mismatches,
          rows: rows.map(({ reference, expected, received, ids }) => ({
            reference,
            expected,
            received,
            operations: ids.length,
          })),
        }
      for (const row of rows.sort((a, b) => a.reference.localeCompare(b.reference, 'en'))) {
        await recordDeposit(q, org, row)
      }
      await log(
        q,
        org,
        person,
        'Bank file reconciled',
        rows.length + ' deposits · ' + mismatches + ' mismatches'
      )
      return { count: rows.length, mismatches }
    }
    case 'settle': {
      const ref = input(b.reference, 65)
      const data = await settle(q, org, ref, b.ids, paise(b.amount, true))
      await log(
        q,
        org,
        person,
        data.received === data.expected ? 'Batch matched' : 'Batch mismatch',
        ref
      )
      return data
    }
    default:
      ensure(false, 'Unknown operation', 404)
  }
  return { ok: true }
}

// Normalized signed test-provider events share the same transition as portal checkout.
