import type { ServerResponse } from 'node:http'
import type { Database, Query, Row } from './db.ts'
import { once } from 'node:events'
import { role, ensure } from './security.ts'
import { records } from './dashboard.ts'
import { ledger } from './queries.ts'
import { report } from './reconciliation.ts'

export function cell(value: unknown) {
  const text = String(value ?? '').replaceAll('"', '""')
  return (
    '"' + (typeof value === 'string' && /^\s*[=+@\-\t\r\n]/.test(value) ? "'" : '') + text + '"'
  )
}

export async function streamCsv(
  res: ServerResponse,
  db: Database,
  person: string,
  org: string,
  params: URLSearchParams
) {
  const view = params.get('view') || ''
  ensure(['Payments', 'Activity', 'Ledger', 'Checks', 'Pending'].includes(view), 'Unknown CSV view')
  params.set('export', '1')
  let columns: string[] = []
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  await db.read(async (raw) => {
    const q: Query = (sql, ...args) => raw(sql, ...args)
    q.csv = async (sql, ...args) => {
      if (raw.forUpdate) await raw('DECLARE rf_csv NO SCROLL CURSOR FOR ' + sql, ...args)
      for (let offset = 0; !res.destroyed; offset += 500) {
        const rows = raw.forUpdate
          ? await raw('FETCH FORWARD 500 FROM rf_csv')
          : await raw(sql + ' LIMIT 500 OFFSET ?', ...args, offset)
        if (!rows.length) break
        const lines: string[] = []
        for (const data of rows) {
          const row: Row =
            view === 'Checks'
              ? {
                  run: params.get('run'),
                  category: data.category,
                  subject: data.subject,
                  result: data.result,
                  expected_paise: data.expected,
                  actual_paise: data.actual,
                  score: data.confidence,
                  detail: data.detail,
                  review: data.note,
                  reviewer: data.reviewer,
                }
              : data
          if (!columns.length) {
            res.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="settlewright-' + view + '.csv"',
            })
            columns = Object.keys(row)
            lines.push(view === 'Pending' ? columns.join(',') : columns.map(cell).join(','))
          }
          lines.push(
            view === 'Pending' ? ',,' + row.payment_ids : columns.map((k) => cell(row[k])).join(',')
          )
        }
        if (!res.write(lines.join('\r\n') + '\r\n'))
          await once(res, 'drain', {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
          })
        if (rows.length < 500) break
      }
      return []
    }
    if (view === 'Ledger') await ledger(q, org, person, params)
    else if (view === 'Checks') await report(q, person, org, params)
    else if (view === 'Pending') {
      await role(q, org, person, 'analyst')
      await q.csv(
        "SELECT '' AS reference,'' AS amount,id AS payment_ids FROM payments WHERE org=? AND reference IS NULL ORDER BY created DESC,id DESC",
        org
      )
    } else await records(q, person, org, params)
  })
  if (!res.headersSent) res.writeHead(204)
  res.end()
}
