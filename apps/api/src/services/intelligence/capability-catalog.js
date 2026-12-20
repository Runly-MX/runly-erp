// Derives discovery metadata for every existing MCP binding. Nothing here executes or enables a tool:
// it only classifies what the transport registry already declares (MirAI tools are reused by MCP adapters).
import { classifyEntity, ENTITY_LABELS, SELECTION_OP } from './capability-entities.js';
import { z } from 'zod';
import { queryPlanSchema } from '../home-query/plan.js';
import { filterSchema } from '../home-query/sources/executor.js';
import { supportsPersistentResultSet } from '../home-query/sources/index.js';
import { DUPLICATE_FIELDS } from '../capabilities/inventory-analytics.js';

const PURPOSE = [[/count|total|cuant/i, 'count'], [/search|find|buscar|deep/i, 'search'], [/list|lista|_all|recent/i, 'list']];
const purposeOf = name => PURPOSE.find(([re]) => re.test(name))?.[1] ?? 'get';

// Deterministic Spanish vocabulary per module (no model, no vectors). Module-wide terms only name the module's
// own subject matter; entity-specific words live in ENTITY_LABELS. Keys are the module key without "runly.".
export const DOMAIN_VOCABULARY = {
  inventory: 'inventario inventarios equipos computadoras laptop switches activos numero de activo series',
  purchases: 'compras compra orden de compra ordenes facturas proveedores gasto cotizaciones',
  projects: 'tareas pendientes proyectos horas',
  fleet: 'vehiculos camionetas mantenimiento mantenimientos flotilla conductores polizas',
  files: 'archivos fotografias fotos documentos evidencias documentacion carpetas',
  calendar: 'eventos agenda calendario citas',
  chat: 'mensajes conversaciones grabaciones transcripciones',
  contacts: 'contactos clientes personas proveedores',
  notes: 'notas apuntes',
  pfm: 'finanzas personales gastos presupuestos carteras movimientos',
  lms: 'cursos lecciones evaluaciones examenes capacitacion certificados',
  website: 'sitio web paginas publicacion',
  hr: 'empleados recursos humanos personal puestos departamentos',
  ledger: 'contabilidad cuentas transacciones categorias',
  catalog: 'catalogo productos categorias',
  documents: 'documentos plantillas generar',
  canvas: 'tableros planos canvas hotspots',
  studio: 'disenos plantillas studio',
  attendance: 'asistencia checador horas extra presencia',
  activity: 'actividad',
  automations: 'automatizaciones',
  identity: 'usuarios',
};
// Operation-level words that only make sense for one operation (keeps "campos personalizados" off unrelated tools).
export const OPERATION_VOCABULARY = { inventory_schema: 'campos personalizados esquema campos', inventory_catalog: 'marcas categorias ubicaciones modelos' };

const vocabulary = moduleKey => DOMAIN_VOCABULARY[moduleKey.split('.')[1]]?.split(' ') ?? [];
const labelsOf = entities => entities.flatMap(e => ENTITY_LABELS[e]?.flatMap(l => l.split(' ')) ?? []);

export function annotateTransportCatalog(universal, tools, { titles = {} } = {}) {
  let annotated = 0;
  for (const tool of tools) {
    const operations = tool.operations?.length ? tool.operations : [];
    for (const operation of operations) {
      const name = operation.name ?? operation.key;
      const write = tool.mode === 'prepare' || tool.mode === 'commit';
      const cls = classifyEntity(tool.moduleKey, name);
      for (const e of cls.entities) universal.declareEntity(tool.moduleKey, e);
      universal.annotate(`${tool.name}:${name}`, {
        capabilityId: `${tool.moduleKey}:${name}`, ...cls, purpose: write ? 'business_action' : purposeOf(name),
        operationKind: write ? 'modification' : 'read', title: operation.definition?.title ?? name.replace(/[_.]/g, ' '),
        description: operation.definition?.description ?? operation.description ?? name,
        moduleTitle: titles[tool.moduleKey] ?? tool.moduleKey,
        // MCP exposes every adapter; MirAI/Home only receive the read side until A2 declares otherwise.
        supportedSurfaces: write ? ['mcp'] : ['mcp', 'mirai'],
        aliases: [name, tool.domain, ...cls.entities, ...labelsOf(cls.entities), ...(OPERATION_VOCABULARY[name]?.split(' ') ?? [])].filter(Boolean),
        // Module-wide words weigh half as much: "tareas" should prefer task operations over any other projects operation.
        weakAliases: vocabulary(tool.moduleKey),
        resultSetSupport: { generates: false, consumes: false },
        implementationReference: { bindingId: `${tool.name}:${name}`, runtime: typeof operation.run === 'function' ? (SELECTION_OP.test(name) ? 'selection-bound' : 'service-read') : tool.intelligence ? 'intelligence' : write ? 'proposal' : 'none' },
      });
      annotated++;
    }
  }
  return annotated;
}

