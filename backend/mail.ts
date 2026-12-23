import { createHmac } from 'node:crypto'
import type { Database, Row } from './db.ts'

export function mailConfig(env: NodeJS.ProcessEnv, local: boolean) {
  const production = env.NODE_ENV === 'production'
  const mode = env.RF_MAIL_MODE || (production ? 'resend' : 'off')
  const origin = env.RF_PUBLIC_ORIGIN || ''
  if (!['off', 'mailpit', 'resend'].includes(mode)) throw Error('Unsupported RF_MAIL_MODE')
  if (production && (local || mode !== 'resend'))
    throw Error('Production requires PostgreSQL and Resend')
  const secret = env.RF_AUTH_SECRET || ''
  if (mode !== 'off' && secret.length < 32)
    throw Error('Set RF_AUTH_SECRET to a random secret of at least 32 characters')
  const sender = env.RF_MAIL_FROM || ''
  if (mode === 'resend') {
    if (!env.RESEND_API_KEY || !validMailbox(sender))
      throw Error('Configure RESEND_API_KEY and a verified RF_MAIL_FROM address')
    if (!origin.startsWith('https://') || new URL(origin).origin !== origin)
      throw Error('Set RF_PUBLIC_ORIGIN to a canonical HTTPS origin without a trailing slash')
  }
  return {
    mode,
    production,
    origin,
    secret,
    sender,
    key: env.RESEND_API_KEY || '',
    enabled: mode !== 'off',
  }
}
export type MailConfig = ReturnType<typeof mailConfig>
export function validMailbox(address: string) {
  return (
    address.length <= 254 &&
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address) &&
    !address.includes('..') &&
    !address.startsWith('.') &&
    !address.includes('.@')
  )
}
export function mailCode(secret: string, row: Row) {
  const proof = createHmac('sha256', secret)
    .update(JSON.stringify([row.nonce, row.email, row.purpose, row.issuer]))
    .digest()
  return String(proof.readUIntBE(0, 6) % 100000000).padStart(8, '0')
}
export async function deliver(config: MailConfig, row: Row, request: typeof fetch = fetch) {
  if (row.purpose === 'signup-help' || row.purpose === 'reset-help') {
    if (config.mode !== 'mailpit') throw Error('Local notification only')
    const text =
      row.purpose === 'signup-help'
        ? 'This email is already registered. No new account was created. Return to Settlewright and select Sign in. If you need a new password, choose Forgot password? to request a reset code.'
        : 'This address has no verified account in this local app. Check the address or create an account. If you signed up offline, sign in with your original password to verify your email.'
    return postMail(config, row, 'Your Settlewright account', text, undefined, request)
  }
  const code = mailCode(config.secret, row)
  const action =
    row.purpose === 'reset'
      ? 'reset your password'
      : row.purpose === 'activate'
      ? 'verify your sign-in'
      : 'finish creating your account'
  const subject =
    row.purpose === 'reset' ? 'Reset your Settlewright password' : 'Verify your Settlewright email'
  const text =
    'Use this code to ' +
    action +
    ' on Settlewright.\n\n' +
    code +
    '\n\nThe code expires 10 minutes after you requested it. Enter it only in Settlewright. Never share this code. If you did not request it, ignore this message.'
  const html =
    '<div style="background:#eef3ff;padding:32px 16px;font:16px/1.6 Arial;color:#101729">' +
    '<div style="background:white;border-radius:16px;padding:28px;max-width:460px;margin:auto">' +
    '<strong style="font-size:21px;color:#1557ec">Settlewright</strong><h2>' +
    subject +
    '</h2><p>Use this code to ' +
    action +
    '.</p>' +
    '<p style="background:#eef3ff;padding:16px;text-align:center;letter-spacing:5px;font-size:26px;font-weight:bold">' +
    code +
    '</p>' +
    '<p>It expires 10 minutes after your request. Never share this code.</p><small>If you did not request this, ignore this email.</small></div></div>'
  return postMail(config, row, subject, text, html, request)
}
export function invitationKey(config: MailConfig, nonce: string) {
  return createHmac('sha256', config.secret)
    .update('invite:' + config.mode + ':' + nonce)
    .digest('base64url')
}
async function postMail(
  config: MailConfig,
  row: Row,
  subject: string,
  text: string,
  html: string | undefined,
  request: typeof fetch
) {
  const remote = config.mode === 'resend'
  if (!remote && config.mode !== 'mailpit') throw Error('Mail disabled')
  const response = await request(
    remote ? 'https://api.resend.com/emails' : 'http://mailpit:8025/api/v1/send',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        ...(remote ? { Authorization: 'Bearer ' + config.key, 'Idempotency-Key': row.nonce } : {}),
      },
      body: JSON.stringify(
        remote
          ? { from: 'Settlewright <' + config.sender + '>', to: [row.email], subject, text, html }
          : {
              From: { Email: 'accounts@settlewright.test', Name: 'Settlewright' },
              To: [{ Email: row.email }],
              Subject: subject,
              Text: text,
              HTML: html,
            }
      ),
    }
  )
  await response.body?.cancel()
  if (!response.ok) throw Error('Mail provider HTTP ' + response.status)
}

