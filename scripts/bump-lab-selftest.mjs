// Negative tests of the Runly Bump lab isolation (F06-AFI-A), on throwaway local servers only (random ports): a fake
// preview, a fake private API and a decoy standing in for the shared dev API. Reproduces the F06-AVI incident (empty
// runtime-config.js, so the app fell back to the API baked into the build) and every other mismatch, and checks that the
// lab stops before signing in, and that the browser guard keeps HTTP and WebSocket traffic away from the decoy.
//   node scripts/bump-lab-selftest.mjs
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { dbFingerprint } from '../apps/api/src/lib/lab-identity.js'
import { LabRefused, bumpLabPreflight, createGuard, labAccounts, runtimeConfigSource, validateIdentity } from './lib/bump-lab.mjs'

const { WebSocketServer } = createRequire(new URL('../apps/api/package.json', import.meta.url))('ws')
let checks = 0; const failures = []
const check = (name, ok, detail = '') => { checks++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }

function server(handler) {
  const hits = []
  const s = createServer((req, res) => { hits.push(req.url); handler(req, res) })
  const wss = new WebSocketServer({ server: s }); const sockets = []
  wss.on('connection', (ws, req) => { sockets.push(req.url); ws.send('hello') })
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ origin: `http://localhost:${s.address().port}`, hits, sockets, close: () => { wss.close(); s.close() } })))
}

