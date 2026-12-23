import React from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Row } from './shared.tsx'

export function Pager({
  current,
  busy,
  setPage,
}: {
  current: Row
  busy: boolean
  setPage: (next: number) => void
}) {
  return (
    <div className="between pager">
      <small role="status">
        {current.total
          ? current.page * current.size +
            1 +
            '–' +
            (current.page * current.size + current.rows.length) +
            ' of ' +
            current.total +
            ' entries'
          : '0 entries'}
      </small>
      <div className="row">
        <button
          className="btn"
          aria-label="Previous page"
          disabled={busy || !current.page}
          onClick={() => setPage(current.page - 1)}
        >
          <ChevronLeft />
        </button>
        <button
          className="btn"
          aria-label="Next page"
          disabled={busy || (current.page + 1) * current.size >= current.total}
          onClick={() => setPage(current.page + 1)}
        >
          <ChevronRight />
        </button>
      </div>
    </div>
  )
}
