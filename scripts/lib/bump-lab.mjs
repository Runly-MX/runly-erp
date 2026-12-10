// Runly Bump lab isolation (F06-AFI-A). Every Bump browser lab runs against a PRIVATE web + API pair. This module makes
// that a checked guarantee instead of a convention:
//   1. prepare: a lab identity (random id, authorised API and web origins, database fingerprint, E2E company) is written
//      to .e2e/bump-lab/identity.json. The shared dev servers (4010/5173, and the .env VITE_RUNLY_API_URL) are refused.
//   2. the private API is started with RUNLY_LAB_ID=<id>; its /health then reports the id and the database fingerprint
//      (apps/api/src/lib/lab-identity.js). The preview's runtime-config.js names the same API and id.
//   3. preflight, before any sign-in: identity file complete and unambiguous, runtime-config.js not empty and pointing at
//      the authorised API with the same id, /health answering with the same id and database. Port numbers alone are
//      never trusted.
//   4. guard, during the run: every browser context aborts HTTP requests and WebSockets to any other origin before they
//      leave the browser, and any API request that carries another company id. The E2E company is pinned in every
//      context (the E2E user also belongs to a real company). Violations fail the lab.
import { randomBytes } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { dbFingerprint } from '../../apps/api/src/lib/lab-identity.js'

export const E2E_COMPANY_ID = '01a104ec-6405-7281-87f3-5f80cef7a306'
const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..')
export const identityPath = () => process.env.BUMP_LAB_IDENTITY ?? join(ROOT, '.e2e', 'bump-lab', 'identity.json')
const ID_RE = /^bump-lab-[0-9a-f]{16}$/
// Read-only static origins the web app loads (fonts). Only GET/HEAD; anything else to them is blocked.
export const STATIC_READONLY = Object.freeze(['https://fonts.googleapis.com', 'https://fonts.gstatic.com'])

export class LabRefused extends Error { constructor(msg) { super(`Laboratorio rechazado: ${msg}`); this.name = 'LabRefused' } }

export function readDotEnv(file = join(ROOT, '.env')) {
  if (!existsSync(file)) return {}
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^["']|["']$/g, '')]))
}

const origin = (u) => { try { const x = new URL(u); return /^(https?|wss?):$/.test(x.protocol) ? x.origin : null } catch { return null } }
const httpOrigin = (u) => origin(String(u).replace(/^ws/, 'http'))

// Origins the labs must never reach: the shared dev pair and whatever the developer .env points the app at.
export function forbiddenOrigins(env = readDotEnv()) {
  const out = new Set()
  for (const host of ['localhost', '127.0.0.1', '[::1]']) for (const port of [4010, 5173]) out.add(`http://${host}:${port}`)
  const dev = httpOrigin(env.VITE_RUNLY_API_URL ?? '')
  if (dev) out.add(dev)
  return out
}

// -> the validated identity, or throws LabRefused. Pure: no network.
export function validateIdentity(id, env = readDotEnv()) {
  if (!id || typeof id !== 'object') throw new LabRefused('no hay identidad de laboratorio (ejecuta: node scripts/bump-lab.mjs prepare)')
  for (const k of ['labId', 'api', 'web', 'db', 'company']) if (!id[k] || typeof id[k] !== 'string') throw new LabRefused(`identidad incompleta: falta ${k}`)
  if (!ID_RE.test(id.labId)) throw new LabRefused('identificador de laboratorio con formato inválido')
  const api = origin(id.api), web = origin(id.web)
  if (!api || api !== id.api || !web || web !== id.web) throw new LabRefused('los destinos deben ser orígenes http(s) exactos, sin rutas')
  if (api === web) throw new LabRefused('la API y la web no pueden ser el mismo origen')
  const bad = forbiddenOrigins(env)
  for (const o of [api, web]) if (bad.has(o)) throw new LabRefused(`${o} es un servidor compartido de desarrollo`)
  if (!Array.isArray(id.aux) || id.aux.some((o) => origin(o) !== o || bad.has(o) || o === api || o === web)) throw new LabRefused('orígenes auxiliares inválidos')
  const supa = origin(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '')
  if (id.kind === 'device-lab') {
    // The device lab owns a disposable database and Supabase on this machine: the developer's must never be its target.
    if (id.db === dbFingerprint(env.DATABASE_URL)) throw new LabRefused('el laboratorio de dispositivos apunta a la base de datos del .env')
    const loop = (o) => /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o)
    if (![api, web, ...id.aux].every(loop) || id.aux.some((o) => o === supa)) throw new LabRefused('el laboratorio de dispositivos solo usa orígenes locales propios')
    if (!id.credentials || typeof id.credentials !== 'string') throw new LabRefused('identidad incompleta: falta credentials')
    return id
  }
  if (id.db !== dbFingerprint(env.DATABASE_URL)) throw new LabRefused('la base de datos del .env actual no es la registrada en la identidad')
  // aux: the Supabase auth origin of the same test instance (from .env), the only other origin the app may reach.
  if (id.aux.some((o) => o !== supa)) throw new LabRefused('un origen auxiliar no es el Supabase del .env actual')
  return id
}

