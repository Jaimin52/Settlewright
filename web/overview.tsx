import React from 'react'
import { Pager } from './pager.tsx'
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  ChevronRight,
  Landmark,
  MessagesSquare,
  ReceiptText,
  TriangleAlert,
  Users,
  Wallet,
  ArrowDownLeft,
  RotateCcw,
  Clock3,
} from 'lucide-react'
import { cash, day, status, Pill, Trend, type Row, type Open } from './shared.tsx'

type Props = {
  personal: boolean
  owner: boolean
  edit: boolean
  demo: boolean
  dashboard: Row
  busy: boolean
  requests: number
  show: Open
  navigate: (page: string, filter?: string) => void
  change: (tab: string, page: number) => void
}

export function Overview({
  personal,
  owner,
  edit,
  demo,
  dashboard,
  busy,
  requests,
  show,
  navigate,
  change,
}: Props) {
  const { totals: stats, issue, activity: result, trend } = dashboard
  const unpaid: Row[] = dashboard.due
  const tab = result.view
  const bills = new Map<string, Row>((result.invoices || []).map((i: Row) => [i.id, i]))
  const next = unpaid[0]
  const { outstanding, received, paid } = stats
  const overdue = (d: string) => new Date(Date.now() + 19800000).toISOString().slice(0, 10) > d
  const nothing = !stats.invoices
  const activity = tab === 'Payments'
  const rows: Row[] = result.rows
  const totals = personal
    ? ([
        ['Paid after refunds', paid],
        ['Refunds', stats.refunds],
      ] as const)
    : ([
        ['Net sales', paid],
        ['Outstanding', outstanding],
        ['Awaiting deposit', stats.awaiting],
      ] as const)
  return (
    <>
      <section className="focus">
        <div className="balance-strip">
          <div>
            <small>
              <Wallet />
              {personal ? 'Total due' : 'Total deposited'}
            </small>
            <h2>{cash(personal ? outstanding : received)}</h2>
          </div>
          {totals.map(([key, value], i) => (
            <div key={key}>
              <small>
                {i === 0 ? (
                  <ArrowDownLeft />
                ) : personal ? (
                  <RotateCcw />
                ) : i === 1 ? (
                  <ReceiptText />
                ) : (
                  <Clock3 />
                )}
                {key}
              </small>
              <h2>{cash(value)}</h2>
            </div>
          ))}
        </div>
        <div className="focus-content between wrap">
          {personal && next ? (
            <p className="next-bill">
              <b>{next.title}</b>
              <span>
                {cash(next.amount)} {overdue(next.due) ? 'was due' : 'due'} {day(next.due)}
              </span>
            </p>
          ) : personal ? (
            <p>
              {nothing
                ? 'Got a private invoice link? Add it to your account.'
                : 'You’re all paid up.'}
            </p>
          ) : issue ? (
            <p className="exception">
              <TriangleAlert />
              <b>{issue.reference}</b> · {cash(Math.abs(issue.received - issue.expected))}{' '}
              {issue.received < issue.expected ? 'short' : 'over'} · {stats.issues}{' '}
              {stats.issues === 1 ? 'discrepancy' : 'discrepancies'} open
            </p>
          ) : (
            <p>
              {nothing
                ? 'Issue your first invoice to start tracking payments.'
                : stats.pending
                ? stats.pending + ' awaiting settlement'
                : 'No open deposit discrepancies.'}
            </p>
          )}
          <div className="row wrap">
            {personal && next ? (
              <button className="btn dark" onClick={() => show('detail', next)}>
                Review invoice <ArrowUpRight />
              </button>
            ) : personal ? null : issue ? (
              <button className="btn dark" onClick={() => show('batch', issue)}>
                Inspect deposit <ArrowUpRight />
              </button>
            ) : null}
            {personal && !next && (!nothing || demo) && (
              <button className="quiet" onClick={() => navigate('Payments')}>
                Payment history <ArrowRight />
              </button>
            )}
            {!personal && !issue && (
              <button className="quiet" onClick={() => navigate('Settlements')}>
                View settlements <ArrowRight />
              </button>
            )}
          </div>
        </div>
      </section>
      {!personal && edit && (!stats.payments || !stats.batches) && (
        <section className="setup-line row wrap">
          <button onClick={() => (stats.invoices ? navigate('Invoices') : show('invoice'))}>
            {stats.invoices ? <Check /> : <ReceiptText />}Issue invoice
          </button>
          <button onClick={() => navigate('Settlements')}>
            <Landmark />
            Record deposit
          </button>
          <button onClick={() => navigate('Reconcile')}>
            <ReceiptText />
            Compare records
          </button>
          {owner && (
            <button onClick={() => show('invite')}>
              <Users />
              Invite your team
            </button>
          )}
        </section>
      )}
      <div className="home-columns">
        <section className="card book">
          <div className="between wrap">
            <h2>Recent activity</h2>
            <button
              className="text"
              onClick={() =>
                navigate(activity ? 'Payments' : 'Invoices', tab === 'Unpaid' ? 'Unpaid' : 'All')
              }
            >
              View all <ArrowRight />
            </button>
          </div>
          <div className="book-tabs row" role="group" aria-label="Activity filter">
            {['Invoices', 'Unpaid', 'Payments'].map((name) => (
              <button
                aria-pressed={tab === name}
                key={name}
                disabled={busy}
                onClick={() => change(name, 0)}
              >
                {name}
                {name === 'Unpaid' && <small>{stats.unpaid}</small>}
              </button>
            ))}
          </div>
          {rows.length ? (
            <div>
              <div className="entry labels" aria-hidden="true">
                <span>{activity ? 'Transaction' : 'Invoice'}</span>
                <span>{activity ? 'Recorded' : 'Due date'}</span>
                <span>{activity ? 'Type' : 'Status'}</span>
                <span>Amount</span>
              </div>
              {rows.map((row) => {
                const bill = activity ? bills.get(row.invoice) : row
                const date = day(activity ? row.created : row.due)
                return (
                  bill && (
                    <button className="entry" key={row.id} onClick={() => show('detail', bill)}>
                      <span>
                        <b>{bill.title}</b>
                        <small>
                          {bill.merchant || bill.customer_name || 'Awaiting claim'}
                          <span className="mobile-date"> · {date}</span>
                        </small>
                      </span>
                      <span>{date}</span>
                      <Pill
                        value={
                          activity ? (row.kind === 'capture' ? 'Payment' : 'Refund') : status(bill)
                        }
                      />
                      <strong>{cash(row.amount)}</strong>
                      <ChevronRight />
                    </button>
                  )
                )
              })}
              {result.total > result.size && (
                <Pager current={result} busy={busy} setPage={(next) => change(tab, next)} />
              )}
            </div>
          ) : (
            <div className="empty">
              <ReceiptText />
              <h3>
                {nothing
                  ? 'Your first invoice'
                  : activity
                  ? 'No payments yet'
                  : 'Nothing outstanding'}
              </h3>
              <p>
                {nothing
                  ? personal
                    ? 'Link a merchant invoice or create a workspace to issue your own.'
                    : 'Use New invoice to create a private checkout link.'
                  : activity
                  ? 'Payments and refunds appear here once recorded.'
                  : 'All invoices have been paid.'}
              </p>
              {nothing && personal && !demo && (
                <button className="btn" onClick={() => show('organization')}>
                  <Building2 />
                  Create a workspace
                </button>
              )}
            </div>
          )}
        </section>
        <div className="right-book">
          {!!stats.payments && <Trend personal={personal} payments={trend} />}
          {unpaid.length > 0 && (
            <section className="card deadlines">
              <div className="between">
                <h3>Unpaid invoices</h3>
                <Clock3 />
              </div>
              {unpaid.slice(0, 3).map((i) => (
                <button key={i.id} onClick={() => show('detail', i)} className="deadline row">
                  <span className="date-block">
                    {day(i.due).split(' ')[1]}
                    <b>{day(i.due).split(' ')[0]}</b>
                  </span>
                  <span className="grow">
                    {i.title}
                    <small>
                      {overdue(i.due)
                        ? 'Overdue'
                        : personal
                        ? i.merchant
                        : i.customer_name || 'Awaiting claim'}
                    </small>
                  </span>
                  <b>{cash(i.amount)}</b>
                </button>
              ))}
            </section>
          )}
          <button className="case-link card between" onClick={() => navigate('Support')}>
            <MessagesSquare />
            <span className="grow">
              Support
              <small>
                {requests} open {requests === 1 ? 'case' : 'cases'}
              </small>
            </span>
            <ArrowRight />
          </button>
        </div>
      </div>
    </>
  )
}
