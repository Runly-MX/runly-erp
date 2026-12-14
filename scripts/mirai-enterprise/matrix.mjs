// MirAI 3.0 enterprise capability matrix, generated from the live registries (no database, no network).
// Usage: node scripts/mirai-enterprise/matrix.mjs [--check]   -> docs/mirai-enterprise/matrix.{json,md}
// Sources: universal registry (MCP transport catalog + Home sources), MirAI module actions (+ enterprise actions), write policy.
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { createCapabilityRegistry } from '../../apps/api/src/mcp/registry.js';
import { createMiraiModuleCapabilities } from '../../apps/api/src/routes/chat/mirai-actions-wiring.js';
import { addEnterpriseActions } from '../../apps/api/src/routes/chat/mirai-enterprise-actions.js';
import { runnableFor, DEFAULT_READ_MODULES } from '../../apps/api/src/routes/chat/mirai-capability-runner.js';
import { tierOf, NEW_ACTIONS, EXISTING_STAGED, CERTIFIED_ACTIONS, STAGED_READ_MODULES } from '../../apps/api/src/routes/chat/mirai-enterprise-catalog.js';
import { VERIFIED_HOME_ACTIONS } from '../../apps/api/src/routes/chat/mirai-write-policy.js';

const stub = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : stub()), apply: () => stub() });
const prisma = stub();
const registry = createCapabilityRegistry({ prisma });
const mirai = addEnterpriseActions(createMiraiModuleCapabilities({ prisma }), { prisma, getRegistry: () => registry });
const miraiActions = new Map(mirai.flatMap(c => (c.actions ?? []).map(a => [a.key, { ...a, moduleKey: c.moduleKey }])));

// Implementing service per module (write side). Reads name their runtime instead.
const SERVICE = {
  'runly.inventory': 'services/inventory-service.js', 'runly.purchases': 'routes/purchases + services/purchase-*-service.js', 'runly.fleet': 'routes/fleet/*-service.js',
  'runly.projects': 'routes/projects/*-service.js', 'runly.calendar': 'routes/calendar/calendar-event-service.js', 'runly.notes': 'routes/notes/notes-service.js',
  'runly.files': 'services/files-service.js + services/files/folders.js', 'runly.contacts': 'services/contacts-service.js', 'runly.hr': 'routes/hr', 'runly.pfm': 'routes/pfm',
  'runly.ledger': 'routes/ledger', 'runly.canvas': 'routes/canvas', 'runly.catalog': 'routes/catalog', 'runly.lms': 'routes/lms', 'runly.website': 'routes/website', 'runly.studio': 'routes/studio',
  'runly.core': 'mcp/adapters/module-actions.js (RME3 declarative actions)', 'runly.documents': 'routes/documents', 'runly.automations': 'routes/automations',
};
const PRIORITY = new Set(['runly.inventory', 'runly.purchases', 'runly.fleet', 'runly.projects', 'runly.calendar', 'runly.notes', 'runly.files', 'runly.contacts', 'runly.core']);

const universal = registry.universal.inspect({ can: () => true, moduleKeys: new Set([...registry.moduleKeys, 'runly.home']), surface: 'internal', administrator: true });
const runnable = runnableFor(new Set(DEFAULT_READ_MODULES));
const runnableStaged = runnableFor(new Set([...DEFAULT_READ_MODULES, ...STAGED_READ_MODULES]));
const rows = [];
const seen = new Set();

