import type { Database, Query } from './db.ts'
import type { MailConfig } from './mail.ts'
import { credentials, ensure, input, token } from './security.ts'
import { finishLogin, sessionDigest, throttle } from './auth.ts'

export function googleEnabled(config: MailConfig) {
  return !!(config.enabled && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
}
async function client(config: MailConfig) {
  ensure(googleEnabled(config), 'Google sign-in unavailable', 404)
  const { OAuth2Client } = await import('google-auth-library')
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    (config.origin || 'http://127.0.0.1:4280') + '/auth/google/callback'
  )
}
export async function beginGoogle(
  db: Database,
  config: MailConfig,
  cookie: string,
  person?: string,
  password?: string
) {
  const google = await client(config)
  if (person) {
    await throttle(db.query, 'link:' + person, 5, 300000)
    const [me] = await db.query('SELECT email FROM users WHERE id=?', person)
    await credentials(db.query, { email: me.email, password }, false)
  }
  const state = token(),
    { codeVerifier, codeChallenge } = await google.generateCodeVerifierAsync()
  const { CodeChallengeMethod } = await import('google-auth-library')
  await db.query(
    "INSERT INTO login_checks VALUES(?,?,'google',?,?)",
    sessionDigest(config, state),
    person || null,
    Date.now() + 300000,
    JSON.stringify({ codeVerifier, session: person ? sessionDigest(config, cookie) : '' })
  )
  return {
    state,
    url: google.generateAuthUrl({
      scope: ['openid', 'email'],
      state,
      prompt: 'select_account',
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    }),
  }
}

// A verified email alone never authenticates an existing user. Link the subject explicitly.
export async function googleIdentity(
  q: Query,
  config: MailConfig,
  cookie: string,
  claims: { sub: string; email?: string; email_verified?: boolean },
  person?: string
) {
  ensure(claims.email_verified && claims.email && claims.sub, 'Unverified identity', 403)
  const [account] = await q('SELECT person FROM google_accounts WHERE subject=?', claims.sub)
  const id = person || account?.person
  ensure(id, 'Connect Google from Account security first.', 403)
  const [me] = await q('SELECT email FROM users WHERE id=?' + (q.forUpdate || ''), id)
  const [verified] = await q(
    'SELECT email FROM verified_emails WHERE person=? AND issuer=?',
    id,
    config.mode
  )
  ensure(
    me && verified?.email === me.email && me.email === claims.email.toLowerCase(),
    'Check your account email',
    403
  )
  if (person) {
    const [session] = await q(
      'SELECT person FROM sessions WHERE person=? AND digest=? AND expires>?',
      id,
      sessionDigest(config, cookie),
      Date.now()
    )
    ensure(session, 'Sign in again', 401)
    await q('INSERT INTO google_accounts VALUES(?,?)', claims.sub, id)
    return { linked: true }
  }
  return finishLogin(q, config, id, cookie)
}
export async function callbackGoogle(
  db: Database,
  config: MailConfig,
  cookie: string,
  binding: string,
  params: URLSearchParams
) {
  const state = input(params.get('state'))
  ensure(binding === state, 'Sign in again', 403)
  const [entry] = await db.query(
    "DELETE FROM login_checks WHERE purpose='google' AND digest=? AND expires>? RETURNING *",
    sessionDigest(config, state),
    Date.now()
  )
  ensure(entry, 'Sign in again', 403)
  const proof = JSON.parse(entry.payload)
  ensure(!entry.person || proof.session === sessionDigest(config, cookie), 'Sign in again', 403)
  const google = await client(config)
  const { tokens } = await google.getToken({
    code: input(params.get('code'), 2048),
    codeVerifier: proof.codeVerifier,
  })
  ensure(tokens.id_token, 'Google sign-in failed', 403)
  const ticket = await google.verifyIdToken({
    idToken: tokens.id_token,
    audience: process.env.GOOGLE_CLIENT_ID,
  })
  const claims = ticket.getPayload()
  ensure(claims, 'Google sign-in failed', 403)
  return db.tx((q) => googleIdentity(q, config, cookie, claims, entry.person))
}
