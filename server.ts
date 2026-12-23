import { createServer } from 'node:http'
import { ownerPolicy, requiresEnrollment } from './backend/owner-policy.ts'
import { observe } from './backend/telemetry.ts'
import { streamCsv } from './backend/csv.ts'
import { metrics } from './backend/metrics.ts'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { connect, type Row } from './backend/db.ts'
import { isIP } from 'node:net'
import { input, role, ensure, Fault, code, accountEmail } from './backend/security.ts'
import {
  authenticate,
  authPaths,
  changePassword,
  createSession,
  sessionDigest,
  throttle,
} from './backend/auth.ts'
import { manageFactor, second } from './backend/factor.ts'
import { beginGoogle, callbackGoogle, googleEnabled } from './backend/google.ts'
import { mailConfig, mailWorker, localDelivery } from './backend/mail.ts'
import { enqueueRun, report, reviewCheck, runWorker } from './backend/reconciliation.ts'
import { records, details } from './backend/dashboard.ts'
import { captureEvent, home, ledger, mutate, sample, team, thread } from './backend/service.ts'
import { signatureOK } from './lab/src/integration.ts'
import { InputError } from './lab/src/store.ts'
import { lab } from './lab/routes.ts'

const env = process.env,
  local = process.argv.includes('--local')
const host = local ? '127.0.0.1' : env.HOST || '127.0.0.1'
const config = mailConfig(env, local)
const enforceMfa = env.RF_REQUIRE_OWNER_MFA === '1'
if (!['0', '1'].includes(env.RF_REQUIRE_OWNER_MFA ?? '0') || (enforceMfa && !config.enabled))
  throw Error('Owner MFA requires verified email and a valid RF_REQUIRE_OWNER_MFA flag')
const google = googleEnabled(config)
const secure = config.production || env.RF_HTTPS === '1'
const demoEnabled = !config.production && env.RF_DEMO !== '0',
  labEnabled = !config.production && env.RF_LAB !== '0'
