import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import type { Database, Query, Row } from './db.ts'
import type { MailConfig } from './mail.ts'
import { credentials, ensure, input, digest } from './security.ts'
import { createSession, sessionDigest, throttle } from './auth.ts'

function key(config: MailConfig, person: string) {
  return createHmac('sha256', config.secret)
    .update('totp:' + person)
    .digest()
}
function encrypt(config: MailConfig, person: string, secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(config, person), iv)
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}
function decrypt(config: MailConfig, row: Row) {
  const data = Buffer.from(row.secret, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key(config, row.person), data.subarray(0, 12))
  cipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()
}
async function check(q: Query, config: MailConfig, row: Row, code: unknown) {
  const supplied = input(code, 32).toUpperCase().replaceAll('-', '')
  const recovery: string[] = JSON.parse(row.recovery)
  const i = recovery.indexOf(digest(supplied))
  if (i !== -1) {
    recovery.splice(i, 1)
    await q(
      'UPDATE second_factors SET recovery=? WHERE person=?',
      JSON.stringify(recovery),
      row.person
    )
    return
  }
  const { TOTP } = await import('otpauth')
  const otp = new TOTP({ secret: decrypt(config, row) })
  const timestamp = Date.now(),
    delta = otp.validate({ token: supplied, window: 1, timestamp })
  const step = Math.floor(timestamp / 30000) + (delta ?? 0)
  ensure(
    delta !== null && step > row.last_step,
    'Code invalid or already used. Try a fresh code.',
    401
  )
  await q('UPDATE second_factors SET last_step=? WHERE person=?', step, row.person)
}
export async function second(db: Database, config: MailConfig, b: Row, cookie: string) {
  ensure(config.enabled, 'Unavailable', 404)
  const ticket = sessionDigest(config, input(b.ticket))
  const [pending] = await db.query(
    "SELECT person FROM login_checks WHERE digest=? AND purpose='factor' AND expires>?",
    ticket,
    Date.now()
  )
  ensure(pending, 'Sign in again. This request expired.', 401)
  await throttle(db.query, 'second:' + pending.person, 8, 300000)
  return db.tx(async (q) => {
    await q('SELECT id FROM users WHERE id=?' + (q.forUpdate || ''), pending.person)
    const [login] = await q(
      "DELETE FROM login_checks WHERE digest=? AND purpose='factor' AND expires>? RETURNING person",
      ticket,
      Date.now()
    )
    ensure(login, 'Sign in again. This request expired.', 401)
    const [row] = await q(
      'SELECT * FROM second_factors WHERE person=? AND enabled=1' + (q.forUpdate || ''),
      login.person
    )
    ensure(row, 'Sign in again', 401)
    await check(q, config, row, b.code)
    return createSession(q, config, login.person, cookie)
  })
}

export async function manageFactor(
  db: Database,
  config: MailConfig,
  person: string,
  action: string,
  b: Row,
  cookie: string
) {
  ensure(config.enabled, 'Unavailable', 404)
  await throttle(db.query, 'manage-factor:' + person, 8, 300000)
  const [user] = await db.query('SELECT email FROM users WHERE id=?', person)
  const login =
    action === 'factor-confirm'
      ? null
      : await credentials(db.query, { email: user.email, password: b.current }, false)
  const { Secret, TOTP } = await import('otpauth')
  const session = sessionDigest(config, cookie)
  return db.tx(async (q) => {
    const [current] = await q(
      'SELECT password_hash FROM users WHERE id=?' + (q.forUpdate || ''),
      person
    )
    ensure(!login || current.password_hash === login.hash, 'Sign in again', 401)
    const [valid] = await q(
      'SELECT person FROM sessions WHERE digest=? AND person=? AND expires>?',
      session,
      person,
      Date.now()
    )
    ensure(valid, 'Sign in again', 401)
    const [row] = await q(
      'SELECT * FROM second_factors WHERE person=?' + (q.forUpdate || ''),
      person
    )
    if (action === 'factor-start') {
      ensure(!row?.enabled, 'Already enabled', 409)
      const secret = new Secret({ size: 20 })
      await q('DELETE FROM second_factors WHERE person=?', person)
      await q(
        "INSERT INTO second_factors VALUES(?,?,0,0,'[]',?)",
        person,
        encrypt(config, person, secret.base32),
        Date.now()
      )
      return {
        uri: new TOTP({ issuer: 'Settlewright', label: user.email, secret }).toString(),
        secret: secret.base32,
      }
    }
    const enable = action === 'factor-confirm'
    ensure(
      row && (enable ? !row.enabled && row.created > Date.now() - 600000 : row.enabled),
      'Restart setup.',
      409
    )
    await check(q, config, row, b.code)
    const recovery = enable
      ? Array.from({ length: 8 }, () => randomBytes(10).toString('hex').toUpperCase())
      : []
    if (enable)
      await q(
        'UPDATE second_factors SET enabled=1,recovery=? WHERE person=?',
        JSON.stringify(recovery.map(digest)),
        person
      )
    else await q('DELETE FROM second_factors WHERE person=?', person)
    await q('DELETE FROM login_checks WHERE person=?', person)
    await q('DELETE FROM sessions WHERE person=?', person)
    return { session: await createSession(q, config, person, ''), recovery }
  })
}
