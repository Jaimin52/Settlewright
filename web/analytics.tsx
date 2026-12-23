import React, { useState } from 'react'
import { Download } from 'lucide-react'
import { cash, sum, Summary, type Row } from './shared.tsx'
import { period } from './period.ts'

export function Reports({
  payments,
  batches,
  download,
}: {
  payments: Row[]
  batches: Row[]
  download: (rows: Row[], name: string) => void
}) {
  const [days, range] = useState(30)
  const now = Date.now(),
    rows = period(payments, batches, days, now)
  const previous = period(
    payments,
    batches,
    days,
    Date.parse(rows[0].day_ist + 'T00:00:00+05:30') - 1
  )
  const captured = sum(rows, (r) => r.captured_paise),
    refunds = sum(rows, (r) => r.refunds_paise)
  const net = sum(rows, (r) => r.net_paise),
    prior = sum(previous, (r) => r.net_paise)
  const peak = Math.max(1, ...rows.map((r) => Math.max(r.captured_paise, r.refunds_paise)))
  const count = sum(rows, (r) => r.payments),
    open = sum(rows, (r) => r.open_discrepancies)
  const variance = sum(rows, (r) => r.variance_paise)
  const active = rows.filter(
    (r) => r.captured_paise || r.refunds_paise || r.deposited_paise || r.variance_paise
  )
  return (
    <>
      <div className="between wrap">
        <select aria-label="Reporting period" value={days} onChange={(e) => range(+e.target.value)}>
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              Last {n} days · IST
            </option>
          ))}
        </select>
        <button className="btn" onClick={() => download(rows, 'daily-' + days + 'd')}>
          <Download />
          Export daily CSV
        </button>
      </div>
      <div className="metrics">
        <Summary
          name="Net collections"
          value={cash(net)}
          caption={cash(net - prior) + ' vs prior ' + days + ' days'}
        />
        <Summary
          name="Captured"
          value={cash(captured)}
          caption={
            count +
            (count === 1 ? ' payment · ' : ' payments · ') +
            cash(sum(rows, (r) => r.fees_paise)) +
            ' in fees'
          }
        />
        <Summary
          name="Refunds issued"
          value={cash(refunds)}
          caption={
            captured
              ? ((refunds * 100) / captured).toFixed(2) + '% of period captures'
              : 'No captures in this period'
          }
        />
      </div>
      <section className="card daily">
        <div className="between wrap">
          <h3>Daily activity</h3>
          <div className="row">
            <small>● Captures</small>
            <small>● Refunds</small>
          </div>
        </div>
        <div className="report-bars" aria-hidden="true">
          {rows.map((r) => (
            <div
              key={r.day_ist}
              title={
                r.day_ist +
                ' · Captured ' +
                cash(r.captured_paise) +
                ' · Refunded ' +
                cash(r.refunds_paise)
              }
            >
              <i style={{ height: (100 * r.captured_paise) / peak + '%' }} />
              <i style={{ height: (100 * r.refunds_paise) / peak + '%' }} />
            </div>
          ))}
        </div>
        <div className="between">
          <small>{rows[0].day_ist}</small>
          <small>{rows.at(-1)!.day_ist}</small>
        </div>
      </section>
      <section className="card">
        <div className="section-title between wrap">
          <div>
            <h3>Bank deposits · {cash(sum(rows, (r) => r.deposited_paise))}</h3>
            <p>
              {open} open {open === 1 ? 'discrepancy' : 'discrepancies'} · Net difference{' '}
              {cash(variance)}
            </p>
          </div>
        </div>
        {active.length === 0 && <div className="record">No activity for this period.</div>}
        {active.reverse().map((r) => (
          <div className="record" key={r.day_ist}>
            <b className="grow">
              {r.day_ist}
              <small>
                {cash(r.captured_paise)} captured · {cash(r.refunds_paise)} refunded
              </small>
            </b>
            <span>
              <small>Net</small>
              {cash(r.net_paise)}
            </span>
            <span>
              <small>Deposits</small>
              {cash(r.deposited_paise)}
            </span>
          </div>
        ))}
      </section>
      <small>
        Payments and deposits use their recording dates. Funds from earlier sales may arrive in this
        period. Today is included through the last refresh.
      </small>
    </>
  )
}
