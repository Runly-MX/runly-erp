// Independent desired readings. These are audit expectations, not new grammar rules.
const groups = [
  ['inventory', 'runly.inventory', 'item', 'count', [
    '¿Cuántos switches tengo?', 'Cuantos switches tenemos.', 'Dime cuántos equipos Cisco hay.',
    '¿Cuántos son Catalyst 9300?', '¿Cuántas computadoras tenemos?', 'Total de activos',
    'Cuenta los dispositivos', 'Cuántos artículos hay', 'cuantos equipos disponibles',
    'cuántos equipos asignados', 'cuantos equipos en mantenimiento', 'cuantos equipos sin serie',
  ]],
  ['inventory-language', 'runly.inventory', 'item', 'count', [
    'cuantos switch', 'cuantos switches', 'cuantos switch de red', 'cuantos conmutadores',
    'cuantos conmutadores de red', 'cuantos Cisco', 'cuantos Catalyst', 'cuantos C9300',
    'cuantos 9300', 'cuantos swiches', 'cuantos eqipos', 'cuantos dispositivos Cisco disponibles',
  ]],
  ['fleet', 'runly.fleet', 'vehicle', 'count', [
    'cuantos vehículos tenemos', 'cuantos vehiculos activos', 'cuantas camionetas están en mantenimiento',
    'cuantos autos sin conductor', 'cuantos coches inactivos', 'cuantas motos tenemos',
    'cuantos camiones retirados', 'total de flota', 'cuantos automóviles activos',
    'cuantos carros hay', 'cuantas unidades en taller', 'cuantos vehiculos con seguro por vencer',
  ]],
  ['purchases', 'runly.purchases', 'order', 'list', [
    'Qué compramos este mes', 'muestra compras de hoy', 'listar compras esta semana',
    'ver compras este año', 'cuales compras hay', 'dame listado de compras',
    'muestra compras pendientes', 'listar compras recibidas', 'compras en borrador',
    'lista compras del ultimo mes', 'ver compras de los últimos 30 días', 'muéstrame compras',
  ]],
  ['tasks', 'runly.projects', 'task', 'list', [
    'cuáles son mis tareas pendientes', 'lista tareas vencidas', 'muestra tareas de hoy',
    'ver tareas esta semana', 'mis tareas pendientes', 'listar tareas completadas',
    'tareas sin responsable', 'tareas para mañana', 'ver tareas próximas',
    'lista tareas por hacer', 'muestra tareas en progreso', 'dame tareas del proyecto Alfa',
  ]],
  ['projects', 'runly.projects', 'project', 'count', [
    'cuantos proyectos hay', 'total de proyectos', 'cuantos proyectos activos',
    'cuantos proyectos terminados', 'cuantos proyectos este mes', 'cuantos proyectos hoy',
    'cuantos proyectos esta semana', 'cuantos proyectos este año', 'cuantos proyectos pendientes',
    'cuantos proyectos archivados', 'cuantos proyctos hay', 'cuántos proyectos tenemos',
  ]],
  ['notes', 'runly.notes', 'note', 'count', [
    'cuantas notas tengo', 'total de notas', 'cuantas notas hoy', 'cuantas notas este mes',
    'cuantas notas esta semana', 'cuantas notas este año', 'cuantas notas pendientes',
    'cuantas notas compartidas', 'cuantas notas sin etiquetas', 'cuantas notas personales',
    'cuantas nots tengo', 'cuántas notas tenemos',
  ]],
  ['calendar', 'runly.calendar', 'event', 'list', [
    'muestra eventos de hoy', 'lista eventos mañana', 'ver eventos esta semana',
    'eventos próximos siete días', 'lista eventos este mes', 'muestra reuniones hoy',
    'ver citas mañana', 'lista eventos este año', 'eventos de la próxima semana',
    'muestra eventos pendientes', 'lista reuniones próximas', 'dame eventos',
  ]],
];

export const corpus = groups.flatMap(([group, module, entity, op, texts]) => texts.map(text => ({
  id: `NL${String(groups.slice(0, groups.findIndex(g => g[0] === group)).reduce((n,g) => n + g[4].length, 0) + texts.indexOf(text) + 1).padStart(3,'0')}`,
  group, text, expected: { module, entity, op },
})));

