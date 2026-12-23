import { Pager } from './pager.tsx'
import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Search,
  TriangleAlert,
} from 'lucide-react'
import { api, cash, day, Empty, net, Pill, Summary, sum, type Open, type Row } from './shared.tsx'

export function DepositFields({ selected }: { selected: Row[] }) {
  const expected = sum(selected, net)
  const [value, setValue] = useState((expected / 100).toFixed(2))
  // Match the server's whole-paise arithmetic, including negative refund batches.
  const parts = /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value)
  const received = parts
    ? (parts[1] ? -1 : 1) * (Number(parts[2]) * 100 + Number((parts[3] || '').padEnd(2, '0')))
    : null
  return (
    <>
      <div className="between">
        <span>{selected.length} selected</span>
        <b>Expected {cash(expected)}</b>
      </div>
      <label>
        Bank reference
        <input name="reference" required minLength={3} maxLength={65} />
      </label>
      <label>
        Actual deposit in INR
        <input
          type="number"
          required
          name="amount"
          step=".01"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <div
        role="status"
        className={'row preview-state ' + (received === expected ? '' : 'warning')}
      >
        {received === expected ? (
          <>
            <CheckCircle2 />
            Matches the expected amount
          </>
        ) : received === null ? (
          'Enter an amount with up to two decimal places'
        ) : (
          <>
            <TriangleAlert />
            {cash(Math.abs(received - expected))} {received < expected ? 'short' : 'over'} · Needs
            review
          </>
        )}
      </div>
      <small>
        Recording the deposit posts a bank entry and locks these operations to the batch.
      </small>
    </>
  )
}

type BankProps = {
  org: string
  template: () => void
  busy: boolean
  confirm: (csv: string) => void
}

export function BankImport({ org, template, busy, confirm }: BankProps) {
  const [preview, setPreview] = useState<Row>()
  const [checking, setChecking] = useState(false),
    [error, setError] = useState('')
  async function previewFile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const file = new FormData(e.currentTarget).get('file') as File
    setError('')
    setChecking(true)
    try {
      if (file.size > 200000) throw Error('Limit bank files to 200 KB')
      const csv = await file.text()
      const result = await api('bankpreview', { org, csv })
      setPreview({ ...result, csv })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setChecking(false)
    }
  }
  if (!preview)
    return (
      <>
        <p>
          Enter one deposit per row in rupees. Separate payment IDs with a vertical bar. Check the
          amounts before recording any deposits.
        </p>
        <div className="hint">
          reference,amount,payment_ids
          <br />
          DEP-001,125.50,PAY-01|PAY-02
        </div>
        <button className="text" onClick={template}>
          <Download />
          Download pending IDs
        </button>
        <form onSubmit={previewFile}>
          <label>
            Bank CSV · up to 200 KB
            <input
              name="file"
              required
              type="file"
              accept=".csv,text/csv"
              disabled={checking}
              onChange={() => setError('')}
            />
          </label>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button className="btn dark" disabled={checking}>
            {checking ? 'Checking…' : 'Preview deposits'}
            <ArrowRight />
          </button>
        </form>
      </>
    )
  return (
    <>
      <div role="status" className={'row preview-state ' + (preview.mismatches ? 'warning' : '')}>
        {preview.mismatches ? <TriangleAlert /> : <CheckCircle2 />}
        <b>
          {preview.count} {preview.count === 1 ? 'deposit' : 'deposits'} · {preview.mismatches}{' '}
          {preview.mismatches === 1 ? 'mismatch' : 'mismatches'}
        </b>
      </div>
      <div className="preview-list" tabIndex={0} aria-label="Deposit preview">
        {preview.rows.map((r: Row) => (
          <article key={r.reference}>
            <div className="between">
              <b className="grow">{r.reference}</b>
              <strong>{cash(r.received)}</strong>
            </div>
            <small>
              Expected {cash(r.expected)} · {r.operations}{' '}
              {r.operations === 1 ? 'operation' : 'operations'}
            </small>
            {r.expected !== r.received && (
              <span className="variance">Difference {cash(r.received - r.expected)}</span>
            )}
          </article>
        ))}
      </div>
      <p>
        Nothing has been posted yet. Confirmation rechecks every payment and records the entire file
        together. Differences stay open for review.
      </p>
      <button className="btn dark" disabled={busy} onClick={() => confirm(preview.csv)}>
        {busy ? 'Recording…' : 'Import and reconcile'}
      </button>
      <button className="text" disabled={busy} onClick={() => setPreview(undefined)}>
        Choose another file
      </button>
    </>
  )
}

type Props = {
  org: string
  initial: Row
  edit: boolean
  picked: Row[]
  setPicked: (ids: Row[]) => void
  show: Open
}
const state = (r: Row) =>
  r.expected === r.received ? 'Matched' : r.reviewed ? 'Reviewed' : 'Mismatch'
const labels = ['All', 'Mismatch', 'Reviewed', 'Matched']

