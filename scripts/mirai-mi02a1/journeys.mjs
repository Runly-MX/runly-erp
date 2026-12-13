// MI02-A2 journeys: real catalog, full permissions, MirAI surface and the runner's runnable policy.
// Evaluates discovery + executability + token cost. It does NOT execute services (no database): real execution is a pending gate.
import { writeFileSync } from 'node:fs';
import { load, ctxFor, tokens } from './lib.mjs';
import { runnableFor, DEFAULT_READ_MODULES, FIND_CAPABILITIES_DEF, RUN_CAPABILITY_DEF } from '../../apps/api/src/routes/chat/mirai-capability-runner.js';
import { modelInputSchema } from '../../apps/api/src/services/intelligence/capability-contract.js';

const { universal } = load();
const ctx = ctxFor('mirai', { policyAllows: runnableFor(new Set(DEFAULT_READ_MODULES)) });
const J = [
  ['¿Cuántos switches tengo?', 'switches', ['runly.inventory:inventory_aggregate', 'runly.inventory:inventory_deep_search', 'runly.inventory:home_item'], 'Filtro por tipo "switch" y conteo: aggregate/Home Query con terms; mapeo semántico fino es MI03.'],
  ['Muéstrame los inventarios de computadoras', 'inventarios de computadoras', ['runly.inventory:inventory_deep_search', 'runly.inventory:home_item'], 'Lista por texto/tipo.'],
  ['¿Qué vehículos tenemos registrados?', 'vehiculos registrados', ['runly.fleet:fleet_vehicles_search', 'runly.fleet:fleet_vehicles_page', 'runly.fleet:home_vehicle'], 'Listado directo.'],
  ['¿Qué vehículos tienen mantenimiento pendiente?', 'vehiculos con mantenimiento pendiente', ['runly.fleet:home_service', 'runly.fleet:fleet_reports_page', 'runly.fleet:fleet_summary'], 'Criterio "pendiente" depende de la regla de MI03; el servicio expone reportes y próximas fechas.'],
  ['¿Cuáles son mis tareas pendientes?', 'mis tareas pendientes', ['runly.projects:projects_list_tasks', 'runly.projects:home_task'], '"Mis" requiere resolver al usuario autenticado en el filtro (la identidad la pone el servidor).'],
  ['Muéstrame las compras de este mes', 'compras de este mes', ['runly.purchases:purchases_search_documents', 'runly.purchases:home_order', 'runly.purchases:home_invoice'], 'Periodo "este mes": Home Query lo soporta (period=month).'],
  ['Busca esta orden de compra', 'orden de compra', ['runly.purchases:purchases_search_documents', 'runly.purchases:purchases_deep_search', 'runly.purchases:home_order'], 'Búsqueda por folio/texto.'],
  ['Busca este número de serie', 'numero de serie', ['runly.inventory:inventory_deep_search'], 'Búsqueda por serie en inventario.'],
  ['Muéstrame las fotografías asociadas a este equipo', 'fotografias de este equipo', ['runly.inventory:inventory_evidence', 'runly.inventory:inventory_file_versions', 'runly.files:files_record_attachments'], 'Requiere el equipo concreto (contexto de página o búsqueda previa).'],
  ['Busca un contacto', 'contacto', ['runly.contacts:contacts_search'], 'Búsqueda por nombre.'],
];
const rows = [];
for (const [question, query, accept, note] of J) {
  const reply = universal.search(ctx, { query, limit: 5 });
  const items = reply.items.map(i => ({ id: i.capabilityId, runtime: universal.resolve(ctx, i.capabilityId)?.runtime, params: Object.keys(modelInputSchema(universal.schema(ctx, i.capabilityId).inputSchema).properties ?? {}).length }));
  const hit = items.find(i => accept.includes(i.id));
  rows.push({ question, top5: items.map(i => i.id), accepted: hit?.id ?? null, via: hit?.runtime ?? null, findReplyTokens: tokens(items.map(i => ({ id: i.id, p: i.params }))), note });
}
const defsTokens = tokens([FIND_CAPABILITIES_DEF, RUN_CAPABILITY_DEF]);
const out = { toolDefsTokens: defsTokens, journeys: rows, discoverable: rows.filter(r => r.accepted).length, total: rows.length };
writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a2-journeys.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ defsTokens, discoverable: out.discoverable }), rows.map(r => `${r.accepted ? 'OK ' : 'MISS'} ${r.question} -> ${r.accepted ?? r.top5.slice(0, 3).join(',')} [${r.via}] ${r.findReplyTokens}t`).join('\n'));
