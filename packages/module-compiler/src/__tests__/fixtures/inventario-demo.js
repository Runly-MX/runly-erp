// Disposable Inventory demo: unique serial, unique code per branch, computed stock value and quantity rules.
import { field } from './compras-demo.js'

export const inventario = () => ({
  schemaVersion: 1, key: 'custom.inventario_demo', name: 'Inventario demo', version: '1.0.0', icon: 'Package', color: '#2563EB',
  pwa: { shortName: 'Inventario', startPath: '/articulos' },
  entities: [{
    key: 'articulo', label: 'Artículo', pluralLabel: 'Artículos',
    fields: [
      field('codigo', 'text', { required: true }), field('sucursal', 'text', { required: true }), field('serie', 'text'),
      field('existencias', 'number'), field('costo', 'decimal'),
      field('valor', 'formula', { resultType: 'number', expression: 'existencias * costo', displayFormat: 'currency' }),
    ],
    uniques: [
      { name: 'serie', fields: ['serie'], message: 'Ese número de serie ya está registrado.' },
      { name: 'codigo_sucursal', fields: ['sucursal', 'codigo'], message: 'Ya existe ese código en la sucursal.' },
    ],
    checks: [{ key: 'existencias_no_negativas', expression: 'empty(existencias) OR existencias >= 0', message: 'Las existencias no pueden ser negativas.' }],
  }],
})
