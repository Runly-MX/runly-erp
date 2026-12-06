import { runly } from '../lib/runly'
import { requestWithRetry } from '../lib/withTimeout.js'

// Shared by ActiveCompanyProvider and the boot prefetch in AuthProvider (same cache key, same request).
export const membershipsQueryKey = (authUserId) => ['memberships-me', authUserId]
export const fetchMemberships = (token) =>
  requestWithRetry(() => runly.memberships.me(token), { ms: 10000, label: 'membresias' })
