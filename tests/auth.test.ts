import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { connect, type Database, type Row } from '../backend/db.ts'
import { authenticate, sessionDigest, throttle } from '../backend/auth.ts'
import { mailConfig, mailCode, dispatchMail, deliver, localDelivery } from '../backend/mail.ts'
import { beginGoogle, googleIdentity, callbackGoogle } from '../backend/google.ts'
import { manageFactor, second } from '../backend/factor.ts'
import { TOTP } from 'otpauth'

const secret = randomUUID()
const conf = mailConfig({ RF_MAIL_MODE: 'mailpit', RF_AUTH_SECRET: secret }, true)
const production = {
  NODE_ENV: 'production',
  RF_AUTH_SECRET: secret,
  RF_PUBLIC_ORIGIN: 'https://portal.example.org',
  RF_MAIL_FROM: 'accounts@example.org',
  RESEND_API_KEY: 'test-placeholder',
}
const email = 'person@example.org',
  password = randomUUID(),
  name = 'Pat Test'
async function verified(db: Database) {
  await authenticate(db, conf, 'register', { email }, '')
  const [mail] = await db.query('SELECT * FROM auth_mail')
  const result = await authenticate(
    db,
    conf,
    'verify',
    { email, password, name, code: mailCode(secret, mail) },
    ''
  )
  const [person] = await db.query('SELECT id FROM users')
  return { person: person.id as string, cookie: result.session! }
}
test('Google uses PKCE, a bound single-use state and explicit linking of the verified subject', () =>
  fixture(async (db) => {
    const { person, cookie } = await verified(db)
    const claims = { email, email_verified: true, sub: randomUUID() }
    const identity = (value = claims, link?: string) =>
      db.tx((q) => googleIdentity(q, conf, cookie, value, link))
    await assert.rejects(identity(), /Connect Google/)
    await assert.rejects(identity({ ...claims, email_verified: false }, person))
    await assert.rejects(identity({ ...claims, email: 'different@example.org' }, person))
    await identity(claims, person)
    await assert.rejects(identity({ ...claims, sub: randomUUID() }))
    const result = await identity()
    assert.ok('session' in result && result.session)
    process.env.GOOGLE_CLIENT_ID = 'example.invalid'
    process.env.GOOGLE_CLIENT_SECRET = 'placeholder'
    try {
      const { state, url } = await beginGoogle(db, conf, '')
      const params = new URL(url).searchParams
      assert.equal(params.get('state'), state)
      assert.equal(params.get('code_challenge_method'), 'S256')
      assert.equal(params.get('redirect_uri'), 'http://127.0.0.1:4280/auth/google/callback')
      await assert.rejects(callbackGoogle(db, conf, '', 'wrong', params), /Sign in again/)
      await assert.rejects(callbackGoogle(db, conf, '', state, params), /length/)
      await assert.rejects(callbackGoogle(db, conf, '', state, params), /Sign in again/)
    } finally {
      delete process.env.GOOGLE_CLIENT_ID
      delete process.env.GOOGLE_CLIENT_SECRET
    }
  }))
test('authenticator enrollment, replay prevention and password reset preserve the second step', () =>
  fixture(async (db) => {
    const { person, cookie } = await verified(db)
    const start = await manageFactor(
      db,
      conf,
      person,
      'factor-start',
      { current: password },
      cookie
    )
    const [saved] = await db.query('SELECT * FROM second_factors')
    assert.notEqual(saved.secret, start.secret)
    assert.equal(new URL(start.uri!).searchParams.get('issuer'), 'Settlewright')
    const code = new TOTP({ secret: start.secret }).generate()
    const enabled = await manageFactor(db, conf, person, 'factor-confirm', { code }, cookie)
    assert.equal(enabled.recovery?.length, 8)
    const login = await authenticate(db, conf, 'login', { email, password }, '')
    assert.ok(login.second && !login.session)
    await assert.rejects(second(db, conf, { ticket: login.second, code }, ''), /already used/)
    await authenticate(db, conf, 'forgot', { email }, '')
    const [mail] = await db.query("SELECT * FROM auth_mail WHERE purpose='reset'")
    const current = randomUUID()
    await authenticate(
      db,
      conf,
      'reset',
      { email, password: current, code: mailCode(secret, mail) },
      ''
    )
    const recovery = enabled.recovery!
    await assert.rejects(
      second(db, conf, { ticket: login.second, code: recovery[0] }, ''),
      /expired/
    )
    const next = await authenticate(db, conf, 'login', { email, password: current }, '')
    const session = await second(db, conf, { ticket: next.second, code: recovery[0] }, '')
    await assert.rejects(
      manageFactor(db, conf, person, 'factor-disable', { current, code: recovery[0] }, session)
    )
    await manageFactor(db, conf, person, 'factor-disable', { current, code: recovery[1] }, session)
    assert.ok((await authenticate(db, conf, 'login', { email, password: current }, '')).session)
  }))
