// Three representative revisions of the demo application (Phase 5): initial, additive update, risky update.
import { readFileSync } from 'node:fs'
import { assignFieldIds } from '../../field-ids.js'

const clone = (value) => JSON.parse(JSON.stringify(value))
const base = JSON.parse(readFileSync(new URL('./assets-maintenance.definition.json', import.meta.url), 'utf8'))

export function revisions() {
  const v1 = assignFieldIds(base, []).definition
  let v2 = clone(v1)
  v2.version = '1.1.0'
  const activo = v2.entities.find((e) => e.key === 'activo')
  activo.fields.push({ key: 'ubicacion', type: 'text', label: 'Ubicación' })
  activo.fields.find((f) => f.key === 'costo_mensual').expression = 'IF(vida_util_meses > 0, ROUND(costo / vida_util_meses, 2), 0)'
  activo.actions.push({ key: 'reactivar', label: 'Reactivar', icon: 'RefreshCw', placements: ['row', 'detail'], visibleWhen: 'estado == "en_mantenimiento"', steps: [{ op: 'transition', field: 'estado', from: ['en_mantenimiento'], to: 'operativo' }], success: 'Activo {{codigo}} reactivado.' })
  v2.views.push({ key: 'activosmant.ubicaciones', kind: 'COMPOSED', schema: { title: 'Ubicaciones', path: '/app/m/custom.activosmant/ubicaciones', root: [{ id: 'g_ubic', type: 'chart', props: { title: 'Activos por ubicación', chart: 'bar' }, source: { entity: 'activo', aggregate: 'count', groupBy: 'ubicacion' } }] } })
  v2 = assignFieldIds(v2, [v1]).definition
  const v3 = clone(v2)
  v3.version = '2.0.0'
  const a3 = v3.entities.find((e) => e.key === 'activo')
  a3.fields.find((f) => f.key === 'costo').type = 'number'
  a3.fields.find((f) => f.key === 'nombre').fieldId = a3.fields.find((f) => f.key === 'nombre').fieldId
  a3.uniques.push({ name: 'nombre', fields: ['nombre'], message: 'El nombre ya existe.' })
  v3.automations[0].steps[0].args.title.template = 'Mantenimiento de {{codigo}}: {{input.motivo}}'
  return { v1, v2, v3 }
}
