// MirAI capability matrix built from the live registries (universal registry, MirAI actions incl. enterprise ones, policy tiers).
// Pure code inspection: no queries. Used by scripts/mirai-enterprise/matrix.mjs (docs) and by the capability administration API.
import { createCapabilityRegistry } from "../../mcp/registry.js";
import { createMiraiModuleCapabilities } from "./mirai-actions-wiring.js";
import { addEnterpriseActions } from "./mirai-enterprise-actions.js";
import { runnableFor, DEFAULT_READ_MODULES } from "./mirai-capability-runner.js";
import { tierOf, isHeld, DOCUMENT_FAMILIES, NEW_ACTIONS, EXISTING_STAGED, CERTIFIED_ACTIONS, STAGED_READ_MODULES, readKey } from "./mirai-enterprise-catalog.js";
import { VERIFIED_HOME_ACTIONS } from "./mirai-write-policy.js";

export function buildCapabilityMatrix({ prisma }) {
const registry = createCapabilityRegistry({ prisma });
const mirai = addEnterpriseActions(createMiraiModuleCapabilities({ prisma }), { prisma, getRegistry: () => registry });
const miraiActions = new Map(mirai.flatMap(c => (c.actions ?? []).map(a => [a.key, { ...a, moduleKey: c.moduleKey }])));
const moduleLabels = Object.fromEntries(mirai.map(c => [c.moduleKey, c.label]));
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
    if (own) { status = isHeld(key) ? 'restricted' : NEW_ACTIONS.includes(key) ? 'integrated-staged' : tier === 'certified' ? 'certified' : tier === 'staged' ? 'integrated-staged' : tier; detail = 'MirAI proposal executor'; }
    else if (tier === 'blocked') { status = 'blocked'; detail = 'blocked by policy pattern'; }
    else if (tier === 'restricted') { status = 'restricted'; detail = 'bulk / selection or receipt bound / external effects'; }
    else if (/records\.|inventory\.(attach|relate|comment|assign|return|bulk)|documents\.create_from_source/.test(key)) { status = 'needs-adaptation'; detail = 'selection/receipt bound to an MCP grant session'; }
    else if (PRIORITY.has(c.moduleKey)) { status = 'needs-adaptation'; detail = 'prepare/execute exists in MCP; not bridged to the MirAI executor'; }
    else { status = 'reusable-not-prioritized'; detail = 'single-record prepare/execute exists; module not in the requested set'; }
  }
  rows.push({ description: String((write ? own?.description : null) ?? c.description ?? '').slice(0, 220), policyKey: write ? key : readKey(c.moduleKey), title: write ? (own?.label ?? c.title) : String(c.description ?? c.title).split(/(?<=[.:])\s/)[0].slice(0, 110), capabilityId: c.capabilityId, moduleKey: c.moduleKey, moduleLabel: moduleLabels[c.moduleKey] ?? registry.create(c.moduleKey, prisma).label ?? c.moduleKey, entity: c.entityKey ?? c.entities?.[0] ?? null, operation: c.operation, kind: c.operationKind, service: write ? (SERVICE[c.moduleKey] ?? c.moduleKey) : (runtime ?? 'none'),
    mcp: c.supportedSurfaces.includes('mcp'), mirai: c.supportedSurfaces.includes('mirai') || Boolean(own), prepareConfirm: write ? (own ? 'mirai-proposal' : 'mcp-prepare-commit') : 'none', permissions: c.requiredPermissions, status, detail });
}
// MirAI-only actions (not in the MCP catalog): enterprise additions, deletes, bulk, plan.
for (const [key, a] of miraiActions) {
  if (seen.has(key)) continue;
  const tier = tierOf(key), isNew = NEW_ACTIONS.includes(key);
  rows.push({ description: String(a.description ?? '').slice(0, 220), policyKey: key, title: a.label ?? key, capabilityId: `${a.moduleKey}:${key}`, moduleKey: a.moduleKey, moduleLabel: moduleLabels[a.moduleKey] ?? a.moduleKey, entity: key.split('.')[1], operation: key, kind: a.operation === 'delete' ? 'deletion' : 'modification', service: SERVICE[a.moduleKey] ?? a.moduleKey,
    mcp: false, mirai: true, prepareConfirm: 'mirai-proposal', permissions: [a.permission], status: isNew && tier !== 'restricted' ? 'integrated-staged' : tier === 'blocked' ? 'blocked' : tier === 'certified' ? 'certified' : tier === 'staged' ? 'integrated-staged' : tier === 'restricted' ? 'restricted' : 'existing-unverified',
    detail: isNew ? 'enterprise action (mirai-enterprise-actions.js)' : 'MirAI panel action' });
}
// Document intelligence families: read and analysis through the MirAI documents tool (no MCP equivalent), staged until enabled.
const FAMILY_INFO = {
  'runly.documents.read': ['Lectura documental', 'Listar documentos de la conversacion, leer tablas y consultar resultados guardados.', 'documents'],
  'runly.documents.extract': ['Extraccion estructurada', 'Convertir PDF, Excel, CSV y Word en tablas con su origen, metodo y advertencias; reutiliza el texto ya procesado.', 'extract'],
  'runly.documents.compare': ['Comparacion documental', 'Comparar tablas y listas entre documentos de forma exacta (claves, diferencias, faltantes, sobrantes, duplicados).', 'compare'],
  'runly.documents.reconcile': ['Reconciliacion empresarial', 'Contrastar documentos con Inventarios (series) y con partidas de ordenes de compra, sin vincular ni registrar nada.', 'reconcile'],
  'runly.documents.export': ['Exportacion de resultados', 'Descargar reconciliaciones en XLSX o CSV con identificadores como texto y sin formulas.', 'export'],
};
for (const moduleKey of DOCUMENT_FAMILIES) {
  const [title, description, operation] = FAMILY_INFO[moduleKey];
  rows.push({ description, policyKey: readKey(moduleKey), title, capabilityId: `${moduleKey}:documents_${operation}`, moduleKey, moduleLabel: `Documentos: ${title.toLowerCase()}`, entity: 'document', operation, kind: 'read', mcp: false, mirai: true,
    prepareConfirm: 'none (read and analysis only)', permissions: ['files.assets.read'], status: 'integrated-read-staged', detail: 'MirAI documents tool (services/doc-intelligence)' });
}
rows.sort((a, b) => a.capabilityId.localeCompare(b.capabilityId));

const count = (f) => rows.filter(f).length;
const summary = {
  universalCapabilities: universal.length, universalModification: universal.filter(c => c.operationKind !== 'read').length,
  miraiActions: miraiActions.size, miraiActionsNew: NEW_ACTIONS.length, certified: CERTIFIED_ACTIONS.length, stagedExisting: EXISTING_STAGED.length, homeVerified: VERIFIED_HOME_ACTIONS.length,
  integratedReads: count(r => r.status === 'integrated-read'), stagedReads: count(r => r.status === 'integrated-read-staged'), byStatus: Object.fromEntries([...new Set(rows.map(r => r.status))].sort().map(s => [s, count(r => r.status === s)])),
  byModule: Object.fromEntries([...new Set(rows.map(r => r.moduleKey))].sort().map(m => [m, { total: count(r => r.moduleKey === m), reads: count(r => r.moduleKey === m && r.kind === 'read'), writes: count(r => r.moduleKey === m && r.kind !== 'read'), integratedWrites: count(r => r.moduleKey === m && ['certified', 'integrated-staged'].includes(r.status)) }])),
};

return { summary, rows };
}