async function fixture(run: (db: Database) => Promise<void>) {
  process.env.RF_DB = ':memory:'
  const db = await connect(true)
  try {
    await run(db)
  } finally {
    await db.close()
  }
}
test('production rejects local storage, test mail, missing secrets and insecure origins', () => {
  assert.throws(() => mailConfig(production, true))
  for (const invalid of [
    { RF_MAIL_MODE: 'off' },
    { RF_MAIL_MODE: 'mailpit' },
    { RF_AUTH_SECRET: 'short' },
    { RF_PUBLIC_ORIGIN: 'http://example.org' },
    { RF_PUBLIC_ORIGIN: 'https://example.org/path' },
    { RF_MAIL_FROM: 'invalid' },
    { RESEND_API_KEY: '' },
  ])
    assert.throws(() => mailConfig({ ...production, ...invalid }, false))
  assert.equal(mailConfig(production, false).mode, 'resend')
})
test('production email adapter sends to the fixed Resend URL and retries with the same key', async () => {
  const config = mailConfig(production, false)
  const row = { nonce: randomUUID(), issuer: 'resend', purpose: 'reset', email }
  await deliver(config, row, async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails')
    const headers = new Headers(init!.headers)
    assert.equal(headers.get('Idempotency-Key'), row.nonce)
    assert.equal(headers.get('Authorization'), 'Bearer test-placeholder')
    const body = JSON.parse(String(init!.body))
    assert.deepEqual(body.to, [email])
    assert.ok(body.text.includes(mailCode(secret, row)))
    assert.ok(!body.subject.includes(mailCode(secret, row)))
    return Response.json({ id: 'test' })
  })
  await assert.rejects(deliver(config, row, async () => new Response(null, { status: 429 })))
})
test('no session or user before verification, five failed attempts persist and codes expire', () =>
  fixture(async (db) => {
    const auth = (action: string, b: Row) => authenticate(db, conf, action, b, '')
    assert.deepEqual(await auth('register', { email }), { challenge: 'signup' })
    for (const table of ['users', 'sessions'])
      assert.deepEqual(await db.query('SELECT * FROM ' + table), [])
    const [row] = await db.query('SELECT * FROM auth_mail')
    const code = mailCode(secret, row)
    const wrong = code === '00000000' ? '11111111' : '00000000'
    for (let i = 0; i < 5; i++)
      await assert.rejects(
        auth('verify', { email, password, name, code: wrong }),
        /invalid or expired/
      )
    await assert.rejects(auth('verify', { email, password, name, code }), /invalid or expired/)
    assert.equal((await db.query('SELECT attempts FROM auth_mail'))[0].attempts, 5)
    await db.query('UPDATE auth_mail SET expires=0,attempts=0')
    await assert.rejects(auth('verify', { email, password, name, code }), /invalid or expired/)
    await auth('resend', { purpose: 'signup', email })
    const [next] = await db.query('SELECT * FROM auth_mail')
    assert.notEqual(row.nonce, next.nonce)
    assert.ok(
      (await auth('verify', { email, password, name, code: mailCode(secret, next) })).session
    )
    assert.deepEqual(await db.query('SELECT * FROM auth_mail'), [])
    assert.deepEqual(await auth('register', { email }), { challenge: 'signup' })
    const [notice] = await db.query('SELECT * FROM auth_mail')
    assert.equal(notice.purpose, 'signup-help')
    assert.deepEqual(await db.query("SELECT * FROM auth_mail WHERE purpose='signup'"), [])
    await assert.rejects(
      auth('verify', { email, password, name, code: mailCode(secret, notice) }),
      /invalid or expired/
    )
    await deliver(conf, notice, async (_, init) => {
      const message = JSON.parse(String(init!.body))
      assert.match(message.Text, /already registered/)
      assert.ok(!message.Text.includes(mailCode(secret, notice)))
      return Response.json({ ID: 'accepted' })
    })
  }))
test('existing login needs mailbox ownership, and an old offline session cannot cross modes', () =>
  fixture(async (db) => {
    const old = await authenticate(
      db,
      mailConfig({}, true),
      'register',
      { email, name, password },
      ''
    )
    assert.ok(old.session)
    assert.equal(
      (await db.query('SELECT * FROM sessions WHERE digest=?', sessionDigest(conf, old.session)))
        .length,
      0
    )
    const auth = (action: string, b: Row) => authenticate(db, conf, action, b, '')
    assert.deepEqual(await auth('login', { email, password }), { challenge: 'activate' })
    const [row] = await db.query('SELECT * FROM auth_mail')
    const code = mailCode(secret, row)
    await assert.rejects(auth('reset', { email, password, code }), /invalid or expired/)
    assert.ok((await auth('activate', { email, code })).session)
    assert.ok((await auth('login', { email, password })).session)
    assert.equal((await db.query('SELECT * FROM sessions')).length, 2)
    assert.deepEqual(
      await auth('forgot', { email }),
      await auth('forgot', { email: 'unknown@example.org' })
    )
    const messages = await db.query("SELECT * FROM auth_mail WHERE purpose='reset'")
    assert.equal((await db.query("SELECT * FROM auth_mail WHERE purpose='reset-help'")).length, 1)
    assert.equal(messages.length, 1)
    assert.equal(messages[0].email, email)
  }))
