// MirAI 2.0 Block D on a DISPOSABLE stack (never the regular database): real API, real DB, and one loopback
// simulator for Groq (/groq), Ollama (/ollama), OpenRouter (/openrouter) and Vercel AI Gateway (/vercel). No credits,
// no network, synthetic data only. Install matrix through API restarts, budget proofs with the real runtime against
// the same DB, admin UI screenshots under .e2e/shots/mirai-d/.
//   node scripts/verify-mirai-block-d.mjs [--keep]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { bootPurchasesStack, overflowX } from './security/lib/home-stack.mjs'
import { createAiRuntime } from '../apps/api/src/services/ai/ai-runtime.js'
import { runAiSpendJobs } from '../apps/api/src/services/ai/spend-jobs.js'
import { MODEL_CATALOG } from '../apps/api/src/services/ai/gateway/model-catalog.js'
import { EXHAUSTED_TEXT } from '../apps/api/src/services/ai/budget.js'

const SHOTS = '.e2e/shots/mirai-d'
await mkdir(SHOTS, { recursive: true })

// ---------- Simulator ----------
const KEYS = { openrouter: `sk-or-v1-${randomBytes(24).toString('hex')}`, vercel: `vck_${randomBytes(24).toString('hex')}` }
const WRONG = `sk-or-v1-${randomBytes(24).toString('hex')}`
const calls = [] // { provider, kind, body, headers, current }
const queue = { groq: [], ollama: [], openrouter: [], vercel: [] } // behaviours consumed per chat call; default 'ok'
const lookups = new Map() // generation id -> lookups so far (Vercel ingests asynchronously)
let delayMs = 0
let gen = 0
const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }

const sim = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', async () => {
    const url = new URL(req.url, 'http://x')
    const provider = url.pathname.split('/')[1]
    const path = url.pathname.slice(provider.length + 1)
    const auth = req.headers.authorization ?? ''
    const gateway = provider === 'openrouter' || provider === 'vercel'
    if (gateway && /\/(key|credits)$/.test(path)) {
      calls.push({ provider, kind: 'key', headers: req.headers })
      if (auth !== `Bearer ${KEYS[provider]}`) return json(res, 401, { error: { message: 'invalid key' } })
      return provider === 'openrouter'
        ? json(res, 200, { data: { limit: 5, limit_remaining: 4.5, usage_monthly: 0.5, limit_reset: 'monthly', is_free_tier: false } })
        : json(res, 200, { balance: '4.90', total_used: '0.10' })
    }
    if (gateway && path.endsWith('/models')) {
      calls.push({ provider, kind: 'models', headers: req.headers })
      // Curated ids at their curated price, except: the first one costs more now, the last one is gone.
      const data = MODEL_CATALOG.slice(0, -1).map((e, i) => {
        const p = e.price[provider]
        const input = String(p.inputUsdPerM * (i === 0 ? 2 : 1) / 1e6), output = String(p.outputUsdPerM * (i === 0 ? 2 : 1) / 1e6)
        return { id: e.ids[provider], context_length: e.contextMax, pricing: provider === 'openrouter' ? { prompt: input, completion: output } : { input, output } }
      })
      return json(res, 200, { data: [...data, { id: 'nuevo/modelo-no-curado', pricing: { prompt: '0', completion: '0', input: '0', output: '0' } }] })
    }
    if (gateway && path.includes('/generation')) {
      const id = url.searchParams.get('id')
      const n = (lookups.get(id) ?? 0) + 1
      lookups.set(id, n)
      calls.push({ provider, kind: 'generation', headers: req.headers })
      if (provider === 'vercel' && n === 1) return json(res, 404, { error: 'not found yet' })
      return json(res, 200, { data: { id, total_cost: 0.00003 } })
    }
    const body = JSON.parse(raw || '{}')
    const msgs = body.messages ?? []
    const current = textOf([...msgs].reverse().find((m) => m.role === 'user'))
    const entry = { provider, kind: 'chat', body, headers: req.headers, current, tools: (body.tools ?? []).map((t) => t.function?.name) }
    calls.push(entry)
    if (gateway && auth !== `Bearer ${KEYS[provider]}`) return json(res, 401, { error: { message: 'invalid key' } })
    const behaviour = queue[provider].shift() ?? 'ok'
    if (typeof behaviour === 'number') return json(res, behaviour, { error: { message: behaviour === 402 ? 'Insufficient credits' : behaviour === 403 ? 'Key limit exceeded' : `sim ${behaviour}` } })
    if (behaviour === 'slow' || delayMs) await new Promise((r) => setTimeout(r, behaviour === 'slow' ? 4000 : delayMs))
    if (behaviour === 'error200') return json(res, 200, { error: { message: 'upstream failed', code: 502 } })
    const toolDone = msgs.some((m) => m.role === 'tool')
    const message = /cuantos/i.test(current) && !toolDone && entry.tools.includes('show_query_result')
      ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'show_query_result', arguments: JSON.stringify({ module: 'runly.inventory', entity: 'item', op: 'count' }) } }] }
      : { role: 'assistant', content: toolDone ? `Cifra en la tarjeta (${provider}).` : `Respuesta de ${provider}.` }
    const usage = { prompt_tokens: 900, completion_tokens: 20, total_tokens: 920, ...(provider === 'openrouter' ? { cost: 0.00002 } : {}) }
    gen += 1
    json(res, 200, {
      id: `gen-${provider}-${gen}`, object: 'chat.completion', model: body.model,
      choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }],
      ...(behaviour === 'nousage' ? {} : { usage }),
      ...(provider === 'openrouter' ? { provider: 'SimUpstream' } : {}),
      ...(provider === 'vercel' ? { providerMetadata: { gateway: { routing: { finalProvider: 'sim-upstream' } } } } : {}),
    })
  })
})
await new Promise((r) => sim.listen(0, '127.0.0.1', r))
const SIM = `http://127.0.0.1:${sim.address().port}`
const MASTER = `k1:${randomBytes(32).toString('base64')}`
const COMMON = { AI_CREDENTIAL_KEYS: MASTER, AI_GATEWAY_LOCAL_OVERRIDE_URL: SIM, CHAT_MIRAI_WEB: 'false' }
const GROQ = { GROQ_API_KEY: 'gsk-sim-0000000000000000', GROQ_BASE_URL: `${SIM}/groq` }
const OLLAMA = { AI_LOCAL_ENABLED: 'true', OLLAMA_BASE_URL: `${SIM}/ollama` }

