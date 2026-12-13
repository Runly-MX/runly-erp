import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { planRoute } from '../../apps/api/src/services/ai/ai-route-plan.js';
import { aiSettingsSchema } from '../../apps/api/src/services/ai/ai-settings.js';
import { createAiRouter } from '../../apps/api/src/services/ai/ai-router.js';
import { failureOf } from '../../apps/api/src/services/ai/ai-client.js';
import { BudgetError } from '../../apps/api/src/services/ai/budget.js';
import { buildContext, createOperationBudget, clampToolResultFor } from '../../apps/api/src/services/ai/context-builder.js';
import { runMiraiToolLoop } from '../../apps/api/src/routes/chat/mirai-tool-loop.js';
import { inspectAttachment, extractIdentifiers } from '../../apps/api/src/services/home-query/attachments.js';
import { findEvidence } from '../../apps/api/src/services/intelligence/matching.js';
import { reconcileRows } from '../../apps/api/src/services/intelligence/reconcile.js';
import { baseline } from './baseline.mjs';

const settings = aiSettingsSchema.parse({ gateway: { enabled: true, variant: 'openrouter' }, budget: { monthlyUsd: '5' } });
const env = { GROQ_API_KEY: 'synthetic', AI_LOCAL_ENABLED: 'false' };
const messages = [{ role: 'user', content: 'hola' }];
const ok = () => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
function runtime({ exhausted = false, advanced = false } = {}) {
  const s = { ...settings, profile: advanced ? 'advanced' : 'economy' };
  return { plan: (task, opts) => planRoute({ task, env, settings: s, gatewayKey: () => true, ...opts }),
    configFor: () => ({ source: 'inherit', settings: s }), noteResult() {}, snapshot: () => null,
    credCompany: () => null, credentials: { keyFor: async () => 'synthetic', refOf: () => null },
    budget: { reserve: async () => { if (exhausted) throw new BudgetError('agotado', 'exhausted'); return 'synthetic'; }, charge: async () => {}, settle: async () => {} } };
}