// Home sources already declare module, entity and read permission. They become read capabilities on the
// 'home' surface that generate and refine ResultSets. No executor is added: Home keeps running them.
export function declareHomeCapabilities(universal, sources) {
  for (const s of sources) {
    const persistent = supportsPersistentResultSet(s);
    const filters = s.custom?.filterSchema ?? filterSchema(s);
    const dimensions = Object.keys(s.dimensions ?? {});
    const measures = Object.keys(s.measures ?? {});
    const plans = s.ops.map(op => {
      const duplicates = op === 'duplicates';
      const shape = { ...queryPlanSchema.shape, module: z.literal(s.module), entity: z.literal(s.entity), op: z.literal(op),
        filters: (duplicates ? filters.pick({ adminStatus: true }) : filters).default({}) };
      delete shape.groupBy;
      delete shape.measure;
      delete shape.field;
      if (op === 'group') shape.groupBy = z.enum(dimensions);
      if (!duplicates && measures.length) shape.measure = z.enum(measures).optional();
      if (duplicates) shape.field = z.enum(Object.keys(DUPLICATE_FIELDS)).optional();
      if (duplicates || !s.period && s.module !== 'runly.inventory') delete shape.period;
      if (duplicates || s.module !== 'runly.inventory') delete shape.terms;
      return z.strictObject(shape);
    });
    const inputSchema = z.toJSONSchema(plans.length === 1 ? plans[0] : z.union(plans), { io: 'input' });
    universal.declareEntity(s.module, s.entity);
    universal.register({
      id: `home:${s.module}:${s.entity}`, moduleKey: s.module, operation: `home_${s.entity}`, permission: s.permission,
      scope: 'home:read', mode: 'query', approvalPolicy: 'none', guarantee: 'read-only',
      inputSchema, outputSchema: { type: 'object', properties: {
        status: { enum: ['ok', 'needs_input'] }, result: { type: 'object', properties: { kind: { type: 'string' }, total: { type: 'integer' } } },
      }, required: ['status'] },
    }, {
      capabilityId: `${s.module}:home_${s.entity}`, entityKey: s.entity, entityStatus: 'declared', entities: [s.entity], entityEvidence: 'home-source',
      purpose: 'list', operationKind: 'read', title: s.label, description: `Consulta Home de ${s.noun?.[1] ?? s.label}. Operaciones: ${s.ops.join(', ')}.`,
      supportedSurfaces: ['home', 'mirai'], implementationReference: { bindingId: `home:${s.module}:${s.entity}`, runtime: 'home-query' }, aliases: [s.entity, s.noun, ...labelsOf([s.entity])].filter(Boolean), weakAliases: vocabulary(s.module),
      supportedFilters: Object.keys(filters.shape), supportedAggregations: dimensions,
      pagination: s.ops.includes('list') ? { mode: 'page', maximum: queryPlanSchema.shape.limit.unwrap().maxValue } : null,
      resultSetSupport: persistent ? { generates: true, consumes: true, entityTypes: [s.entity], selections: ['dynamic', 'stable', 'page'], aggregations: true, requiresCompleteCoverage: false, revalidate: true } : { generates: false, consumes: false },
    });
  }
}
