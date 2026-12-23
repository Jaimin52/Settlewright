import React, { useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowDownLeft,
  BadgeCheck,
  Layers3,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Landmark,
  Play,
  ReceiptText,
  Scale,
  TriangleAlert,
  Wallet,
} from 'lucide-react'
import { Brand, cash, type Open } from './shared.tsx'
import { studioInvoices } from '../backend/sample.ts'
import './welcome.css'

type Props = {
  show: Open
  demo: (reference?: string) => void
  demoEnabled: boolean
  mode: string
  busy: boolean
}
const samples = studioInvoices
  .filter((entry) => entry.reference)
  .sort((a, b) => (b.short || 0) - (a.short || 0))

function PaymentGraphic({ sample }: { sample: typeof samples[number] }) {
  const difference = sample.expected - sample.received
  return (
    <div className="payment-graphic" aria-hidden="true">
      <div className="slip-back"></div>
      <div className="slip">
        <svg className="security-pattern" viewBox="0 0 500 320" preserveAspectRatio="none">
          <defs>
            <linearGradient id="filament" x1="0" y1="0" x2="1" y2=".5">
              <stop stopColor="#accbff" stopOpacity=".1" />
              <stop offset=".46" stopColor="#7d9dff" />
              <stop offset=".79" stopColor="#f4faff" />
              <stop offset="1" stopColor="#657bff" />
            </linearGradient>
          </defs>
          <g fill="none" stroke="url(#filament)" strokeWidth=".9">
            {Array.from({ length: 61 }, (_, i) => (
              <path
                key={i}
                d={
                  'M ' +
                  (-160 + i * 5) +
                  ' 348 C ' +
                  (100 + i * 5) +
                  ' ' +
                  (260 + i * 2) +
                  ' ' +
                  (410 - i * 2) +
                  ' ' +
                  (385 - i * 6) +
                  ' ' +
                  (324 + i * 4) +
                  ' ' +
                  (176 - i * 4) +
                  ' S ' +
                  (580 - i * 2) +
                  ' ' +
                  (36 + i * 4) +
                  ' 570 ' +
                  (-64 + i * 3)
                }
              />
            ))}
          </g>
        </svg>
        <div className="between">
          <Brand />
          <span className="slip-state">
            <BadgeCheck /> Paid
          </span>
        </div>
        <div className="slip-sum">Payment received</div>
        <strong className="gross">{cash(sample.amount)}</strong>
        <span className="slip-caption">{sample.title}</span>
        <span className="slip-id">NORTHLINE STUDIO</span>
      </div>
      <div className="payout">
        <div className="row">
          <i>
            <ArrowDownLeft />
          </i>
          <div>
            <b>Bank deposit</b>
            <small>{sample.reference}</small>
          </div>
          <span className={difference ? 'flag' : 'flag ok'}>
            {difference ? 'Review' : 'Matched'}
          </span>
        </div>
        <div className="between">
          <span>Expected</span>
          <span>{cash(sample.expected)}</span>
        </div>
        <div className="between">
          <span>Received</span>
          <b>{cash(sample.received)}</b>
        </div>
        <div className="between">
          <span>Difference</span>
          <b>{cash(-difference)}</b>
        </div>
      </div>
      <span className="sample-tag">Demo data</span>
    </div>
  )
}
function Walkthrough({
  demo,
  demoEnabled,
  busy,
  index,
  pick,
}: Pick<Props, 'demo' | 'demoEnabled' | 'busy'> & {
  index: number
  pick: (index: number) => void
}) {
  const [details, expand] = useState(false)
  const sample = samples[index]
  const amount = sample.expected - sample.received
  const stages = [
    { Icon: ReceiptText, title: 'Invoice paid', value: cash(sample.amount), text: sample.title },
    {
      Icon: Wallet,
      title: 'Expected payout',
      value: cash(sample.expected),
      text: cash(sample.fee) + ' gateway fee',
    },
    { Icon: Landmark, title: 'Bank deposit', value: cash(sample.received), text: sample.reference },
    {
      Icon: amount ? TriangleAlert : Check,
      title: 'Result',
      value: amount ? cash(amount) + ' short' : 'Matched',
      text: amount ? 'Needs review' : 'Amounts agree',
    },
  ]
  return (
    <section className="trail" id="walkthrough" aria-label="Reconciliation example">
      <div className="stage-width">
        <div className="trail-head between">
          <div className="row">
            <span className="folio">Payment trail</span>
            <span className="hair" />
            <small>Northline Studio · Sample data</small>
          </div>
          <div className="row turn">
            <span aria-live="polite">
              0{index + 1} / 0{samples.length}
            </span>
            <button
              aria-label="Previous payment"
              onClick={() => pick((index + samples.length - 1) % samples.length)}
            >
              <ArrowLeft />
            </button>
            <button aria-label="Next payment" onClick={() => pick((index + 1) % samples.length)}>
              <ArrowRight />
            </button>
          </div>
        </div>
        <div className="route" aria-live="polite" aria-atomic="true">
          {stages.map(({ Icon, title, value, text }, i) => (
            <div
              className={'stop ' + (i === 3 ? (amount ? 'shortfall' : 'settled') : '')}
              key={title}
            >
              <div className="waypoint">
                <Icon />
              </div>
              <div>
                <small>{title}</small>
                <strong>{value}</strong>
                <span>{text}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="trail-foot between wrap">
          <button
            className="row"
            aria-expanded={details}
            aria-controls="explanation"
            onClick={() => expand(!details)}
          >
            {details ? 'Hide calculation' : 'How it works'}
            <ChevronDown />
          </button>
          {demoEnabled && (
            <button disabled={busy} className="row" onClick={() => demo(sample.reference)}>
              Inspect deposit in demo <ArrowUpRight />
            </button>
          )}
        </div>
        <div className="math" id="explanation" hidden={!details}>
          <Scale />
          <p>
            Northline Studio charged {cash(sample.amount)}. After a 2% gateway fee of{' '}
            {cash(sample.fee)}, the expected payout was {cash(sample.expected)}. The bank recorded{' '}
            {cash(sample.received)}.{' '}
            {amount
              ? 'That leaves ' + cash(amount) + ' to investigate against the settlement advice.'
              : 'The deposit matches the payout.'}
          </p>
        </div>
      </div>
    </section>
  )
}

export function Welcome({ show, demo, demoEnabled, mode, busy }: Props) {
  const [index, pick] = useState(0)
  const team = mode === 'business'
  return (
    <main className="welcome">
      <section className="product-intro">
        <header className="stage-width between">
          <Brand />
          <nav aria-label="Product view">
            <button aria-pressed={!team} onClick={() => show('personal')}>
              For customers
            </button>
            <button aria-pressed={team} onClick={() => show('business')}>
              For teams
            </button>
            <a href="#walkthrough">
              How it works <ArrowDown />
            </a>
          </nav>
          <div className="row">
            <button className="signin" onClick={() => show('login')}>
              Sign in
            </button>
            <button className="btn dark" onClick={() => show('register')}>
              Get started <ArrowUpRight />
            </button>
          </div>
        </header>
        <div className="intro stage-width">
          <div className="pitch">
            <div className="folio">
              <Layers3 />
              {team ? 'Team workspace' : 'Payments & reconciliation'}
            </div>
            <h1>
              {team ? (
                <>
                  Reconcile
                  <br />
                  <em>every payout.</em>
                </>
              ) : (
                <>
                  Every payment,
                  <br />
                  <em>accounted for.</em>
                </>
              )}
            </h1>
            <p>
              {team
                ? 'Match invoices to bank deposits, investigate shortfalls and keep a record of every decision.'
                : 'See what you owe, track payments and find every receipt or refund in one account.'}
            </p>
            <div className="row wrap">
              <button className="btn dark" onClick={() => show('register')}>
                {team ? 'Create a workspace' : 'Create an account'}
                <ArrowRight />
              </button>
              {demoEnabled && (
                <button className="demo-trigger row" disabled={busy} onClick={() => demo()}>
                  <span>
                    <Play fill="currentColor" />
                  </span>
                  Try the demo
                </button>
              )}
            </div>
            <small>Simulated payments only. No card details required.</small>
          </div>
          <PaymentGraphic sample={samples[index]} />
        </div>
      </section>
      <Walkthrough index={index} pick={pick} demo={demo} demoEnabled={demoEnabled} busy={busy} />
    </main>
  )
}