// MI01-B explicitly transforms the three known context/capability expectations; historical TAP remains unchanged.
for (const [status, detail, shouldFallback] of [[429, 'rate', true], [503, 'server', true], [413, 'too large', false], [400, 'context_length_exceeded', true], [400, 'tools unsupported', true], [400, 'image unsupported', true]]) {
  test(`router real con fetch simulado: ${status}/${detail} fallback=${shouldFallback}`, async () => {
    const calls = [];
    const router = createAiRouter({ runtime: runtime(), fetchImpl: async url => {
      calls.push(url.includes('groq') ? 'groq' : 'gateway');
      return calls.at(-1) === 'groq' ? new Response(detail, { status }) : ok();
    } });
    const action = () => router.runTask({ task: 'mirai_chat', messages, maxAttempts: 1, retryDelayMs: 0 });
    if (shouldFallback) { await action(); assert.deepEqual(calls, ['groq', 'gateway']); }
    else { await assert.rejects(action, e => e.failure === 'invalid'); assert.deepEqual(calls, ['groq']); }
  });
}
test('override impide incluso considerar OpenRouter; balanced conserva Groq primero', () => {
  assert.deepEqual(planRoute({ task: 'mirai_chat', env: { ...env, CHAT_MIRAI_MODEL: 'custom-model' }, settings, gatewayKey: () => true }).targets.map(t => t.provider), ['groq']);
  assert.equal(planRoute({ task: 'mirai_chat', env, settings: { ...settings, profile: 'balanced' }, gatewayKey: () => true }).targets[0].provider, 'groq');
});
test('gateway apagado, privacidad local y visión apagada no se eluden', () => {
  assert.deepEqual(planRoute({ task: 'mirai_chat', env, settings: aiSettingsSchema.parse({}), gatewayKey: () => true }).targets.map(t => t.provider), ['groq']);
  assert.equal(planRoute({ task: 'mirai_chat', env, settings: { ...settings, privacy: { classes: { business: 'local' } } }, gatewayKey: () => true }).targets.length, 0);
  assert.deepEqual(planRoute({ task: 'mirai_vision', env, settings, gatewayKey: () => true }).targets.map(t => t.provider), ['groq']);
});
test('brecha: modelo custom nombrado no se filtra por visión requerida', () => {
  const custom = aiSettingsSchema.parse({ profile: 'custom', gateway: { enabled: true, variant: 'openrouter', vision: true },
    budget: { monthlyUsd: '5' }, advanced: { tasks: { mirai_vision: { provider: 'gateway', model: 'gpt-oss-120b' } } } });
  const target = planRoute({ task: 'mirai_vision', settings: custom, env, gatewayKey: () => true }).targets[0];
  assert.equal(target.provider, 'gateway'); assert.equal(target.entry.vision, false);
});
test('MI01-B: circuito Groq abierto lo excluye del plan igual que los otros destinos', () => {
  assert.equal(planRoute({ task: 'mirai_chat', env, settings, gatewayKey: () => true, circuitOpen: () => true }).targets.length, 0);
});
for (const status of [402, 403]) test(`gateway sin saldo/cuota HTTP ${status} puede volver a Groq`, async () => {
  const calls = [];
  await createAiRouter({ runtime: runtime({ advanced: true }), fetchImpl: async url => {
    calls.push(url.includes('groq') ? 'groq' : 'gateway');
    return calls.at(-1) === 'gateway' ? new Response(status === 402 ? 'credits' : 'budget limit', { status }) : ok();
  } }).runTask({ task: 'mirai_chat', messages, maxAttempts: 1 });
  assert.deepEqual(calls, ['gateway', 'groq']);
});
test('presupuesto mensual agotado conserva ruta gratuita permitida', async () => {
  const calls = [];
  await createAiRouter({ runtime: runtime({ advanced: true, exhausted: true }), fetchImpl: async url => { calls.push(url); return ok(); } }).runTask({ task: 'mirai_chat', messages });
  assert.equal(calls.length, 1); assert.ok(calls[0].includes('groq'));
});
test('MI01-A: entrada individual estricta y acumulado se distinguen antes del router (evidencia MI00 conservada)', () => {
  assert.equal(buildContext({ current: 'x'.repeat(20000) }).overflow, true);
  const budget = createOperationBudget();
  // MI00 admitted ~4004 input tokens via its 1.5x tolerance. MI01-A enforces the declared 4000.
  assert.equal(budget.admit([{ role: 'user', content: 'x'.repeat(12000) }], []), false);
  let admitted = 0;
  while (budget.admit([{ role: 'user', content: 'x'.repeat(11000) }], [])) admitted++;
  assert.ok(admitted > 0 && admitted < 5); assert.ok(budget.spent <= 12000);
});
test('resultado grande pierde su contenido completo en el contexto reducido', () => {
  const value = JSON.parse(clampToolResultFor()({ rows: ['x'.repeat(2500)], total: 42 }));
  assert.equal(value.truncated, true); assert.equal(value.total, undefined);
});
test('seis iteraciones permiten cinco llamadas al modelo; varias herramientas caben por ronda', async () => {
  let model = 0, tools = 0;
  const out = await runMiraiToolLoop({ callModel: async () => { model++; return { tool_calls: [1,2].map(i => ({ id: `${model}-${i}`, function: { name: 'demo', arguments: '{}' } })) }; },
    getTools: () => [], runTool: async () => { tools++; return {}; }, messages: [], ctx: {}, toolLog: [], clampToolResult: JSON.stringify,
    maxIterations: 6, tooManyStepsText: 'limit', emptyText: 'empty' });
  assert.equal(model, 5); assert.equal(tools, 10); assert.equal(out.text, 'limit');
});
test('cancelación previa no envía peticiones ni activa fallback', async () => {
  const controller = new AbortController(); controller.abort();
  let calls = 0;
  await assert.rejects(() => createAiRouter({ runtime: runtime(), fetchImpl: async () => { calls++; return ok(); } }).runTask({ task: 'mirai_chat', messages, signal: controller.signal }));
  assert.equal(calls, 0);
});
test('candidatos no son series: fecha, importe y folio pasan la heurística', () => {
  const ids = extractIdentifiers('DEMO-SN00001 2026-01-23 12345.00 DEMO-OC-00001');
  assert.equal(ids.length, 4);
});
test('PDF sintético seis páginas: lector Home conserva todas las series y detecta ruido', async () => {
  const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  const serials = Array.from({ length: 165 }, (_, i) => `DEMO-SN${String(i+1).padStart(5,'0')}`);
  for (let p = 0; p < 6; p++) {
    const page = doc.addPage([612,792]);
    page.drawText('DEMO invoice | 2026-01-23 | 12345.00', { x: 30, y: 755, size: 10, font });
    serials.slice(p*30, p*30+30).forEach((s,i) => page.drawText(`${s} | DEMO55 | 1`, { x: 30, y: 730-i*20, size: 10, font }));
  }
  const out = await inspectAttachment({ buffer: Buffer.from(await doc.save()), name: 'synthetic-six-pages.pdf' });
  assert.equal(out.pagesRead, 6);
  assert.equal(serials.filter(s => out.identifiers.includes(s)).length, 165);
  assert.ok(out.identifiers.length > 165);
});
test('búsqueda exacta distingue candidato OCR de coincidencia', () => {
  const result = findEvidence(['DEMO-O123'], [{ fileId: 'synthetic', unit: 1, source: 'ocr', text: 'DEMO-0123' }], { approximate: true });
  assert.equal(result.results[0].matches[0].matchType, 'approximate');
});
for (const size of [100, 1000, 10000]) test(`conciliación real en memoria ${size} identificadores sin IA`, () => {
  const rows = Array.from({ length: size }, (_, i) => ({ values: { serial: `D${i}` } }));
  const out = reconcileRows(rows, rows, { keys: [{ expected: 'serial', observed: 'serial' }] });
  assert.equal(out.summary.exact, size);
});
test('corpus y oráculo contienen 120 expresiones distintas; resultados auditables', () => {
  const out = baseline();
  assert.equal(out.expressions, 120);
  assert.equal(new Set([...out.rows, ...out.followups].map(r => r.text)).size, 120);
  assert.ok(out.metrics.moduleEntity > 0); assert.ok(out.metrics.semanticShape < out.independent);
  assert.equal(failureOf(413), 'invalid');
});
