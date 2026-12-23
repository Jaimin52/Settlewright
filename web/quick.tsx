import React, { useState, useEffect } from 'react'
import { ArrowUpRight, Search, ReceiptText, type LucideIcon } from 'lucide-react'
import { api, cash, day, type Row, type Open } from './shared.tsx'

type Props = {
  org: string
  show: Open
  navigate: (key: string) => void
  pages: readonly (readonly [string, LucideIcon])[]
}
export function QuickFind({ org, show, navigate, pages }: Props) {
  const [term, filter] = useState(''),
    [index, highlight] = useState(0)
  const query = term.trim().toLowerCase()
  const [matches, setMatches] = useState<{ query: string; rows: Row[]; error?: string }>()
  useEffect(() => {
    let current = true
    const id = setTimeout(() => {
      api('records?' + new URLSearchParams({ view: 'Invoices', org, search: query }))
        .then((r) => {
          if (current) setMatches({ query, rows: r.rows })
        })
        .catch((e) => {
          if (current) setMatches({ query, rows: [], error: e.message })
        })
    }, 120)
    return () => {
      current = false
      clearTimeout(id)
    }
  }, [query, org])
  const invoices = matches?.query === query ? matches.rows : []
  const results = [
    ...pages
      .filter(([name]) => name.toLowerCase().includes(query))
      .map(([name, Icon]) => ({
        title: name,
        detail: '',
        Icon,
        go: () => navigate(name),
      })),
    ...invoices.slice(0, 8).map((r) => ({
      title: r.title,
      detail: cash(r.amount) + ' · ' + day(r.created),
      Icon: ReceiptText,
      go: () => show('detail', r),
    })),
  ]
  return (
    <div className="quick">
      <label className="search">
        <Search />
        <input
          type="search"
          data-initial-focus
          aria-label="Search pages and invoices"
          placeholder="Search pages, invoices or names"
          maxLength={120}
          value={term}
          onChange={(e) => {
            filter(e.target.value)
            highlight(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              results[index]?.go()
              return
            }
            if (!results.length || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
            e.preventDefault()
            const next =
              (index + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
            highlight(next)
            e.currentTarget
              .closest('.quick')
              ?.querySelectorAll('button')
              [next]?.scrollIntoView({ block: 'nearest' })
          }}
        />
      </label>
      <div className="quick-results">
        {results.map(({ title, detail, Icon, go }, i) => (
          <button
            key={i}
            className={'row ' + (i === index ? 'current' : '')}
            onClick={go}
            onFocus={() => highlight(i)}
          >
            <Icon />
            <span className="grow">
              {title}
              {detail && <small>{detail}</small>}
            </span>
            <ArrowUpRight />
          </button>
        ))}
        {!results.length && (
          <p role="status">
            {matches?.query !== query
              ? 'Searching…'
              : matches.error || 'No pages or invoices match your search.'}
          </p>
        )}
      </div>
    </div>
  )
}
