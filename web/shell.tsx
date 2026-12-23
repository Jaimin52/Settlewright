import React from 'react'
import {
  ArrowUpRight,
  Building2,
  BookOpen,
  ChevronDown,
  FlaskConical,
  House,
  Landmark,
  Link2,
  LogOut,
  Menu,
  MessagesSquare,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Users,
  Wallet,
  Activity,
  ShieldCheck,
  ListChecks,
  ChartColumn,
  Bell,
  CalendarDays,
  X,
  UserRound,
} from 'lucide-react'
import { type Row, type Open, day, Brand } from './shared.tsx'

const nav = [
  ['Home', House],
  ['Invoices', ReceiptText],
  ['Payments', Wallet],
  ['Support', MessagesSquare],
] as const
const more = [
  ['Reconcile', ListChecks],
  ['Settlements', Landmark],
  ['Ledger', BookOpen],
  ['Reports', ChartColumn],
  ['Team', Users],
  ['Activity', Activity],
] as const
const descriptions: Record<string, string> = {
  Invoices: 'Find invoices by name, reference or payment status.',
  Payments: 'Review captures and refunds, or export a filtered statement.',
  Support: 'Follow up on payment questions and refund requests.',
  Reconcile: 'Compare payment evidence and investigate differences.',
  Settlements: 'Track pending payments and verify bank deposits.',
  Ledger: 'Trace the debit and credit behind each posting.',
  Reports: 'Compare collections, fees and bank deposits over time.',
  Team: 'Manage workspace access and invitations.',
  Activity: 'Review changes and decisions across the workspace.',
}