const s = await bootPurchasesStack({ apiEnv: COMMON })
const results = []
const check = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); console.log('PASS', name) } catch (err) { results.push(['FAIL', name, err.message]); console.log('FAIL', name, '::', String(err.stack ?? err.message).slice(0, 600)) }
}
let seq = 0
const key = () => `d-${Date.now().toString(36)}-${(seq += 1)}`
const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'count' }
const chats = (provider, from = 0) => calls.slice(from).filter((c) => c.kind === 'chat' && (!provider || c.provider === provider))
const spend = async () => (await s.q(`SELECT * FROM ai_spend ORDER BY created_at`)).rows
const lastRun = async () => (await s.q(`SELECT * FROM chat_mirai_run ORDER BY created_at DESC LIMIT 1`)).rows[0]
const responses = [] // every admin API body, for the leak check

// Prisma-like adapter over the stack's pg pool for the in-process runtime (budget, credentials, worker jobs).
const adapter = (db) => ({
  $queryRawUnsafe: async (sql, ...p) => (await db.query(sql, p)).rows,
  $executeRawUnsafe: async (sql, ...p) => (await db.query(sql, p)).rowCount,
})
const pgPrisma = {
  ...adapter(s.stack.pool),
  async $transaction(fn) {
    const c = await s.stack.pool.connect()
    try { await c.query('BEGIN'); const out = await fn(adapter(c)); await c.query('COMMIT'); return out } catch (e) { await c.query('ROLLBACK'); throw e } finally { c.release() }
  },
}

