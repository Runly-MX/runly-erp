export const universalDefinition = {
  schemaVersion: 1, key: 'custom.universalcheck', name: 'Universal synthetic', version: '1.0.0', icon: 'Package', color: '#2563EB', pwa: { shortName: 'Universal', startPath: '/assets' },
  entities: [
    { key: 'site', label: 'Sitio', fields: [{ key: 'name', type: 'text', required: true }, { key: 'asset_total', type: 'rollup', rollup: { entity: 'asset', field: 'site', source: 'quantity', aggregate: 'sum' } }] },
    { key: 'asset', label: 'Activo', fields: [
      { key: 'name', type: 'text', required: true }, { key: 'serial', type: 'text' }, { key: 'quantity', type: 'number' },
      { key: 'state', type: 'select', options: ['pending', 'reviewed'], default: 'pending' },
      { key: 'site', type: 'relation', targetEntity: 'site', onDelete: 'restrict' },
    ], layout: { mode: 'page', tabs: [{ key: 'general', label: 'General', sections: [{ key: 'data', type: 'fields', label: 'Datos', fields: ['name', 'serial', 'quantity', 'state', 'site'] }, { key: 'evidence', label: 'Evidencia', type: 'attachments' }] }] },
    actions: [{ key: 'review', label: 'Revisar', placements: ['row', 'bulk'], steps: [{ op: 'transition', field: 'state', from: ['pending'], to: 'reviewed' }], bulk: { max: 50, mode: 'atomic' } }] },
  ],
};