// Explicit semantics that must not disappear during parsing. Unsupported cases are intentionally retained.
corpus.push(...[
  ['cuantos equipos sin fotografía', { module: 'runly.inventory', entity: 'item', op: 'count', filters: { missingPhoto: true } }],
  ['cuantos equipos no son Cisco', { module: 'runly.inventory', entity: 'item', op: 'count', filters: { excludeBrand: 'Cisco' } }],
  ['cuantos equipos tengo asignados a mí', { module: 'runly.inventory', entity: 'item', op: 'count', filters: { assignedToMe: true } }],
  ['cuantos equipos entre enero y marzo', { module: 'runly.inventory', entity: 'item', op: 'count', filters: { dateRange: 'jan-mar' } }],
  ['equipos por marca', { module: 'runly.inventory', entity: 'item', op: 'group', groupBy: 'brand' }],
  ['vehiculos por estado', { module: 'runly.fleet', entity: 'vehicle', op: 'group', groupBy: 'status' }],
  ['tareas por proyecto', { module: 'runly.projects', entity: 'task', op: 'group', groupBy: 'project' }],
  ['compras por proveedor', { module: 'runly.purchases', entity: 'order', op: 'group', groupBy: 'supplier' }],
  ['cuanto hemos gastado en mantenimiento', { module: 'runly.fleet', entity: 'service', op: 'count', measure: 'cost' }],
  ['qué vehículos tienen documentación pendiente', { module: 'runly.fleet', entity: 'vehicle', op: 'list', filters: { documentsPending: true } }],
  ['cuantos empleados tenemos', { module: 'runly.hr', entity: 'employee', op: 'count' }],
  ['cuanto gastamos en finanzas este mes', { module: 'runly.ledger', entity: 'expense', op: 'count' }],
].map(([text, expected], i) => ({ id: `NL${97 + i}`, group: 'semantics', text, expected })));

export const continuations = [
  '¿Y cuántos son Cisco?', 'De esos, ¿cuáles son 9300?', '¿Cuáles no tienen fotografía?',
  'solo Cisco', 'ahora por marca', 'exportar a Excel', 'los mismos en tabla', 'solo disponibles',
  'los de ayer', 'sin los Cisco', 'Compáralos con esta factura', 'Genera un Excel con los que faltan',
].map((text,i) => ({ id: `NL${109+i}`, text, group: 'continuation' }));

const filterOracles = new Map([
  ['¿Cuántos switches tengo?', { categoryId: 'demo-switch' }],
  ['Cuantos switches tenemos.', { categoryId: 'demo-switch' }],
  ['Dime cuántos equipos Cisco hay.', { brandId: 'demo-cisco' }],
  ['¿Cuántos son Catalyst 9300?', { modelId: 'demo-model' }],
  ['¿Cuántas computadoras tenemos?', { categoryId: 'demo-computer' }],
  ['cuantos equipos disponibles', { status: 'available' }],
  ['cuántos equipos asignados', { status: 'assigned' }],
  ['cuantos equipos en mantenimiento', { status: 'maintenance' }],
  ['cuantos equipos sin serie', { missingSerial: true }],
  ['cuantos switch de red', { categoryId: 'demo-switch' }],
  ['cuantos conmutadores', { categoryId: 'demo-switch' }],
  ['cuantos C9300', { modelId: 'demo-model' }],
  ['cuantos 9300', { modelId: 'demo-model' }],
  ['cuantos dispositivos Cisco disponibles', { brandId: 'demo-cisco', status: 'available' }],
  ['cuantas camionetas están en mantenimiento', { status: 'maintenance' }],
  ['cuantos autos sin conductor', { withoutDriver: true }],
  ['cuantos equipos sin fotografía', { missingPhoto: true }],
  ['cuantos equipos no son Cisco', { excludeBrand: 'Cisco' }],
  ['cuantos equipos tengo asignados a mí', { assignedToMe: true }],
  ['cuantos equipos entre enero y marzo', { dateRange: 'jan-mar' }],
]);
for (const row of corpus) if (filterOracles.has(row.text)) row.expectedFilters = filterOracles.get(row.text);
