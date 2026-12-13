// Scale lab. Synthetic catalogs (10..5000) compare the frozen pre-index registry (legacy) with the indexed one.
// In-memory only: no SQL, no network, no commercial AI. Run: node --expose-gc scripts/mirai-mi02a1/perf.mjs
import { writeFileSync } from 'node:fs';
import { createUniversalRegistry } from '../../apps/api/src/services/intelligence/capability-registry.js';
import { createUniversalRegistry as createLegacy } from './legacy-registry.mjs';
import { ctxFor, tokens, pct, load } from './lib.mjs';

const MODS = 40, WORDS = ['equipos', 'vehiculos', 'facturas', 'tareas', 'eventos', 'contactos', 'archivos', 'mensajes', 'proveedores', 'activos', 'series', 'ordenes', 'pagos', 'turnos', 'rutas', 'reservas', 'cursos', 'notas', 'boletos', 'recibos'];
const SHARED = ['consulta', 'registro', 'modulo', 'empresa'];  // decoy words present in every description
function build(create, n, perms = null) {
  const r = create(), targets = [];
  for (let i = 0; i < n; i++) {
    const w = WORDS[i % WORDS.length], mod = `mod.m${i % MODS}`, word = `${w}${Math.floor(i / WORDS.length)}x`;
    r.register({ id: `t${i}`, moduleKey: mod, permission: `${mod}.read`, operation: `op_${i}`,
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Texto a buscar en el registro' }, limit: { type: 'integer' }, from: { type: 'string' }, to: { type: 'string' }, status: { type: 'string' } } }, outputSchema: { type: 'object' } },
      { supportedSurfaces: ['mirai'], title: `Consultar ${word}`, description: `${SHARED.join(' ')} de ${word} en ${mod}`, aliases: [word] });
    if (i % 17 === 0) targets.push({ id: `${mod}:op_${i}`, word, mod });
  }
  return { r, targets };
}
const q = t => `${SHARED[0]} ${t.word}`; // shared decoy + the distinguishing term
const result = { synthetic: [], restricted: [], concurrency: [], real: null };
for (const n of [10, 50, 100, 250, 500, 1000, 2500, 5000]) {
  const row = { capabilities: n };
  for (const [label, create] of [['legacy', createLegacy], ['indexed', createUniversalRegistry]]) {
    global.gc?.(); const h0 = process.memoryUsage().heapUsed;
    const { r, targets } = build(create, n);
    let checks = 0, examined = 0, calls = 0;
    const ctx = ctxFor('mirai', { can: () => { checks++; return true; }, diagnostics: d => { examined += d.examined; calls++; } });
    const t0 = performance.now(); r.search(ctx, { query: 'x' }); const first = performance.now() - t0; // includes index build
    checks = 0; const lat = []; const hit = { 1: 0, 3: 0, 5: 0 };
    for (const t of targets) {
      const s = performance.now(); const out = r.search(ctx, { query: q(t), limit: 5 }); lat.push(performance.now() - s);
      const i = out.items.findIndex(x => x.capabilityId === t.id); for (const k of [1, 3, 5]) if (i >= 0 && i < k) hit[k]++;
    }
    global.gc?.(); const sample = r.search(ctx, { query: q(targets[0]), limit: 5 });
    row[label] = { firstCallMs: +first.toFixed(2), p50: +pct(lat, .5).toFixed(3), p95: +pct(lat, .95).toFixed(3), p99: +pct(lat, .99).toFixed(3), heapKB: Math.round((process.memoryUsage().heapUsed - h0) / 1024),
      authChecksPerSearch: Math.round(checks / targets.length), examinedPerSearch: label === 'indexed' ? +(examined / Math.max(calls - 1, 1)).toFixed(1) : n, tokensDiscoveryReply: tokens(sample),
      top1: +(hit[1] / targets.length).toFixed(2), top3: +(hit[3] / targets.length).toFixed(2), top5: +(hit[5] / targets.length).toFixed(2), samples: targets.length };
  }
  result.synthetic.push(row);
}
// Strategies A-E tokens on the indexed registry (same definitions as the previous report).
for (const n of [10, 100, 1000, 5000]) {
  const { r, targets } = build(createUniversalRegistry, n), c = ctxFor('mirai', { administrator: true }), t = targets[0];
  const full = r.inspect(c);
  result.restricted.push({ capabilities: n, tokensA_allSchemas: tokens(full.map(x => ({ n: x.capabilityId, d: x.description, s: x.bindings[0].inputSchema }))), tokensB_summary: tokens(full.map(x => `${x.capabilityId}: ${x.title}`)),
    tokensC_progressive: tokens([r.domains(c, { limit: 10 }), r.search(c, { query: q(t), limit: 5 }), r.schema(c, t.id)]), tokensD_knownDomain: tokens([r.search(c, { query: q(t), moduleKey: t.mod, limit: 3 }), r.schema(c, t.id)]),
    tokensE_resultSet: tokens([r.resultSetActions(c, { sourceModule: t.mod, entityType: null, status: 'active', completeness: 'complete' }), r.schema(c, t.id)]) });
}
// Restricted callers: only 2 of 40 modules available/permitted; the best candidates are mostly unauthorized.
for (const n of [1000, 5000]) for (const [label, create] of [['legacy', createLegacy], ['indexed', createUniversalRegistry]]) {
  const { r, targets } = build(create, n); let checks = 0, examined = 0, calls = 0;
  const allowed = new Set(['mod.m3', 'mod.m7']);
  const ctx = { surface: 'mirai', moduleKeys: allowed, can: () => { checks++; return true; }, diagnostics: d => { examined += d.examined; calls++; } };
  const mine = targets.filter(t => allowed.has(t.mod)), lat = []; let found = 0; r.search(ctx, { query: 'x' }); checks = 0; examined = 0; calls = 0;
  for (const t of mine) { const s = performance.now(); const out = r.search(ctx, { query: q(t), limit: 5 }); lat.push(performance.now() - s); if (out.items.some(i => i.capabilityId === t.id)) found++; }
  result.restricted.push({ capabilities: n, impl: label, scenario: 'restricted-2-of-40-modules', p50: +pct(lat, .5).toFixed(3), p95: +pct(lat, .95).toFixed(3), authChecksPerSearch: Math.round(checks / mine.length), examinedPerSearch: label === 'indexed' ? +(examined / calls).toFixed(1) : n, recallOfAuthorizedTarget: +(found / mine.length).toFixed(2) });
}
// Concurrency 1/10/50 on 1000 and 5000 (the search is synchronous, so this measures event-loop throughput per batch).
for (const n of [1000, 5000]) for (const [label, create] of [['legacy', createLegacy], ['indexed', createUniversalRegistry]]) {
  const { r, targets } = build(create, n), ctx = ctxFor('mirai'); r.search(ctx, { query: 'x' });
  for (const c of [1, 10, 50]) {
    const lat = []; const t0 = performance.now();
    for (let round = 0; round < 10; round++) await Promise.all(Array.from({ length: c }, (_, k) => Promise.resolve().then(() => { const s = performance.now(); r.search(ctx, { query: q(targets[(round * c + k) % targets.length]), limit: 5 }); lat.push(performance.now() - s); })));
    result.concurrency.push({ capabilities: n, impl: label, concurrent: c, totalMs: +(performance.now() - t0).toFixed(1), perSearchP95: +pct(lat, .95).toFixed(3) });
  }
}
// Real catalog (indexed only: the legacy file is not wired into the MCP registry).
const { universal, tools } = load(); let checks = 0, examined = 0, calls = 0;
const ctx = ctxFor('mcp', { can: () => { checks++; return true; }, diagnostics: d => { examined += d.examined; calls++; } }); const lat = [];
for (const text of ['switches', 'camionetas', 'facturas', 'mis tareas', 'fotografias', 'contactos', 'orden de compra', 'series']) { const s = performance.now(); universal.search(ctx, { query: text, limit: 5 }); lat.push(performance.now() - s); }
result.real = { mcpTools: tools.length, searches: lat.length, p50: +pct(lat, .5).toFixed(3), p95: +pct(lat, .95).toFixed(3), authChecksPerSearch: Math.round(checks / calls), examinedPerSearch: +(examined / calls).toFixed(1) };
writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a1-scale.json', import.meta.url), JSON.stringify(result, null, 1));
console.log(JSON.stringify(result.synthetic.map(r => ({ n: r.capabilities, legacy: [r.legacy.p50, r.legacy.p95, r.legacy.authChecksPerSearch], indexed: [r.indexed.p50, r.indexed.p95, r.indexed.authChecksPerSearch, r.indexed.examinedPerSearch, r.indexed.top1, r.indexed.top5], build: [r.legacy.firstCallMs, r.indexed.firstCallMs] }))));
console.log(JSON.stringify(result.restricted.filter(x => x.impl)), JSON.stringify(result.real));