export const navigation = (work: boolean) => (work ? [...nav, ...more] : nav)
type Props = {
  home: Row
  workspace: string
  page: string
  menu: boolean
  busy: boolean
  unread: number
  setMenu: (value: boolean) => void
  show: Open
  action: Open
  navigate: (name: string) => void
  refresh: () => void
  switchWorkspace: (id: string) => void
  children: React.ReactNode
}
export function Shell({
  home,
  workspace,
  page,
  menu,
  busy,
  unread,
  setMenu,
  show,
  action,
  navigate,
  refresh,
  switchWorkspace,
  children,
}: Props) {
  const org = home.teams.find((team: Row) => team.id === workspace)
  const work = !!org,
    personal = !work,
    title = org?.name,
    openCases = home.requests
  const owner = org?.role === 'owner',
    edit = work && org.role !== 'viewer'
  const pages = navigation(work)
  const button = (key: string, label: string, icon: React.ReactNode = <Plus />, r: Row = {}) => (
    <button className="btn dark" onClick={() => show(key, r)}>
      {icon}
      {label}
    </button>
  )
  const customerAction = home.demo ? null : button('claim', 'Use a link', <Link2 />)
  const createAction = personal ? customerAction : edit ? button('invoice', 'New invoice') : null
  const workspaces = home.teams || []
  const displayName = home.me?.name || ''
  const accountTools = (
    <>
      <div className="identity">
        <b>{displayName}</b>
        <small>{home.demo ? 'Demo account' : home.me?.email}</small>
      </div>
      {!home.demo && (
        <>
          <button onClick={() => show('security')}>
            <ShieldCheck />
            Account security
          </button>
          <button onClick={() => show('organization')}>
            <Plus />
            New workspace
          </button>
          <button onClick={() => show('claim')}>
            <Link2 />
            Use a link
          </button>
        </>
      )}
      <button onClick={() => action('logout')}>
        <LogOut />
        Sign out
      </button>
    </>
  )
  const selector = (
    <label className="workspace">
      {work ? <Building2 /> : <UserRound />}
      <select
        aria-label="Switch workspace"
        value={workspace}
        onChange={(e) => {
          switchWorkspace(e.target.value)
        }}
      >
        <option value="">Personal</option>
        {workspaces.map((o: Row) => (
          <option value={o.id} key={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <ChevronDown />
    </label>
  )
  const lab = edit && home.lab && (
    <a className="lab" href={'/lab/' + workspace + '/'}>
      <FlaskConical />
      Reliability lab
      <ArrowUpRight />
    </a>
  )

  return (
    <div className={'app ' + (menu ? 'expanded' : '')}>
      {menu && (
        <button
          className="backdrop"
          tabIndex={-1}
          aria-label="Dismiss"
          onClick={() => setMenu(false)}
        />
      )}
      <header className="mast" inert={menu}>
        <button
          className="hamburger"
          aria-label="Menu"
          aria-expanded={menu}
          aria-controls="navigation"
          onClick={() => setMenu(true)}
        >
          <Menu />
        </button>
        <div className="context row grow">
          <span>{work ? title + ' · ' + org.role : 'Personal account'}</span>
          <span aria-hidden="true">/</span>
          <b>{page}</b>
        </div>
        <div className="row tools">
          {home.demo && (
            <button className="leave" aria-label="Exit demo" onClick={() => action('logout')}>
              <span>{work ? 'Read-only demo' : 'Demo mode'}</span> <LogOut />
            </button>
          )}
          <button
            className="quick-open row"
            aria-label="Quick search"
            aria-keyshortcuts="Control+k Meta+k"
            onClick={() => show('quick')}
          >
            <Search />
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          <button aria-label="Refresh" title="Refresh" disabled={busy} onClick={refresh}>
            <RefreshCw />
          </button>
          <button
            aria-label="Notifications"
            title="Notifications"
            className="bell"
            onClick={() => show('alerts')}
          >
            <Bell />
            {!!unread && <span>{unread}</span>}
          </button>
          <button popoverTarget="account" aria-label="Account menu" className="avatar">
            {displayName.slice(0, 1)}
          </button>
          <div
            id="account"
            popover="auto"
            className="bottom"
            onClick={(e) => {
              if ((e.target as Element).closest('button')) e.currentTarget.hidePopover()
            }}
          >
            {accountTools}
          </div>
        </div>
      </header>
      <aside
        id="navigation"
        role={menu ? 'dialog' : undefined}
        aria-label="Navigation"
        aria-modal={menu || undefined}
      >
        <div className="between mobile-nav">
          <button aria-label="Settlewright" onClick={() => navigate('Home')}>
            <Brand />
          </button>
          <button aria-label="Close navigation" onClick={() => setMenu(false)}>
            <X />
          </button>
        </div>
        {selector}
        <nav aria-label="Workspace pages">
          {pages.map(([k, Icon]) => (
            <React.Fragment key={k}>
              {k === 'Home' && <small>Workspace</small>}
              {k === 'Reconcile' && <small>Finance</small>}
              {k === 'Team' && <small>Administration</small>}
              <button
                aria-current={page === k ? 'page' : undefined}
                className={page === k ? 'active' : ''}
                onClick={() => navigate(k)}
              >
                <Icon />
                {k}
                {k === 'Support' && openCases > 0 && <span className="count">{openCases}</span>}
              </button>
            </React.Fragment>
          ))}
          {lab}
        </nav>
        <div className="nav-foot">
          {menu ? (
            <div className="bottom" onClick={() => setMenu(false)}>
              {accountTools}
            </div>
          ) : (
            <>
              {!home.demo && (
                <button onClick={() => show('security')}>
                  <ShieldCheck />
                  Account security
                </button>
              )}
              <div className="user-id row">
                <b className="avatar">{displayName.slice(0, 1)}</b>
                <div className="grow">
                  <b>{displayName}</b>
                  <small>{home.demo ? 'Demo account' : home.me.email}</small>
                </div>
                <button aria-label="Sign out" title="Sign out" onClick={() => action('logout')}>
                  <LogOut />
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
      <main className="portal" inert={menu}>
        <div className="base">
          <div className="between headline wrap">
            <div>
              <h1>
                {page === 'Home'
                  ? work
                    ? 'Workspace overview'
                    : 'Welcome, ' + displayName.split(' ')[0]
                  : page}
              </h1>
              {page !== 'Home' && <p>{descriptions[page]}</p>}
            </div>
            {page === 'Home' ? (
              <div className="row">
                <small className="today row">
                  <CalendarDays />
                  {day(Date.now())}
                </small>
                {createAction}
              </div>
            ) : page === 'Team' && owner ? (
              button('invite', 'Invite teammate')
            ) : page === 'Invoices' ? (
              createAction
            ) : null}
          </div>
          {children}
          <div className="foot between wrap">
            <small>
              <ShieldCheck /> Payment sandbox · No real charges or refunds
            </small>
            <small className="db">{home.backend}</small>
          </div>
        </div>
      </main>
    </div>
  )
}
