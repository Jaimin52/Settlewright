import { timingSafeEqual, createHmac } from 'node:crypto'
import type { Database, Query, Row } from './db.ts'
import {
  accountEmail,
  credentials,
  ensure,
  input,
  token,
  passwordHash,
  digest,
  code,
} from './security.ts'
import { mailCode, validMailbox, type MailConfig } from './mail.ts'

type Purpose = 'signup' | 'activate' | 'reset'
const ttl = 600000
export const authPaths = [
  'register',
  'login',
  'verify',
  'forgot',
  'reset',
  'resend',
  'activate',
  'demo',
]
export function sessionDigest(config: MailConfig, value: string) {
  if (!config.enabled) return digest(value)
  return createHmac('sha256', config.secret)
    .update('session:' + config.mode + ':' + value)
    .digest('hex')
}

export async function throttle(q: Query, identity: string, limit: number, period = 60000) {
  const now = Date.now()
  const rows = await q(
    `INSERT INTO auth_limits(bucket,hits,expires) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET
      hits=CASE WHEN auth_limits.expires<=? THEN 1 ELSE auth_limits.hits+1 END,
      expires=CASE WHEN auth_limits.expires<=? THEN excluded.expires ELSE auth_limits.expires END
    WHERE auth_limits.expires<=? OR auth_limits.hits<? RETURNING expires`,
    digest(identity),
    now + period,
    now,
    now,
    now,
    limit
  )
  ensure(rows.length, 'Too many attempts. Please wait and try again.', 429)
  return { bucket: digest(identity), expires: rows[0].expires as number }
}

export async function createSession(q: Query, config: MailConfig, id: string, old: string) {
  const value = token()
  if (old) await q('DELETE FROM sessions WHERE digest=?', sessionDigest(config, old))
  await q(
    'INSERT INTO sessions VALUES(?,?,?)',
    sessionDigest(config, value),
    id,
    Date.now() + 28800000
  )
  return value
}
async function issue(
  q: Query,
  config: MailConfig,
  email: string,
  purpose: Purpose | 'signup-help' | 'reset-help'
) {
  const now = Date.now()
  await q(
    `INSERT INTO auth_mail(email,purpose,issuer,nonce,expires,next_send) VALUES(?,?,?,?,?,?)
    ON CONFLICT(email,purpose,issuer) DO UPDATE SET nonce=excluded.nonce,expires=excluded.expires,
    next_send=excluded.next_send,sends=0,attempts=0 WHERE auth_mail.expires<=?`,
    email,
    purpose,
    config.mode,
    token(),
    now + ttl,
    now,
    now + ttl - 30000
  )
}
async function account(q: Query, email: string, config: MailConfig) {
  const [user] = await q(
    'SELECT id,password_hash FROM users WHERE email=?' + (q.forUpdate || ''),
    email
  )
  const [verified] = user
    ? await q(
        'SELECT person FROM verified_emails WHERE person=? AND email=? AND issuer=?',
        user.id,
        email,
        config.mode
      )
    : []
  return { user, verified: !!verified }
}

