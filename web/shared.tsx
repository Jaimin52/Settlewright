import React, { useEffect, useRef } from 'react'
import {
  ChevronRight,
  Inbox,
  ReceiptText,
  X,
  Wallet,
  ArrowUpRight,
  RotateCcw,
  Landmark,
  Clock3,
  ChartNoAxesCombined,
  BadgeIndianRupee,
  type LucideIcon,
} from 'lucide-react'
export type Row = Record<string, any>
export type Open = (type: string, data?: Row) => void
export const cash = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: n % 100 ? 2 : 0,
  }).format(n / 100)
export const day = (t: string | number) =>
  new Date(t).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
export const status = (i: Row) =>
  !i.posted
    ? 'Unpaid'
    : i.returned === i.amount
    ? 'Refunded'
    : i.returned
    ? 'Partial refund'
    : 'Paid'
export const sum = (rows: Row[], f: (r: Row) => number) => rows.reduce((a, b) => a + f(b), 0)
export const net = (r: Row) => (r.kind === 'capture' ? r.amount - r.fee : -r.amount)
export async function api(path: string, body?: Row): Promise<Row> {
  const r = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}
  )
  if (
    r.status === 401 &&
    ![
      'login',
      'password',
      'second',
      'factor-start',
      'factor-confirm',
      'factor-disable',
      'google-link',
    ].includes(path)
  )
    location.reload()
  const json = await r.json()
  if (!r.ok) throw Error(json.error)
  return json
}
export function Brand() {
  return (
    <div className="brand">
      <img src="/mark.svg" alt="" />
      Settlewright
    </div>
  )
}
export function Pill({ value }: { value: string }) {
  return <span className={'pill ' + value.split(' ')[0]}>{value}</span>
}
export function Empty({
  title,
  copy,
  children,
}: {
  title: string
  copy: string
  children?: React.ReactNode
}) {
  return (
    <div className="empty">
      <Inbox />
      <h3>{title}</h3>
      <p>{copy}</p>
      {children}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: React.ReactNode
}) {
  const d = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    d.current?.showModal()
    d.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus()
  }, [])
  return (
    <dialog ref={d} aria-labelledby="modal-title" onCancel={close}>
      <div className="between modal-head">
        <h3 id="modal-title">{title}</h3>
        <button onClick={close} aria-label="Close">
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}
const metricIcon: Record<string, LucideIcon> = {
  'Amount due': Clock3,
  Outstanding: Clock3,
  'Total paid': BadgeIndianRupee,
  'Net sales': ChartNoAxesCombined,
  Refunded: RotateCcw,
  'Awaiting deposit': Landmark,
  'Pending net': Clock3,
  Deposited: Landmark,
  'Net collections': Wallet,
  Captured: ArrowUpRight,
  'Refunds issued': RotateCcw,
}
export function Summary({
  name,
  value,
  caption,
}: {
  name: string
  value: string
  caption: string
}) {
  const Icon = metricIcon[name] || Wallet
  return (
    <article className="summary card">
      <div className="between">
        <small>{name}</small>
        <span className="metric-icon">
          <Icon />
        </span>
      </div>
      <strong>{value}</strong>
      <p>{caption}</p>
    </article>
  )
}
export function InvoiceList({ rows, open }: { rows: Row[]; open: Open }) {
  return (
    <>
      <div className="invoice-row record-labels" aria-hidden="true">
        <span>Invoice</span>
        <span>Issued</span>
        <span>Due date</span>
        <span>Status</span>
        <span>Amount</span>
      </div>
      {rows.map((i) => (
        <button
          type="button"
          className="invoice invoice-row"
          key={i.id}
          onClick={() => open('detail', i)}
        >
          <div className="grow row">
            <span className="tile">
              <ReceiptText />
            </span>
            <span className="grow">
              <b>{i.title}</b>
              <small>{i.merchant || i.customer_name || 'Awaiting claim'}</small>
              <small className="mobile-date">
                Issued {day(i.created)} · Due {day(i.due)}
              </small>
            </span>
          </div>
          <small>{day(i.created)}</small>
          <small>{day(i.due)}</small>
          <Pill value={status(i)} />
          <strong>{cash(i.amount)}</strong>
          <ChevronRight />
        </button>
      ))}
    </>
  )
}
export function Trend({ payments, personal }: { payments: Row[]; personal: boolean }) {
  const [count, mode] = React.useState(false)
  const [period, setPeriod] = React.useState(14)
  const utc = 86400000,
    ist = 19800000
  const start = Math.floor((Date.now() + ist) / utc) * utc - ist - (period - 1) * utc
  const points = Array.from({ length: period }, (_, i) => ({
    date: start + utc * i,
    amount: 0,
    n: 0,
  }))
  for (const p of payments) {
    const point = points[Math.floor((p.created - start) / utc)]
    if (point && p.kind === 'capture') {
      point.amount += p.amount
      point.n += p.captures ?? 1
    }
  }
  const values = points.map((p) => (count ? p.n : p.amount))
  const max = Math.max(count ? 1 : 100, ...values)
  const captures = sum(points, (p) => p.n)
  const axis = (v: number) =>
    count
      ? String(v)
      : '₹' +
        new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(
          v / 100
        )
  const step = 10 ** Math.floor(Math.log10(max / 3))
  const ceiling = count ? Math.max(3, Math.ceil(max / 3) * 3) : Math.ceil(max / 3 / step) * step * 3
  return (
    <section className="card trend">
      <div className="between wrap">
        <h3>Payment activity</h3>
        <select
          aria-label="Activity period"
          value={period}
          onChange={(event) => setPeriod(Number(event.target.value))}
        >
          {[7, 14, 30].map((n) => (
            <option key={n} value={n}>
              {n} days
            </option>
          ))}
        </select>
      </div>
      <div className="between wrap">
        <p>
          {count
            ? captures + (captures === 1 ? ' payment' : ' payments')
            : cash(sum(points, (p) => p.amount)) + (personal ? ' paid' : ' collected')}
        </p>
        <div className="row">
          {['Volume', 'Count'].map((name, i) => (
            <button key={name} aria-pressed={count === !!i} onClick={() => mode(!!i)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="plot">
        <div className="axis">
          {[3, 2, 1, 0].map((n) => (
            <small key={n}>{axis((ceiling * n) / 3)}</small>
          ))}
        </div>
        <div className="bars">
          {points.map((v, i) => {
            const label = day(v.date) + ' · ' + (count ? v.n : cash(v.amount))
            return (
              <div className={i >= period / 2 ? 'bar end' : 'bar'} key={v.date}>
                <button aria-label={label} type="button">
                  <i
                    className={values[i] ? '' : 'zero'}
                    style={{ height: (100 * values[i]) / ceiling + '%' }}
                  />
                  <span>{label}</span>
                </button>
                {i % Math.ceil(period / 4) === 0 && (
                  <small>{day(v.date).split(' ').slice(0, 2).join(' ')}</small>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