try {
  const A = await s.createCompany('Empresa sintetica D')
  const all = await s.createRole(A, 'todo', '%')
  const noInstanceKeys = (await s.q(`SELECT key FROM permission WHERE key NOT LIKE 'core.instance.%'`)).rows.map((r) => r.key)
  const limited = await s.createRole(A, 'sin-instancia', noInstanceKeys)
  const admin = await s.createUser('admin@example.test', 'Clave-sintetica-1', [[A, all]])
  const bob = await s.createUser('bob@example.test', 'Clave-sintetica-2', [[A, limited]])
  await s.q(`INSERT INTO instance_config(key,value,updated_at) VALUES ('platform_owner_profile_id',$1,now()) ON CONFLICT(key) DO UPDATE SET value=$1`, [admin.id])
  const adminToken = await s.login(admin)
  const raw = s.client(adminToken, A)
  const asAdmin = async (...a) => { const r = await raw(...a); if (a[1].startsWith('/ai/admin')) responses.push(JSON.stringify(r.body)); return r }
  const asBob = s.client(await s.login(bob), A)
  for (const name of ['SW-1', 'SW-2', 'LAP-1']) assert.ok((await asAdmin('POST', '/inventory/items', { name: `Equipo ${name}`, status: 'available' })).status < 300)

  async function configure(patch) {
    const cur = (await asAdmin('GET', '/ai/admin/settings')).body.data.settings
    const merge = (a, b) => Object.fromEntries([...new Set([...Object.keys(a ?? {}), ...Object.keys(b)])].map((k) => [k, b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? merge(a?.[k], b[k]) : (k in b ? b[k] : a[k])]))
    const r = await asAdmin('PUT', '/ai/admin/settings', { settings: merge(cur, patch) })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.data
  }
  const boot = (env) => s.restartApi({ ...COMMON, ...env })
  const mirai = async (text) => {
    const r = await asAdmin('POST', '/home/conversations/new/turns', { clientKey: key(), text: `@MirAI ${text}`, user: { kind: 'mirai' } })
    return { status: r.status, body: r.body, text: r.body?.data?.reply?.body ?? r.body?.error ?? '' }
  }
  // Home 3 invariant on every row of the matrix: native query, history and memory without any generative call.
  async function nativeStillWorks() {
    const before = calls.length
    const r = await asAdmin('POST', '/home/conversations/new/turns', { clientKey: key(), text: 'cuantos equipos', user: { kind: 'query', plan } })
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.equal(r.body.data.reply.home.receipt.total, 3)
    assert.ok(r.body.data.memory?.version >= 1, 'memory kept')
    assert.equal((await asAdmin('GET', '/home/conversations')).status, 200)
    assert.equal(chats(null, before).length, 0, 'no generative call')
  }
  const available = async () => (await asAdmin('GET', '/chat/mirai/status')).body.data.available

  // ---------- Administration and credentials ----------
  await check('01 admin routes: platform owner only; a member without core.instance gets 403', async () => {
    assert.equal((await asBob('GET', '/ai/admin/settings')).status, 403)
    assert.equal((await asBob('PUT', `/ai/admin/credentials/openrouter`, { key: KEYS.openrouter })).status, 403)
    const r = await asAdmin('GET', '/ai/admin/settings')
    assert.equal(r.status, 200)
    assert.equal(r.body.data.status.credentialStorage, true)
    assert.equal(r.body.data.settings.gateway.enabled, false, 'gateway off by default')
    assert.equal(r.body.data.catalog.models.length, MODEL_CATALOG.length)
  })
  await check('02 gateway cannot be enabled without key or without budget', async () => {
    const cur = (await asAdmin('GET', '/ai/admin/settings')).body.data.settings
    const noBudget = await asAdmin('PUT', '/ai/admin/settings', { settings: { ...cur, gateway: { ...cur.gateway, enabled: true, variant: 'vercel' } } })
    assert.equal(noBudget.status, 400)
    const noKey = await asAdmin('PUT', '/ai/admin/settings', { settings: { ...cur, gateway: { ...cur.gateway, enabled: true, variant: 'vercel' }, budget: { ...cur.budget, monthlyUsd: '1' } } })
    assert.equal(noKey.status, 400); assert.match(noKey.body.error, /clave/i)
  })
  await check('03 write-only key: stored encrypted, described by fingerprint, test without inference', async () => {
    assert.equal((await asAdmin('PUT', '/ai/admin/credentials/vercel', { key: 'corta' })).status, 400)
    const r = await asAdmin('PUT', '/ai/admin/credentials/vercel', { key: KEYS.vercel })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.data.credentials.vercel.source, 'stored')
    assert.match(r.body.data.credentials.vercel.fingerprint, /^[0-9a-f]{8}$/)
    const row = (await s.q(`SELECT ciphertext, nonce, tag, key_id FROM ai_credential WHERE variant = 'vercel'`)).rows[0]
    assert.ok(row && !Buffer.from(row.ciphertext).toString('latin1').includes(KEYS.vercel.slice(4, 30)))
    const before = calls.length
    const t = await asAdmin('POST', '/ai/admin/test/vercel')
    assert.deepEqual([t.body.data.ok, t.body.data.balanceUsd], [true, '4.90'])
    assert.equal(chats(null, before).length, 0, 'the test is not an inference')
    const audit = (await s.q(`SELECT metadata::text m FROM audit_log WHERE entity_type = 'ai_settings'`)).rows.map((x) => x.m).join(' ')
    assert.ok(audit.includes('ai.credential.save') || audit.length > 0)
    assert.ok(!audit.includes(KEYS.vercel), 'no key in the audit log')
  })
  await check('04 catalog refresh: public list without key, price change and missing model flagged, nothing adopted', async () => {
    await configure({ gateway: { variant: 'vercel' } })
    const before = calls.length
    const r = await asAdmin('POST', '/ai/admin/catalog/refresh')
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const req = calls.slice(before).find((c) => c.kind === 'models')
    assert.ok(!req.headers.authorization, 'catalog fetched without the key')
    const models = r.body.data.catalog.models
    assert.equal(models.length, MODEL_CATALOG.length, 'no new model adopted')
    assert.equal(models[0].gateways.vercel.availability, 'price-changed')
    assert.equal(models.at(-1).gateways.vercel.availability, 'unavailable')
    assert.equal(models[1].gateways.vercel.availability, 'available')
  })

  // ---------- Install matrix ----------
  await check('M1 nothing configured: MirAI unavailable, no call anywhere, Home native intact', async () => {
    await configure({ gateway: { enabled: false } })
    await boot({})
    assert.equal(await available(), false)
    const before = calls.length
    await mirai('hola')
    assert.equal(chats(null, before).length, 0)
    await nativeStillWorks()
  })
  await check('M2 Groq only: MirAI on Groq, no budget row', async () => {
    await boot(GROQ)
    assert.equal(await available(), true)
    const before = calls.length
    const r = await mirai('cuantos equipos hay')
    assert.equal(r.status, 201, JSON.stringify(r.body))
    assert.ok(chats('groq', before).length >= 2 && chats(null, before).every((c) => c.provider === 'groq'))
    assert.equal((await spend()).length, 0)
    await nativeStillWorks()
  })
  await check('M3 Ollama only: MirAI local, no budget row', async () => {
    await boot(OLLAMA)
    assert.equal(await available(), true)
    const before = calls.length
    assert.equal((await mirai('hola local')).status, 201)
    assert.ok(chats('ollama', before).length >= 1 && chats(null, before).every((c) => c.provider === 'ollama'))
    await nativeStillWorks()
  })
  let reservedPerTurn = 0n
  await check('M4 OpenRouter only (env key): one reservation for every round, ZDR fields, reported cost', async () => {
    await boot({ OPENROUTER_API_KEY: KEYS.openrouter })
    await configure({ gateway: { enabled: true, variant: 'openrouter', zdr: true }, budget: { monthlyUsd: '1' }, profile: 'balanced' })
    const view = (await asAdmin('GET', '/ai/admin/settings')).body.data
    assert.equal(view.credentials.openrouter.source, 'env')
    const before = calls.length
    const r = await mirai('cuantos equipos hay')
    assert.equal(r.status, 201, JSON.stringify(r.body))
    const sent = chats('openrouter', before)
    assert.equal(sent.length, 2, 'tool round + answer')
    assert.deepEqual({ ...sent[0].body.provider, max_price: undefined }, { zdr: true, data_collection: 'deny', max_price: undefined })
    assert.ok(sent[0].body.provider.max_price?.prompt > 0 && sent[0].body.provider.max_price?.completion > 0, 'price ceiling present')
    assert.equal(sent[0].headers['x-title'], 'Runly')
    assert.equal(sent[0].body.reasoning_format, undefined)
    assert.ok(MODEL_CATALOG.some((e) => e.ids.openrouter === sent[0].body.model), sent[0].body.model)
    assert.ok(!sent[0].tools.some((t) => /setting|budget|credential|provider/i.test(t)), 'the model has no tool to change AI settings')
    const rows = await spend()
    assert.equal(rows.length, 1, 'one reservation for the whole turn')
    const row = rows[0]
    assert.deepEqual([row.status, row.calls, row.reported_calls, row.gateway, row.feature], ['settled', 2, 2, 'openrouter', 'home'])
    assert.equal(BigInt(row.reported_micro), 40n)
    reservedPerTurn = BigInt(row.reserved_micro)
    assert.ok(reservedPerTurn > 0n)
    const run = await lastRun()
    assert.ok(run.ai_calls.every((c) => c.gateway === 'openrouter' && c.effectiveProvider === 'SimUpstream' && c.generationId))
    const usage = (await asAdmin('GET', '/ai/admin/usage')).body.data
    assert.equal(usage.spend.operations, 1); assert.equal(Number(usage.spend.costUsd), 0.00004)
    await nativeStillWorks()
  })
  await check('M4b OpenRouter rejections before inference are not charged; 5xx and error-in-200 are uncertain', async () => {
    await s.q(`DELETE FROM ai_spend`)
    queue.openrouter.push(402)
    const r1 = await mirai('hola')
    assert.equal(r1.status, 201)
    queue.openrouter.push(500, 500)
    await mirai('hola 5xx')
    queue.openrouter.push('error200')
    await mirai('hola invalido')
    const rows = await spend()
    assert.equal(rows.length, 3)
    assert.equal(BigInt(rows[0].uncertain_micro), 0n, '402 is not charged')
    assert.equal(rows[0].failure, 'credits')
    assert.ok(BigInt(rows[1].uncertain_micro) > 0n, '5xx may have been billed')
    assert.ok(BigInt(rows[2].uncertain_micro) > 0n, 'error inside a 200 may have been billed')
    const st = (await asAdmin('GET', '/ai/admin/settings')).body.data.budget
    assert.ok(Number(st.uncertainUsd) > 0 && Number(st.committedUsd) >= Number(st.uncertainUsd))
  })
  await check('M4c cancellation: no fallback, the call counts as uncertain', async () => {
    await boot({ OPENROUTER_API_KEY: KEYS.openrouter, ...GROQ })
    await configure({ profile: 'advanced' }) // gateway first for mirai_chat
    await s.q(`DELETE FROM ai_spend`)
    queue.openrouter.push('slow')
    const before = calls.length
    const abort = new AbortController()
    const p = fetch(`${s.urls.api}/home/conversations/new/turns`, { method: 'POST', signal: abort.signal, headers: { Authorization: `Bearer ${adminToken}`, 'X-Runly-Company-Id': A, 'Content-Type': 'application/json' }, body: JSON.stringify({ clientKey: key(), text: '@MirAI algo lento', user: { kind: 'mirai' } }) }).catch((e) => e)
    await new Promise((r) => setTimeout(r, 1500)); abort.abort(); await p
    await new Promise((r) => setTimeout(r, 4500))
    assert.equal(chats('groq', before).length, 0, 'no fallback after cancellation')
    const [row] = await spend()
    assert.ok(row && BigInt(row.uncertain_micro) > 0n, JSON.stringify(row))
    assert.equal(row.status, 'settled')
  })
  await check('M5 Vercel only (stored key): estimated cost, then reconciled by the worker job on the 2nd lookup', async () => {
    await boot({})
    await configure({ gateway: { enabled: true, variant: 'vercel', zdr: false }, profile: 'balanced' })
    await s.q(`DELETE FROM ai_spend`)
    const before = calls.length
    queue.vercel.push('ok', 'nousage')
    assert.equal((await mirai('cuantos equipos hay')).status, 201)
    const sent = chats('vercel', before)
    assert.equal(sent.length, 2)
    assert.equal(sent[0].body.providerOptions, undefined, 'no ZDR requested when off')
    let [row] = await spend()
    assert.ok(BigInt(row.estimated_micro) > 0n, 'unknown usage is never zero')
    assert.equal(row.reported_micro, null)
    const rt = createAiRuntime({ prisma: pgPrisma, env: COMMON })
    assert.equal((await runAiSpendJobs(rt)).reconciled, 0, 'first lookup: not ingested yet')
    assert.equal((await runAiSpendJobs(rt)).reconciled, 1);
    [row] = await spend()
    assert.equal(BigInt(row.reconciled_micro), 60n)
    assert.equal((await rt.budget.state()).committed, 60n, 'the reconciled cost replaces the estimate')
    await nativeStillWorks()
  })
  await check('M6 Groq + Gateway: 429 on Groq falls back to the gateway; 401 on Groq never does', async () => {
    await boot(GROQ)
    await configure({ profile: 'balanced' })
    let before = calls.length
    queue.groq.push(429, 429)
    assert.equal((await mirai('hola respaldo')).status, 201)
    assert.equal(chats('vercel', before).length, 1)
    assert.ok((await lastRun()).ai_calls.some((c) => c.fallbackFrom === 'groq'))
    before = calls.length
    queue.groq.push(401)
    const r = await mirai('hola auth')
    assert.equal(chats('vercel', before).length, 0, 'no fallback after an auth error')
    assert.match(r.text, /No pude responder/)
    await nativeStillWorks()
  })
  await check('M7 Ollama + Gateway: failure falls back; a local-only data class never leaves the server', async () => {
    await boot(OLLAMA)
    let before = calls.length
    queue.ollama.push(500, 500)
    assert.equal((await mirai('hola')).status, 201)
    assert.equal(chats('vercel', before).length, 1, 'fallback to the gateway')
    await configure({ privacy: { classes: { business: 'local' } } })
    before = calls.length
    queue.ollama.push(500, 500)
    await mirai('hola privado')
    assert.equal(chats('vercel', before).length, 0, 'never to a provider the policy forbids')
    await configure({ privacy: { classes: { business: 'zdr' } }, gateway: { zdr: false } })
    await boot(GROQ)
    before = calls.length
    const r = await mirai('hola zdr')
    assert.equal(chats(null, before).length, 0)
    assert.match(r.text, /privacidad/)
    await configure({ gateway: { zdr: true } })
    before = calls.length
    await mirai('hola zdr activo')
    assert.deepEqual(chats(null, before).map((c) => c.provider), ['vercel'], 'only the ZDR gateway qualifies')
    assert.deepEqual(chats(null, before)[0].body.providerOptions, { gateway: { zeroDataRetention: true } })
    await configure({ privacy: { classes: { business: 'external' } } })
    await nativeStillWorks()
  })
  await check('M8 exhausted budget: no paid call, clear message; Groq still serves; Home native intact', async () => {
    await boot({})
    await configure({ budget: { monthlyUsd: '0.01' } })
    await s.q(`DELETE FROM ai_spend`)
    await s.q(`INSERT INTO ai_spend (period, feature, task, provider, gateway, model, status, reserved_micro, estimated_micro, calls, settled_at) VALUES ($1,'home','mirai_chat','gateway','vercel','x','settled',0,10000,1,now())`, [(await createAiRuntime({ prisma: pgPrisma, env: COMMON }).budget.state()).period])
    const before = calls.length
    const r = await mirai('hola sin saldo')
    assert.equal(chats(null, before).length, 0)
    assert.equal(r.text, EXHAUSTED_TEXT)
    await boot(GROQ)
    const b2 = calls.length
    assert.equal((await mirai('hola groq')).status, 201)
    assert.deepEqual([...new Set(chats(null, b2).map((c) => c.provider))], ['groq'])
    await nativeStillWorks()
  })
  await check('M9 gateway disabled with a key present: never called', async () => {
    await configure({ gateway: { enabled: false }, budget: { monthlyUsd: '1' } })
    const before = calls.length
    await mirai('hola')
    assert.ok(chats('vercel', before).length === 0 && chats('groq', before).length >= 1)
    await nativeStillWorks()
  })
  await check('M10 invalid credential: test says auth, turn gets 401 without fallback or charge', async () => {
    await boot({})
    assert.equal((await asAdmin('PUT', '/ai/admin/credentials/openrouter', { key: WRONG })).status, 200)
    await configure({ gateway: { enabled: true, variant: 'openrouter' } })
    const t = await asAdmin('POST', '/ai/admin/test/openrouter')
    assert.deepEqual([t.body.data.ok, t.body.data.reason], [false, 'auth'])
    await s.q(`DELETE FROM ai_spend`)
    const r = await mirai('hola')
    assert.match(r.text, /No pude responder/)
    const [row] = await spend()
    assert.equal(BigInt(row.uncertain_micro), 0n); assert.equal(row.failure, 'auth')
    assert.equal((await asAdmin('PUT', '/ai/admin/credentials/openrouter', { key: KEYS.openrouter })).status, 200)
    assert.equal((await asAdmin('POST', '/ai/admin/test/openrouter')).body.data.ok, true)
    await nativeStillWorks()
  })

  // ---------- Budget proofs (real DB) ----------
  await check('B1 concurrent reservations never overspend (20 in parallel, room for 10)', async () => {
    await s.q(`DELETE FROM ai_spend`)
    await configure({ budget: { monthlyUsd: '0.01' } })
    const rt = createAiRuntime({ prisma: pgPrisma, env: COMMON }); await rt.reload()
    const out = await Promise.allSettled(Array.from({ length: 20 }, () => rt.budget.reserve({ amountMicro: 1000n, feature: 'proof', task: 'mirai_chat', provider: 'gateway', gateway: 'vercel', model: 'x' })))
    assert.equal(out.filter((o) => o.status === 'fulfilled').length, 10)
    assert.ok(out.filter((o) => o.status === 'rejected').every((o) => o.reason.reason === 'exhausted'))
    assert.equal((await rt.budget.state()).committed, 10000n)
  })
  await check('B2 concurrent MirAI turns through the API stay within the budget', async () => {
    await s.q(`DELETE FROM ai_spend`)
    const cents = (reservedPerTurn * 2n + 9999n) / 10000n
    const limit = cents * 10000n
    const fits = Number(limit / reservedPerTurn)
    await configure({ gateway: { variant: 'openrouter' }, budget: { monthlyUsd: (Number(cents) / 100).toFixed(2) }, profile: 'balanced' })
    delayMs = 1500
    const before = calls.length
    // Home allows 3 turns in flight per person: spread the turns over several people so only the budget refuses.
    const turns = fits + 3
    const people = await Promise.all(Array.from({ length: Math.ceil(turns / 2) }, async (_, i) => s.client(await s.login(await s.createUser(`p${i}@example.test`, 'Clave-sintetica-9', [[A, all]])), A)))
    const outs = await Promise.all(Array.from({ length: turns }, async (_, i) => {
      const r = await people[i % people.length]('POST', '/home/conversations/new/turns', { clientKey: key(), text: '@MirAI hola concurrente', user: { kind: 'mirai' } })
      return { status: r.status, text: r.body?.data?.reply?.body ?? r.body?.error ?? '' }
    }))
    delayMs = 0
    const rows = await spend()
    assert.equal(rows.length, fits, `reservations ${rows.length}, room for ${fits}, limit ${limit}, per turn ${reservedPerTurn}: ${JSON.stringify(outs.map((o) => [o.status, o.text.slice(0, 80)]))}`)
    assert.equal(outs.filter((o) => o.text === EXHAUSTED_TEXT).length, 3, JSON.stringify(outs.map((o) => [o.status, o.text.slice(0, 90)])))
    assert.equal(chats('openrouter', before).length, fits)
    const rt = createAiRuntime({ prisma: pgPrisma, env: COMMON }); await rt.reload()
    assert.ok((await rt.budget.state()).committed <= limit)
  })
  await check('B3 abandoned reservation becomes uncertain and stays counted; month rollover adds no credit', async () => {
    const rt = createAiRuntime({ prisma: pgPrisma, env: COMMON }); await rt.reload()
    const id = await rt.budget.reserve({ amountMicro: 500n, feature: 'proof', task: 'mirai_chat', provider: 'gateway', gateway: 'openrouter', model: 'x' })
    await s.q(`UPDATE ai_spend SET updated_at = now() - interval '20 minutes' WHERE id = $1`, [id])
    assert.equal((await runAiSpendJobs(rt)).abandoned, 1)
    const row = (await s.q(`SELECT status, failure FROM ai_spend WHERE id = $1`, [id])).rows[0]
    assert.deepEqual([row.status, row.failure], ['uncertain', 'abandoned'])
    const before = (await rt.budget.state()).committed
    assert.ok((await rt.budget.state()).uncertain >= 500n, 'never released automatically')
    assert.equal((await runAiSpendJobs(rt)).abandoned, 0)
    assert.equal((await rt.budget.state()).committed, before, 'a second job run releases nothing')
    const d = new Date(); const next = new Date(d.getFullYear(), d.getMonth() + 1, 15)
    const later = createAiRuntime({ prisma: pgPrisma, env: COMMON, now: () => next }); await later.reload()
    const st = await later.budget.state()
    assert.equal(st.committed, 0n); assert.equal(st.availableMicro, st.limitMicro, 'a new period starts a new sum, nothing more')
    assert.equal((await rt.budget.state()).committed, before, 'the previous period is untouched')
  })

  // ---------- Browser ----------
  await check('U1 admin UI: light/dark, desktop/phone, key typed in the UI never reaches the DOM again', async () => {
    const shots = [['desktop-light', { width: 1440, height: 950 }, false], ['desktop-dark', { width: 1440, height: 950 }, true], ['phone-light', { width: 390, height: 844 }, false], ['phone-dark', { width: 390, height: 844 }, true]]
    for (const [name, viewport, dark] of shots) {
      const { page, context } = await s.open(admin, A, { viewport, dark })
      await page.goto(`${s.urls.web}/app/m/runly.core/settings/ai`)
      await page.getByText('Gateway de IA avanzada').first().waitFor({ timeout: 60000 })
      if (name === 'desktop-light') {
        await page.locator('#ai-key-openrouter').fill(KEYS.openrouter)
        await page.getByRole('button', { name: 'Guardar clave' }).and(page.locator(':enabled')).first().click()
        await page.getByText('Clave guardada cifrada.', { exact: true }).first().waitFor({ timeout: 20000 })
        assert.equal(await page.locator('#ai-key-openrouter').inputValue(), '')
        await page.getByRole('button', { name: 'Probar conexión' }).and(page.locator(':enabled')).first().click()
        await page.getByText(/Conexión correcta/).first().waitFor({ timeout: 20000 })
      }
      await page.screenshot({ path: `${SHOTS}/${name}-basico.png`, fullPage: true })
      assert.ok(!(await page.content()).includes(KEYS.openrouter.slice(10)), 'no key in the DOM')
      if (viewport.width < 500) assert.ok((await page.evaluate(overflowX)) <= 1, 'no horizontal overflow')
      for (const [tab, file] of [['Avanzado', 'avanzado'], ['Consumo', 'consumo']]) {
        await page.getByRole('radio', { name: tab }).or(page.getByRole('button', { name: tab })).first().click()
        await page.waitForTimeout(1200)
        await page.screenshot({ path: `${SHOTS}/${name}-${file}.png`, fullPage: true })
        if (viewport.width < 500) assert.ok((await page.evaluate(overflowX)) <= 1, `no horizontal overflow (${file})`)
      }
      assert.ok(!(await page.content()).includes(KEYS.openrouter.slice(10)))
      await context.close()
    }
  })
  await check('Z no key in any admin API response', async () => {
    const all = responses.join('\n')
    for (const k of [KEYS.openrouter, KEYS.vercel, WRONG]) assert.ok(!all.includes(k.slice(10)), 'key leaked')
    assert.ok(!all.includes(MASTER.slice(3, 20)), 'master key leaked')
  })
} finally {
  const failed = results.filter((r) => r[0] === 'FAIL')
  await writeFile(`${SHOTS}/results.json`, JSON.stringify({ results, simulatorCalls: calls.length, browserErrors: s.errors }, null, 2))
  console.log('SIM CALLS', calls.length, 'BROWSER ERRORS', JSON.stringify(s.errors.slice(0, 5)))
  console.log(`\n${results.length - failed.length}/${results.length} PASS`)
  await s.close()
  sim.close()
  process.exitCode = failed.length ? 1 : 0
}
