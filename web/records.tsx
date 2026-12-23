import { downloadCsv } from './actions.ts'
import React, { useEffect, useState } from 'react'
import { ArrowRight, Download, MessagesSquare, Search } from 'lucide-react'
import { api, cash, day, type Open, type Row, Empty, InvoiceList, Pill } from './shared.tsx'
import { Pager } from './pager.tsx'

type Props = {
  org: string
  revision: Row
  pageName: string
  initialStatus: string
  show: Open
  navigate: (name: string) => void
}

export function Records({ org, revision, pageName, initialStatus, show, navigate }: Props) {
  const [status, filter] = useState(initialStatus)
  const work = !!org,
    personal = !work
  const empty = (name: string, copy: string) => <Empty title={name} copy={copy} />
  const [search, setSearch] = useState(''),
    [page, setPage] = useState(0)
  const [result, setResult] = useState<Row>(),
    [error, setError] = useState('')
  const [busy, setBusy] = useState(false),
    [exporting, setExporting] = useState(false)
  const path =
    (pageName === 'Ledger' ? 'ledger?' : 'records?') +
    new URLSearchParams({ org, search, status, view: pageName, page: String(page) })
  useEffect(() => {
    let active = true
    setBusy(true)
    const timer = setTimeout(
      async () => {
        try {
          const next = await api(path)
          if (active) {
            setResult({ ...next, path })
            setError('')
          }
        } catch (e) {
          if (active) setError((e as Error).message)
        } finally {
          if (active) setBusy(false)
        }
      },
      search ? 200 : 0
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [path, revision])

  async function download() {
    setExporting(true)
    try {
      downloadCsv(new URLSearchParams({ org, search, status, view: pageName }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setExporting(false)
    }
  }
  const current = result?.path === path ? result : undefined
  const invoice = (id: string) => current?.invoices?.find((i: Row) => i.id === id)
  function recordList(items: Row[], type: string) {
    if (!items.length)
      return empty('Nothing here yet', 'Your ' + type + ' records will appear here.')
    const pay = type === 'payment',
      ledger = type === 'ledger'
    return (
      <section className={'card records ' + type + (work ? ' business' : '')}>
        <div className="record record-labels" aria-hidden="true">
          <span className="grow">{pay ? 'Transaction' : ledger ? 'Debit → Credit' : 'Event'}</span>
          <span>Recorded</span>
          {pay && work && <span>Settlement</span>}
          {(pay || ledger) && <strong>Amount</strong>}
        </div>
        {items.map((p, i) => {
          const a = invoice(p.invoice)
          const line = pay ? a?.title || p.invoice : ledger ? p.debit + ' → ' + p.credit : p.action
          const desc = pay
            ? (p.kind === 'capture' ? 'Payment' : 'Refund') + ' · ' + p.id
            : ledger
            ? p.source
            : p.name + ' · ' + p.detail
          return (
            <div className="record" key={p.id || i}>
              <span className="grow">
                {pay ? (
                  <button className="text" onClick={() => show('detail', a)}>
                    {line}
                  </button>
                ) : (
                  <b>{line}</b>
                )}
                <small>{desc}</small>
              </span>
              <small>{day(p.created)}</small>
              {pay && work && <Pill value={p.reference ? 'Batched' : 'Pending'} />}
              {(pay || ledger) && <strong>{cash(p.amount)}</strong>}
            </div>
          )
        })}
      </section>
    )
  }

  function render(items: Row[]) {
    const page = pageName,
      cases = items
    if (page === 'Invoices')
      return (
        <section className="card">
          {items.length ? (
            <InvoiceList rows={items} open={show} />
          ) : (
            empty(
              'No invoices found',
              status !== 'All'
                ? 'Change your status filter.'
                : personal
                ? 'Use the link shared by your merchant.'
                : 'Issue an invoice to start collecting test payments.'
            )
          )}
        </section>
      )
    if (page === 'Support')
      return (
        <section className="card">
          {cases.length ? (
            cases.map((r) => (
              <button className="invoice" key={r.id} onClick={() => show('thread', r)}>
                <MessagesSquare />
                <span className="grow">
                  <b>{r.reason}</b>
                  <small>
                    {invoice(r.invoice)?.title} · {day(r.created)}
                  </small>
                </span>
                <Pill value={r.status} />
                <ArrowRight />
              </button>
            ))
          ) : (
            <Empty
              title="No support cases"
              copy={
                work
                  ? 'Customer questions will appear here.'
                  : 'Open an invoice and select Get help to start a conversation.'
              }
            >
              {personal && (
                <button className="btn" onClick={() => navigate('Invoices')}>
                  Browse invoices
                </button>
              )}
            </Empty>
          )}
        </section>
      )

    return recordList(items, page === 'Payments' ? 'payment' : page.toLowerCase())
  }
  return (
    <>
      <div className="between wrap">
        <label className="search">
          <Search />
          <input
            aria-label="Search records"
            placeholder="Search records"
            type="search"
            value={search}
            maxLength={120}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(0)
            }}
          />
        </label>
        {pageName === 'Invoices' ? (
          <label className="row status-filter">
            <select
              aria-label="Invoice status"
              value={status}
              onChange={(e) => {
                filter(e.target.value)
                setPage(0)
              }}
            >
              {['All', 'Unpaid', 'Paid', 'Partial refund', 'Refunded'].map((k) => (
                <option key={k} value={k}>
                  {k === 'All' ? 'All statuses' : k}
                </option>
              ))}
            </select>
          </label>
        ) : (
          pageName !== 'Support' && (
            <button
              className="btn"
              disabled={busy || exporting || !current?.total}
              onClick={download}
            >
              <Download />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          )
        )}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {current ? (
        <div aria-busy={busy}>
          <Pager current={current} busy={busy} setPage={setPage} />
          {search && !current.total ? (
            <Empty title="No matching entries" copy="Try another name, amount or reference." />
          ) : (
            render(current.rows)
          )}
        </div>
      ) : (
        busy && <p role="status">Loading entries…</p>
      )}
    </>
  )
}
