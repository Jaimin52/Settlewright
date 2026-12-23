import React, { useRef, useEffect } from 'react'
import QRCode from 'qrcode'
import type { Row } from './shared.tsx'

export function Enroll({ item }: { item: Row }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    QRCode.toCanvas(canvas.current, item.uri, { width: 205 }).catch(() => {
      if (canvas.current) canvas.current.hidden = true
    })
  }, [item.uri])
  return (
    <>
      <p>
        Scan with an authenticator app or enter the setup key manually. Confirm your first code
        within 10 minutes.
      </p>
      <canvas className="auth-qr" ref={canvas} aria-label="Authenticator setup QR code" />
      <code className="auth-secret">{item.secret}</code>
      <label>
        6-digit code
        <input
          required
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          maxLength={6}
        />
      </label>
    </>
  )
}
export function FactorCode() {
  return (
    <label>
      Authenticator or recovery code
      <input name="code" autoComplete="one-time-code" required minLength={6} maxLength={32} />
    </label>
  )
}
export function ConfirmPassword() {
  return (
    <label>
      Current password
      <input
        type="password"
        name="current"
        autoComplete="current-password"
        required
        minLength={12}
        maxLength={128}
      />
    </label>
  )
}
