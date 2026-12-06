// F01-E Runly Local SDK. One client contract for the remote API, the offline web store and the packaged native
// runtime. The host supplies `invoke` (a bridge to the trusted runtime); this module never touches SQLite, IndexedDB
// or arbitrary Tauri commands: it can only call the closed COMMANDS list below, and the native side re-checks
// identity, operator session, capability and parameters on every call. Detection is advisory: choosing a mode here
// can never widen what the runtime allows.

export const ENVIRONMENTS = Object.freeze({ NATIVE_APP: 'native-app', WEB_OFFLINE: 'web-offline', WEB_REMOTE: 'web-remote', EDGE: 'edge', NONE: 'none' })

export function detectEnvironment(scope = globalThis) {
  const w = scope.window ?? scope
  if (w.__RUNLY_EDGE__) return ENVIRONMENTS.EDGE // future local server; nothing implements it yet
  const trustedShell = Boolean(w.__TAURI_INTERNALS__) && /^(tauri\.localhost|localhost)$/.test(w.location?.hostname ?? '') && typeof w.runly?.invoke === 'function'
  if (trustedShell) return ENVIRONMENTS.NATIVE_APP
  if (w.indexedDB && w.navigator?.serviceWorker) return ENVIRONMENTS.WEB_OFFLINE
  if (w.location || w.fetch) return ENVIRONMENTS.WEB_REMOTE
  return ENVIRONMENTS.NONE
}

export class LocalSdkError extends Error {
  constructor(code, message, detail) { super(message ?? code); this.code = code; this.detail = detail }
}

// Stable codes for native rejection strings and denied decisions.
const KNOWN = ['PROJECTION_INCOMPLETE', 'NO_OPERATOR', 'NOT_PROVISIONED', 'PREPARATION_ONLY', 'EXPIRED', 'REVOKED', 'STORAGE_FULL', 'DB_BUSY', 'DB_CORRUPT', 'HTTPS_REQUIRED', 'UNREACHABLE', 'CAPABILITY_NOT_GRANTED', 'RUNTIME_NOT_IMPLEMENTED']
export function toSdkError(e) {
  const text = String(e?.message ?? e ?? '')
  const code = KNOWN.find((k) => text.includes(k)) ?? (/HTTP_(\d+)/.exec(text) ? `HTTP_${/HTTP_(\d+)/.exec(text)[1]}` : 'UNKNOWN')
  return new LocalSdkError(code, text)
}

// The only native commands this SDK may invoke, by intent. Everything here is read/status or an app-declared operation.
export const COMMANDS = Object.freeze({
  'device.status': 'identity_status',
  'catalog.search': 'local_catalog_search',
  'sync.status': 'sync_status',
  'sync.run': 'sync_run',
  'history.list': 'local_history',
})

/** Operations a consumer may execute locally. Empty until F02 declares sales: unknown operations fail explicitly. */
export const EXECUTABLE_OPERATIONS = Object.freeze({})

function unwrap(result) {
  if (result && result.ok === false) throw new LocalSdkError(String(result.reason ?? 'DENIED'), `Denied: ${result.reason}`)
  return result
}

export function createNativeAdapter({ invoke, baseUrl }) {
  if (typeof invoke !== 'function') throw new LocalSdkError('NO_BRIDGE', 'The trusted runtime bridge is required')
  const call = async (intent, args) => { try { return unwrap(await invoke(COMMANDS[intent], args)) } catch (e) { throw e instanceof LocalSdkError ? e : toSdkError(e) } }
  return {
    environment: ENVIRONMENTS.NATIVE_APP,
    async capabilities() {
      const s = await call('device.status')
      return { environment: ENVIRONMENTS.NATIVE_APP, appId: s.appId, provisioned: s.provisioned, revoked: Boolean(s.revoked), operator: s.operator ?? null, companyId: s.companyId ?? null, deviceId: s.deviceId ?? null, grantExpiresAt: s.grant?.exp ?? null, storage: s.storage, pending: s.pending ?? 0 }
    },
    async search(query, { limit = 25, after = null } = {}) {
      const r = await call('catalog.search', { query: String(query ?? '').slice(0, 80), limit, after })
      return { items: r.items, next: r.next }
    },
    async syncStatus() { return (await call('sync.status')).status },
    async syncNow() { if (!baseUrl) throw new LocalSdkError('NO_INSTANCE', 'No instance URL configured'); return (await call('sync.run', { baseUrl, real: true })).summary },
    async history(limit = 50) { return (await call('history.list', { limit })).items ?? [] },
    async execute(operation) { throw new LocalSdkError(operation in EXECUTABLE_OPERATIONS ? 'NOT_IMPLEMENTED' : 'NOT_AVAILABLE_OFFLINE', `Operation ${operation} is not available offline`) },
  }
}

/** Remote adapter: the existing online Commerce contract, so the same screen can run without the local runtime. */
export function createRemoteAdapter({ get, outletId }) {
  return {
    environment: ENVIRONMENTS.WEB_REMOTE,
    async capabilities() { return { environment: ENVIRONMENTS.WEB_REMOTE, provisioned: false, operator: null, offline: false } },
    async search(query, { limit = 25 } = {}) {
      const r = await get('/pos/v2/sellables', { outletId, search: String(query ?? ''), page: 1, pageSize: Math.min(limit, 100) })
      return { items: r.data, next: r.pagination?.hasMore ? 'online' : null }
    },
    async syncStatus() { return { online: true } },
    async syncNow() { return { skipped: 'online' } },
    async history() { return [] },
    async execute(operation) { throw new LocalSdkError('NOT_AVAILABLE_OFFLINE', `Operation ${operation} runs through the online API, not this adapter`) },
  }
}

export function createLocalClient({ scope = globalThis, invoke, baseUrl, remote } = {}) {
  const env = detectEnvironment(scope)
  const adapter = env === ENVIRONMENTS.NATIVE_APP ? createNativeAdapter({ invoke: invoke ?? scope.window?.runly?.invoke ?? scope.runly?.invoke, baseUrl }) : remote ?? null
  const need = () => { if (!adapter) throw new LocalSdkError('NO_LOCAL_CAPABILITY', 'This environment has no local or remote adapter'); return adapter }
  return {
    environment: env,
    capabilities: async () => need().capabilities(),
    search: async (q, o) => need().search(q, o),
    syncStatus: async () => need().syncStatus(),
    syncNow: async () => need().syncNow(),
    history: async (n) => need().history(n),
    execute: async (op) => need().execute(op),
    /** Polls the sync status and calls `cb` only when it changed. Returns a stop function. */
    watch(cb, { intervalMs = 5000 } = {}) {
      let last = null, stopped = false
      const tick = async () => {
        if (stopped) return
        try { const s = JSON.stringify(await need().syncStatus()); if (s !== last) { last = s; cb(JSON.parse(s)) } } catch (e) { cb(null, e) }
        if (!stopped) timer = setTimeout(tick, intervalMs)
      }
      let timer = setTimeout(tick, 0)
      return () => { stopped = true; clearTimeout(timer) }
    },
  }
}