export function prepareIdentity({ api = 'http://localhost:4090', web = 'http://localhost:5290', env = readDotEnv(), file = identityPath() } = {}) {
  const id = { labId: `bump-lab-${randomBytes(8).toString('hex')}`, api: origin(api), web: origin(web), db: dbFingerprint(env.DATABASE_URL), company: env.E2E_COMPANY_ID || E2E_COMPANY_ID, aux: [origin(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '')].filter(Boolean), createdAt: new Date().toISOString() }
  validateIdentity(id, env)
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(id, null, 2)}\n`)
  return id
}

export function loadIdentity(env = readDotEnv(), file = identityPath()) {
  let id = null
  try { id = JSON.parse(readFileSync(file, 'utf8')) } catch { /* missing or unreadable */ }
  return validateIdentity(id, env)
}

export const runtimeConfigSource = (id) => `window.__RUNLY_RUNTIME_CONFIG__ = ${JSON.stringify({ RUNLY_API_URL: id.api, RUNLY_LAB_ID: id.labId })};\n`
// webOrigin: the device lab (F06-FRC) serves a script that derives its origins from location, so the same build works on
// localhost and on the phone's HTTPS name. It is evaluated in an empty sandbox as if loaded from webOrigin: the result is
// exactly what the browser gets there. Nothing from the page can reach Node (no require, process or fetch in scope).
export function parseRuntimeConfig(src, webOrigin = null) {
  const text = String(src ?? '').trim()
  const m = /__RUNLY_RUNTIME_CONFIG__\s*=\s*(\{[\s\S]*?\})\s*;?\s*$/.exec(text)
  if (m) { try { return JSON.parse(m[1]) } catch { /* not a literal: try the derived form */ } }
  if (!webOrigin || !/__RUNLY_RUNTIME_CONFIG__/.test(text)) return null
  try {
    const u = new URL(webOrigin), store = new Map()
    const location = { origin: u.origin, protocol: u.protocol, hostname: u.hostname, host: u.host, port: u.port }
    const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) }
    const window = { location, localStorage }
    runInNewContext(text, { window, location, localStorage }, { timeout: 200 })
    const rc = window.__RUNLY_RUNTIME_CONFIG__
    return rc && typeof rc === 'object' ? JSON.parse(JSON.stringify(rc)) : null
  } catch { return null }
}

// Network preflight. Never signs in, never creates anything. -> { identity, env, guard(context), wrap(browser), violations }
export async function bumpLabPreflight({ fetchImpl = fetch, env = readDotEnv(), file = identityPath() } = {}) {
  const id = loadIdentity(env, file)
  for (const [k, v] of [['E2E_API', process.env.E2E_API], ['E2E_WEB', process.env.E2E_WEB]]) {
    if (v && origin(v) !== (k === 'E2E_API' ? id.api : id.web)) throw new LabRefused(`${k}=${v} no coincide con la identidad (${k === 'E2E_API' ? id.api : id.web}); configuración ambigua`)
  }
  const get = async (url) => { const r = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new LabRefused(`${url} respondió ${r.status}`); return r }
  const rc = parseRuntimeConfig(await (await get(`${id.web}/runtime-config.js`)).text(), id.web)
  if (!rc || !rc.RUNLY_API_URL) throw new LabRefused('runtime-config.js de la vista previa está vacío: la app usaría la API del build o del .env')
  if (origin(rc.RUNLY_API_URL) !== id.api) throw new LabRefused(`la vista previa apunta a ${rc.RUNLY_API_URL}, no a ${id.api}`)
  if (rc.RUNLY_LAB_ID !== id.labId) throw new LabRefused('runtime-config.js pertenece a otro laboratorio')
  await checkLabApi(id, get)
  return createGuard(id, env)
}

async function checkLabApi(id, get) {
  const health = await (await get(`${id.api}/health`)).json().catch(() => null)
  if (!health?.ok || !health.lab) throw new LabRefused(`${id.api} no es una API de laboratorio (sin identidad en /health)`)
  if (health.lab.id !== id.labId) throw new LabRefused(`${id.api} pertenece a otro laboratorio`)
  if (health.lab.db !== id.db) throw new LabRefused(`${id.api} está conectada a otra base de datos`)
}

// Sign-in accounts and company for a lab. The device lab (scripts/bump-device-lab.mjs) writes its own exclusive users,
// created in its disposable database; older private pairs fall back to the shared E2E accounts. -> { company, users }
export function labAccounts(id, env = process.env) {
  if (id.kind === 'device-lab') {
    const c = JSON.parse(readFileSync(id.credentials, 'utf8'))
    if (c.company !== id.company) throw new LabRefused('las credenciales pertenecen a otra empresa de laboratorio')
    return { company: c.company, users: c.users.map(({ identifier, password }) => ({ identifier, password })) }
  }
  const extra = existsSync(join(ROOT, '.e2e', 'bump-f04-users.json')) ? JSON.parse(readFileSync(join(ROOT, '.e2e', 'bump-f04-users.json'), 'utf8')).users : []
  return { company: E2E_COMPANY_ID, users: [{ identifier: env.E2E_USER_EMAIL, password: env.E2E_USER_PASSWORD }, ...extra] }
}

// For Node-only labs (no preview): identity and /health only. -> identity
export async function bumpLabApiCheck({ fetchImpl = fetch, env = readDotEnv(), file = identityPath() } = {}) {
  const id = loadIdentity(env, file)
  await checkLabApi(id, async (url) => { const r = await fetchImpl(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new LabRefused(`${url} respondió ${r.status}`); return r })
  return id
}

export function createGuard(id, env = {}) {
  const violations = []
  const allowed = (u, method = 'GET') => {
    if (/^(data|blob|about):/.test(u)) return true
    const o = httpOrigin(u)
    if (o === id.api || o === id.web || id.aux.includes(o)) return true
    return STATIC_READONLY.includes(o) && (method === 'GET' || method === 'HEAD')
  }
  async function guard(context) {
    // The E2E user is also a member of a real company and a fresh browser opens the first membership: pin the E2E
    // company before the app loads (the company check below blocks anything that still carries another one).
    await context.addInitScript((c) => { try { localStorage.setItem('runly-active-company', c) } catch { /* opaque origin */ } }, id.company)
    await context.route('**/*', (route) => {
      const req = route.request(), url = req.url()
      if (!allowed(url, req.method())) { violations.push({ kind: 'http', url: url.slice(0, 160) }); return route.abort('blockedbyclient') }
      const company = req.headers()['x-runly-company-id']
      if (httpOrigin(url) === id.api && company && company !== id.company) { violations.push({ kind: 'company', url: url.slice(0, 160) }); return route.abort('blockedbyclient') }
      return route.fallback()
    })
    await context.routeWebSocket(() => true, (ws) => {
      if (allowed(ws.url())) return ws.connectToServer()
      violations.push({ kind: 'ws', url: ws.url().slice(0, 160) }); return ws.close({ code: 1008, reason: 'lab guard' })
    })
    return context
  }
  function wrap(browser) {
    const newContext = browser.newContext.bind(browser)
    browser.newContext = async (opts) => guard(await newContext(opts))
    // browser.newPage() makes its own context: route it through the guarded one (closing the page closes that context).
    browser.newPage = async (opts) => { const c = await browser.newContext(opts); const p = await c.newPage(); p.once('close', () => c.close().catch(() => {})); return p }
    return browser
  }
  return { identity: id, env, guard, wrap, violations, allowed }
}
