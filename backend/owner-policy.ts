import type { Query } from './db.ts'
import { ensure } from './security.ts'

export async function ownerPolicy(q: Query, person: string) {
  const [row] = await q(
    `SELECT
  EXISTS (SELECT 1 FROM members WHERE person=? AND access_level='owner') AS owns,
  EXISTS (SELECT 1 FROM second_factors WHERE person=? AND enabled=1) AS enrolled`,
    person,
    person
  )
  return { owns: !!row.owns, enrolled: !!row.enrolled }
}
export function requiresEnrollment(policy: { owns: boolean; enrolled: boolean }, path: string) {
  if (policy.owns)
    ensure(
      path !== '/api/factor-disable',
      'Workspace owners must keep two-step sign-in enabled.',
      403
    )
  if (policy.enrolled) return false
  if (path === '/api/organization')
    ensure(false, 'Set up two-step sign-in in Account security before creating a workspace.', 403)
  if (!policy.owns) return false
  ensure(
    [
      '/api/home',
      '/api/factor-start',
      '/api/factor-confirm',
      '/api/security',
      '/api/end-others',
    ].includes(path),
    'Set up two-step sign-in before continuing.',
    403
  )
  return true
}