const db = await connect(local)
const mail = mailWorker(db, config)
const runs = runWorker(db)
let stopping = false
const files = new Map(
  [
    '/index.html',
    '/main.js',
    '/main.css',
    '/mark.svg',
    '/fonts.css',
    '/inter.woff2',
    '/manrope.woff2',
  ].map((path) => [path, readFileSync(new URL('./public' + path, import.meta.url))])
)
const types: Record<string, string> = {
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
  html: 'text/html',
}
const rates = new Map<string, number[]>()
let hashing = 0
function limit(key: string, max: number) {
  const list = (rates.get(key) || []).filter((t) => t > Date.now() - 60000)
  ensure(list.length < max, 'Too many requests. Wait one minute.', 429)
  rates.set(key, [...list, Date.now()])
}
const cleanup = setInterval(() => {
  for (const [key, times] of rates) if (times.at(-1)! < Date.now() - 60000) rates.delete(key)
  db.tx(async (q) => {
    for (const table of ['sessions', 'auth_limits', 'auth_mail', 'login_checks'])
      await q('DELETE FROM ' + table + ' WHERE expires<=?', Date.now())
  }).catch(() => console.warn('Expiry cleanup failed'))
}, 60000).unref()
const server = createServer(async (req, res) => {
  observe(req, res)
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000')
  function send(data: any, status = 200, type = 'application/json') {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' })
    res.end(type === 'application/json' ? JSON.stringify(data) : data)
  }
  try {
    const url = new URL(req.url!, 'http://localhost'),
      path = url.pathname
    ensure(!stopping, 'Service is restarting', 503)
    const post = req.method === 'POST'
    const forwarded = req.headers['x-real-ip']
    const ip =
      env.RF_TRUST_PROXY === '1' && typeof forwarded === 'string' && isIP(forwarded)
        ? forwarded
        : req.socket.remoteAddress || 'local'
    if (env.RF_EDGE_HOST && path !== '/health' && path !== '/metrics') {
      ensure(req.headers.host === env.RF_EDGE_HOST, 'Unknown host', 403)
      if (post && req.headers.origin)
        ensure(req.headers.origin === 'https://' + env.RF_EDGE_HOST, 'Invalid origin', 403)
    }
    if (config.production && path !== '/health')
      ensure(req.headers.host === new URL(config.origin).host, 'Unknown host', 403)
    ensure(post || req.method === 'GET', 'Unsupported method', 405)
    if (local)
      ensure(
        ['127.0.0.1', 'localhost'].includes((req.headers.host || '').split(':')[0]),
        'Invalid local host',
        403
      )
    if (!post) {
      const key = path === '/' ? '/index.html' : path
      if (files.has(key)) {
        const ext = key.split('.').at(-1)!
        if (ext === 'woff2') res.setHeader('Cache-Control', 'public, max-age=86400')
        return send(files.get(key), 200, types[ext])
      }
      if (path === '/health') {
        // Return a readiness response before the probe expires, even during DNS or pool delays.
        let deadline: ReturnType<typeof setTimeout> | undefined
        try {
          const ok = await Promise.race([
            db.query('SELECT 1').then(
              () => true,
              () => false
            ),
            new Promise<false>((resolve) => {
              deadline = setTimeout(() => resolve(false), 2500)
            }),
          ])
          return send({ ok }, ok ? 200 : 503)
        } finally {
          clearTimeout(deadline)
        }
      }
      if (path === '/metrics')
        return send(await metrics(db, req.headers.authorization), 200, 'text/plain; version=0.0.4')
    }
    let b: Row = {}
    if (post) {
      ensure(
        req.headers['content-type']?.split(';')[0] === 'application/json',
        'JSON required',
        415
      )
      if (req.headers.origin)
        ensure(
          config.production
            ? req.headers.origin === config.origin
            : req.headers.origin === 'http://' + req.headers.host ||
                req.headers.origin === 'https://' + req.headers.host,
          'Wrong origin',
          403
        )
      const chunks: Buffer[] = []
      let size = 0
      for await (const c of req) {
        size += c.length
        ensure(size < (path === '/api/reconcile' ? 2100000 : 1000000), 'Payload too large', 413)
        chunks.push(c)
      }
      const raw = Buffer.concat(chunks)
      if (path === '/hooks/capture') {
        ensure(
          env.RF_HOOK_ORG &&
            signatureOK(raw, String(req.headers['x-signature'] || ''), env.RF_HOOK_SECRET || ''),
          'Invalid signature',
          401
        )
        const event = JSON.parse(raw.toString())
        ensure(
          event && typeof event === 'object' && !Array.isArray(event),
          'Expected one JSON object'
        )
        return send(await db.tx((q) => captureEvent(q, env.RF_HOOK_ORG!, event)))
      }
      b = JSON.parse(raw.toString())
      ensure(b && typeof b === 'object' && !Array.isArray(b), 'Expected one JSON object')
    }
    const cookieName = secure ? '__Host-rf2' : 'rf2'
    const cookie =
      req.headers.cookie
        ?.split(/; */)
        .find((c) => c.startsWith(cookieName + '='))
        ?.slice(cookieName.length + 1) || ''
    const setCookie = (s: string) =>
      res.setHeader(
        'Set-Cookie',
        cookieName +
          '=' +
          s +
          '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
          (s ? 28800 : 0) +
          (secure ? '; Secure' : '')
      )
    const auth = path.startsWith('/api/') ? path.slice(5) : ''
    const stateName = secure ? '__Host-rf-state' : 'rf-state'
    function bindState(state: string) {
      res.setHeader(
        'Set-Cookie',
        stateName +
          '=' +
          state +
          '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
          (state ? 300 : 0) +
          (secure ? '; Secure' : '')
      )
    }
    if (!post && google && path === '/auth/google/callback') {
      const state =
        req.headers.cookie
          ?.split(/; */)
          .find((c) => c.startsWith(stateName + '='))
          ?.slice(stateName.length + 1) || ''
      bindState('')
      let redirect = '/#google=failed'
      try {
        const result = await callbackGoogle(db, config, cookie, state, url.searchParams)
        if ('linked' in result) redirect = '/#google=linked'
        else if (result.second) redirect = '/#second=' + result.second
        else if (result.session) {
          const expired = res.getHeader('Set-Cookie') as string
          setCookie(result.session)
          res.setHeader('Set-Cookie', [expired, res.getHeader('Set-Cookie') as string])
          redirect = '/'
        }
      } catch {
        console.warn('Google sign-in was not completed')
      }
      res.writeHead(303, { Location: redirect })
      return res.end()
    }
    if (post && auth === 'google') {
      await throttle(db.query, 'auth-ip:' + ip, 40)
      const proof = await beginGoogle(db, config, cookie)
      bindState(proof.state)
      return send({ url: proof.url })
    }
    if (post && auth === 'second') {
      await throttle(db.query, 'auth-ip:' + ip, 40)
      setCookie(await second(db, config, b, cookie))
      return send({ ok: true })
    }
    if (post && authPaths.includes(auth)) {
      if (auth !== 'login') await throttle(db.query, 'auth-ip:' + ip, 40)
      if (auth === 'demo') {
        ensure(demoEnabled, 'Demo disabled', 403)
        limit('demo:' + ip, 18)
        const id = code('DEMO')
        const session = await db.tx(async (q) => {
          await q(
            'INSERT INTO users VALUES(?,?,?,?,?)',
            id,
            id + '@demo.invalid',
            'Aarav Mehta',
            'disabled',
            Date.now()
          )
          await sample(q, id)
          return createSession(q, config, id, cookie)
        })
        setCookie(session)
        return send({ ok: true })
      }
      ensure(hashing < 3, 'Please try again shortly', 429)
      hashing++
      const started = Date.now()
      let result
      try {
        result = await authenticate(db, config, auth, b, cookie, ip)
      } finally {
        hashing--
      }
      if (result.second) return send({ second: result.second }, 202)
      if (result.challenge) {
        mail.wake()
        const delivery =
          config.mode === 'mailpit'
            ? await localDelivery(db, accountEmail(b.email), result.challenge, started).catch(
                () => ({ state: 'pending' })
              )
            : undefined
        return send({ challenge: result.challenge, delivery }, 202)
      }
      if (result.session) setCookie(result.session)
      return send({ ok: true })
    }
    if (post && path === '/api/logout') {
      await db.query('DELETE FROM sessions WHERE digest=?', sessionDigest(config, cookie))
      setCookie('')
      return send({ ok: true })
    }
    const [s] = cookie
      ? await db.query(
          'SELECT person FROM sessions WHERE digest=? AND expires>?',
          sessionDigest(config, cookie),
          Date.now()
        )
      : []
    if (path === '/api/home' && !post && !s)
      return send({ demoEnabled, ...(google ? { google } : {}), mailMode: config.mode })
    ensure(s, 'Sign in again', 401)
    const person = s.person as string
    const demo = person.startsWith('DEMO-')
    const policy = enforceMfa && !demo ? await ownerPolicy(db.query, person) : undefined
    if (policy && requiresEnrollment(policy, path) && path === '/api/home' && !post) {
      const [me] = await db.query('SELECT id,name,email FROM users WHERE id=?', person)
      return send({ me, teams: [], enrollRequired: true, mailMode: config.mode })
    }
    if (post) {
      if (config.production || env.RF_EDGE_HOST) await throttle(db.query, 'user:' + person, 160)
      else limit(person, 160)
    }
    if (
      !demo &&
      post &&
      ['factor-start', 'factor-confirm', 'factor-disable', 'google-link', 'google-unlink'].includes(
        auth
      )
    ) {
      ensure(hashing < 3, 'Please try again shortly', 429)
      hashing++
      try {
        if (auth === 'google-unlink') {
          await db.query('DELETE FROM google_accounts WHERE person=?', person)
          return send({ ok: true })
        }
        if (auth === 'google-link') {
          const proof = await beginGoogle(db, config, cookie, person, b.current)
          bindState(proof.state)
          return send({ url: proof.url })
        }
        const result = await manageFactor(db, config, person, auth, b, cookie)
        if (result.session) setCookie(result.session)
        return send({ uri: result.uri, secret: result.secret, recovery: result.recovery })
      } finally {
        hashing--
      }
    }
    if (!demo && path === '/api/security' && !post) {
      const [summary] = await db.query(
        `SELECT COUNT(*) AS sessions,
        (SELECT enabled FROM second_factors WHERE person=? AND enabled=1) AS factor,
        (SELECT count(*) FROM google_accounts WHERE person=?) AS linked,
        (SELECT verified_at FROM verified_emails WHERE person=? AND issuer=?) AS verified
        FROM sessions WHERE person=? AND expires>?`,
        person,
        person,
        person,
        config.mode,
        person,
        Date.now()
      )
      return send({ ...summary, ownerMfa: policy?.owns })
    }
    if (!demo && path === '/api/end-others' && post) {
      await db.query(
        'DELETE FROM sessions WHERE person=? AND digest<>?',
        person,
        sessionDigest(config, cookie)
      )
      return send({ ok: true })
    }
    if (!demo && path === '/api/password' && post) {
      ensure(hashing < 3, 'Please try again shortly', 429)
      hashing++
      try {
        setCookie(await changePassword(db, config, person, cookie, b))
        return send({ ok: true })
      } finally {
        hashing--
      }
    }
    const route = path.match(/^\/lab\/(ORG-[A-F0-9]{16})(\/.*)$/)
    if (route) {
      ensure(labEnabled && !demo, 'Lab unavailable', 403)
      await role(db.query, route[1], person, 'analyst')
      return await lab(route[1])(
        person,
        route[2],
        Object.fromEntries(url.searchParams),
        b,
        post,
        send,
        res
      )
    }
    const org = url.searchParams.get('org') || ''
    if (!post && path === '/api/export')
      return await streamCsv(res, db, person, org, url.searchParams)
    if (!post && path === '/api/reconciliation')
      return send(await db.read((q) => report(q, person, org, url.searchParams)))
    if (post && path === '/api/reconcile') {
      const result = await db.tx((q) => enqueueRun(q, person, b))
      runs.wake()
      return send(result, 202)
    }
    if (post && path === '/api/check-review')
      return send(await db.tx((q) => reviewCheck(q, person, b)))
    if (!post) {
      if (path === '/api/home')
        return send({
          ...(await db.read((q) => home(q, person, org, url.searchParams))),
          needsOwnerSetup: policy && !policy.enrolled,
          demo,
          backend: db.backend,
          lab: labEnabled,
          google,
          mailMode: config.mode,
        })
      if (path === '/api/team') return send(await db.read((q) => team(q, org, person)))
      if (path === '/api/records')
        return send(await db.read((q) => records(q, person, org, url.searchParams)))
      if (path === '/api/details')
        return send(await db.read((q) => details(q, person, org, url.searchParams)))
      if (path === '/api/ledger')
        return send(await db.read((q) => ledger(q, org, person, url.searchParams)))
      if (path === '/api/thread')
        return send(await db.read((q) => thread(q, person, input(url.searchParams.get('id')), org)))
    }
    ensure(post && path.startsWith('/api/'), 'Unknown route', 404)
    const action = path.slice(5)
    if (demo)
      ensure(
        ['pay', 'request', 'reply', 'seen'].includes(action),
        'Create an account for this action',
        403
      )
    const transaction = action === 'bankpreview' ? db.read : db.tx
    if (action === 'invite' && b.email) await throttle(db.query, 'invite:' + person, 10, 3600000)
    const result = await transaction((q) => mutate(q, person, action, b, config))
    if (action === 'invite' && b.email) mail.wake()
    return send(result)
  } catch (e) {
    if (res.headersSent || res.destroyed) {
      res.destroy()
      return
    }
    if (e instanceof Fault) return send({ error: e.message }, e.status)
    if (e instanceof InputError) return send({ error: e.message }, 400)
    if (e instanceof SyntaxError) return send({ error: 'Invalid input. Check your request.' }, 400)
    const err = e as Error & { code: string }
    if (err.code === '23505' || err.message.includes('UNIQUE constraint'))
      return send({ error: 'That reference or open case already exists.' }, 409)
    console.error('Request failed', err.code || err.name)
    send({ error: 'Unable to process this request.' }, 500)
  }
})
server.listen(Number(env.PORT || 4280), host, () => {
  const url = 'http://' + host + ':' + (server.address() as any).port
  console.log('Settlewright ' + db.backend + ' ready at ' + url)
  if (process.platform === 'win32' && local && env.RF_OPEN === '1') {
    const opener = spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' })
    opener.on('error', () => console.log('Open ' + url))
    opener.unref()
  }
})

function shutdown() {
  if (stopping) return
  stopping = true
  clearInterval(cleanup)
  setTimeout(() => process.exit(1), 20000).unref()
  server.close(async () => {
    await Promise.all([mail.close(), runs.close()])
    await db.close()
    process.exit(0)
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
