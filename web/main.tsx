import './style.css'
import './workspace.css'
import './operations.css'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Shell, navigation } from './shell.tsx'
import { type Row, type Open, api, day, Brand, Empty, Pill } from './shared.tsx'
import { Welcome } from './welcome.tsx'
import { Records } from './records.tsx'
import { Dialogs } from './dialogs.tsx'
import { download, joinKey } from './actions.ts'
import { accountTitles } from './account.tsx'
import { Overview } from './overview.tsx'
import { Reports } from './analytics.tsx'
import { Reconciliation } from './reconcile.tsx'
import { Settlements } from './settlements.tsx'

function App() {
  const [home, setHome] = useState<Row>({}),
    [data, setData] = useState<Row>({})
  const [workspace, setWorkspace] = useState(''),
    [page, setPage] = useState('Home'),
    [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState(''),
    [item, setItem] = useState<Row>({}),
    [thread, setThread] = useState<Row>({})
  const [busy, setBusy] = useState(false),
    [err, setErr] = useState(''),
    [note, setNote] = useState('')
  const [audience, setAudience] = useState('personal'),
    [filter, setFilter] = useState('All')
  const [picked, setPicked] = useState<Row[]>([]),
    [loaded, setLoaded] = useState(false)
  const locked = useRef(false),
    seq = useRef(0)
  const alerts: Row[] = home.alerts || []
  const unread = alerts.filter((a) => a.created > home.seen).length
  const org = home.teams?.find((o: Row) => o.id === workspace)
  const work = !!org,
    owner = org?.role === 'owner',
    edit = work && org.role !== 'viewer'
  const personal = !work
  const pages = navigation(work)
  const scope = work ? { org: workspace } : {}
  const title = work ? org.name : 'Personal'
  const invoices: Row[] = data.invoices || [],
    payments: Row[] = data.payments || [],
    batches: Row[] = data.batches || []
  const selected = picked
  const openCases = home.requests || 0
  const alert = (s: string) => {
    setNote(s)
    setTimeout(() => setNote((n) => (n === s ? '' : n)), 3600)
  }
  const close = () => {
    setErr('')
    setDialog('')
    setItem({})
    setThread({})
  }
  const navigate = (name: string, statusFilter = 'All') => {
    run(() => load(workspace, name, undefined, undefined, statusFilter))
  }
  async function load(
    target = workspace,
    tab?: string,
    reference?: string,
    activity?: Row,
    statusFilter = 'All'
  ) {
    const current = ++seq.current
    const view = tab || page
    const selection = activity || (!tab && home.dashboard?.activity)
    const params = new URLSearchParams({ org: target, view })
    if (view === 'Home' && selection) {
      params.set('page', String(selection.page))
      params.set('tab', selection.view)
    }
    const { team: d = {}, ...h } = await api('home?' + params)
    const id = h.workspace || ''
    if (seq.current !== current) return
    setHome(h)
    setData(d)
    setWorkspace(id)
    setLoaded(true)
    if (tab || target !== id || h.me?.id !== home.me?.id) {
      window.scrollTo(0, 0)
      setPage(h.view || 'Home')
      setMenu(false)
      setFilter(statusFilter)
      setPicked([])
      setNote('')
      close()
    }
    if (reference && id && h.demo) {
      const deposit = d.depositPage.rows.find((batch: Row) => batch.reference === reference)
      if (deposit) show('batch', deposit)
    }
  }
  async function run(fn: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setErr('')
    try {
      await fn()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    run(async () => {
      const hash = new URLSearchParams(location.hash.slice(1))
      if (hash.has('second') || hash.has('google'))
        history.replaceState(null, '', location.pathname)
      await load('')
      if (hash.has('second')) show('second', { ticket: hash.get('second') })
      else if (hash.has('google'))
        alert(
          hash.get('google') === 'linked'
            ? 'Google connected'
            : 'Google sign-in failed. Link the matching email in Account security first.'
        )
      else if (joinKey()) setDialog('claim')
    })
  }, [])
  useEffect(() => {
    const handler = () => {
      if (joinKey()) setDialog('claim')
    }
    window.addEventListener('hashchange', handler)
    return () => window.removeEventListener('hashchange', handler)
  }, [])
  useEffect(() => {
    if (!home.me || dialog) return
    const tick = setInterval(() => {
      if (!locked.current && !document.hidden) load().catch(() => {})
    }, 20000)
    return () => clearInterval(tick)
  }, [home.me?.id, workspace, dialog, page, home.dashboard?.activity])
  useEffect(() => {
    if (dialog !== 'detail' && dialog !== 'batch') return
    let current = true
    const params = new URLSearchParams({ org: workspace })
    if (dialog === 'batch') params.set('reference', item.reference)
    else params.set('invoice', item.id)
    api('details?' + params)
      .then((r) => {
        if (current) setItem(r)
      })
      .catch((e) => {
        if (current) setErr(e.message)
      })
    return () => {
      current = false
    }
  }, [dialog, workspace, item.id, item.reference])
  useEffect(() => {
    if (!menu) return
    const desktop = matchMedia('(min-width:941px)')
    const closeDrawer = () => setMenu(false)
    const toggle = document.querySelector<HTMLButtonElement>('.hamburger')
    document.querySelector<HTMLButtonElement>('.mobile-nav button')?.focus()
    desktop.addEventListener('change', closeDrawer)
    return () => {
      desktop.removeEventListener('change', closeDrawer)
      if (!document.querySelector('dialog[open]')) toggle?.focus()
    }
  }, [menu])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.key === 'Escape' && menu && !dialog) setMenu(false)
      if (
        !home.enrollRequired &&
        !dialog &&
        home.me &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        setMenu(false)
        show('quick')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [dialog, home.me?.id, menu])
  const show: Open = (name, r = {}) => {
    setNote('')
    if (['personal', 'business'].includes(name)) {
      setAudience(name)
      return
    }
    setErr('')
    if (name === 'organization' && home.needsOwnerSetup) name = 'factor-start'
    setItem(name === 'refund' ? { ...r, key: crypto.randomUUID() } : r)
    setDialog(name)
    if (name === 'security') {
      setMenu(false)
      run(async () => setItem(await api('security')))
    }
    if (name === 'thread') {
      setThread({})
      run(async () => {
        const next = await api('thread?id=' + r.id + (work ? '&org=' + workspace : ''))
        setItem(next.request)
        setThread(next)
      })
    }
  }
  async function sign(action: string, b: Row = {}) {
    const result = await api(action, b)
    if (action === 'demo' && (b.reference || audience === 'business')) {
      const profile = await api('home?view=Home')
      await load(profile.teams[0].id, b.reference ? 'Settlements' : 'Home', b.reference)
      return
    }
    if (result.second) {
      show('second', { ticket: result.second })
      return
    }
    if (result.challenge) {
      const next = result.challenge === 'signup' ? 'verify' : result.challenge
      show(next, {
        email: b.email.trim().toLowerCase(),
        purpose: result.challenge,
        sent: Date.now(),
        delivery: result.delivery,
      })
      if (action === 'resend' && !result.delivery)
        alert('Check your email for the latest instructions.')
      return
    }
    if (action === 'reset') {
      await load('', 'Home')
      show('login', { email: b.email, changed: true })
      return
    }
    await load('', 'Home')
    if (joinKey() && action !== 'demo') show('claim')
    else if ((action === 'register' || action === 'verify') && audience === 'business')
      show('organization')
  }
  function action(name: string, b: Row = {}) {
    run(async () => {
      if (
        Object.hasOwn(accountTitles, name) ||
        name === 'second' ||
        name === 'demo' ||
        name === 'resend'
      ) {
        await sign(name, b)
        return
      }
      if (name === 'logout') {
        await api('logout', {})
        await load('', 'Home')
        return
      }
      const teamAction = [
        'seen',
        'invoice',
        'refund',
        'settle',
        'bankfile',
        'invite',
        'member',
        'revoke',
        'reissue',
        'case',
        'reply',
        'review',
      ].includes(name)
      const result = await api(name, { ...b, ...(teamAction ? scope : {}) })
      if (result.url) {
        location.assign(result.url)
        return
      }
      if (name === 'factor-start') {
        show('factor-confirm', result)
        return
      }
      if (name === 'factor-confirm') {
        await load('', 'Home')
        show('recovery', result)
        return
      }
      if (name === 'claim') {
        history.replaceState(null, '', location.pathname)
        await load(result.org || '', result.org ? 'Home' : 'Invoices')
        alert(result.org ? 'Workspace joined' : 'Invoice linked')
        return
      }
      if (name === 'organization') {
        await load(result.org, 'Home')
        alert('Your workspace is ready')
        return
      }
      if (name === 'reply' || name === 'case' || name === 'request') {
        await load()
        const t = await api('thread?id=' + result.id + (work ? '&org=' + workspace : ''))
        setItem(t.request)
        setThread(t)
        setDialog('thread')
        return
      }
      await load(workspace, name === 'pay' ? 'Payments' : undefined)
      if (result.emailed) {
        close()
        alert('Invitation queued for delivery')
        return
      }
      if (name === 'seen') {
        close()
        return
      }
      if (result.key) {
        show('share', { link: location.origin + '/#join=' + result.key, invite: name === 'invite' })
        return
      }
      if (name === 'pay') {
        alert('Test payment complete. Your receipt is ready.')
        return
      }
      if (name === 'bankfile') {
        setPicked([])
        close()
        alert(
          result.count +
            (result.count === 1 ? ' deposit' : ' deposits') +
            ' · ' +
            result.mismatches +
            (result.mismatches === 1 ? ' mismatch' : ' mismatches')
        )
        return
      }
      if (name === 'settle') setPicked([])
      close()
      alert(
        name === 'password'
          ? 'Password updated. Other sessions ended.'
          : name === 'end-others'
          ? 'Other sessions ended'
          : name === 'refund'
          ? 'Test refund recorded'
          : name === 'settle'
          ? 'Settlement saved'
          : 'Changes saved'
      )
    })
  }
  const empty = (name: string, copy: string) => <Empty title={name} copy={copy} />
  function content() {
    if (page === 'Reports')
      return <Reports key={workspace} payments={payments} batches={batches} download={download} />
    if (page === 'Reconcile')
      return (
        <Reconciliation
          key={workspace}
          org={workspace}
          edit={edit}
          revision={data}
          invoices={invoices}
        />
      )
    if (['Invoices', 'Payments', 'Support', 'Ledger', 'Activity'].includes(page))
      return (
        <Records
          key={workspace + page + filter}
          pageName={page}
          org={workspace}
          initialStatus={filter}
          show={show}
          revision={home}
          navigate={navigate}
        />
      )
    if (page === 'Team')
      return (
        <>
          <section className="card">
            <h3>Members · {data.members?.length}</h3>
            {data.members?.map((m: Row) => (
              <div className="record" key={m.person}>
                <b className="avatar">{m.name[0]}</b>
                <b className="grow">{m.name}</b>
                <Pill value={m.access_level} />
                {owner && m.access_level !== 'owner' && (
                  <button className="text" onClick={() => show('member', m)}>
                    Manage
                  </button>
                )}
              </div>
            ))}
          </section>
          {owner && (
            <section className="card">
              <h3>Pending invitations</h3>
              {data.invites?.length
                ? data.invites.map((t: Row) => (
                    <div className="record" key={t.digest}>
                      <b className="grow">
                        {t.purpose} · {t.email || t.digest.slice(0, 6)}
                        {t.email && (
                          <small>
                            {t.next_send == null
                              ? 'Sent'
                              : t.sends >= 4
                              ? 'Delivery failed'
                              : 'Queued'}
                          </small>
                        )}
                      </b>
                      <small>Expires {day(t.expires)}</small>
                      <button className="text" onClick={() => show('revoke', t)}>
                        Revoke
                      </button>
                    </div>
                  ))
                : empty('No active invitations', 'Create a link for a viewer or analyst.')}
            </section>
          )}
          <div className="hint">
            Owners control access. Analysts can manage invoices, refunds, deposits and cases.
            Viewers can inspect team records.
          </div>
        </>
      )
    if (page === 'Settlements')
      return (
        <Settlements
          key={workspace}
          org={workspace}
          initial={data}
          edit={edit}
          picked={picked}
          setPicked={setPicked}
          show={show}
        />
      )
    return (
      <Overview
        key={workspace}
        personal={personal}
        owner={owner}
        edit={edit}
        demo={home.demo}
        dashboard={home.dashboard}
        busy={busy}
        change={(view, page) => run(() => load(workspace, undefined, undefined, { view, page }))}
        requests={openCases}
        show={show}
        navigate={navigate}
      />
    )
  }
  if (!loaded && !err)
    return (
      <div className="loading">
        <Brand />
      </div>
    )
  return (
    <>
      {home.enrollRequired ? (
        <main className="base" style={{ maxWidth: 560, margin: '10vh auto' }}>
          <Brand />
          <section className="card">
            <h1>Protect your workspace</h1>
            <p>
              Owners need two-step sign-in to access workspace records. Connect an authenticator app
              and save your recovery codes.
            </p>
            <div className="row wrap">
              <button className="btn dark" onClick={() => show('factor-start')}>
                Set up two-step sign-in
              </button>
              <button className="btn" onClick={() => action('logout')}>
                Sign out
              </button>
            </div>
          </section>
        </main>
      ) : home.me ? (
        <Shell
          {...{ home, workspace, page, menu, busy, unread, setMenu, show, action, navigate }}
          refresh={() => run(() => load())}
          switchWorkspace={(id) => run(() => load(id, 'Home'))}
        >
          {content()}
        </Shell>
      ) : (
        <Welcome
          mode={audience}
          busy={busy}
          demoEnabled={home.demoEnabled}
          show={show}
          demo={(reference) => action('demo', { reference })}
        />
      )}
      {dialog && (
        <Dialogs
          key={dialog}
          {...{
            dialog,
            item,
            thread,
            home,
            title,
            workspace,
            edit,
            busy,
            err,
            note,
            unread,
            alerts,
            selected,
            pages,
            show,
            action,
            close,
            navigate,
            run,
            alert,
          }}
        />
      )}
      {!dialog && (err || note) && (
        <button
          role="status"
          className="toast"
          onClick={() => {
            setErr('')
            setNote('')
          }}
        >
          {err || note}
        </button>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