export type AuthResult = { session?: string; second?: string; challenge?: Purpose; reset?: boolean }
export async function finishLogin(
  q: Query,
  config: MailConfig,
  id: string,
  old: string
): Promise<AuthResult> {
  const [factor] = await q('SELECT enabled FROM second_factors WHERE person=? AND enabled=1', id)
  if (!factor) return { session: await createSession(q, config, id, old) }
  ensure(config.enabled, 'Sign in with the original identity configuration.', 403)
  const second = token()
  await q(
    "INSERT INTO login_checks VALUES(?,?,'factor',?,'')",
    sessionDigest(config, second),
    id,
    Date.now() + 300000
  )
  return { second }
}
export async function changePassword(
  db: Database,
  config: MailConfig,
  person: string,
  old: string,
  b: Row
) {
  await throttle(db.query, 'change:' + person, 6, 300000)
  const [me] = await db.query('SELECT email FROM users WHERE id=?', person)
  const login = await credentials(db.query, { email: me.email, password: b.current }, false)
  ensure(b.current !== b.password, 'Use a different password')
  const hash = await passwordHash(b.password, config.enabled ? 15 : 12)
  return db.tx(async (q) => {
    const [updated] = await q(
      `UPDATE users SET password_hash=? WHERE id=? AND password_hash=?
      AND EXISTS(SELECT 1 FROM sessions WHERE person=? AND digest=? AND expires>?) RETURNING id`,
      hash,
      person,
      login.hash,
      person,
      sessionDigest(config, old),
      Date.now()
    )
    ensure(updated, 'Session changed. Sign in again.', 409)
    await q('DELETE FROM sessions WHERE person=?', person)
    await q('DELETE FROM login_checks WHERE person=?', person)
    await q('DELETE FROM auth_mail WHERE email=?', me.email)
    await q('DELETE FROM auth_limits WHERE bucket=?', digest('login:' + me.email))
    return createSession(q, config, person, '')
  })
}
export async function authenticate(
  db: Database,
  config: MailConfig,
  action: string,
  b: Row,
  old: string,
  ip = 'local'
): Promise<AuthResult> {
  // Reserve before hashing so concurrent attempts on different replicas cannot bypass either cap.
  const signIn = action === 'login'
  const address = signIn ? await throttle(db.query, 'login-ip:' + ip, 40) : null
  const email = accountEmail(b.email)
  if (config.enabled) ensure(validMailbox(email), 'Enter a valid email')
  if (signIn || (!config.enabled && action === 'register')) {
    const accountLimit = await throttle(
      db.query,
      (signIn ? 'login:' : 'register:') + email,
      12,
      300000
    )
    const login = await credentials(db.query, b, !signIn)
    return db.tx(async (q) => {
      // A password reset may have committed during the expensive password check.
      const { user, verified } = await account(q, email, config)
      ensure(
        user && user.password_hash === login.hash,
        'Sign in again with your current password',
        401
      )
      if (address) {
        // A good password clears this email's failures, but only its own slot on a shared IP.
        // An old request must never release a reservation from a new window.
        await q(
          'UPDATE auth_limits SET hits=hits-1 WHERE bucket=? AND expires=? AND hits>0',
          address.bucket,
          address.expires
        )
        await q(
          'DELETE FROM auth_limits WHERE bucket=? AND expires=?',
          accountLimit.bucket,
          accountLimit.expires
        )
      }
      if (config.enabled && !verified) {
        await issue(q, config, email, 'activate')
        return { challenge: 'activate' as const }
      }
      return finishLogin(q, config, login.id, old)
    })
  }
  ensure(config.enabled, 'Email service unavailable', 404)
  if (action === 'register' || action === 'forgot' || action === 'resend') {
    const purpose: Purpose =
      action === 'register' ? 'signup' : action === 'forgot' ? 'reset' : b.purpose
    ensure(['signup', 'activate', 'reset'].includes(purpose), 'Invalid request')
    await throttle(db.query, 'mail:' + email, 6, ttl)
    await db.tx(async (q) => {
      const { user, verified } = await account(q, email, config)
      if ((purpose === 'signup' && !user) || (purpose === 'reset' && verified))
        await issue(q, config, email, purpose)
      // Only the private test inbox gets these diagnostics. Never create a
      // usable challenge for an existing signup or a missing reset account.
      else if (config.mode === 'mailpit' && purpose !== 'activate') {
        await issue(q, config, email, purpose === 'signup' ? 'signup-help' : 'reset-help')
      }
      if (purpose === 'activate' && user && !verified) {
        const rows = await q(
          "SELECT nonce FROM auth_mail WHERE email=? AND issuer=? AND purpose='activate' AND expires>?",
          email,
          config.mode,
          Date.now()
        )
        if (rows.length) await issue(q, config, email, purpose)
      }
    })
    // Do not reveal whether a registration or reset message was queued.
    return { challenge: purpose }
  }
  ensure(['activate', 'verify', 'reset'].includes(action), 'Unknown operation', 404)
  const purpose = action === 'verify' ? 'signup' : action
  const provided = input(b.code, 8, 8)
  ensure(/^\d{8}$/.test(provided), 'Enter the eight-digit code')
  const name = purpose === 'signup' ? input(b.name, 60, 2) : ''
  const hash = purpose === 'activate' ? '' : await passwordHash(b.password, 15)
  const result = await db.tx(async (q) => {
    const { user, verified } = await account(q, email, config)
    const [row] = await q(
      `UPDATE auth_mail SET attempts=attempts+1
      WHERE email=? AND purpose=? AND issuer=? AND expires>? AND attempts<5 RETURNING *`,
      email,
      purpose,
      config.mode,
      Date.now()
    )
    // Commit failed attempts too. Throwing here would roll the counter back.
    if (!row || !timingSafeEqual(Buffer.from(provided), Buffer.from(mailCode(config.secret, row))))
      return null
    await q('DELETE FROM auth_mail WHERE nonce=?', row.nonce)
    if (purpose === 'reset') {
      if (!user || !verified) return null
      await q('UPDATE users SET password_hash=? WHERE id=?', hash, user.id)
      await q('DELETE FROM sessions WHERE person=?', user.id)
      await q('DELETE FROM login_checks WHERE person=?', user.id)
      await q('DELETE FROM auth_mail WHERE email=?', email)
      await q('DELETE FROM auth_limits WHERE bucket=?', digest('login:' + email))
      return { reset: true }
    }
    let id = user?.id
    if (purpose === 'signup') {
      if (user) return null
      id = code('USR')
      await q('INSERT INTO users VALUES(?,?,?,?,?)', id, email, name, hash, Date.now())
    } else if (!user || verified) return null
    await q(
      `INSERT INTO verified_emails VALUES(?,?,?,?) ON CONFLICT(person) DO UPDATE SET
      email=excluded.email,issuer=excluded.issuer,verified_at=excluded.verified_at`,
      id,
      email,
      config.mode,
      Date.now()
    )
    await q('DELETE FROM sessions WHERE person=?', id)
    await q('DELETE FROM login_checks WHERE person=?', id)
    return finishLogin(q, config, id, old)
  })
  ensure(result, 'Code invalid or expired. Request a new code and try again.', 400)
  return result
}
