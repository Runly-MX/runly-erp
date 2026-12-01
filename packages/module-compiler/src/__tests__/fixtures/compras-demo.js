// Disposable Purchases demo definition used by the computed-data tests (not the official module).
export const field = (key, type, extra = {}) => ({ key, type, label: key, ...extra })
export const compras = (overrides = {}) => ({
  schemaVersion: 1, key: 'custom.compras_demo', name: 'Compras demo', version: '1.0.0', icon: 'Package', color: '#2563EB',
  pwa: { shortName: 'Compras', startPath: '/ordenes' },
  entities: [{
    key: 'orden', label: 'Orden', pluralLabel: 'Ordenes',
    fields: [
      field('folio', 'text', { required: true }), field('cantidad', 'number'), field('precio', 'decimal'), field('descuento', 'decimal'),
      field('subtotal', 'formula', { resultType: 'number', expression: 'cantidad * precio * (1 - descuento / 100)', displayFormat: 'currency' }),
      field('total', 'formula', { resultType: 'number', expression: 'ROUND(subtotal * 1.16, 2)', displayFormat: 'currency' }),
    ],
    uniques: [{ name: 'folio', fields: ['folio'], message: 'Ese folio ya existe.' }],
    checks: [{ key: 'cantidad_no_negativa', expression: 'cantidad >= 0', message: 'La cantidad no puede ser negativa.' }],
    ...overrides,
  }].map((entity) => JSON.parse(JSON.stringify(entity))),
})
