// Evaluates the 10 reference scenarios against the live catalog. Discovery is computed; the rest is the
// documented state of the code (never "functional" just because a tool was found).
import { writeFileSync } from 'node:fs';
import { load, ctxFor } from './lib.mjs';

const { universal } = load();
const S = [
  ['1 Contar switches', 'switches', 'runly.inventory', 'read', 'Filtro "switches" y conteo exacto dependen de la interpretacion de MI03; hoy se cuenta con inventory_aggregate sobre categoria/texto.'],
  ['2 Inventarios de computadoras en agosto y noviembre', 'inventarios computadoras', 'runly.inventory', 'read', 'Dos periodos no contiguos: Home Query y agregacion los soportan por mes, la combinacion se valida en MI03.'],
  ['3 Vehiculos con mantenimiento pendiente', 'vehiculos mantenimiento', 'runly.fleet', 'read', 'Fuente Home fleet.service y herramientas de flotilla; el criterio "pendiente" es regla de MI03.'],
  ['4 Mis tareas pendientes', 'mis tareas', 'runly.projects', 'read', 'Falta resolver "mis" desde la identidad autenticada (MI02-A2/MI03).'],
  ['5 Compras de este mes', 'compras', 'runly.purchases', 'read', 'Periodo "este mes" lo cubre Home Query; sin dependencia de escritura.'],
  ['6 Esta factura existe en Compras', 'factura', 'runly.purchases', 'read', 'Busqueda por folio/proveedor; extraccion de la factura desde documento es MI02-E.'],
  ['7 Series existentes en Inventarios', 'numeros de serie', 'runly.inventory', 'read', 'Validacion por lote de series: inventory_deep_search; lote grande requiere ResultSet/MI04.'],
  ['8 Series en fotografias', 'fotografias series', 'runly.files', 'read', 'OCR y evidencia ya existen en Files/Inventario; cruce completo es MI04.'],
  ['9 Asignar grupo Necesidades Aeropuerto', 'campos personalizados', 'runly.inventory', 'write', 'BLOQUEADO: sin capacidad de campos personalizados ni escritura masiva sobre ResultSet (MI02-C/D).'],
  ['10 Crear orden de compra relacionada con inventarios', 'orden de compra', 'runly.purchases', 'write', 'Solo existe preparar/confirmar por propuesta humana; relacion con inventarios y creacion desde documento son MI02-E.'],
];
const rows = ['# MI02-A1 scenario evaluation (generated)', '', '| Scenario | Discovery | Contract | Authorization | Execution | Verdict / pending |', '|---|---|---|---|---|---|'];
for (const [name, q, mod, kind, note] of S) {
  const hits = ['mirai', 'mcp', 'home'].flatMap(s => universal.search(ctxFor(s), { query: q, limit: 8, ...(kind === 'write' ? { operationKind: 'modification' } : {}) }).items.map(i => ({ ...i, s })));
  const inMod = hits.filter(h => h.moduleKey === mod);
  const discovered = inMod.length > 0;
  const op = kind === 'write' ? inMod.find(h => h.operationKind === 'modification') : inMod.find(h => h.operationKind === 'read');
  const contract = op ? `top-ranked: ${op.capabilityId}` : 'none found';
  const exec = !op ? 'no' : kind === 'write' ? 'proposal only (human approval)' : 'read via MCP/MirAI';
  rows.push(`| ${name} | ${discovered ? 'approved' : kind === 'write' ? 'absent (expected: capability does not exist yet)' : 'FAILED'} | ${contract} | permission-gated (catalog) | ${exec} | ${note} |`);
}
writeFileSync(new URL('../../docs/mirai-3/evidence/mi02a1-scenarios.md', import.meta.url), rows.join('\n') + '\n');
console.log(rows.join('\n'));
