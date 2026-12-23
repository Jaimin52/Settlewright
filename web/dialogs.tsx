import React from 'react'
import {
  ArrowRight,
  ShieldCheck,
  Copy,
  Download,
  Link2,
  MessagesSquare,
  Plus,
  RefreshCw,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { type Row, type Open, cash, day, net, status, Brand, Modal, Pill } from './shared.tsx'
import { accountTitles, AccountForm } from './account.tsx'
import { QuickFind } from './quick.tsx'
import { Enroll, FactorCode, ConfirmPassword } from './factor.tsx'
import { BankImport, DepositFields } from './settlements.tsx'
import { downloadCsv, joinKey } from './actions.ts'

const nextWeek = () => new Date(Date.now() + 604800000).toISOString().slice(0, 10)

type Props = {
  dialog: string
  item: Row
  thread: Row
  home: Row
  title: string
  workspace: string
  edit: boolean
  busy: boolean
  err: string
  note: string
  unread: number
  alerts: Row[]
  selected: Row[]
  pages: readonly (readonly [string, LucideIcon])[]
  show: Open
  action: Open
  close: () => void
  navigate: (name: string) => void
  run: (fn: () => Promise<void>) => Promise<void>
  alert: (message: string) => void
}

export function Dialogs({
  dialog,
  item,
  thread,
  home,
  title,
  workspace,
  edit,
  busy,
  err,
  note,
  unread,
  alerts,
  selected,
  pages,
  show,
  action,
  close,
  navigate,
  run,
  alert,
}: Props) {
  const work = !!workspace,
    personal = !work
  const form = (name: string, children: React.ReactNode, submit: string, fields: Row = {}) => (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const f = e.currentTarget
        action(name, { ...fields, ...Object.fromEntries(new FormData(f)) })
        if (name === 'reply') f.reset()
      }}
    >
      {children}
      <button disabled={busy} className="btn dark">
        {busy ? 'Working…' : submit}
        <ArrowRight />
      </button>
    </form>
  )
  const button = (key: string, label: string, icon: React.ReactNode = <Plus />, r: Row = {}) => (
    <button className="btn dark" onClick={() => show(key, r)}>
      {icon}
      {label}
    </button>
  )
  const receipt = (r: Row) => (
    <div className="receipt">
      <div className="between">
        <Brand />
        <Pill value={status(r)} />
      </div>
      <h2>{cash(r.amount)}</h2>
      <h3>{r.title}</h3>
      <p>{r.merchant || title}</p>
      <dl>
        <dt>Invoice</dt>
        <dd>{r.id}</dd>
        <dt>Issued</dt>
        <dd>{day(r.created)}</dd>
        <dt>Due</dt>
        <dd>{day(r.due)}</dd>
        {work && (
          <>
            <dt>Customer</dt>
            <dd>{r.customer_name || 'Awaiting claim'}</dd>
          </>
        )}
        {r.posted && (
          <>
            <dt>Paid</dt>
            <dd>{day(r.posted)}</dd>
            <dt>Refunded</dt>
            <dd>{cash(r.returned)}</dd>
          </>
        )}
      </dl>
      {r.linked.map((p: Row) => (
        <div className="mini" key={p.id}>
          <b>
            {p.kind} · {cash(p.amount)}
          </b>
          <small>
            {p.id} · {day(p.created)}
          </small>
        </div>
      ))}
      <small>Sandbox record · No money was transferred.</small>
    </div>
  )
  const modalTitle: Row = {
    ...accountTitles,
    quick: 'Quick search',
    alerts: 'Notifications',
    second: 'Two-step sign-in',
    recovery: 'Save your recovery codes',
    'factor-start': 'Set up an authenticator',
    'factor-confirm': 'Connect your authenticator',
    'factor-disable': 'Turn off two-step sign-in',
    'google-link': 'Connect Google',
    security: 'Account security',
    organization: 'Create workspace',
    claim: 'Use a private link',
    invoice: 'New invoice',
    invite: 'Invite a teammate',
    share: 'Private link ready',
    detail: item.posted ? 'Payment receipt' : 'Invoice details',
    pay: 'Confirm test payment',
    request: 'Open a support case',
    thread: 'Support conversation',
    refund: 'Record test refund',
    settle: 'Reconcile a deposit',
    reissue: 'Replace invoice link?',
    member: 'Change member access',
    revoke: 'Revoke invitation?',
    batch: 'Deposit investigation',
    bankfile: 'Import bank deposits',
  }
  function modalContent() {
    if ((dialog === 'batch' || dialog === 'detail') && !item.linked)
      return err ? null : <p role="status">Loading details…</p>
    if (Object.hasOwn(accountTitles, dialog))
      return (
        <>
          <AccountForm
            step={dialog}
            mode={home.mailMode || 'off'}
            item={item}
            busy={busy}
            linked={!!joinKey()}
            show={show}
            action={action}
          />
          {dialog === 'login' && home.google && !joinKey() && (
            <button className="btn" disabled={busy} onClick={() => action('google')}>
              Sign in with Google
            </button>
          )}
        </>
      )
    switch (dialog) {
      case 'quick':
        return <QuickFind pages={pages} org={workspace} show={show} navigate={navigate} />
      case 'alerts':
        return (
          <>
            <div className="between wrap">
              <b>
                {title} · {unread} unread
              </b>
              {!!unread && (
                <button
                  className="text"
                  onClick={() => action('seen', { seen: alerts[0].created })}
                >
                  Mark all read
                </button>
              )}
            </div>
            {alerts.length ? (
              alerts.map((a) => (
                <button
                  className="record notice"
                  key={a.id}
                  onClick={() =>
                    navigate(
                      /Case|Support/.test(a.action)
                        ? 'Support'
                        : /Reconciliation|Exception/.test(a.action)
                        ? 'Reconcile'
                        : work
                        ? 'Activity'
                        : 'Payments'
                    )
                  }
                >
                  <span className="grow">
                    <b>
                      {a.created > home.seen ? '● ' : ''}
                      {a.action}
                    </b>
                    <small>
                      {a.detail} · {day(a.created)}
                    </small>
                  </span>
                  <ArrowRight />
                </button>
              ))
            ) : (
              <p>Updates for this account will appear here.</p>
            )}
          </>
        )
      case 'second':
        return form(
          dialog,
          <>
            <p>
              Enter a fresh six-digit code from your app, or one unused recovery code. This request
              expires in five minutes.
            </p>
            <FactorCode />
          </>,
          'Verify sign-in',
          { ticket: item.ticket }
        )
      case 'factor-start':
        return form(
          dialog,
          <>
            {(home.needsOwnerSetup || home.enrollRequired) && (
              <p>
                Workspace owners need two-step sign-in. Save your recovery codes before continuing.
              </p>
            )}
            <p>
              Keep an authenticator app ready. You’ll need it when signing in with a password or
              Google.
            </p>
            <ConfirmPassword />
          </>,
          'Show setup key'
        )
      case 'factor-confirm':
        return form(dialog, <Enroll item={item} />, 'Enable two-step sign-in')
      case 'factor-disable':
        return form(
          dialog,
          <>
            <p>This will invalidate all recovery codes and sign out other devices.</p>
            <ConfirmPassword />
            <FactorCode />
          </>,
          'Disable authenticator'
        )
      case 'recovery':
        return (
          <>
            <p>
              Store these codes privately now. Each works once if you lose your device. Resetting
              your password still requires a second step at sign-in.
            </p>
            <div className="recovery">
              {item.recovery.map((c: string) => (
                <code key={c}>{c}</code>
              ))}
            </div>
            <button className="btn dark" onClick={close}>
              I saved my codes
            </button>
          </>
        )
      case 'google-link':
        return form(
          dialog,
          <>
            <p>
              Confirm your password, then select the Google account that matches {home.me.email}.
            </p>
            <ConfirmPassword />
          </>,
          'Continue to Google'
        )
      case 'security':
        return !item.sessions ? (
          <p>Loading account details…</p>
        ) : (
          <>
            <div className="mail-step">
              <ShieldCheck />
              <div>
                <b>{home.me.email}</b>
                <p>
                  {item.verified
                    ? (home.mailMode === 'mailpit' ? 'Local inbox confirmed' : 'Email verified') +
                      ' · ' +
                      day(item.verified)
                    : 'Offline account · No email verification'}
                </p>
              </div>
            </div>
            <div className="between wrap">
              <b>
                {item.sessions} active {item.sessions === 1 ? 'session' : 'sessions'}
              </b>
              {item.sessions > 1 && (
                <button className="text" disabled={busy} onClick={() => action('end-others')}>
                  Sign out other devices
                </button>
              )}
            </div>
            {item.verified && (
              <button
                className="btn"
                disabled={!!item.ownerMfa && !!item.factor}
                onClick={() => show(item.factor ? 'factor-disable' : 'factor-start')}
              >
                <ShieldCheck />
                {item.ownerMfa && item.factor
                  ? 'Two-step sign-in required for owners'
                  : item.factor
                  ? 'Turn off two-step sign-in'
                  : 'Set up two-step sign-in'}
              </button>
            )}
            {home.google && item.verified && (
              <button
                className="btn"
                onClick={() => (item.linked ? action('google-unlink') : show('google-link'))}
              >
                {item.linked ? 'Disconnect Google' : 'Connect Google'}
              </button>
            )}
            {form(
              'password',
              <>
                <label>
                  Current password
                  <input
                    type="password"
                    name="current"
                    required
                    autoComplete="current-password"
                    minLength={12}
                    maxLength={128}
                  />
                </label>
                <label>
                  New password
                  <input
                    type="password"
                    name="password"
                    required
                    autoComplete="new-password"
                    minLength={home.mailMode === 'off' ? 12 : 15}
                    maxLength={128}
                    placeholder={
                      home.mailMode === 'off' ? 'At least 12 characters' : 'At least 15 characters'
                    }
                  />
                </label>
                <small>Changing your password signs you out on every other device.</small>
              </>,
              'Change password'
            )}
          </>
        )
      case 'claim':
        return !home.me ? (
          <>
            <p>
              Sign in to link this invitation to your account. Only accept links from someone you
              trust.
            </p>
            {button('login', 'Sign in', <ArrowRight />)}
            <button className="text" onClick={() => show('register')}>
              Create an account
            </button>
          </>
        ) : (
          form(
            'claim',
            <>
              <p>
                Use a trusted invitation or invoice link. It can be redeemed by one account. You are
                signed in as {home.me.email}.
              </p>
              <label>
                Link or private code
                <input
                  name="key"
                  required
                  defaultValue={joinKey()}
                  onChange={(e) => {
                    const v = e.currentTarget.value
                    if (v.includes('#join=')) e.currentTarget.value = v.split('#join=')[1]
                  }}
                />
              </label>
            </>,
            'Accept link'
          )
        )
      case 'organization':
        return form(
          dialog,
          <>
            <p>You'll be the owner of this workspace only. Invite teammates after creating it.</p>
            <label>
              Organization name
              <input required minLength={2} name="name" maxLength={60} />
            </label>
          </>,
          'Create workspace'
        )
      case 'invoice':
        return form(
          dialog,
          <>
            <label>
              Description
              <input required name="title" maxLength={100} placeholder="e.g. Design consultation" />
            </label>
            <label>
              Amount in INR
              <input name="amount" required type="number" min="1" step=".01" />
            </label>
            <label>
              Due date
              <input required type="date" name="due" defaultValue={nextWeek()} />
            </label>
            <small>You'll get a single-use link to share privately with your customer.</small>
          </>,
          'Create invoice'
        )
      case 'invite':
        return form(
          'invite',
          <>
            <label>
              Team role
              <select name="role">
                <option value="viewer">Viewer · read only</option>
                <option value="analyst">Analyst · manage billing and cases</option>
              </select>
            </label>
            {home.mailMode !== 'off' && (
              <label>
                Invitation email (optional)
                <input
                  type="email"
                  name="email"
                  maxLength={254}
                  placeholder="teammate@example.com"
                />
                <small>
                  Enter an address to send a link only that account can accept.{' '}
                  {home.mailMode === 'mailpit' ? 'Messages stay in the local test inbox.' : ''}
                </small>
              </label>
            )}
            <p>
              {home.mailMode === 'off'
                ? 'Share your single-use link privately.'
                : 'Leave the email blank for a single-use link you can share privately.'}
            </p>
          </>,
          'Generate invitation'
        )
      case 'share':
        return (
          <>
            <p>
              Share privately with one {item.invite ? 'teammate' : 'customer'}. The first account to
              accept gets access. Expires in seven days. This link is shown once.
            </p>
            <input
              readOnly
              aria-label="Private link"
              value={item.link}
              onClick={(e) => e.currentTarget.select()}
            />
            <button
              className="btn dark"
              onClick={() =>
                run(async () => {
                  await navigator.clipboard.writeText(item.link)
                  alert('Copied')
                })
              }
            >
              <Copy />
              Copy private link
            </button>
            <small>
              Localhost links work on this computer. Other people need access to the same deployed
              server.
            </small>
          </>
        )
      case 'detail':
        return (
          <>
            {receipt(item)}
            <div className="row wrap">
              {personal && !item.posted && button('pay', 'Test checkout', <Wallet />, item)}
              {personal && (
                <button
                  className="btn"
                  onClick={() => {
                    const c = item.support
                    c ? show('thread', c) : show('request', item)
                  }}
                >
                  <MessagesSquare />
                  Get help
                </button>
              )}
              {edit && !item.customer && button('reissue', 'Replace link', <Link2 />, item)}
              {edit &&
                item.posted &&
                item.amount > item.returned &&
                button('refund', 'Refund', <RefreshCw />, item)}
              <button className="btn print" onClick={() => window.print()}>
                <Download />
                Print / PDF
              </button>
            </div>
          </>
        )
      case 'pay':
        return form(
          dialog,
          <>
            <h2>{cash(item.amount)}</h2>
            <p>
              {item.title} · {item.merchant}
            </p>
            <div className="hint">
              This simulates a successful checkout. No real funds will move.
            </div>
          </>,
          'Confirm test payment',
          { invoice: item.id }
        )
      case 'reissue':
        return form(
          dialog,
          <p>The previous link will stop working immediately.</p>,
          'Replace link',
          { invoice: item.id }
        )
      case 'member':
        return form(
          dialog,
          <label>
            {item.name}
            <select name="role" defaultValue={item.access_level}>
              <option value="analyst">Analyst</option>
              <option value="viewer">Viewer</option>
              <option value="remove">Remove from team</option>
            </select>
          </label>,
          'Confirm access',
          { person: item.person }
        )
      case 'revoke':
        return form(
          dialog,
          <p>The unclaimed team link will stop working.</p>,
          'Revoke access link',
          { digest: item.digest }
        )
      case 'refund':
        return form(
          dialog,
          <label>
            Refund amount · up to {cash(item.amount - item.returned)}
            <input
              required
              type="number"
              name="amount"
              min="1"
              max={(item.amount - item.returned) / 100}
              step=".01"
            />
          </label>,
          'Confirm test refund',
          { invoice: item.id, key: item.key }
        )
      case 'bankfile':
        return (
          <BankImport
            org={workspace}
            busy={busy}
            confirm={(csv) => action('bankfile', { csv })}
            template={() => downloadCsv(new URLSearchParams({ view: 'Pending', org: workspace }))}
          />
        )
      case 'batch':
        return (
          <>
            <div className="deposit-summary">
              <div className="between wrap">
                <small>Bank reference</small>
                <Pill
                  value={
                    item.reviewed
                      ? 'Reviewed'
                      : item.received === item.expected
                      ? 'Matched'
                      : 'Mismatch'
                  }
                />
              </div>
              <h2>{item.reference}</h2>
              <dl>
                <dt>Expected payout</dt>
                <dd>{cash(item.expected)}</dd>
                <dt>Bank deposit</dt>
                <dd>{cash(item.received)}</dd>
                <dt>Difference</dt>
                <dd className={item.received !== item.expected ? 'variance' : ''}>
                  {cash(item.received - item.expected)}
                </dd>
              </dl>
            </div>
            <small>Linked transactions · net after fees</small>
            {item.linked.map((p: Row) => (
              <button key={p.id} className="text" onClick={() => show('detail', { id: p.invoice })}>
                {p.title} · {p.kind} · {cash(net(p))}
              </button>
            ))}
            {item.reviewed && (
              <div className="hint">
                <b>
                  {item.reviewer_name} · {day(item.reviewed)}
                </b>
                <p>{item.note}</p>
              </div>
            )}
            {edit &&
              item.expected !== item.received &&
              form(
                'review',
                item.reviewed ? (
                  <p>Reopen this investigation? The previous decision stays in the activity log.</p>
                ) : (
                  <label>
                    Investigation note
                    <textarea
                      name="note"
                      placeholder="Document the cause and follow-up. No money will be moved."
                      minLength={4}
                      maxLength={500}
                      required
                    />
                  </label>
                ),
                item.reviewed ? 'Reopen review' : 'Mark reviewed',
                { reopen: !!item.reviewed, reviewed: item.reviewed, reference: item.reference }
              )}
          </>
        )
      case 'settle':
        return form(dialog, <DepositFields selected={selected} />, 'Record deposit', {
          ids: selected.map((p) => p.id),
        })
      case 'request':
        return form(
          dialog,
          <>
            <p>
              {item.title} · {cash(item.amount)}
            </p>
            <label>
              Topic
              <select name="reason">
                {[
                  'Payment question',
                  'Refund request',
                  'Wrong amount',
                  'Missing receipt',
                  'Other',
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Message
              <textarea name="body" maxLength={1500} required />
            </label>
          </>,
          'Submit request',
          { invoice: item.id }
        )
      case 'thread':
        return (
          <>
            <div className="between">
              <b>{item.reason}</b>
              <Pill value={item.status} />
            </div>
            <button className="text" onClick={() => show('detail', { id: item.invoice })}>
              {item.invoice}
            </button>
            <div className="conversation">
              {thread.messages?.map((r: Row, i: number) => (
                <article key={i} className={r.sender === 'Team' ? 'agent' : ''}>
                  <small>
                    {r.sender} · {day(r.created)}
                  </small>
                  {r.body}
                </article>
              ))}
            </div>
            <button className="text" onClick={() => show('thread', item)}>
              Refresh messages
            </button>
            {(personal || edit) &&
              item.status === 'Open' &&
              form(
                'reply',
                <textarea
                  aria-label="Reply"
                  placeholder="Write a reply…"
                  name="body"
                  required
                  maxLength={1500}
                />,
                'Send reply',
                { id: item.id }
              )}
            {edit &&
              form(
                'case',
                <input
                  name="body"
                  aria-label="Reason for status change"
                  placeholder="Reason for status change"
                  required
                  maxLength={1500}
                />,
                item.status === 'Open' ? 'Close case' : 'Reopen case',
                { id: item.id, status: item.status }
              )}
          </>
        )
    }
  }

  return (
    <Modal key={dialog} title={modalTitle[dialog]} close={close}>
      <div className="modal-inner">
        {modalContent()}
        {err && (
          <div role="alert" className="error">
            {err}
          </div>
        )}
        {note && <small role="status">{note}</small>}
      </div>
    </Modal>
  )
}
