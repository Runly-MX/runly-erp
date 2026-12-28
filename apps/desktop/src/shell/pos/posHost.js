// F06a: is this browser on a bound Runly POS host? The API decides from the Origin/Host it sees; nothing here
// trusts window.location for anything but "should I ask". A company-bound host also narrows the active company
// (company/ActiveCompanyProvider.jsx), which never replaces the user's own membership.
import { getApiUrl } from '../../lib/runtimeConfig.js'

// Modules the independent shell may open; everything else is outside the commercial surface.
export const POS_SHELL_MODULES = Object.freeze(['runly.pos', 'runly.catalog'])
export const POS_SHELL_HOME = '/app/m/runly.pos'
export const isShellPathAllowed = (pathname) => POS_SHELL_MODULES.some((key) => pathname === `/app/m/${key}` || pathname.startsWith(`/app/m/${key}/`))

let resolved = null

const skipLookup = (host) => !host || host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[')

export function readNativeShell() {
  try { return import.meta.env?.VITE_RUNLY_SHELL === 'pos' || window.__RUNLY_RUNTIME_CONFIG__?.RUNLY_SHELL === 'pos' } catch { return false }
}

export async function resolvePosHost({ fetchImpl = fetch, location = window.location } = {}) {
  if (readNativeShell()) { resolved = { kind: 'native', hostname: location.hostname, company: null }; return resolved }
  if (skipLookup(location.hostname)) return (resolved = null)
  try {
    const response = await fetchImpl(`${getApiUrl()}/public/pos/host`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
    if (!response.ok) return (resolved = null)
    const body = await response.json()
    const data = body?.data
    resolved = data && typeof data.hostname === 'string' ? { kind: data.kind, hostname: data.hostname, company: data.company ?? null } : null
  } catch { resolved = null }
  return resolved
}

export const getPosHost = () => resolved
export const getBoundCompanyId = () => resolved?.company?.id ?? null
export const isPosShell = () => resolved !== null

// Test hook.
export const __setPosHost = (value) => { resolved = value }
