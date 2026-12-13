import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createCapabilityRegistry } from '../../apps/api/src/mcp/registry.js';
import { createHomeSources } from '../../apps/api/src/services/home-query/sources/index.js';
const root = new URL('../../', import.meta.url);
const registry = createCapabilityRegistry({ prisma: {} });
const home = createHomeSources({ prisma: {} });
const wiring = await readFile(new URL('apps/api/src/routes/chat/mirai-actions-wiring.js', root), 'utf8');
const mirai = new Map(), failures = [];
for (const match of wiring.matchAll(/import \{ (create\w+MiraiCapabilities) \} from "(\.\.\/[^\"]+)"/g)) {
  try {
    const mod = await import(new URL(`../../apps/api/src/routes/chat/${match[2]}`, import.meta.url));
    const capability = mod[match[1]]({ prisma: {} });
    mirai.set(capability.moduleKey, capability);
  } catch { failures.push(match[1]); }
}
const rows = [];
for (const tool of registry.tools) {
  const cap = mirai.get(tool.moduleKey);
  const operations = tool.operations?.length ? tool.operations : [{ name: tool.name, permission: tool.permission }];
  for (const op of operations) {
    const operation = op.name ?? op.key;
    const mirrored = cap?.tools?.some(t => t.name === operation) || cap?.actions?.some(a => (a.key ?? a.name) === operation);
    const querySources = home.filter(s => s.module === tool.moduleKey);
    const domain = tool.moduleKey?.replace('runly.', '');
    let ui = false;
    try { ui = (await readdir(new URL(`apps/desktop/src/modules/runly.${domain}`, root))).length > 0; } catch { /* no UI directory */ }
    const shape = op.definition?.parameters ?? op.parameters;
    const adapterFile = ['files','identity','activity','chat'].includes(tool.domain) ? 'readonly' : tool.domain === 'core' ? 'module-actions' : tool.domain;
    rows.push({ module: tool.moduleKey ?? 'core/discovery', operation, tool: tool.name,
      ui: ui ? 'módulo presente; operación UI no certificada' : 'no constatada',
      home: querySources.length ? `fuentes ${querySources.map(s => s.entity).join(',')}; equivalencia por operación pendiente` : 'sin fuente analítica base',
      mirai: mirrored ? 'registrada' : 'no registrada con este nombre', mcp: 'registrada',
      sharedService: tool.intelligence ? 'apps/api/src/services/intelligence/' : tool.domain ? `apps/api/src/mcp/adapters/${adapterFile}.js` : 'apps/api/src/mcp/capabilities.js',
      permission: op.permission ?? tool.permission ?? tool.scope, filters: shape ? Object.keys(shape.properties ?? {}).join(', ') || 'sin parámetros' : 'schema cerrado; ver descriptor',
      aggregations: 'según operación; sin agregación arbitraria', search: /search|query/.test(operation) ? 'operación declarada' : 'no generalizable',
      write: tool.mode === 'prepare' || tool.mode === 'commit' || /_(prepare|commit)$/.test(tool.name) ? 'prepare/approval/commit' : tool.mode === 'run' ? 'estado técnico temporal' : 'lectura',
      gap: mirrored ? 'paridad de filtros/resultados por certificar' : 'sin adaptador directo a MirAI demostrado' });
  }
}
const escape = s => String(s).replaceAll('|', '\\|').replaceAll('\n',' ');
const columns = ['module','operation','ui','home','mirai','mcp','sharedService','permission','filters','aggregations','search','write','gap'];
const data = { status: 'REPRODUCIDA EN LABORATORIO: instanciación de registros sin ejecutar operaciones; disponibilidad efectiva por usuario no medida',
  tools: registry.tools.length, adapterModules: registry.moduleKeys.length, miraiModules: [...mirai.keys()], failures, rows };
await writeFile(new URL('docs/mirai-3/evidence/capabilities.json', root), JSON.stringify(data,null,2)+'\n');
await writeFile(new URL('docs/mirai-3/evidence/capabilities.md', root), '# Matriz por operación (generada)\n\n'+data.status+'\n\n'+
  '|'+columns.join('|')+'|\n|'+columns.map(()=>'---').join('|')+'|\n'+rows.map(r=>'|'+columns.map(k=>escape(r[k])).join('|')+'|').join('\n')+'\n');
console.log(JSON.stringify({ tools: data.tools, modules: data.adapterModules, miraiModules: data.miraiModules, failures, rows: rows.length }));
