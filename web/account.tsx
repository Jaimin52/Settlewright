import React, { useEffect, useState } from 'react'
import { ArrowRight, Eye, EyeOff, LockKeyhole, MailCheck, ExternalLink } from 'lucide-react'
import type { Open, Row } from './shared.tsx'

export const accountTitles: Record<string, string> = {
  register: 'Create your account',
  login: 'Welcome back',
  forgot: 'Reset your password',
  verify: 'Verify your email',
  activate: 'Verify your sign-in',
  reset: 'Create a new password',
}

type Props = {
  step: string
  mode: string
  item: Row
  busy: boolean
  linked: boolean
  show: Open
  action: (step: string, fields: Row) => void
}
export function AccountForm({ step, mode, item, busy, linked, show, action }: Props) {
  const login = step === 'login',
    register = step === 'register',
    forgot = step === 'forgot'
  const offline = mode === 'off'
  const code = ['verify', 'activate', 'reset'].includes(step)
  const signup = step === 'verify' || (register && offline)
  const password = login || signup || step === 'reset'
  const minimum = login || offline ? 12 : 15
  const [visible, reveal] = useState(false)
  const delivery = item.delivery?.state
  const cooldown = item.delivery?.retryAfter ?? 30
  const [delay, setDelay] = useState(cooldown)
  useEffect(() => {
    if (!code) return
    const end = Date.now() + cooldown * 1000
    setDelay(cooldown)
    const interval = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000))
      setDelay(seconds)
      if (!seconds) clearInterval(interval)
    }, 500)
    return () => clearInterval(interval)
  }, [code, item.sent, cooldown])
  const submit = login
    ? 'Sign in'
    : forgot
    ? 'Send reset code'
    : register && !offline
    ? 'Send verification code'
    : step === 'activate'
    ? 'Verify and sign in'
    : step === 'reset'
    ? 'Save new password'
    : signup && !offline
    ? 'Verify and create account'
    : 'Create account'
  return (
    <div className="account-form">
      {linked && <p className="hint">Your private link will be available after sign-in.</p>}
      {item.changed && (
        <div className="preview-state row" role="status">
          <LockKeyhole />
          Password updated. Sign in again on each device.
        </div>
      )}
      {code ? (
        <div className="mail-step">
          <MailCheck aria-hidden="true" />
          <div>
            <b>{item.email}</b>
            <p>
              {step === 'reset'
                ? 'If this address has a verified account, use the reset code we sent.'
                : step === 'verify'
                ? 'New addresses get a signup code. If you already have an account, sign in or reset your password.'
                : 'Enter the code we sent to confirm this address.'}{' '}
              Codes expire in 10 minutes.
            </p>
          </div>
        </div>
      ) : (
        <p>
          {forgot
            ? 'Enter the email you used to sign up. A reset will sign you out on every device.'
            : login
            ? 'Sign in to manage invoices, receipts and workspaces.'
            : offline
            ? 'Your account stays in this local database. Email verification is off.'
            : mode === 'mailpit'
            ? 'Use a test address. Your code will appear in the local Mailpit inbox on this computer.'
            : 'Start with your email. You’ll set a password after receiving your code.'}
        </p>
      )}
      {code && mode === 'mailpit' && (
        <div className="local-mail">
          <b role="status">
            {delivery === 'accepted'
              ? 'Mailpit accepted the message'
              : delivery === 'recent'
              ? 'Use the last message in Mailpit'
              : delivery === 'pending'
              ? 'Mailpit delivery pending'
              : delivery === 'unavailable'
              ? 'Delivery failed'
              : 'Local test inbox'}
          </b>
          <p>
            {delivery === 'recent'
              ? 'A message was requested within the last 30 seconds. Wait for Resend to request another.'
              : delivery === 'pending'
              ? 'The local mail queue is still processing. Check Mailpit, then request another message if needed.'
              : delivery === 'unavailable'
              ? 'Check that Mailpit is running, then request another message.'
              : 'Open Mailpit on this computer for your code or account instructions. Only use test addresses here.'}
          </p>
          <a
            href="http://127.0.0.1:8025/"
            target="_blank"
            rel="noopener noreferrer"
            className="text"
          >
            Open Mailpit inbox <ExternalLink />
          </a>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          const fields = Object.fromEntries(new FormData(e.currentTarget))
          action(step, code ? { ...fields, email: item.email } : fields)
        }}
      >
        {signup && offline && <NameField />}
        {!code && (
          <label>
            Email
            <input
              type="email"
              name="email"
              required
              maxLength={254}
              autoComplete="username"
              defaultValue={item.email || ''}
              placeholder="you@example.com"
            />
          </label>
        )}
        {code && (
          <label>
            8-digit code
            <input
              className="code-field"
              name="code"
              type="text"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{8}"
              maxLength={8}
              required
              placeholder="00000000"
            />
          </label>
        )}
        {signup && !offline && <NameField />}
        {password && (
          <label>
            {login ? 'Password' : 'New password'}
            <span className="password-field">
              <input
                type={visible ? 'text' : 'password'}
                name="password"
                minLength={minimum}
                maxLength={128}
                autoComplete={login ? 'current-password' : 'new-password'}
                required
                placeholder={login ? 'Enter your password' : 'At least ' + minimum + ' characters'}
              />
              <button
                type="button"
                onClick={() => reveal(!visible)}
                aria-label={visible ? 'Hide password' : 'Show password'}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </span>
          </label>
        )}
        {login && !offline && (
          <button
            type="button"
            className="text"
            onClick={(e) => {
              const email = new FormData(e.currentTarget.form!).get('email')
              show('forgot', { email })
            }}
          >
            Forgot password?
          </button>
        )}
        <button type="submit" className="btn dark" disabled={busy}>
          {busy ? 'Working…' : submit}
          <ArrowRight />
        </button>
      </form>
      {step === 'verify' && (
        <button
          type="button"
          className="text"
          onClick={() => show('forgot', { email: item.email })}
        >
          Already registered? Reset password
        </button>
      )}
      {code && (
        <div className="between wrap">
          <button
            className="text"
            disabled={busy || delay > 0}
            onClick={() => action('resend', { email: item.email, purpose: item.purpose })}
          >
            {delay ? 'Resend in ' + delay + 's' : 'Resend code'}
          </button>
          {step !== 'activate' && (
            <button className="text" onClick={() => show(step === 'reset' ? 'forgot' : 'register')}>
              Change email
            </button>
          )}
        </div>
      )}
      <button
        className="text account-switch"
        onClick={() => show(login ? 'register' : 'login', { email: item.email })}
      >
        {login
          ? 'New here? Create an account'
          : register || signup
          ? 'Already registered? Sign in'
          : 'Back to sign in'}
      </button>
    </div>
  )
}
function NameField() {
  return (
    <label>
      Name
      <input
        required
        name="name"
        autoComplete="name"
        minLength={2}
        maxLength={60}
        placeholder="Your full name"
      />
    </label>
  )
}
