import test from 'node:test'
import assert from 'node:assert/strict'
import { requiresEnrollment } from '../backend/owner-policy.ts'
import { cell } from '../backend/csv.ts'

test('Existing owners must enroll before accessing any workspace data', () => {
  const owner = { owns: true, enrolled: false }
  for (const api of ['home', 'factor-start', 'factor-confirm', 'security', 'end-others']) {
    assert.equal(requiresEnrollment(owner, '/api/' + api), true)
  }
  for (const api of [
    'organization',
    'export',
    'ledger',
    'records',
    'invoice',
    'reconcile',
    'factor-disable',
  ]) {
    assert.throws(() => requiresEnrollment(owner, '/api/' + api), /two-step/)
  }
  assert.throws(
    () => requiresEnrollment({ ...owner, enrolled: true }, '/api/factor-disable'),
    /two-step/
  )
  assert.equal(requiresEnrollment({ ...owner, enrolled: true }, '/api/ledger'), false)
})
test('Personal users can work before enrollment but cannot create an organization', () => {
  const policy = { owns: false, enrolled: false }
  assert.equal(requiresEnrollment(policy, '/api/records'), false)
  assert.throws(() => requiresEnrollment(policy, '/api/organization'), /two-step/)
})
test('CSV cells preserve amounts and delimiters and neutralize formula prefixes', () => {
  for (const prefix of ['=', '+', '-', '@', '  =', '\r', '\t', '\n']) {
    assert.equal(cell(prefix + '1'), '"\'' + prefix + '1"')
  }
  assert.equal(cell(-42), '"-42"')
  assert.equal(cell(null), '""')
  assert.equal(cell('hello, "world"'), '"hello, ""world"""')
})