for (const c of universal) {
  const write = c.operationKind !== 'read';
  const key = c.capabilityId.split(':').slice(1).join(':');
  const own = miraiActions.get(key);
  const runtime = c.implementationReferences?.[0]?.runtime ?? null;
  if (own) seen.add(key);
  let status, detail;
  if (!write) {
    const m = { ...c, implementationReference: { runtime } }, ok = runnable(m), staged = !ok && runnableStaged(m);
    status = ok ? 'integrated-read' : staged ? 'integrated-read-staged' : c.supportedSurfaces.includes('mirai') ? 'read-not-runnable' : 'mcp-only-read';
    detail = ok || staged ? 'universal runner (find_capabilities/run_capability), redacted + compacted' : `runtime=${runtime}; module outside the read pilot or denied`;
  } else {
    const tier = tierOf(key);
    if (own) { status = NEW_ACTIONS.includes(key) ? 'integrated-staged' : tier === 'certified' ? 'certified' : tier === 'staged' ? 'integrated-staged' : tier; detail = 'MirAI proposal executor'; }
    else if (tier === 'blocked') { status = 'blocked'; detail = 'blocked by policy pattern'; }
    else if (tier === 'restricted') { status = 'restricted'; detail = 'bulk / selection or receipt bound / external effects'; }
    else if (/records\.|inventory\.(attach|relate|comment|assign|return|bulk)|documents\.create_from_source/.test(key)) { status = 'needs-adaptation'; detail = 'selection/receipt bound to an MCP grant session'; }
    else if (PRIORITY.has(c.moduleKey)) { status = 'needs-adaptation'; detail = 'prepare/execute exists in MCP; not bridged to the MirAI executor'; }
    else { status = 'reusable-not-prioritized'; detail = 'single-record prepare/execute exists; module not in the requested set'; }
  }
  rows.push({ capabilityId: c.capabilityId, moduleKey: c.moduleKey, entity: c.entityKey ?? c.entities?.[0] ?? null, operation: c.operation, kind: c.operationKind, service: write ? (SERVICE[c.moduleKey] ?? c.moduleKey) : (runtime ?? 'none'),
    mcp: c.supportedSurfaces.includes('mcp'), mirai: c.supportedSurfaces.includes('mirai') || Boolean(own), prepareConfirm: write ? (own ? 'mirai-proposal' : 'mcp-prepare-commit') : 'none', permissions: c.requiredPermissions, status, detail });
}
// MirAI-only actions (not in the MCP catalog): enterprise additions, deletes, bulk, plan.
for (const [key, a] of miraiActions) {
  if (seen.has(key)) continue;
  const tier = tierOf(key), isNew = NEW_ACTIONS.includes(key);
  rows.push({ capabilityId: `${a.moduleKey}:${key}`, moduleKey: a.moduleKey, entity: key.split('.')[1], operation: key, kind: a.operation === 'delete' ? 'deletion' : 'modification', service: SERVICE[a.moduleKey] ?? a.moduleKey,
    mcp: false, mirai: true, prepareConfirm: 'mirai-proposal', permissions: [a.permission], status: isNew ? 'integrated-staged' : tier === 'blocked' ? 'blocked' : tier === 'certified' ? 'certified' : tier === 'staged' ? 'integrated-staged' : tier === 'restricted' ? 'restricted' : 'existing-unverified',
    detail: isNew ? 'enterprise action (mirai-enterprise-actions.js)' : 'MirAI panel action' });
}
rows.sort((a, b) => a.capabilityId.localeCompare(b.capabilityId));

const count = (f) => rows.filter(f).length;
const summary = {
  universalCapabilities: universal.length, universalModification: universal.filter(c => c.operationKind !== 'read').length,
  miraiActions: miraiActions.size, miraiActionsNew: NEW_ACTIONS.length, certified: CERTIFIED_ACTIONS.length, stagedExisting: EXISTING_STAGED.length, homeVerified: VERIFIED_HOME_ACTIONS.length,
  integratedReads: count(r => r.status === 'integrated-read'), stagedReads: count(r => r.status === 'integrated-read-staged'), byStatus: Object.fromEntries([...new Set(rows.map(r => r.status))].sort().map(s => [s, count(r => r.status === s)])),
  byModule: Object.fromEntries([...new Set(rows.map(r => r.moduleKey))].sort().map(m => [m, { total: count(r => r.moduleKey === m), reads: count(r => r.moduleKey === m && r.kind === 'read'), writes: count(r => r.moduleKey === m && r.kind !== 'read'), integratedWrites: count(r => r.moduleKey === m && ['certified', 'integrated-staged'].includes(r.status)) }])),
};
const json = JSON.stringify({ summary, rows }, null, 1);
const md = ['# MirAI enterprise capability matrix', '', 'Generated by `node scripts/mirai-enterprise/matrix.mjs`; do not edit by hand.', '', '```json', JSON.stringify(summary, null, 1), '```', '',
  '| capabilityId | module | entity | op | kind | service | MCP | MirAI | confirm | status |', '|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map(r => `| ${r.capabilityId} | ${r.moduleKey} | ${r.entity ?? ''} | ${r.operation} | ${r.kind} | ${String(r.service).slice(0, 48)} | ${r.mcp ? 'y' : ''} | ${r.mirai ? 'y' : ''} | ${r.prepareConfirm} | ${r.status} |`)].join('\n') + '\n';
if (process.argv.includes('--check')) {
  const stale = (() => { try { return readFileSync('docs/mirai-enterprise/matrix.json', 'utf8') !== json; } catch { return true; } })();
  if (stale) { console.error('matrix is stale: run node scripts/mirai-enterprise/matrix.mjs'); process.exit(1); }
} else {
  mkdirSync('docs/mirai-enterprise', { recursive: true });
  writeFileSync('docs/mirai-enterprise/matrix.json', json); writeFileSync('docs/mirai-enterprise/matrix.md', md);
}
console.log(JSON.stringify(summary, null, 1));
