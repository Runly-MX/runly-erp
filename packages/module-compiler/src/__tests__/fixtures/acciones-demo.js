// Disposable demo modules for declarative actions (not the official modules).
import { field } from './compras-demo.js'

const base = (key, name, entities, extra = {}) => ({
  schemaVersion: 1, key, name, version: '1.0.0', icon: 'Package', color: '#2563EB', pwa: { shortName: name.slice(0, 12), startPath: '/x' }, entities, ...extra,
})
const estados = (values) => values.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))

// Purchase requests: approve, reject with a reason, cancel (all or nothing), edit.
export const solicitudes = () => base('custom.solicitudes_demo', 'Solicitudes', [{
  key: 'solicitud', label: 'Solicitud', pluralLabel: 'Solicitudes',
  fields: [
    field('folio', 'text', { required: true }), field('solicitante', 'text'), field('cantidad', 'number'), field('precio', 'decimal'),
    field('importe', 'formula', { resultType: 'number', expression: 'cantidad * precio', displayFormat: 'currency' }),
    field('estado', 'select', { required: true, options: estados(['pendiente', 'aprobada', 'rechazada', 'cancelada']) }),
    field('motivo', 'textarea'), field('aprobada_por', 'text'),
  ],
  uniques: [{ name: 'folio', fields: ['folio'], message: 'Ese folio ya existe.' }],
  checks: [{ key: 'cantidad_positiva', expression: 'EMPTY(cantidad) OR cantidad > 0', message: 'La cantidad debe ser mayor que cero.' }],
  actions: [
    { key: 'aprobar', label: 'Aprobar', icon: 'Check', variant: 'primary', placements: ['row', 'detail', 'bulk'], visibleWhen: 'estado == "pendiente"',
      enabledWhen: 'importe <= 50000 OR user_is_admin', disabledReason: 'Las solicitudes de más de 50,000 las aprueba un administrador.',
      steps: [{ op: 'transition', field: 'estado', from: ['pendiente'], to: 'aprobada' }, { op: 'update', set: { aprobada_por: 'user_name' } }],
      success: 'Solicitud {{folio}} aprobada.', bulk: { mode: 'partial', max: 50 } },
    { key: 'rechazar', label: 'Rechazar', icon: 'X', variant: 'destructive', placements: ['row', 'detail'], visibleWhen: 'estado == "pendiente"',
      params: [{ key: 'motivo', label: 'Motivo del rechazo', type: 'textarea', required: true }],
      confirm: { title: 'Rechazar solicitud', message: '¿Rechazar la solicitud {{folio}}?', destructive: true },
      steps: [{ op: 'transition', field: 'estado', from: ['pendiente'], to: 'rechazada' }, { op: 'update', set: { motivo: 'param_motivo' } }] },
    { key: 'cancelar', label: 'Cancelar', icon: 'Ban', variant: 'outline', placements: ['row', 'bulk'], visibleWhen: 'estado == "pendiente" OR estado == "aprobada"',
      confirm: { message: 'Se cancelarán {{selected_count}} solicitud(es).', destructive: true },
      steps: [{ op: 'transition', field: 'estado', from: ['pendiente', 'aprobada'], to: 'cancelada' }, { op: 'emit', event: 'solicitud_cancelada', payload: { folio: 'folio', importe: 'importe' } }], bulk: { mode: 'atomic', max: 20 } },
    { key: 'editar', label: 'Editar', placements: ['row', 'detail'], steps: [{ op: 'openForm', mode: 'edit' }] },
    { key: 'nueva_rapida', label: 'Nueva rápida', icon: 'Plus', placements: ['toolbar'], params: [{ key: 'folio', label: 'Folio', type: 'text', required: true }], steps: [{ op: 'create', entity: 'solicitud', set: { folio: 'param_folio', estado: '"pendiente"' } }], success: 'Solicitud {{param_folio}} creada.' },
  ],
}], {
  customEvents: [{ key: 'solicitud_cancelada', label: 'Solicitud cancelada', version: 1, payload: { folio: 'text', importe: 'number' } }],
  automations: [{ key: 'avisar_estado', label: 'Avisar cambio de estado', enabled: true, trigger: { type: 'record', entity: 'solicitud', on: 'update', when: { field: 'estado', op: 'changed' } },
    action: { service: 'runly.notifications:notifications.send', args: { userIds: { from: 'actor' }, title: { from: 'template', template: 'Solicitud {{folio}}: {{estado}}' } } } }],
})

