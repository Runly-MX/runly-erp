// Synthetic scale lab: no network, no SQL, no commercial AI. Tokens use MI01's estimateTextTokens.
import { writeFileSync } from 'node:fs';
import { createUniversalRegistry } from '../../apps/api/src/services/intelligence/capability-registry.js';
import { ctxFor, tokens, pct } from './lib.mjs';

const WORDS = ['equipos', 'vehiculos', 'facturas', 'tareas', 'eventos', 'contactos', 'archivos', 'mensajes', 'proveedores', 'activos', 'series', 'ordenes', 'pagos', 'turnos', 'rutas', 'reservas', 'cursos', 'notas', 'boletos', 'recibos'];
const build = n => {
  const r = createUniversalRegistry(); const targets = [];
  for (let i = 0; i < n; i++) {
    const w = WORDS[i % WORDS.length], mod = `mod.m${i % 40}`, word = `${w}${Math.floor(i / WORDS.length)}x`;
    r.register({ id: `t${i}`, moduleKey: mod, permission: `${mod}.read`, operation: `op_${i}`,
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Texto a buscar en el registro' }, limit: { type: 'integer' }, from: { type: 'string' }, to: { type: 'string' }, status: { type: 'string' } } }, outputSchema: { type: 'object' } },
      { supportedSurfaces: ['mirai'], title: `Consultar ${word}`, description: `Consulta de ${word} en el modulo ${mod}`, aliases: [word] });
    if (i % 25 === 0) targets.push({ id: `${mod}:op_${i}`, word, mod });
  }
  return { r, targets };
};
const out = [];
for (const n of [10, 50, 100, 250, 500, 1000]) {
  const { r, targets } = build(n);
  let canCalls = 0;
  const ctx = ctxFor('mirai', { can: () => { canCalls++; return true; } });
  const heap0 = process.memoryUsage().heapUsed;
  const full = r.inspect({ ...ctx, administrator: true });
  const A = tokens(full.map(c => ({ n: c.capabilityId, d: c.description, s: c.bindings[0].inputSchema })));
  const B = tokens(full.map(c => `${c.capabilityId}: ${c.title}`));
  const lat = [], steps = []; let hits = 0; canCalls = 0;
  for (const t of targets) {
    const t0 = performance.now();
    const hit = r.search(ctx, { query: t.word, limit: 5 });
    lat.push(performance.now() - t0);
    if (hit.items.some(i => i.capabilityId === t.id)) hits++;
  }
  const authCalls = canCalls;
  const t = targets[0];
  const dom = r.domains(ctx, { limit: 10 }), found = r.search(ctx, { query: t.word, limit: 5 }), known = r.search(ctx, { query: t.word, moduleKey: t.mod, limit: 3 });
  const C = tokens([dom, found, r.schema(ctx, t.id)]), D = tokens([known, r.schema(ctx, t.id)]);
  const E = tokens([r.resultSetActions(ctx, { sourceModule: t.mod, entityType: null, status: 'active', completeness: 'complete' }), r.schema(ctx, t.id)]);
  const par = performance.now(); await Promise.all(Array.from({ length: 50 }, () => Promise.resolve().then(() => r.search(ctx, { query: t.word, limit: 5 }))));
  out.push({ capabilities: n, tokensA_allSchemas: A, tokensB_summaryCatalog: B, tokensC_progressive: C, tokensD_knownDomain: D, tokensE_resultSet: E, steps: { C: 3, D: 2, E: 2 }, p50ms: +pct(lat, .5).toFixed(3), p95ms: +pct(lat, .95).toFixed(3),
    concurrent50ms: +(performance.now() - par).toFixed(2), heapDeltaKB: Math.round((process.memoryUsage().heapUsed - heap0) / 1024), authCallsPerSearch: Math.round(authCalls / targets.length), sql: 0, accuracyTop5: +(hits / targets.length).toFixed(2), schemasRequested: 1 });
}
writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a1-scale.json', import.meta.url), JSON.stringify(out, null, 1));
console.table(out.map(({ steps, ...o }) => o));