export function Settlements({ org, initial, edit, picked, setPicked, show }: Props) {
  const [filter, setFilter] = useState('All'),
    [search, setSearch] = useState('')
  const [pay, setPay] = useState(0),
    [bank, setBank] = useState(0)
  const [result, setResult] = useState<Row>(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    if (!pay && !bank && !search && filter === 'All') {
      setResult(initial)
      setBusy(false)
      setError('')
      return
    }
    let active = true
    setBusy(true)
    const timeout = setTimeout(
      () => {
        api(
          'home?' +
            new URLSearchParams({
              org,
              view: 'Settlements',
              search,
              filter,
              pay: String(pay),
              bank: String(bank),
            })
        )
          .then((h) => {
            if (active) {
              setResult(h.team)
              setError('')
            }
          })
          .catch((e) => {
            if (active) setError(e.message)
          })
          .finally(() => {
            if (active) setBusy(false)
          })
      },
      search ? 150 : 0
    )
    return () => {
      active = false
      clearTimeout(timeout)
    }
  }, [initial, org, search, filter, pay, bank])
  const selected = picked
  const { pendingPage, depositPage, summary } = result
  const pending: Row[] = pendingPage.rows,
    filtered: Row[] = depositPage.rows
  const { reviewed, missing } = summary
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div className="metrics settlement-metrics">
        <Summary
          name="Pending net"
          value={cash(summary.net)}
          caption={pendingPage.total + (pendingPage.total === 1 ? ' operation' : ' operations')}
        />
        <Summary
          name="Deposited"
          value={cash(summary.received)}
          caption={
            summary.deposits + (summary.deposits === 1 ? ' bank reference' : ' bank references')
          }
        />
        <article className={'summary card ' + (missing ? 'attention' : '')}>
          <div className="between">
            <small>Needs review</small>
            {missing ? <TriangleAlert /> : <CheckCircle2 />}
          </div>
          <strong>{missing}</strong>
          <p>
            {reviewed} reviewed · {reviewed + missing} total differences
          </p>
        </article>
      </div>
      <section className="card awaiting">
        <div className="between section-title wrap">
          <div>
            <h3>Awaiting settlement</h3>
            {pendingPage.total > 0 && edit && (
              <small role="status">
                {selected.length} of {pendingPage.total} selected · limit 200
              </small>
            )}
          </div>
          {edit && pendingPage.total > 0 && (
            <div className="row wrap">
              <button className="btn" onClick={() => show('bankfile')}>
                <FileSpreadsheet />
                Import CSV
              </button>
              <button
                className="btn dark"
                disabled={!selected.length}
                onClick={() => show('settle')}
              >
                Record batch · {cash(sum(selected, net))}
              </button>
            </div>
          )}
        </div>
        {pendingPage.total > pendingPage.size && (
          <Pager current={pendingPage} busy={busy} setPage={setPay} />
        )}
        {pendingPage.total ? (
          pending.map((p) => (
            <label className="record" key={p.id}>
              {edit && (
                <input
                  aria-label={'Select ' + p.id}
                  type="checkbox"
                  checked={picked.some((row) => row.id === p.id)}
                  disabled={!picked.some((row) => row.id === p.id) && selected.length >= 200}
                  onChange={(e) =>
                    setPicked(
                      e.target.checked ? [...picked, p] : picked.filter((k) => k.id !== p.id)
                    )
                  }
                />
              )}
              <span className="grow">
                <b>{p.title}</b>
                <small>
                  {p.kind} · {p.id}
                </small>
              </span>
              <small>Fee {cash(p.fee)}</small>
              <b>{cash(net(p))}</b>
            </label>
          ))
        ) : (
          <div className="row clear-pending">
            <CheckCircle2 />
            No pending payments or refunds
          </div>
        )}
      </section>
      <section className="card deposits" aria-busy={busy}>
        <div className="between section-title wrap">
          <h3>Bank deposits</h3>
          <label className="search">
            <Search />
            <input
              aria-label="Search bank references"
              placeholder="Search bank references"
              type="search"
              value={search}
              maxLength={120}
              onChange={(e) => {
                setSearch(e.target.value)
                setBank(0)
              }}
            />
          </label>
        </div>
        <div className="between deposit-tools wrap">
          <div className="row wrap" aria-label="Deposit status" role="group">
            {labels.map((label) => (
              <button
                key={label}
                aria-pressed={filter === label}
                onClick={() => {
                  setFilter(label)
                  setBank(0)
                }}
              >
                {label === 'Mismatch' ? 'Needs review' : label}
              </button>
            ))}
          </div>
          <small role="status">
            {depositPage.total} of {summary.deposits} deposits
          </small>
        </div>
        {depositPage.total > depositPage.size && (
          <Pager current={depositPage} busy={busy} setPage={setBank} />
        )}
        {busy ? (
          <p role="status">Loading deposits…</p>
        ) : filtered.length ? (
          <div>
            <div className="deposit-row deposit-head" aria-hidden="true">
              <span>Reference</span>
              <span>Expected</span>
              <span>Deposited</span>
              <span>Difference</span>
              <span>Status</span>
            </div>
            {filtered.map((b) => (
              <div className="deposit-row" key={b.reference}>
                <div>
                  <button className="text" onClick={() => show('batch', b)}>
                    {b.reference}
                  </button>
                  <small>{day(b.created)}</small>
                </div>
                <span>
                  <small>Expected</small>
                  {cash(b.expected)}
                </span>
                <span>
                  <small>Deposited</small>
                  <b>{cash(b.received)}</b>
                </span>
                <span className={b.received !== b.expected ? 'variance' : ''}>
                  <small>Difference</small>
                  {cash(b.received - b.expected)}
                </span>
                <Pill value={state(b)} />
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title={summary.deposits ? 'No matching deposits' : 'No deposits yet'}
            copy={
              summary.deposits
                ? 'Try another reference or status.'
                : 'Recorded bank deposits will appear here.'
            }
          />
        )}
      </section>
    </>
  )
}