// Report Mailpit acceptance only after the worker confirms a successful HTTP response.
// Signup and reset have the same status shape for codes and informational mail.
export async function localDelivery(db: Database, email: string, purpose: string, started: number) {
  for (let n = 0; n < 16; n++) {
    const [row] = await db.query(
      `SELECT expires,sends,next_send FROM auth_mail
      WHERE email=? AND issuer='mailpit' AND purpose IN (?,?) AND expires>?
      ORDER BY expires DESC LIMIT 1`,
      email,
      purpose,
      purpose + '-help',
      Date.now()
    )
    if (!row) return { state: 'unavailable' }
    const retryAfter = Math.max(0, Math.ceil((row.expires - 570000 - Date.now()) / 1000))
    if (row.next_send == null) {
      if (!row.sends) return { state: 'unavailable', retryAfter }
      return { state: row.expires - 600000 < started ? 'recent' : 'accepted', retryAfter }
    }
    if (row.sends >= 4 && row.next_send === row.expires) return { state: 'unavailable', retryAfter }
    if (n === 15 || row.sends > 1) return { state: 'pending', retryAfter }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

// A short database lease allows a second replica to resume delivery after process failure.
export async function dispatchMail(db: Database, config: MailConfig, send = deliver) {
  const now = Date.now()
  const [job] = await db.query(
    `UPDATE auth_mail SET sends=sends+1,next_send=?
    WHERE nonce=(SELECT nonce FROM auth_mail WHERE issuer=? AND next_send<=? AND expires>? AND sends<4
      ORDER BY next_send,nonce LIMIT 1) AND next_send<=? AND sends<4 RETURNING *`,
    now + 30000,
    config.mode,
    now,
    now,
    now
  )
  if (!job) return false
  try {
    await send(config, job)
    await db.query('UPDATE auth_mail SET next_send=NULL WHERE nonce=?', job.nonce)
  } catch {
    console.warn('Authentication email delivery failed. Attempt', job.sends)
    // A terminal failure never becomes eligible again. NULL is reserved for success.
    await db.query(
      'UPDATE auth_mail SET next_send=? WHERE nonce=? AND sends=?',
      job.sends >= 4 ? job.expires : Date.now() + 5000 * 2 ** job.sends,
      job.nonce,
      job.sends
    )
  }
  return true
}
export async function dispatchInvitation(
  db: Database,
  config: MailConfig,
  request: typeof fetch = fetch
) {
  const now = Date.now()
  const [job] = await db.query(
    `UPDATE invite_mail SET sends=sends+1,next_send=? WHERE digest=(
    SELECT m.digest FROM invite_mail m JOIN tokens t ON t.digest=m.digest
    WHERE m.issuer=? AND m.next_send<=? AND m.sends<4 AND t.used_by IS NULL AND t.expired=0 AND t.expires>?
    ORDER BY m.next_send,m.digest LIMIT 1) AND next_send<=? AND sends<4 RETURNING *`,
    now + 30000,
    config.mode,
    now,
    now,
    now
  )
  if (!job) return false
  try {
    const url =
      (config.origin || 'http://127.0.0.1:4280') + '/#join=' + invitationKey(config, job.nonce)
    await postMail(
      config,
      job,
      'Your Settlewright workspace invitation',
      'You have been invited to a Settlewright workspace. Sign in with this email address to accept within seven days. Only accept invitations you expect.\n\n' +
        url,
      undefined,
      request
    )
    await db.query('UPDATE invite_mail SET next_send=NULL WHERE digest=?', job.digest)
  } catch {
    console.warn('Workspace invitation delivery failed. Attempt', job.sends)
    await db.query(
      'UPDATE invite_mail SET next_send=? WHERE digest=? AND sends=?',
      Date.now() + 5000 * 2 ** job.sends,
      job.digest,
      job.sends
    )
  }
  return true
}
export function mailWorker(db: Database, config: MailConfig) {
  let stopping = false
  let running: Promise<void> | undefined
  function wake() {
    if (stopping || running || !config.enabled) return
    running = (async () => {
      for (let i = 0; i < 20 && !stopping; i++) {
        const sent = await dispatchMail(db, config)
        if (!(await dispatchInvitation(db, config)) && !sent) break
      }
    })()
      .catch(() => console.warn('Mail queue temporarily unavailable'))
      .finally(() => {
        running = undefined
      })
  }
  const timer = setInterval(wake, 2000)
  timer.unref()
  return {
    wake,
    async close() {
      stopping = true
      clearInterval(timer)
      await running
    },
  }
}
