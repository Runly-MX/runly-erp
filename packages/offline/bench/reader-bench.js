// Browser entry of the local-reader benchmark (run-reader-bench.mjs bundles it with Vite and runs it in
// Chromium). Synthetic contacts only. Measures write (pull), list, search, detail, memory, volume and the
// longest main-thread block while each read runs.
import { RunlyOfflineDatabase } from '../src/db.js'
import { createLocalReader } from '../src/local-reader.js'

const COMPANY = '0190d000-0000-7000-8000-00000000c0de'
const pad = (n) => String(n).padStart(12, '0')
const id = (n) => `0190d000-0000-7000-8000-${pad(n)}`
function contact(n) {
  const iso = new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString()
  return {
    id: id(n), type: n % 3 ? 'person' : 'company', name: `Contacto ${n}`, legalName: n % 3 ? null : `Razon Social ${n} SA de CV`,
    email: `contacto${n}@example.test`, phone: `55${pad(n).slice(-8)}`, taxId: `XAXX${pad(n).slice(-6)}000`, industry: ['Comercio', 'Servicios', 'Manufactura'][n % 3],
    website: null, taxRegime: null, tags: n % 5 ? ['cliente'] : ['cliente', 'mayorista'], enabled: n % 50 !== 0, createdAt: iso, updatedAt: iso, rowVersion: 1,
    channels: [{ id: id(n + 1e9), type: 'email', value: `ventas${n}@example.test` }, { id: id(n + 2e9), type: 'phone', value: `81${pad(n).slice(-8)}` }],
    persons: [{ id: id(n + 3e9), name: `Persona ${n}`, email: null }], addresses: [{ id: id(n + 4e9), street: `Calle ${n}`, city: 'Monterrey' }],
  }
}

async function heap() {
  if (window.gc) window.gc()
  await new Promise((r) => setTimeout(r, 50))
  return performance.memory?.usedJSHeapSize ?? null
}

// Longest gap seen by a 0 ms timer while `fn` runs: how long the UI could not paint or take input.
async function blocking(fn) {
  let last = performance.now(), worst = 0, running = true
  const tick = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; if (running) setTimeout(tick, 0) }
  setTimeout(tick, 0)
  const t0 = performance.now()
  const result = await fn()
  const ms = performance.now() - t0
  running = false
  return { ms: Math.round(ms), blockMs: Math.round(worst), result }
}

window.runBench = async (n) => {
  const name = `reader-bench-${n}-${Date.now()}`
  const db = new RunlyOfflineDatabase(name)
  const heap0 = await heap()
  const t0 = performance.now()
  for (let i = 0; i < n; i += 500) {
    const batch = []
    for (let k = i; k < Math.min(n, i + 500); k++) batch.push({ moduleKey: 'runly.contacts', entityType: 'contact', id: id(k), companyId: COMPANY, dirty: 0, pulledAt: Date.now(), data: contact(k) })
    await db.offline_records.bulkPut(batch)
  }
  const writeMs = Math.round(performance.now() - t0)
  const session = { companyId: COMPANY, userProfile: { permissions: ['contacts.contacts.read'] } }
  const coverage = { syncedAt: new Date().toISOString(), complete: true }
  const reader = createLocalReader({ db, getSession: async () => session, getCoverage: async () => coverage })
  const ask = async (path) => { const res = await reader.respond(reader.match(path)); return { status: res.status, total: (await res.json()).pagination?.total } }
  const list = await blocking(() => ask('/contacts?page=1&pageSize=20'))
  const list2 = await blocking(() => ask('/contacts?page=2&pageSize=20'))
  const search = await blocking(() => ask(`/contacts?search=contacto ${n - 1}&page=1&pageSize=20`))
  const searchMiss = await blocking(() => ask('/contacts?search=zzzz-sin-resultado&page=1&pageSize=20'))
  const sorted = await blocking(() => ask('/contacts?sortBy=name&sortDir=asc&page=1&pageSize=20'))
  const detail = await blocking(() => ask(`/contacts/${id(Math.floor(n / 2))}`))
  const summary = await blocking(() => ask('/contacts/summary'))
  const heap1 = await heap()
  const estimate = await navigator.storage.estimate()
  db.close()
  await new Promise((r) => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = r })
  const pick = (x) => ({ ms: x.ms, blockMs: x.blockMs, status: x.result.status, total: x.result.total })
  return {
    n, writeMs, list: pick(list), listPage2: pick(list2), search: pick(search), searchMiss: pick(searchMiss), sortByName: pick(sorted), detail: pick(detail), summary: pick(summary),
    heapDeltaMb: heap0 && heap1 ? Math.round((heap1 - heap0) / 1048576) : null, storageMb: Math.round((estimate.usage ?? 0) / 1048576),
  }
}
window.benchReady = true
