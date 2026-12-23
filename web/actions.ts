export function downloadCsv(params: URLSearchParams) {
  const link = document.createElement('a')
  link.href = '/api/export?' + params
  link.download = 'settlewright-' + params.get('view') + '.csv'
  document.body.append(link)
  link.click()
  link.remove()
}
import type { Row } from './shared.tsx'
export const joinKey = () => new URLSearchParams(location.hash.slice(1)).get('join') || ''

export function download(rows: Row[], name: string, template = false) {
  const header = Object.keys(rows[0])
  const csv = template
    ? [header.join(','), ...rows.map((p) => ',,' + p.payment_ids)].join('\r\n')
    : [header, ...rows.map((r) => header.map((h) => r[h]))]
        .map((line) =>
          line
            .map(
              (v) =>
                '"' +
                (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? "'" : '') +
                String(v ?? '').replaceAll('"', '""') +
                '"'
            )
            .join(',')
        )
        .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = 'settlewright-' + name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
