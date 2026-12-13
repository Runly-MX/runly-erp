// Derives discovery metadata for every existing MCP binding. Nothing here executes or enables a tool:
// it only classifies what the transport registry already declares (MirAI tools are reused by MCP adapters).
const PURPOSE = [[/count|total|cuant/i, 'count'], [/search|find|buscar|deep/i, 'search'], [/list|lista|_all|recent/i, 'list']];
const purposeOf = name => PURPOSE.find(([re]) => re.test(name))?.[1] ?? 'get';

// Deterministic Spanish vocabulary per domain (no model, no vectors). Add a domain here when a module joins discovery.
export const DOMAIN_VOCABULARY = {
  inventory: 'inventario inventarios equipos equipo computadoras computadora laptop switches switch activos activo serie series numeros de serie',
  purchases: 'compras compra orden de compra ordenes factura facturas proveedores proveedor gasto',
  projects: 'tareas tarea pendientes proyectos proyecto',
  fleet: 'vehiculos vehiculo camionetas camioneta mantenimiento flotilla',
  files: 'archivos archivo fotografias fotografia fotos documentos documento',
  calendar: 'eventos evento agenda calendario',
  chat: 'mensajes mensaje conversaciones',
  contacts: 'contactos contacto clientes personas',
  notes: 'notas nota',
};

export function annotateTransportCatalog(universal, tools, { titles = {} } = {}) {
  let annotated = 0;
  for (const tool of tools) {
    const operations = tool.operations?.length ? tool.operations : [];
    for (const operation of operations) {
      const name = operation.name ?? operation.key;
      const write = tool.mode === 'prepare' || tool.mode === 'commit';
      const entity = operation.entities?.[0]?.key ?? null;
      if (entity) universal.declareEntity(tool.moduleKey, entity);
      universal.annotate(`${tool.name}:${name}`, {
        capabilityId: `${tool.moduleKey}:${name}`, entityKey: entity, purpose: write ? 'business_action' : purposeOf(name),
        operationKind: write ? 'modification' : 'read', title: operation.definition?.title ?? name.replace(/_/g, ' '),
        description: operation.definition?.description ?? operation.description ?? name,
        moduleTitle: titles[tool.moduleKey] ?? tool.moduleKey,
        // MCP exposes every adapter; MirAI/Home only receive the read side until A2 declares otherwise.
        supportedSurfaces: write ? ['mcp'] : ['mcp', 'mirai'],
        aliases: [name, tool.domain, entity, ...(DOMAIN_VOCABULARY[tool.domain]?.split(' ') ?? [])].filter(Boolean),
        resultSetSupport: { generates: false, consumes: false },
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
    universal.declareEntity(s.module, s.entity);
    universal.register({
      id: `home:${s.module}:${s.entity}`, moduleKey: s.module, operation: `home_${s.entity}`, permission: s.permission,
      scope: 'home:read', mode: 'query', approvalPolicy: 'none', guarantee: 'read-only',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, outputSchema: { type: 'object' },
    }, {
      capabilityId: `${s.module}:home_${s.entity}`, entityKey: s.entity, purpose: 'list', operationKind: 'read',
      title: s.label, description: `Consulta Home de ${s.noun ?? s.label}: lista, cuenta y agrupa; conserva resultados.`,
      supportedSurfaces: ['home'], aliases: [s.entity, s.noun, ...(DOMAIN_VOCABULARY[s.module.split('.')[1]]?.split(' ') ?? [])].filter(Boolean),
      resultSetSupport: { generates: true, consumes: true, entityTypes: [s.entity], selections: ['dynamic', 'stable', 'page'], aggregations: true, requiresCompleteCoverage: false, revalidate: true },
    });
  }
}
