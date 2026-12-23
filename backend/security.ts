import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Query, Row } from './db.ts'
export const token = () => randomBytes(32).toString('base64url')
export const code = (prefix: string) => prefix + '-' + randomBytes(8).toString('hex').toUpperCase()
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export class Fault extends Error {
  status: number
  constructor(status: number, msg: string) {
    super(msg)
    this.status = status
  }
}
export function ensure(ok: unknown, msg = 'Resource unavailable', status = 400): asserts ok {
  if (!ok) throw new Fault(status, msg)
}
export function input(v: unknown, max = 100, min = 1) {
  ensure(
    typeof v === 'string' && v.trim().length >= min && v.trim().length <= max,
    'Check the length of your input'
  )
  return v.trim()
}
export function paise(v: unknown, signed = false) {
  const s = input(v, 13)
  ensure(/^-?\d{1,9}(\.\d{1,2})?$/.test(s), 'Enter an INR amount with up to two decimal places')
  const [a, b = ''] = s.replace('-', '').split('.')
  const n = (Number(a) * 100 + Number(b.padEnd(2, '0'))) * (s.startsWith('-') ? -1 : 1)
  ensure(signed || n >= 100, 'Minimum invoice amount is ₹1')
  return n
}
function derive(p: string, s: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(p, s, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  )
}
export function accountEmail(value: unknown) {
  const email = input(value, 254).toLowerCase()
  ensure(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Enter a valid email')
  return email
}
export async function passwordHash(password: unknown, min = 12) {
  ensure(
    typeof password === 'string' && password.length >= min && password.length <= 128,
    'Use ' + min + '–128 characters for the password'
  )
  const salt = token()
  return salt + ':' + (await derive(password, salt)).toString('hex')
}
export async function credentials(q: Query, b: Row, register: boolean) {
  const email = accountEmail(b.email)
  ensure(
    typeof b.password === 'string' && b.password.length >= 12 && b.password.length <= 128,
    'Use 12–128 characters for the password'
  )
  if (register) {
    const name = input(b.name, 60, 2)
    const hash = await passwordHash(b.password)
    const [row] = await q(
      'INSERT INTO users VALUES (?,?,?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
      code('USR'),
      email,
      name,
      hash,
      Date.now()
    )
    ensure(row, 'Account unavailable. Try signing in.', 409)
    return { id: row.id as string, hash }
  }
  const [row] = await q('SELECT id,password_hash FROM users WHERE email=?', email)
  const [salt, hash] = String(row?.password_hash || 'missing:').split(':')
  const result = await derive(b.password, salt)
  ensure(
    hash?.length === 128 && timingSafeEqual(result, Buffer.from(hash, 'hex')),
    'Check your email and password',
    401
  )
  return { id: row.id as string, hash: row.password_hash as string }
}
export async function role(q: Query, org: string, person: string, access = 'viewer') {
  const [r] = await q('SELECT access_level FROM members WHERE org=? AND person=?', org, person)
  const levels = ['viewer', 'analyst', 'owner']
  ensure(
    r && levels.indexOf(r.access_level) >= levels.indexOf(access),
    'You do not have permission for this workspace',
    403
  )
  return r.access_level as string
}
