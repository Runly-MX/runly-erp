// Generates docs/mirai-3/evidence/mi02a1-parity-matrix.csv and a summary from the live definitions.
import { writeFileSync } from 'node:fs';
import { load, ctxFor } from './lib.mjs';

const { tools, universal } = load();
const exec = new Map();
for (const t of tools) for (const op of t.operations ?? []) {
  const name = op.name ?? op.key;
  exec.set(`${t.name}:${name}`, typeof op.run === 'function' ? 'read-run' : t.intelligence ? 'intelligence-runtime' : (op.prepare && op.execute) ? 'proposal-after-human-approval' : 'declared-only');
}
for (const t of tools) if (!t.operations?.length) exec.set(`${t.name}:${t.name}`, t.intelligence ? 'intelligence-runtime' : 'declared-only');
const rows = universal.inspect(ctxFor('internal', { administrator: true }));
const lines = ['capabilityId,module,entity,kind,purpose,mcp,mirai,home,registry,permissions,discoverable,execution,resultSet,gap,phase'];
const summary = { total: rows.length, byExecution: {}, byKind: {}, noEntity: 0, rsGenerate: 0 };
for (const c of rows) {
  const ex = [...new Set(c.bindings.map(b => exec.get(b.bindingId) ?? (b.bindingId.startsWith('home:') ? 'home-query-only' : 'declared-only')))].join('+');
  const s = c.supportedSurfaces;
  const discoverable = s.some(x => universal.describe(ctxFor(x), c.capabilityId, { projection: 'compact' }));
  const gap = [!c.entityKey && 'no-entity', ex.includes('declared-only') && 'no-executor', c.operationKind !== 'read' && !c.batchSupport.supported && 'no-batch', !s.includes('mirai') && !s.includes('home') && 'not-in-mirai-home'].filter(Boolean).join(';');
  lines.push([c.capabilityId, c.moduleKey, c.entityKey ?? '', c.operationKind, c.purpose, s.includes('mcp'), s.includes('mirai'), s.includes('home'), true, c.requiredPermissions.join('|'), discoverable, ex, c.resultSetSupport.generates ? 'generates' : c.resultSetSupport.consumes ? 'consumes' : 'none', gap, c.operationKind !== 'read' ? 'MI02-C' : s.includes('mirai') || s.includes('home') ? 'A2' : 'A2'].join(','));
  summary.byExecution[ex] = (summary.byExecution[ex] ?? 0) + 1;
  summary.byKind[c.operationKind] = (summary.byKind[c.operationKind] ?? 0) + 1;
  if (!c.entityKey) summary.noEntity++;
  if (c.resultSetSupport.generates) summary.rsGenerate++;
}
summary.modules = new Set(rows.map(r => r.moduleKey)).size;
summary.mcpTools = tools.length;
summary.surfaces = { mcp: rows.filter(r => r.supportedSurfaces.includes('mcp')).length, mirai: rows.filter(r => r.supportedSurfaces.includes('mirai')).length, home: rows.filter(r => r.supportedSurfaces.includes('home')).length };
writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a1-parity-matrix.csv', import.meta.url), lines.join('\n') + '\n');
console.log(JSON.stringify(summary));
