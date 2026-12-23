import { downloadCsv } from './actions.ts'
import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  Download,
  FileSpreadsheet,
  ListChecks,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { api, cash, day, Empty, Modal, Pill, type Row } from './shared.tsx'
type Props = {
  org: string
  edit: boolean
  revision: Row
  invoices: Row[]
}
const money = (n: number | null) => (n == null ? '—' : cash(n))
const percent = (n: number, total: number) => (total ? ((100 * n) / total).toFixed(1) + '%' : '—')
function template(invoices: Row[]) {
  const bill = invoices.find((r) => r.posted) || invoices[0]
  const amount = bill?.amount || 100000,
    fee = Math.round(amount * 0.02)
  const csv =
    'source,id,invoice,reference,kind,amount,fee\r\nGateway,CAP-001,' +
    (bill?.id || 'INV-EXAMPLE') +
    ',DEP-001,capture,' +
    (amount / 100).toFixed(2) +
    ',' +
    (fee / 100).toFixed(2) +
    '\r\nBank,BANK-001,,DEP-001,deposit,' +
    ((amount - fee) / 100).toFixed(2) +
    ',0'
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  link.download = 'reconciliation-example.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function Reconciliation({ org, edit, revision, invoices }: Props) {
  const [state, setState] = useState<Row>({ runs: [], rows: [], providers: [] }),
    [run, setRun] = useState('')
  const [filter, setFilter] = useState('All'),
    [search, setSearch] = useState(''),
    [page, setPage] = useState(0)
  const [source, setSource] = useState('Portal'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [tick, setTick] = useState(0),
    [detail, inspect] = useState<Row>()
  const path =
    'reconciliation?' + new URLSearchParams({ org, run, filter, search, page: String(page) })
  const selected = state.runs.find((r: Row) => r.id === (run || state.runs[0]?.id))
  const processing = state.runs.some((r: Row) => ['Running', 'Queued'].includes(r.stage))
  const summary = selected?.summary
  useEffect(() => {
    let active = true
    const t = setTimeout(
      () =>
        api(path)
          .then((next) => {
            if (active) {
              setState({ ...next, path })
              setError('')
            }
          })
          .catch((e) => {
            if (active) setError(e.message)
          }),
      search ? 220 : 0
    )
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [path, tick, revision])
  useEffect(() => {
    if (!processing) return
    const timer = setInterval(() => setTick((n) => n + 1), 1400)
    return () => clearInterval(timer)
  }, [processing])
  function choose(id: string) {
    setRun(id)
    setSearch('')
    setFilter('All')
    setPage(0)
  }
  async function action(fn: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const current = state.path === path
  return (
    <>
      <section className="card reconcile-intro">
        <div className="row">
          <span className="tile">
            <ListChecks />
          </span>
          <h3>Compare invoices, payments and deposits</h3>
        </div>
        <p>
          Each run checks the full workspace against a snapshot. Missing rows in a partial export
          will appear as exceptions. Your ledger stays unchanged.
        </p>
        {edit && (
          <form
            className="compare-form"
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              action(async () => {
                const file = form.get('file') as File | null
                if (file && file.size > 2000000) throw Error('Maximum file size is 2 MB')
                const result = await api('reconcile', {
                  org,
                  source,
                  csv: file ? await file.text() : '',
                })
                choose(result.id)
                setTick((n) => n + 1)
              })
            }}
          >
            <label>
              Evidence source
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="Portal">Workspace records</option>
                <option value="CSV">Statement CSV</option>
                {state.providers.map((p: string) => (
                  <option key={p} value={p}>
                    {p} · test
                  </option>
                ))}
              </select>
            </label>
            {source !== 'Portal' && (
              <label>
                {source === 'CSV' ? 'Gateway and bank rows' : 'Bank rows (optional)'}
                <input
                  key={source}
                  type="file"
                  name="file"
                  accept=".csv,text/csv"
                  required={source === 'CSV'}
                />
              </label>
            )}
            <button className="btn dark" disabled={busy || processing || !current}>
              {processing ? 'Processing…' : 'Run reconciliation'}
              <ArrowRight />
            </button>
          </form>
        )}
        {edit && (
          <div className="between wrap import-help">
            <button className="text" onClick={() => template(invoices)}>
              <FileSpreadsheet />
              Download sample CSV
            </button>
            <small>
              INR · 10,000 rows · 2 MB · {state.providers.length || 'No'} test gateways connected
            </small>
          </div>
        )}
      </section>
      {error && !detail && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state.runs.length > 0 ? (
        <div className="between wrap">
          <select
            aria-label="Run history"
            value={run || state.runs[0].id}
            onChange={(e) => choose(e.target.value)}
          >
            {state.runs.map((r: Row) => (
              <option value={r.id} key={r.id}>
                {r.source} · {day(r.created)} · {r.id.slice(-6)} · {r.stage}
              </option>
            ))}
          </select>
          {selected?.stage === 'Complete' && (
            <button
              className="btn"
              disabled={busy || !current || !state.total}
              onClick={() =>
                action(async () => {
                  downloadCsv(
                    new URLSearchParams({ view: 'Checks', org, run: selected.id, filter, search })
                  )
                })
              }
            >
              <Download />
              Export checks
            </button>
          )}
        </div>
      ) : (
        current && (
          <Empty
            title="No runs yet"
            copy={
              edit
                ? 'Start with workspace records or upload a statement.'
                : 'An analyst can start a reconciliation.'
            }
          />
        )
      )}
      {selected?.stage === 'Failed' && (
        <div className="error" role="alert">
          {selected.issue}
        </div>
      )}
      {selected && ['Running', 'Queued'].includes(selected.stage) && (
        <div className="hint" role="status">
          Processing in the background. You can leave this page.
        </div>
      )}
      {current && selected?.stage === 'Complete' && (
        <>
          <section className="card check-summary">
            <div>
              <small>Matched checks</small>
              <h2>{percent(summary.matched, summary.total)}</h2>
              <div className="match-track">
                <i style={{ width: percent(summary.matched, summary.total) || '0%' }} />
              </div>
              <small>
                {summary.matched} of {summary.total} matched · {state.open} open ·{' '}
                {summary.duplicates} repeated IDs
              </small>
            </div>
            <div>
              <small>Captured</small>
              <h3>{cash(summary.captures)}</h3>
              <small>
                {summary.operations} {summary.operations === 1 ? 'operation' : 'operations'}
              </small>
            </div>
            <div>
              <small>Refunds</small>
              <h3>{cash(summary.refunds)}</h3>
              <small>Fees {money(summary.fees)}</small>
            </div>
            <div>
              <small>Gateway net</small>
              <h3>{money(summary.net)}</h3>
              <small>After fees and refunds</small>
            </div>
          </section>
        </>
      )}
      {selected?.stage === 'Complete' && (
        <>
          <div className="between wrap">
            <label className="search">
              <Search />
              <input
                aria-label="Find checks"
                placeholder="Reference, ID or issue"
                value={search}
                maxLength={100}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(0)
                }}
              />
            </label>
            <select
              aria-label="Check status"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                setPage(0)
              }}
            >
              {['All', 'Open', 'Matched', 'Reviewed'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </div>
          {current && (
            <section className="card">
              <div className="between section-title">
                <b role="status">{state.total} checks</b>
                <div className="row">
                  <button
                    className="text"
                    disabled={!state.page}
                    onClick={() => setPage(state.page - 1)}
                  >
                    Previous
                  </button>
                  <button
                    className="text"
                    disabled={(state.page + 1) * 25 >= state.total}
                    onClick={() => setPage(state.page + 1)}
                  >
                    Next
                  </button>
                </div>
              </div>
              {state.rows.map((r: Row) => (
                <button
                  className="record check-row"
                  key={r.idx}
                  onClick={() => inspect({ ...r, run: selected.id })}
                >
                  <span className="grow">
                    <b>{r.result}</b>
                    <small>
                      {r.category} · {r.subject}
                    </small>
                  </span>
                  <span>
                    <small>Expected</small>
                    {money(r.expected)}
                  </span>
                  <span>
                    <small>Observed</small>
                    {money(r.actual)}
                  </span>
                  <Pill value={r.note ? 'Reviewed' : r.result === 'Matched' ? 'Matched' : 'Open'} />
                  <ArrowRight />
                </button>
              ))}
              {!state.rows.length && (
                <Empty
                  title="No checks found"
                  copy="Try another filter or select a different run."
                />
              )}
            </section>
          )}
        </>
      )}
      {detail && (
        <Modal
          title={detail.result}
          close={() => {
            inspect(undefined)
            setError('')
          }}
        >
          <div className="modal-inner">
            <b>
              {detail.category} · {detail.subject}
            </b>
            <p>{detail.detail}</p>
            <dl>
              <dt>Expected</dt>
              <dd>{money(detail.expected)}</dd>
              <dt>Observed</dt>
              <dd>{money(detail.actual)}</dd>
              <dt>Difference</dt>
              <dd>
                {detail.expected == null || detail.actual == null
                  ? '—'
                  : cash(detail.actual - detail.expected)}
              </dd>
            </dl>
            <div className="hint">
              <ShieldCheck /> Evidence score {detail.confidence}/100
              <p>
                100 means the reference and amount agree, 65 suggests a unique amount, 60 indicates
                a reference with conflicting evidence and 0 means no reliable match. These scores
                follow fixed rules.
              </p>
            </div>
            {detail.note && <p>Review · {detail.note}</p>}
            {edit && detail.result !== 'Matched' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const note = new FormData(e.currentTarget).get('note')
                  action(async () => {
                    await api('check-review', {
                      org,
                      run: detail.run,
                      idx: detail.idx,
                      version: detail.version,
                      note,
                      reopen: !!detail.note,
                    })
                    inspect(undefined)
                    setTick((v) => v + 1)
                  })
                }}
              >
                <label>
                  Investigation note
                  <textarea required minLength={4} maxLength={500} name="note" />
                </label>
                <button className="btn dark" disabled={busy}>
                  {detail.note ? 'Reopen exception' : 'Mark reviewed'}
                </button>
              </form>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
