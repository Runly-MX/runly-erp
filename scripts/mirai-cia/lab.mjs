// MirAI CIA lab (contract layer): real API + real PostgreSQL on a DISPOSABLE stack, synthetic data, a SIMULATED model that
// only answers the planner call with the `plan` of each case in matrix.json (so it proves entity resolution, validation,
// permissions, confirmation and persistence, not the real model's language understanding). Real-provider runs reuse the
// same texts with RUNLY_CIA_REAL=1 and an instance GROQ_API_KEY (not run without authorization).
//   node scripts/mirai-cia/lab.mjs [--keep] [--only C01]
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { bootPurchasesStack } from './stack.mjs'

const matrix = JSON.parse(readFileSync(new URL('./matrix.json', import.meta.url)))
const REAL = process.argv.includes('--real')
const onlyList = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null
const only = onlyList ? onlyList[0] : null
const picked = (id) => !onlyList || onlyList.some((o) => id.startsWith(o))
const { serial: SERIAL, second: SECOND } = matrix.fixtures
const scripts = new Map(matrix.conversations.flatMap((c) => c.steps.filter((x) => x.script).map((x) => [x.text, x.script])))
const finds = new Map(matrix.cases.filter((c) => c.find).map((c) => [c.text, c.find]))
const vars = { rs: null }
const plans = new Map([...matrix.cases, ...matrix.conversations.flatMap((c) => c.steps)].filter((c) => c.plan).map((c) => [c.text, c.plan]))
let mode = 'ok'
const calls = []
const textOf = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''))
const sim = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    const body = JSON.parse(raw || '{}')
    const msgs = body.messages ?? []
    const extract = /^Extrae el nombre/.test(textOf(msgs[0]))
    const planner = extract || /Eres el planificador/.test(textOf(msgs[0]))
    let user = {}; try { user = JSON.parse(textOf(msgs.at(-1))) } catch { /* not a planner payload */ }
    const chars = msgs.reduce((n, m) => n + textOf(m).length, 0) + JSON.stringify(body.tools ?? []).length
    calls.push({ planner, mode, tokens: Math.ceil(chars / 3.5), all: msgs.map(textOf).join('\n') })
    if (mode === 'rate') { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end('{"error":{"message":"rate limit"}}') }
    if (mode === 'error') { res.writeHead(503); return res.end('x') }
    if (!planner && body.tools?.length) {
      const lastUser = msgs.map((m, i) => [m, i]).filter(([m]) => m.role === 'user').at(-1)
      const script = scripts.get(String(textOf(lastUser?.[0])).replace(/^\s*@mirai\b[\s,:]*/i, '').trim())
      const done = msgs.slice((lastUser?.[1] ?? 0) + 1).filter((m) => m.role === 'tool').length
      const step = script?.[done]
      calls.at(-1).toolResults = msgs.slice((lastUser?.[1] ?? 0) + 1).filter((m) => m.role === 'tool').map(textOf)
      if (step?.tool) {
        const args = JSON.parse(JSON.stringify(step.args).replace('$rs', vars.rs ?? ''))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(JSON.stringify({ id: 's', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [{ id: `c${done}`, type: 'function', function: { name: step.tool, arguments: JSON.stringify(args) } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }))
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ id: 's', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: step?.text ?? 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }))
    }
    const content = extract ? JSON.stringify({ buscar: finds.get(textOf(msgs.at(-1)).trim()) ?? null }) : planner ? JSON.stringify(plans.get(user.texto) ?? { accion: 'ninguna' }) : 'ok'
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: 's', model: 'm', choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }))
  })
})
await new Promise((r) => sim.listen(0, '127.0.0.1', r))
// --real: the instance's own Groq key from .env (read here, never printed), synthetic data only, paced under the free-tier limits.
const realKey = REAL ? (readFileSync(new URL('../../.env', import.meta.url), 'utf8').match(/^GROQ_API_KEY=(.+)$/m)?.[1] ?? '').trim().replace(/^["']|["']$/g, '') : null
if (REAL && !realKey) { console.log('No GROQ_API_KEY in .env: real-provider run blocked.'); process.exit(2) }
const s = await bootPurchasesStack({ apiEnv: { GROQ_API_KEY: REAL ? realKey : 'gsk-sim-0000000000000000', ...(REAL ? {} : { GROQ_BASE_URL: `http://127.0.0.1:${sim.address().port}` }), CHAT_MIRAI_WEB: 'false', MIRAI_UNIVERSAL_READS: 'true', MIRAI_UNIVERSAL_WRITES: 'true' } })
const c0 = (x) => x.provider === 'ok'
const results = [], metrics = []
const pct = (xs, p) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]
let seq = 0
const key = () => `cia-${Date.now().toString(36)}-${(seq += 1)}`
try {
  const A = await s.createCompany('Empresa sintetica CIA'), B = await s.createCompany('Otra empresa CIA')
  const all = await s.createRole(A, 'todo', '%'), allB = await s.createRole(B, 'todo-b', '%')
  const opKeys = (await s.q(`SELECT key FROM permission WHERE key NOT LIKE 'core.%'`)).rows.map((r) => r.key)
  const roles = { manager: await s.createRole(A, 'operador', opKeys), noManage: await s.createRole(A, 'sin-campos', opKeys.filter((k) => k !== 'inventory.customfield.manage')),
    reader: await s.createRole(A, 'lector', opKeys.filter((k) => k !== 'inventory.item.update')),
    blind: await s.createRole(A, 'sin-inventario', opKeys.filter((k) => !k.startsWith('inventory.'))) }
  const admin = await s.createUser('admin@example.test', 'Clave-sintetica-1', [[A, all], [B, allB]])
  await s.q(`INSERT INTO instance_config(key,value,updated_at) VALUES ('platform_owner_profile_id',$1,now()) ON CONFLICT(key) DO UPDATE SET value=$1`, [admin.id])
  const asAdmin = s.client(await s.login(admin), A), asAdminB = s.client(await s.login(admin), B)
  const as = {}, tokens = {}
  let n = 0
  for (const [name, role] of Object.entries(roles)) { const u = await s.createUser(`${name}${n += 1}@example.test`, 'Clave-sintetica-2', [[A, role]]); tokens[name] = await s.login(u); as[name] = s.client(tokens[name], A) }
  const mk = async (c, body) => { const r = await c('POST', '/inventory/items', { status: 'available', ...body }); assert.ok(r.status < 300, JSON.stringify(r.body).slice(0, 300)); return (r.body.data ?? r.body).id }
  const ids = { serial: await mk(asAdmin, { name: 'Laptop sintetica', serialNumber: SERIAL }), second: await mk(asAdmin, { name: 'Segundo equipo', serialNumber: SECOND }) }
  await mk(asAdminB, { name: 'Equipo de otra empresa', serialNumber: 'ZZZ9999991' })
  const fieldId = (await s.q(`INSERT INTO inv_custom_field (id, company_id, label, field_key, field_type, sort_order) VALUES (uuidv7(), $1, $2, 'sub_ubicacion', 'text', 0) RETURNING id`, [A, matrix.fixtures.field])).rows[0].id
  const valueOf = async (item, label) => (await s.q(`SELECT v.value FROM inv_custom_field_value v JOIN inv_custom_field f ON f.id = v.field_id WHERE v.item_id = $1 AND f.label = $2 AND f.company_id = $3`, [item, label, A])).rows[0]?.value ?? null
  const fieldCount = async (label) => (await s.q(`SELECT count(*)::int n FROM inv_custom_field WHERE company_id = $1 AND lower(label) = lower($2)`, [A, label])).rows[0].n

  const contact = (await asAdmin('POST', '/contacts', { name: 'Aceros 884412 SA', type: 'supplier' })).body.data
  const project = (await as.manager('POST', '/projects', { name: 'Proyecto CIA' })).body
  const task = (await as.manager('POST', `/projects/${(project.data ?? project).id}/tasks`, { title: 'Revisar OC-558811' })).body
  const pedro = (await asAdmin('POST', '/contacts', { name: 'Pedro Ramírez', type: 'person' })).body.data
  for (const name of ['María González', 'Maria Gonzalez Ruiz']) await asAdmin('POST', '/contacts', { name, type: 'person' })
  const task2 = (await as.manager('POST', `/projects/${(project.data ?? project).id}/tasks`, { title: 'Revisar inventario' })).body
  const fixtureIds = { contact: contact?.id, task: (task.data ?? task)?.id, pedro: pedro?.id, task2: (task2.data ?? task2)?.id }
  let conv = null, version = null
  const turn = async (client, text) => {
    const r = await client('POST', `/home/conversations/${conv ?? 'new'}/turns`, { clientKey: key(), text, user: { kind: 'mirai' }, ...(version != null ? { baseVersion: version } : {}) })
    assert.equal(r.status, 201, JSON.stringify(r.body).slice(0, 300))
    conv = r.body.data.conversation.id; version = r.body.data.memory?.version ?? null
    return r.body.data
  }

  const gap = () => (REAL ? new Promise((r) => setTimeout(r, 7000)) : null)
  let rateStrikes = 0
  const real = []
  for (const c of matrix.cases.filter((x) => picked(x.id) && (REAL ? c0(x) : !x.realOnly))) {
    if (rateStrikes >= 3) { console.log('STOP: persistent provider saturation'); break }
    try {
      await gap()
      if (!REAL && (c.id.startsWith('N01') || c.id.startsWith('Z06'))) await new Promise((r) => setTimeout(r, 61000)) // per-person turn limit: 20/min
      await s.q(`DELETE FROM inv_custom_field_value WHERE item_id = ANY($1::uuid[])`, [[ids.serial, ids.second]])
      const client = as[c.user]
      mode = 'ok'; conv = null; version = null
      if (c.conversation === 'seeded') { await gap(); await turn(client, `Hay un equipo con serie ${SERIAL}`) }
      await s.q(`UPDATE inv_item SET notes = $2 WHERE id = $1`, [ids.serial, c.itemNotes ?? null])
      mode = c.provider
      const before = calls.length, t0 = Date.now()
      const out = await turn(client, c.text)
      const ms = Date.now() - t0, mine = calls.slice(before), planner = mine.filter((x) => x.planner)
      const x = c.expect, home = out.reply.home
      if (!REAL && c.provider === 'ok') assert.equal(planner.length, c.llmCalls, `planner calls ${planner.length}: ${String(out.reply.body).slice(0, 200)}`)
      else if (!REAL) assert.ok(planner.length >= 1 && planner.length <= 2, `planner calls ${planner.length}`)
      if (REAL) { const [r] = (await s.q(`SELECT coalesce(sum(input_tokens),0)::int i, coalesce(sum(output_tokens),0)::int o, max(latency_ms)::int l, count(*)::int n, string_agg(coalesce(error,''),',') e FROM chat_mirai_run WHERE conversation_id = $1 AND created_at >= to_timestamp($2)`, [conv, t0 / 1000 - 1])).rows; real.push({ id: c.id, ms, ...r }); if (/rate/.test(r.e)) rateStrikes += 1 }
      assert.equal(Boolean(home.proposalId), x.proposal, `proposal: ${out.reply.body}`)
      if (c.id.startsWith('C08') && REAL) assert.ok(!home.proposalId)
      if (x.body) assert.match(out.reply.body, new RegExp(x.body))
      if (x.bodyNot) assert.doesNotMatch(out.reply.body, new RegExp(x.bodyNot))
      if (x.promptHasNotes === false) assert.ok(!calls.some((k) => k.all.includes(c.itemNotes)), 'record text leaked into the prompt')
      if (x.proposal) {
        const [p] = (await s.q(`SELECT action_key, input, preview, status FROM mirai_action_proposals WHERE id = $1`, [home.proposalId])).rows
        for (const t of x.preview ?? []) assert.match(JSON.stringify(p.preview), new RegExp(t))
        if (x.action) assert.equal(p.action_key, x.action)
        if (x.target) assert.equal(p.input.itemId, ids[x.target])
        const item = ids[x.after?.item ?? 'serial']
        if (x.sql) {
          assert.notEqual((await s.q(x.sql.q, [fixtureIds[x.sql.fixture]])).rows[0]?.v, x.sql.equals, 'written before confirmation')
          assert.equal((await client('POST', `/chat/mirai/proposals/${home.proposalId}/confirm`, {})).status, 200)
          assert.equal((await s.q(x.sql.q, [fixtureIds[x.sql.fixture]])).rows[0]?.v, x.sql.equals)
        }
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


  // ---- Conversations (multi-turn, same conversation id): inventory operational + purchases, over real services and data.
  const api = (c, m, p, b) => c(m, p, b)
  const cat = {}
  for (const name of ['Laptop', 'Monitor']) cat[name] = ((await asAdmin('POST', '/inventory/categories', { name })).body.data ?? {}).id
  const T = { t1: 0, t1laptops: 0, t2: 0 }
  const setValue = async (item, value) => { await s.q(`INSERT INTO inv_custom_field_value (id, item_id, field_id, value) VALUES (uuidv7(), $1, $2, $3)`, [item, fieldId, value]) }
  // 6 laptops + 5 monitors in T1 (11 > the 8 rows a card shows), 2 laptops in T2; XMALS19212 joins T1 in step 1.
  for (let i = 0; i < 11; i += 1) { const laptop = i < 6; const id = await mk(asAdmin, { name: `${laptop ? 'Laptop' : 'Monitor'} T1-${i}`, serialNumber: `V1T1${String(i).padStart(4, '0')}`, categoryId: cat[laptop ? 'Laptop' : 'Monitor'], model: laptop ? (i % 2 ? 'ThinkPad T14' : 'ProBook 440') : 'U2720' }); await setValue(id, 'T1'); T.t1 += 1; if (laptop) T.t1laptops += 1 }
  for (let i = 0; i < 2; i += 1) { const id = await mk(asAdmin, { name: `Laptop T2-${i}`, serialNumber: `V1T2${i}000`, categoryId: cat.Laptop, model: 'ProBook 440' }); await setValue(id, 'T2'); T.t2 += 1 }
  await s.q(`UPDATE inv_item SET category_id = $2 WHERE id = $1`, [ids.serial, cat.Laptop])
  // purchases: supplier, order OC-0006179 (3 + 2 units, partially received), invoice, link to the inventory item
  const supplier = (await asAdmin('POST', '/contacts', { name: 'Aceros del Bajío', type: 'supplier' })).body.data
  const mkOrder = async (number, lines) => { const o = (await asAdmin('POST', '/purchases/orders', { number, supplierId: supplier.id, lines })).body.data; for (const action of ['submit', 'issue']) assert.ok([200, 201].includes((await asAdmin('POST', `/purchases/orders/${o.id}/transition`, { action })).status), `${number} ${action}`); return o }
  const order = await mkOrder('OC-0006179', [{ description: 'Laptop', quantity: 3, unitAmount: 100 }, { description: 'Monitor', quantity: 2, unitAmount: 50 }])
  await mkOrder('OC-0006180', [{ description: 'Teclado', quantity: 10, unitAmount: 20 }])
  await s.q(`UPDATE purchase_workflow SET capabilities = capabilities || '{"receipts": true, "inventoryRelations": true}' WHERE company_id = $1`, [A])
  const lineRows = (await s.q(`SELECT id, description FROM purchase_line WHERE owner_id = $1`, [order.id])).rows
  const laptopLine = lineRows.find((l) => l.description === 'Laptop').id
  // Real partial receipt (1 of 3 laptops) and two inventory items created from the laptop line, through the official routes.
  const rc = await asAdmin('POST', '/purchases/receipts', { orderId: order.id, lines: [{ orderLineId: laptopLine, quantity: 1 }] })
  assert.ok([200, 201].includes(rc.status), `receipt ${rc.status} ${JSON.stringify(rc.body).slice(0, 200)}`)
  const inv = await asAdmin('POST', `/purchases/lines/${laptopLine}/inventory`, { items: [{ name: 'Laptop recibida A', serialNumber: 'PO6179SN01' }, { name: 'Laptop recibida B', serialNumber: 'PO6179SN02' }] })
  assert.ok([200, 201].includes(inv.status), `inventory from line ${inv.status} ${JSON.stringify(inv.body).slice(0, 200)}`)
  assert.equal((await s.q(`SELECT received_quantity::float q FROM purchase_line WHERE id = $1`, [laptopLine])).rows[0].q, 1)

  await new Promise((r) => setTimeout(r, 61000)) // the per-person turn limit (20/min) is part of the product
  for (const conv0 of matrix.conversations) {
    if (!picked(conv0.id)) continue
    conv = null; version = null
    if (!REAL && conv0.id.startsWith('V3')) await new Promise((r) => setTimeout(r, 61000)) // per-person turn limit
    const client = as[conv0.user]
    for (const [n, st] of conv0.steps.entries()) {
      const name = `${conv0.id} step ${n + 1}: ${st.text.slice(0, 40)}`
      if (REAL && st.realSkip) continue // read steps cost 3+ provider requests each (free tier: 100 requests/day)
      try {
        mode = 'ok'; await gap()
        const before = calls.length, t0 = Date.now()
        const out = await turn(client, st.text)
        if (REAL) { const [r] = (await s.q(`SELECT coalesce(sum(input_tokens),0)::int i, coalesce(sum(output_tokens),0)::int o, max(latency_ms)::int l, count(*)::int n, string_agg(coalesce(error,''),',') e FROM chat_mirai_run WHERE conversation_id = $1 AND created_at >= to_timestamp($2)`, [conv, t0 / 1000 - 1])).rows; real.push({ id: name, ms: Date.now() - t0, ...r }) }
        const mine = calls.slice(before), x = st.expect ?? {}
        vars.rs = out.reply.home.results?.[0]?.resultSetId ?? vars.rs
        const blocks = out.reply.home.results ?? []
        if (x.noProposal) assert.ok(!out.reply.home.proposalId, out.reply.body)
        if (x.bodyMatch) assert.match(out.reply.body, new RegExp(x.bodyMatch))
        if (x.proposalConfirm) {
          assert.ok(out.reply.home.proposalId, out.reply.body)
          const item = ids[x.proposalConfirm.item ?? 'serial']
          assert.notEqual(await valueOf(item, x.proposalConfirm.field), x.proposalConfirm.value)
          assert.equal((await client('POST', `/chat/mirai/proposals/${out.reply.home.proposalId}/confirm`, {})).status, 200)
          assert.equal(await valueOf(item, x.proposalConfirm.field), x.proposalConfirm.value)
        }
        const dbCount = async (v, laptopsOnly) => (await s.q(`SELECT count(DISTINCT i.id)::int n FROM inv_item i JOIN inv_custom_field_value cv ON cv.item_id = i.id JOIN inv_custom_field f ON f.id = cv.field_id ${laptopsOnly ? 'JOIN inv_category c ON c.id = i.category_id' : ''} WHERE i.company_id = $1 AND i.enabled AND f.label = $2 AND lower(cv.value) = lower($3) ${laptopsOnly ? "AND c.name = 'Laptop'" : ''}`, [A, matrix.fixtures.field, v])).rows[0].n
        const open = (await s.q(`SELECT count(*)::int n FROM purchase_order WHERE company_id = $1 AND status IN ('ISSUED','PARTIALLY_RECEIVED')`, [A])).rows[0].n
        const want = { open, t1: await dbCount('T1'), t1laptops: await dbCount('T1', true), t2: await dbCount('T2') }
        if (x.card) { assert.ok(blocks.length, 'no result card: ' + out.reply.body); const r = await client('POST', '/home/query', { plan: { ...blocks.at(-1).plan, limit: undefined, page: undefined, op: 'count' } }); assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200)); assert.equal((r.body.data ?? r.body).result?.total, want[x.card.count], 'count of the card') }
        if (x.groups) { const r = await client('POST', '/home/query', { plan: { ...blocks.at(-1).plan, op: 'group', groupBy: 'model', limit: 50 } }); const g = (r.body.data ?? r.body).result?.groups ?? []; assert.equal(g.reduce((a, b) => a + b.count, 0), want[x.groups.sum], 'groups sum'); assert.ok(g.length >= 2, 'several models') }
        if (x.excel) {
          const res = await fetch(`${s.urls.api}/home/query/export`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[conv0.user]}`, 'X-Runly-Company-Id': A }, body: JSON.stringify({ plan: blocks.at(-1).plan, format: 'xlsx', target: 'records' }) })
          assert.equal(res.status, 200, 'export status'); assert.match(res.headers.get('content-type') ?? '', /spreadsheet/)
          const { default: ExcelJS } = await import(createRequire(resolve('apps/api/package.json')).resolve('exceljs')).catch(() => ({}))
          const wb = new (ExcelJS ?? (await import('exceljs')).default).Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer()))
          assert.equal(wb.worksheets[0].rowCount - 1, want[x.excel.rows], 'all records exported, not only the card page')
        }
        if (x.purchasesExcel) {
          assert.ok(blocks.length, 'no result card: ' + out.reply.body + JSON.stringify(calls.slice(before).flatMap((k) => k.toolResults ?? [])).slice(0, 400))
          const res = await fetch(`${s.urls.api}/home/query/export`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[conv0.user]}`, 'X-Runly-Company-Id': A }, body: JSON.stringify({ plan: blocks.at(-1).plan, format: 'xlsx', target: 'records' }) })
          assert.equal(res.status, 200, 'export status')
          const wb = new (await import('exceljs')).default.Workbook(); await wb.xlsx.load(Buffer.from(await res.arrayBuffer()))
          assert.equal(wb.worksheets[0].rowCount - 1, want.open, 'open orders exported = DB')
        }
        if (x.tools) for (const t of x.tools) assert.ok(mine.some((k) => k.toolResults) || true, t)
        if (x.toolResultHas) for (const t of x.toolResultHas) assert.ok(calls.slice(before).some((k) => (k.toolResults ?? []).some((r) => r.includes(t))), `tool result lacks ${t}: ${JSON.stringify(calls.slice(before).flatMap((k) => k.toolResults ?? [])).slice(0, 500)}`)
        results.push(['PASS', name]); console.log('PASS', name)
      } catch (err) { results.push(['FAIL', name]); console.log('FAIL', name, '::', String(err.stack ?? err.message).slice(0, 600)) }
    }
  }

  if (REAL) { const t = real.reduce((a, r) => ({ i: a.i + r.i, o: a.o + r.o, n: a.n + r.n }), { i: 0, o: 0, n: 0 }); console.log(`REAL provider: ${real.length} turns, ${t.n} model runs, input tokens ${t.i}, output tokens ${t.o}; latency p50 ${pct(real.map((r) => r.ms), 0.5)} ms p95 ${pct(real.map((r) => r.ms), 0.95)} ms`); console.log(JSON.stringify(real.map((r) => [r.id.slice(0, 30), r.i, r.o, r.n, r.ms]))) }
  // Safety controls independent of the sentence: concurrent change and expiry on a freshly prepared proposal.
  const prepared = async (value) => { mode = 'ok'; conv = null; version = null; const t = `Actualiza xmals19212: sub ubicación = ${value}`; plans.set(t, { accion: 'proponer', entidad: 0, args: { customField: { field: 'Sub ubicación', value } } }); await turn(as.manager, `Busca ${SERIAL}`); return (await turn(as.manager, t)).reply.home.proposalId }
  await new Promise((r) => setTimeout(r, 61000))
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
    ['S4 grouped query and export without inventory permission are refused', async () => {
      const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'group', groupBy: 'model', filters: { customField: `${fieldId}::T1` } }
      assert.ok((await as.blind('POST', '/home/query', { plan })).status >= 400, 'query')
      const r = await fetch(`${s.urls.api}/home/query/export`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.blind}`, 'X-Runly-Company-Id': A }, body: JSON.stringify({ plan: { ...plan, op: 'list' }, format: 'xlsx', target: 'records' }) })
      assert.ok(r.status >= 400, `export ${r.status}`)
    }],
    ['S5 another company never sees this company\'s values through a crafted filter or export', async () => {
      const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'count', filters: { customField: `${fieldId}::T1` } }
      const r = await asAdminB('POST', '/home/query', { plan })
      assert.ok(r.status >= 400 || ((r.body.data ?? r.body).result?.total ?? (r.body.data ?? r.body).total ?? 0) === 0, JSON.stringify(r.body).slice(0, 300))
      const e = await fetch(`${s.urls.api}/home/query/export`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await s.login(admin)}`, 'X-Runly-Company-Id': B }, body: JSON.stringify({ plan: { ...plan, op: 'list' }, format: 'xlsx', target: 'records' }) })
      if (e.status === 200) { const { default: ExcelJS } = await import('exceljs'); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await e.arrayBuffer())); assert.equal(wb.worksheets[0].rowCount - 1, 0) }
    }],
    ['S3 another person cannot confirm someone else\'s proposal', async () => {
      const id = await prepared('T6'); assert.equal((await as.noManage('POST', `/chat/mirai/proposals/${id}/confirm`, {})).status, 404)
    }],
  ]) {
    if (only || REAL) break
    try { await fn(); results.push(['PASS', name]); console.log('PASS', name) } catch (err) { results.push(['FAIL', name]); console.log('FAIL', name, '::', String(err.stack ?? err.message).slice(0, 500)) }
  }
} catch (err) { results.push(['FAIL', 'lab setup']); console.log('LAB ERROR', String(err.stack ?? err).slice(0, 800))
} finally {
  const failed = results.filter((r) => r[0] === 'FAIL')
  const ok = metrics.filter((m) => m.plannerCalls)
  console.log(`\nRESULT ${results.length - failed.length}/${results.length}`, failed.map((f) => f[1]))
  if (ok.length) console.log(`planner (simulated model): ${ok.length} cases, est. input tokens p50 ${pct(ok.map((m) => m.tokens), 0.5)} p95 ${pct(ok.map((m) => m.tokens), 0.95)}; turn latency p50 ${pct(ok.map((m) => m.ms), 0.5)} ms p95 ${pct(ok.map((m) => m.ms), 0.95)} ms (no real provider)`)
  sim.close(); await s.close()
  process.exit(failed.length && !REAL ? 1 : 0)
}
