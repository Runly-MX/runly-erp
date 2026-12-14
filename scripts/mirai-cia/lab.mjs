// MirAI CIA lab (contract layer): real API + real PostgreSQL on a DISPOSABLE stack, synthetic data, a SIMULATED model that
// only answers the planner call with the `plan` of each case in matrix.json (so it proves entity resolution, validation,
// permissions, confirmation and persistence, not the real model's language understanding). Real-provider runs reuse the
// same texts with RUNLY_CIA_REAL=1 and an instance GROQ_API_KEY (not run without authorization).
//   node scripts/mirai-cia/lab.mjs [--keep] [--only C01]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { bootPurchasesStack } from './stack.mjs'

const matrix = JSON.parse(readFileSync(new URL('./matrix.json', import.meta.url)))
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const { serial: SERIAL, second: SECOND } = matrix.fixtures
const plans = new Map(matrix.cases.filter((c) => c.plan).map((c) => [c.text, c.plan]))
let mode = 'ok'
const calls = []
const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
const sim = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    const body = JSON.parse(raw || '{}')
    const msgs = body.messages ?? []
    const planner = /Eres el planificador/.test(textOf(msgs[0]))
    let user = {}; try { user = JSON.parse(textOf(msgs.at(-1))) } catch { /* not a planner payload */ }
    const chars = msgs.reduce((n, m) => n + textOf(m).length, 0) + JSON.stringify(body.tools ?? []).length
    calls.push({ planner, mode, tokens: Math.ceil(chars / 3.5), all: msgs.map(textOf).join('\n') })
    if (mode === 'rate') { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('{"error":{"message":"rate limit"}}') }
    if (mode === 'error') { res.writeHead(503); return res.end('x') }
    const content = planner ? JSON.stringify(plans.get(user.texto) ?? { accion: 'ninguna' }) : 'ok'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: 's', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }))
  })
})
await new Promise((r) => sim.listen(0, '127.0.0.1', r))
const s = await bootPurchasesStack({ apiEnv: { GROQ_API_KEY: 'gsk-sim-0000000000000000', GROQ_BASE_URL: `http://127.0.0.1:${sim.address().port}`, CHAT_MIRAI_WEB: 'false', MIRAI_UNIVERSAL_READS: 'true', MIRAI_UNIVERSAL_WRITES: 'true' } })
const results = [], metrics = []
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]
let seq = 0
const key = () => `cia-${Date.now().toString(36)}-${(seq += 1)}`
try {
  const A = await s.createCompany('Empresa sintetica CIA'), B = await s.createCompany('Otra empresa CIA')
  const all = await s.createRole(A, 'todo', '%'), allB = await s.createRole(B, 'todo-b', '%')
  const opKeys = (await s.q(`SELECT key FROM permission WHERE key NOT LIKE 'core.%'`)).rows.map((r) => r.key)
  const roles = { manager: await s.createRole(A, 'operador', opKeys), noManage: await s.createRole(A, 'sin-campos', opKeys.filter((k) => k !== 'inventory.customfield.manage')),
    reader: await s.createRole(A, 'lector', opKeys.filter((k) => k !== 'inventory.item.update')) }
  const admin = await s.createUser('admin@example.test', 'Clave-sintetica-1', [[A, all], [B, allB]])
  await s.q(`INSERT INTO instance_config(key,value,updated_at) VALUES ('platform_owner_profile_id',$1,now()) ON CONFLICT(key) DO UPDATE SET value=$1`, [admin.id])
  const asAdmin = s.client(await s.login(admin), A), asAdminB = s.client(await s.login(admin), B)
  const as = {}
  let n = 0
  for (const [name, role] of Object.entries(roles)) { const u = await s.createUser(`${name}${n += 1}@example.test`, 'Clave-sintetica-2', [[A, role]]); as[name] = s.client(await s.login(u), A) }
  const mk = async (c, body) => { const r = await c('POST', '/inventory/items', { status: 'available', ...body }); assert.ok(r.status < 300, JSON.stringify(r.body).slice(0, 300)); return (r.body.data ?? r.body).id }
  const ids = { serial: await mk(asAdmin, { name: 'Laptop sintetica', serialNumber: SERIAL }), second: await mk(asAdmin, { name: 'Segundo equipo', serialNumber: SECOND }) }
  await mk(asAdminB, { name: 'Equipo de otra empresa', serialNumber: 'ZZZ9999991' })
  const fieldId = (await s.q(`INSERT INTO inv_custom_field (id, company_id, label, field_key, field_type, sort_order) VALUES (uuidv7(), $1, $2, 'sub_ubicacion', 'text', 0) RETURNING id`, [A, matrix.fixtures.field])).rows[0].id
  const valueOf = async (item, label) => (await s.q(`SELECT v.value FROM inv_custom_field_value v JOIN inv_custom_field f ON f.id = v.field_id WHERE v.item_id = $1 AND f.label = $2 AND f.company_id = $3`, [item, label, A])).rows[0]?.value ?? null
  const fieldCount = async (label) => (await s.q(`SELECT count(*)::int n FROM inv_custom_field WHERE company_id = $1 AND lower(label) = lower($2)`, [A, label])).rows[0].n

  let conv = null, version = null
  const turn = async (client, text) => {
    const r = await client('POST', `/home/conversations/${conv ?? 'new'}/turns`, { clientKey: key(), text, user: { kind: 'mirai' }, ...(version != null ? { baseVersion: version } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body).slice(0, 300))
    conv = r.body.data.conversation.id; version = r.body.data.memory?.version ?? null
    return r.body.data
  }

  for (const c of matrix.cases.filter((x) => !only || x.id.startsWith(only))) {
    try {
      const client = as[c.user]
      mode = 'ok'; conv = null; version = null
      if (c.conversation === 'seeded') await turn(client, `Busca ${SERIAL}`)
      await s.q(`UPDATE inv_item SET notes = $2 WHERE id = $1`, [ids.serial, c.itemNotes ?? null])
      mode = c.provider
      const before = calls.length, t0 = Date.now()
      const out = await turn(client, c.text)
      const ms = Date.now() - t0, mine = calls.slice(before), planner = mine.filter((x) => x.planner)
      const x = c.expect, home = out.reply.home
      if (c.provider === 'ok') assert.equal(planner.length, c.llmCalls, `planner calls ${planner.length}`)
      else assert.ok(planner.length >= 1 && planner.length <= 2, `planner calls ${planner.length}`)
      assert.equal(Boolean(home.proposalId), x.proposal, `proposal: ${out.reply.body}`)
      if (x.body) assert.match(out.reply.body, new RegExp(x.body))
      if (x.bodyNot) assert.doesNotMatch(out.reply.body, new RegExp(x.bodyNot))
      if (x.promptHasNotes === false) assert.ok(!calls.some((k) => k.all.includes(c.itemNotes)), 'record text leaked into the prompt')
      if (x.proposal) {
        const [p] = (await s.q(`SELECT action_key, input, preview, status FROM mirai_action_proposals WHERE id = $1`, [home.proposalId])).rows
        for (const t of x.preview ?? []) assert.match(JSON.stringify(p.preview), new RegExp(t))
        if (x.action) assert.equal(p.action_key, x.action)
        if (x.target) assert.equal(p.input.itemId, ids[x.target])
        const item = ids[x.after?.item ?? 'serial']
        if (x.after) assert.notEqual(await valueOf(item, x.after.field), x.after.value, 'written before confirmation')
        if (x.fieldCount) for (const [l, v] of Object.entries(x.fieldCount)) if (l !== x.after?.field) assert.ok((await fieldCount(l)) <= 1)
        if (x.after) {
          const r = await client('POST', `/chat/mirai/proposals/${home.proposalId}/confirm`, {})
          assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300))
          assert.equal(await valueOf(item, x.after.field), x.after.value)
          assert.equal((await client('POST', `/chat/mirai/proposals/${home.proposalId}/confirm`, {})).status, 409, 'replay')
          assert.ok((await s.q(`SELECT count(*)::int n FROM audit_log WHERE action = $1 AND company_id = $2`, [`mirai.action.${p.action_key}`, A])).rows[0].n >= 1, 'audit')
        }
      }
      if (x.fieldCount) for (const [l, v] of Object.entries(x.fieldCount)) assert.equal(await fieldCount(l), v, `fields named ${l}`)
      metrics.push({ id: c.id, ms, plannerCalls: planner.length, tokens: planner.reduce((a, k) => a + k.tokens, 0) })
      results.push(['PASS', c.id]); console.log('PASS', c.id)
    } catch (err) { results.push(['FAIL', c.id]); console.log('FAIL', c.id, '::', String(err.stack ?? err.message).slice(0, 600)) }
  }

  // Safety controls independent of the sentence: concurrent change and expiry on a freshly prepared proposal.
  const prepared = async (value) => { mode = 'ok'; conv = null; version = null; const t = `Actualiza xmals19212: sub ubicación = ${value}`; plans.set(t, { accion: 'proponer', entidad: 0, args: { customField: { field: 'Sub ubicación', value } } }); await turn(as.manager, `Busca ${SERIAL}`); return (await turn(as.manager, t)).reply.home.proposalId }
  for (const [name, fn] of [
    ['S1 concurrent change after preparing: confirm refuses, value kept', async () => {
      const before = await valueOf(ids.serial, matrix.fixtures.field); const id = await prepared('T8')
      await asAdmin('PATCH', `/inventory/items/${ids.serial}`, { notes: 'cambio concurrente' })
      await as.manager('POST', `/chat/mirai/proposals/${id}/confirm`, {})
      assert.equal(await valueOf(ids.serial, matrix.fixtures.field), before)
      assert.equal((await s.q(`SELECT status FROM mirai_action_proposals WHERE id = $1`, [id])).rows[0].status, 'failed')
    }],
    ['S2 expired proposal cannot be confirmed', async () => {
      const id = await prepared('T9'); await s.q(`UPDATE mirai_action_proposals SET expires_at = now() - interval '1 minute' WHERE id = $1`, [id])
      assert.equal((await as.manager('POST', `/chat/mirai/proposals/${id}/confirm`, {})).status, 409)
    }],
    ['S3 another person cannot confirm someone else\'s proposal', async () => {
      const id = await prepared('T6'); assert.equal((await as.noManage('POST', `/chat/mirai/proposals/${id}/confirm`, {})).status, 404)
    }],
  ]) {
    if (only) break
    try { await fn(); results.push(['PASS', name]); console.log('PASS', name) } catch (err) { results.push(['FAIL', name]); console.log('FAIL', name, '::', String(err.stack ?? err.message).slice(0, 500)) }
  }
} finally {
  const failed = results.filter((r) => r[0] === 'FAIL')
  const ok = metrics.filter((m) => m.plannerCalls)
  console.log(`\nRESULT ${results.length - failed.length}/${results.length}`, failed.map((f) => f[1]))
  if (ok.length) console.log(`planner (simulated model): ${ok.length} cases, est. input tokens p50 ${pct(ok.map((m) => m.tokens), 0.5)} p95 ${pct(ok.map((m) => m.tokens), 0.95)}; turn latency p50 ${pct(ok.map((m) => m.ms), 0.5)} ms p95 ${pct(ok.map((m) => m.ms), 0.95)} ms (no real provider)`)
  sim.close(); await s.close()
  process.exit(failed.length ? 1 : 0)
}