test('Mailpit reports successful, suppressed, and failed deliveries without exposing a code', () =>
  fixture(async (db) => {
    const started = Date.now()
    await authenticate(db, conf, 'register', { email }, '')
    await dispatchMail(db, conf, async () => {})
    assert.equal((await localDelivery(db, email, 'signup', started))?.state, 'accepted')
    const [first] = await db.query('SELECT * FROM auth_mail')
    await authenticate(db, conf, 'resend', { email, purpose: 'signup' }, '')
    assert.equal(
      (await localDelivery(db, email, 'signup', first.expires - 599990))?.state,
      'recent'
    )
    assert.equal((await db.query('SELECT * FROM auth_mail'))[0].nonce, first.nonce)
    await db.query('UPDATE auth_mail SET sends=3,next_send=0')
    await dispatchMail(db, conf, async () => {
      throw Error('provider unavailable')
    })
    assert.equal((await localDelivery(db, email, 'signup', started))?.state, 'unavailable')
    assert.equal(await dispatchMail(db, conf), false)
  }))
test('verification, sign-in, repeated registration and reset use the message sent to the test adapter', () =>
  fixture(async (db) => {
    const auth = (action: string, b: Row) => authenticate(db, conf, action, b, '')
    const inbox: Row[] = []
    const dispatch = () =>
      dispatchMail(db, conf, (config, job) =>
        deliver(config, job, async (url, init) => {
          assert.equal(url, 'http://mailpit:8025/api/v1/send')
          const envelope = JSON.parse(String(init?.body))
          assert.equal(envelope.To[0].Email, email)
          inbox.push(envelope)
          return Response.json({ ID: randomUUID() })
        })
      )
    const receivedCode = () => {
      const message = inbox.at(-1)!
      const value = message.Text.match(/\b\d{8}\b/)?.[0]
      assert.ok(value && message.HTML.includes(value))
      return value
    }
    await auth('register', { email })
    assert.equal(await dispatch(), true)
    const signup = receivedCode()
    await auth('resend', { email, purpose: 'signup' })
    assert.equal(await dispatch(), false)
    assert.ok((await auth('verify', { email, name, password, code: signup })).session)
    assert.ok((await auth('login', { email, password })).session)
    await auth('register', { email })
    assert.equal(await dispatch(), true)
    assert.match(inbox[1].Text, /already registered/)
    assert.doesNotMatch(inbox[1].Text, /\b\d{8}\b/)
    await auth('forgot', { email })
    assert.equal(await dispatch(), true)
    const next = randomUUID()
    assert.equal((await auth('reset', { email, password: next, code: receivedCode() })).reset, true)
    assert.ok((await auth('login', { email, password: next })).session)
    assert.equal(inbox.length, 3)
  }))
test('production never sends local test notifications or returns a delivery status', () =>
  fixture(async (db) => {
    const config = mailConfig(production, false)
    await verified(db)
    const result = await authenticate(db, config, 'register', { email }, '')
    assert.deepEqual(result, { challenge: 'signup' })
    assert.deepEqual(await db.query('SELECT * FROM auth_mail'), [])
  }))
test('email and source IP login limits are independent and only keep failures', () =>
  fixture(async (db) => {
    await verified(db)
    const ip = '192.0.2.1'
    const login = (value: string, source = ip, who = email) =>
      authenticate(db, conf, 'login', { email: who, password: value }, '', source)
    const limit = async (key: string, hits: number) => {
      for (let i = 0; i < hits; i++) await throttle(db.query, key, 40, 300000)
    }
    await limit('auth-ip:' + ip, 40)
    await limit('login:' + email, 10)
    await assert.rejects(login(randomUUID(), ip, email.toUpperCase()), { status: 401 })
    assert.ok((await login(password)).session)
    await limit('login-ip:' + ip, 38)
    assert.ok((await login(password)).session)
    await assert.rejects(login(randomUUID()), { status: 401 })
    await assert.rejects(login(password, ip, 'other@example.org'), { status: 429 })
    const other = '192.0.2.2'
    await limit('login:' + email, 11)
    await assert.rejects(login(password, other, email.toUpperCase()), { status: 429 })
    await db.query('UPDATE auth_limits SET expires=0')
    assert.ok((await login(password, other)).session)
  }))
test('shared rate limits and outbox delivery leases recover after expiry', () =>
  fixture(async (db) => {
    await throttle(db.query, 'identity', 1)
    await assert.rejects(throttle(db.query, 'identity', 1), /Too many/)
    await db.query('UPDATE auth_limits SET expires=0')
    await throttle(db.query, 'identity', 1)
    await authenticate(db, conf, 'register', { email }, '')
    const sent: string[] = []
    const send = async (_: typeof conf, r: Row) => {
      sent.push(r.nonce)
    }
    await db.query('UPDATE auth_mail SET next_send=?', Date.now() + 30000)
    assert.equal(await dispatchMail(db, conf, send), false)
    await db.query('UPDATE auth_mail SET next_send=0')
    await Promise.all([dispatchMail(db, conf, send), dispatchMail(db, conf, send)])
    assert.equal(sent.length, 1)
    assert.equal(await dispatchMail(db, conf, send), false)
  }))
