import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeModuleDefinition } from '@runly/module-compiler'
import { generateSampleRows } from '../module-builder-preview-service.js'

test('builder preview shows the values formulas really compute from the sample rows', () => {
  const definition = normalizeModuleDefinition({
    schemaVersion: 1, key: 'custom.prev_demo', name: 'Demo', version: '1.0.0', icon: 'Package', color: '#2563EB', pwa: { shortName: 'Demo', startPath: '/x' },
    entities: [{ key: 'orden', label: 'Orden', pluralLabel: 'Ordenes', fields: [
      { key: 'cantidad', type: 'number', label: 'Cantidad' }, { key: 'precio', type: 'decimal', label: 'Precio' },
      { key: 'total', type: 'formula', label: 'Total', resultType: 'number', expression: 'cantidad * precio' },
      { key: 'lineas', type: 'rollup', label: 'Líneas', rollup: { entity: 'orden', field: 'x', aggregate: 'count' } },
    ] }],
  })
  const [row] = generateSampleRows(definition.entities[0], 1)
  assert.equal(row.total, Math.round(row.cantidad * row.precio * 10000) / 10000)
  assert.equal(typeof row.lineas, 'number')
})
