// Generates the parity matrix, entity coverage and module counts from the live definitions (no manual lists).
import { writeFileSync } from 'node:fs';
import * as core from '../../apps/api/src/manifests/official/core-modules.js';
import * as feat from '../../apps/api/src/manifests/official/feature-modules.js';
import { load, ctxFor } from './lib.mjs';
import { createMiraiModuleCapabilities } from '../../apps/api/src/routes/chat/mirai-actions-wiring.js';

const { tools, universal } = load();
const exec = new Map();
for (const t of tools) for (const op of t.operations ?? []) {
  const name = op.name ?? op.key;
  exec.set(`${t.name}:${name}`, typeof op.run === 'function' ? 'read-run' : t.intelligence ? 'intelligence-runtime' : (op.prepare && op.execute) ? 'proposal-after-human-approval' : 'declared-only');
}
const official = new Set();
for (const m of [core, feat]) for (const v of Object.values(m)) for (const x of Array.isArray(v) ? v : [v]) if (x?.key && /^runly\./.test(x.key)) official.add(x.key);
const rows = universal.inspect(ctxFor('internal', { administrator: true }));
const lines = ['capabilityId,module,entityStatus,entityKey,entities,entityEvidence,kind,purpose,mcp,mirai,home,registry,permissions,discoverable,execution,resultSet,gap,phase'];
const byModule = {}, summary = { total: rows.length, byExecution: {}, byKind: {}, byEntityStatus: {}, mcpTools: tools.length };
for (const c of rows) {
  const ex = [...new Set(c.bindings.map(b => exec.get(b.bindingId) ?? (b.bindingId.startsWith('home:') ? 'home-query-only' : 'declared-only')))].join('+');
  const s = c.supportedSurfaces;
  const discoverable = s.some(x => universal.describe(ctxFor(x), c.capabilityId, { projection: 'compact' }));
  const gap = [c.entityStatus === 'pending' && 'entity-pending', ex.includes('declared-only') && 'no-executor', c.operationKind !== 'read' && !c.batchSupport.supported && 'no-batch', !s.includes('mirai') && !s.includes('home') && 'not-in-mirai-home'].filter(Boolean).join(';');
  lines.push([c.capabilityId, c.moduleKey, c.entityStatus, c.entityKey ?? '', c.entities.join('|'), c.entityEvidence, c.operationKind, c.purpose, s.includes('mcp'), s.includes('mirai'), s.includes('home'), true, c.requiredPermissions.join('|'), discoverable, ex, c.resultSetSupport.generates ? 'generates' : c.resultSetSupport.consumes ? 'consumes' : 'none', gap, c.operationKind !== 'read' ? 'MI02-C' : 'A2'].join(','));
  summary.byExecution[ex] = (summary.byExecution[ex] ?? 0) + 1; summary.byKind[c.operationKind] = (summary.byKind[c.operationKind] ?? 0) + 1;
  summary.byEntityStatus[c.entityStatus] = (summary.byEntityStatus[c.entityStatus] ?? 0) + 1;
  const m = byModule[c.moduleKey] ??= { total: 0, declared: 0, multi: 0, transversal: 0, 'by-design': 0, pending: 0 };
  m.total++; m[c.entityStatus]++;
}
const entities = universal.entityRegistry(ctxFor('internal', { administrator: true }));
summary.entities = entities.length; summary.modulesWithCapabilities = Object.keys(byModule).length;
summary.officialModules = official.size; summary.officialWithoutCapabilities = [...official].filter(k => !byModule[k]);
summary.surfaces = { mcp: rows.filter(r => r.supportedSurfaces.includes('mcp')).length, mirai: rows.filter(r => r.supportedSurfaces.includes('mirai')).length, home: rows.filter(r => r.supportedSurfaces.includes('home')).length };
summary.protocolBindings = tools.reduce((count, tool) => count + Math.max(1, tool.operations.length), 0);
summary.batchSupport = rows.filter(row => row.batchSupport.supported).length;
summary.persistentHomeSources = rows.filter(row => row.supportedSurfaces.includes('home') && row.resultSetSupport.generates).map(row => row.capabilityId);
const miraiModules = createMiraiModuleCapabilities({ prisma: {} });
summary.legacyMirai = { modules: miraiModules.length, tools: miraiModules.reduce((count, module) => count + module.tools.length, 0), actions: miraiModules.reduce((count, module) => count + module.actions.length, 0) };
summary.byModule = byModule;
const suffix = process.argv.includes('--current') ? '-current' : '';
writeFileSync(new URL(`../../docs/mirai-3/evidence/mi02a1-parity-matrix${suffix}.csv`, import.meta.url), lines.join('\n') + '\n');
writeFileSync(new URL(`../../docs/mirai-3/evidence/mi02a1-entity-coverage${suffix}.json`, import.meta.url), JSON.stringify({ summary, entities }, null, 1) + '\n');
console.log(JSON.stringify({ ...summary, byModule: undefined, entityList: entities.length }));
for (const [k, v] of Object.entries(byModule)) console.log(k.padEnd(18), JSON.stringify(v));