const DB = 'postgresql://lab:pw@db.lab.example:5433/postgres', OTHER_DB = 'postgresql://lab:pw@db.lab.example:5433/elsewhere'
const env = { DATABASE_URL: DB, VITE_RUNLY_API_URL: 'http://localhost:4010', SUPABASE_URL: 'https://auth.lab.example' }
const state = { rc: '', health: null }
const web = await server((req, res) => {
  if (req.url.startsWith('/runtime-config.js')) { res.setHeader('content-type', 'text/javascript'); return res.end(state.rc) }
  res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>lab</title><p>lab</p>')
})
const api = await server((req, res) => { res.setHeader('content-type', 'application/json'); res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', '*'); res.end(JSON.stringify(state.health)) })
const decoy = await server((req, res) => { res.setHeader('access-control-allow-origin', '*'); res.end('{"ok":true,"name":"Runly API"}') })

const dir = mkdtempSync(join(tmpdir(), 'bump-lab-'))
const file = join(dir, 'identity.json')
const id = { labId: 'bump-lab-0123456789abcdef', api: api.origin, web: web.origin, db: dbFingerprint(DB), company: 'company-e2e', aux: ['https://auth.lab.example'] }
writeFileSync(file, JSON.stringify(id))
const good = { ok: true, name: 'Runly API', lab: { id: id.labId, db: id.db } }

// Runs the lab entry the way every script does: preflight first, sign-in only after it.
async function attempt() {
  let signedIn = false
  try { await bumpLabPreflight({ env, file }); signedIn = true; return { signedIn } } catch (e) { return { signedIn, error: e } }
}
async function refused(name, setup, pattern) {
  Object.assign(state, { rc: runtimeConfigSource(id), health: good }, setup)
  const before = decoy.hits.length
  const r = await attempt()
  check(`${name}: refused before sign-in`, r.error instanceof LabRefused && !r.signedIn && pattern.test(r.error.message), r.error?.message ?? 'not refused')
  check(`${name}: decoy untouched`, decoy.hits.length === before)
}

// The F06-AVI incident: the preview's runtime-config.js was empty, so the build's baked API (the dev one) was used.
await refused('incident: empty runtime-config.js', { rc: 'window.__RUNLY_RUNTIME_CONFIG__ = {};\n' }, /vacío/)
await refused('runtime-config.js missing or unparsable', { rc: 'nothing here' }, /vacío/)
await refused('preview pointed at another API (the dev decoy)', { rc: `window.__RUNLY_RUNTIME_CONFIG__ = ${JSON.stringify({ RUNLY_API_URL: decoy.origin, RUNLY_LAB_ID: id.labId })};` }, /apunta a/)
await refused('preview config from another lab', { rc: `window.__RUNLY_RUNTIME_CONFIG__ = ${JSON.stringify({ RUNLY_API_URL: id.api, RUNLY_LAB_ID: 'bump-lab-ffffffffffffffff' })};` }, /otro laboratorio/)
await refused('same port, not a lab API (no identity in /health)', { health: { ok: true, name: 'Runly API' } }, /no es una API de laboratorio/)
await refused('same port, another lab API', { health: { ...good, lab: { id: 'bump-lab-ffffffffffffffff', db: id.db } } }, /otro laboratorio/)
await refused('lab API on another database', { health: { ...good, lab: { id: id.labId, db: dbFingerprint(OTHER_DB) } } }, /otra base de datos/)
process.env.E2E_API = decoy.origin
await refused('E2E_API disagrees with the identity', {}, /ambigua/)
delete process.env.E2E_API
{
  const bad = (name, mutate, pattern) => { let msg = ''; try { validateIdentity({ ...id, ...mutate }, env) } catch (e) { msg = e.message } check(`identity ${name} refused`, pattern.test(msg), msg) }
  bad('missing field', { company: '' }, /incompleta/)
  bad('pointing at the shared dev API (4010)', { api: 'http://localhost:4010' }, /compartido/)
  bad('pointing at the .env API by another name', { api: 'http://127.0.0.1:4010' }, /compartido/)
  bad('with a path instead of an origin', { api: `${api.origin}/v1` }, /orígenes/)
  bad('recorded for another database', { db: dbFingerprint(OTHER_DB) }, /base de datos/)
  bad('with a malformed id', { labId: 'lab' }, /formato/)
  bad('with an extra origin that is not the .env Supabase', { aux: ['https://elsewhere.example'] }, /auxiliar/)
  bad('with the dev API smuggled in as an extra origin', { aux: ['http://localhost:4010'] }, /auxiliares/)
  let msg = ''; try { validateIdentity(null, env) } catch (e) { msg = e.message }
  check('no identity file refused', /no hay identidad/.test(msg), msg)
}
Object.assign(state, { rc: runtimeConfigSource(id), health: good })
check('matching pair accepted', !(await attempt()).error)

// Browser guard: the page tries the decoy over HTTP and WebSocket, and the lab API with another company.
const lab = createGuard(id)
const browser = lab.wrap(await chromium.launch())
const page = await (await browser.newContext()).newPage()
await page.goto(`${web.origin}/`)
const out = await page.evaluate(async ({ decoyOrigin, apiOrigin }) => {
  const tryFetch = (u, h) => fetch(u, { headers: h }).then(() => 'reached', () => 'blocked')
  const tryWs = (u) => new Promise((ok) => { const ws = new WebSocket(u); ws.onmessage = () => ok('reached'); ws.onclose = () => ok('blocked'); setTimeout(() => ok('timeout'), 4000) })
  return {
    decoyHttp: await tryFetch(`${decoyOrigin}/health`),
    decoyWs: await tryWs(decoyOrigin.replace('http', 'ws') + '/games/ws'),
    otherCompany: await tryFetch(`${apiOrigin}/games/bump/rooms`, { 'X-Runly-Company-Id': 'company-real' }),
    labApi: await tryFetch(`${apiOrigin}/health`, { 'X-Runly-Company-Id': 'company-e2e' }),
    labWs: await tryWs(apiOrigin.replace('http', 'ws') + '/games/ws'),
  }
}, { decoyOrigin: decoy.origin, apiOrigin: api.origin })
check('guard: the E2E company is pinned before the app loads', (await page.evaluate(() => localStorage.getItem('runly-active-company'))) === id.company)
check('guard: HTTP to the decoy blocked in the browser', out.decoyHttp === 'blocked')
check('guard: WebSocket to the decoy blocked in the browser', out.decoyWs === 'blocked')
check('guard: API request for another company blocked', out.otherCompany === 'blocked')
check('guard: lab API reachable for the E2E company', out.labApi === 'reached')
check('guard: lab WebSocket reachable', out.labWs === 'reached')
check('guard: the decoy received nothing at all', decoy.hits.length === 0 && decoy.sockets.length === 0, JSON.stringify({ http: decoy.hits.length, ws: decoy.sockets.length }))
check('guard: the lab API never saw the other company request', !api.hits.includes('/games/bump/rooms'))
check('guard: fonts allowed for GET only, nothing else outside the lab', lab.allowed('https://fonts.gstatic.com/s/x.woff2', 'GET') && !lab.allowed('https://fonts.gstatic.com/x', 'POST') && lab.allowed('https://auth.lab.example/auth/v1/user', 'GET') && !lab.allowed('https://elsewhere.example/', 'GET'))
check('guard: violations recorded', lab.violations.map((v) => v.kind).sort().join() === 'company,http,ws', JSON.stringify(lab.violations.map((v) => v.kind)))
await browser.close()

// F06-FRC device lab: its own accounts, and never credentials written for another lab company.
const credFile = join(dir, 'credentials.json')
writeFileSync(credFile, JSON.stringify({ company: 'lab-co', users: [{ label: 'x', identifier: 'a@bump-lab.test', password: 'p' }] }))
check('device lab: accounts come from its own credentials file', labAccounts({ kind: 'device-lab', company: 'lab-co', credentials: credFile }).users[0].identifier === 'a@bump-lab.test')
let crossCompany = null; try { labAccounts({ kind: 'device-lab', company: 'other-co', credentials: credFile }) } catch (e) { crossCompany = e }
check('device lab: credentials for another company are refused', crossCompany instanceof LabRefused)
const devLab = { labId: 'bump-lab-0123456789abcdef', api: 'http://localhost:5481', web: 'http://localhost:5480', company: 'lab-co', aux: ['http://localhost:5482'], kind: 'device-lab', credentials: credFile }
const devEnv = { DATABASE_URL: 'postgresql://u:p@db.example.com:5433/postgres', SUPABASE_URL: 'https://supabase.example.com' }
let sameDb = null; try { validateIdentity({ ...devLab, db: dbFingerprint(devEnv.DATABASE_URL) }, devEnv) } catch (e) { sameDb = e }
check('device lab: refused when it points at the .env database', sameDb instanceof LabRefused)
let remoteAux = null; try { validateIdentity({ ...devLab, db: 'x', aux: ['https://supabase.example.com'] }, devEnv) } catch (e) { remoteAux = e }
check('device lab: refused with a non-local auxiliary origin', remoteAux instanceof LabRefused)
check('device lab: its own disposable database is accepted', validateIdentity({ ...devLab, db: 'x' }, devEnv) === undefined ? false : true)

for (const s of [web, api, decoy]) s.close()
rmSync(dir, { recursive: true, force: true })
console.log(`\n${checks - failures.length}/${checks} checks passed`)
process.exitCode = failures.length ? 1 : 0