// Inventory: activate/deactivate, assign owner, move, update many; unique serial and quantity rule stay in force.
export const inventarioAcciones = () => base('custom.inventario_acc', 'Inventario', [{
  key: 'articulo', label: 'Artículo', pluralLabel: 'Artículos',
  fields: [
    field('codigo', 'text', { required: true }), field('serie', 'text'), field('responsable', 'text'), field('existencias', 'number'), field('costo', 'decimal'),
    field('ubicacion', 'select', { options: estados(['almacen', 'sucursal_norte', 'sucursal_sur']) }),
    field('valor', 'formula', { resultType: 'number', expression: 'existencias * costo' }),
  ],
  uniques: [{ name: 'serie', fields: ['serie'], message: 'Ese número de serie ya está registrado.' }],
  checks: [{ key: 'existencias', expression: 'EMPTY(existencias) OR existencias >= 0', message: 'Las existencias no pueden ser negativas.' }],
  actions: [
    { key: 'desactivar', label: 'Desactivar', icon: 'PowerOff', variant: 'destructive', placements: ['row', 'bulk'], confirm: { message: '¿Desactivar {{selected_count}} artículo(s)?', destructive: true }, steps: [{ op: 'setEnabled', enabled: false }], bulk: { mode: 'atomic', max: 30 } },
    { key: 'activar', label: 'Activar', icon: 'Power', placements: ['bulk'], steps: [{ op: 'setEnabled', enabled: true }] },
    { key: 'asignar', label: 'Asignar responsable', icon: 'UserPlus', placements: ['row', 'detail', 'bulk'], params: [{ key: 'responsable', label: 'Responsable', type: 'text', required: true, default: 'user_name' }], steps: [{ op: 'update', set: { responsable: 'param_responsable' } }] },
    { key: 'mover', label: 'Cambiar ubicación', icon: 'MapPin', placements: ['row', 'bulk'], params: [{ key: 'ubicacion', label: 'Nueva ubicación', type: 'select', required: true, options: estados(['almacen', 'sucursal_norte', 'sucursal_sur']) }], steps: [{ op: 'update', set: { ubicacion: 'param_ubicacion' } }], bulk: { mode: 'partial', max: 100 } },
    { key: 'reasignar_serie', label: 'Reasignar serie', placements: ['row'], params: [{ key: 'serie', label: 'Nueva serie', type: 'text', required: true }], steps: [{ op: 'update', set: { serie: 'param_serie' } }] },
    { key: 'ajustar', label: 'Ajustar existencias', placements: ['row', 'bulk'], params: [{ key: 'delta', label: 'Cantidad (+/-)', type: 'number', required: true }], steps: [{ op: 'update', set: { existencias: 'existencias + param_delta' } }] },
  ],
}])

// Projects: complete / reopen tasks, assign, log hours (rollups follow), start an existing automation.
export const proyectosAcciones = () => base('custom.proyectos_acc', 'Proyectos', [
  { key: 'proyecto', label: 'Proyecto', pluralLabel: 'Proyectos', fields: [
    field('nombre', 'text', { required: true }), field('horas_estimadas', 'decimal'),
    field('horas_reales', 'rollup', { rollup: { entity: 'tarea', field: 'proyecto', aggregate: 'sum', source: 'horas' } }),
    field('avance', 'formula', { resultType: 'number', expression: 'IF(horas_estimadas > 0, ROUND(horas_reales / horas_estimadas * 100, 1), 0)' }),
  ] },
  { key: 'tarea', label: 'Tarea', pluralLabel: 'Tareas', fields: [
    field('titulo', 'text', { required: true }), field('estado', 'select', { required: true, options: estados(['abierta', 'hecha']) }), field('responsable', 'text'), field('horas', 'decimal'), field('completada_el', 'date'),
    field('proyecto', 'relation', { targetEntity: 'proyecto' }),
  ],
  actions: [
    { key: 'completar', label: 'Completar', icon: 'CheckCircle', variant: 'primary', placements: ['row', 'detail', 'bulk'], visibleWhen: 'estado == "abierta"',
      steps: [{ op: 'transition', field: 'estado', from: ['abierta'], to: 'hecha' }, { op: 'update', set: { completada_el: 'today' } }, { op: 'automation', key: 'avisar_tarea' }], success: 'Tarea completada.' },
    { key: 'reabrir', label: 'Reabrir', icon: 'RotateCcw', placements: ['row', 'detail'], visibleWhen: 'estado == "hecha"', steps: [{ op: 'transition', field: 'estado', from: ['hecha'], to: 'abierta' }] },
    { key: 'asignar', label: 'Asignar', icon: 'UserPlus', placements: ['row', 'bulk'], params: [{ key: 'responsable', label: 'Responsable', type: 'text', required: true }], steps: [{ op: 'update', set: { responsable: 'param_responsable' } }] },
    { key: 'registrar_horas', label: 'Registrar horas', icon: 'Clock', placements: ['row', 'detail'], params: [{ key: 'horas', label: 'Horas', type: 'decimal', required: true }], steps: [{ op: 'update', set: { horas: 'COALESCE(horas, 0) + param_horas' } }], success: 'Se registraron {{param_horas}} h.' },
    { key: 'duplicar', label: 'Duplicar', icon: 'Copy', placements: ['row'], steps: [{ op: 'create', entity: 'tarea', set: { titulo: 'titulo & " (copia)"', estado: '"abierta"', proyecto: 'proyecto' } }] },
  ] },
], {
  automations: [{ key: 'avisar_tarea', label: 'Avisar tarea completada', enabled: true, trigger: { type: 'record', entity: 'tarea', on: 'update', when: { field: 'estado', op: 'changed' } },
    action: { service: 'runly.notifications:notifications.send', args: { userIds: { from: 'actor' }, title: { from: 'template', template: 'Tarea {{titulo}}: {{estado}}' } } } }],
})
