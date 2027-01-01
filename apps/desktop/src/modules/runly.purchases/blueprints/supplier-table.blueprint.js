// Suppliers are directory contacts; Compras adds a profile and what was bought.
const col = (field, label, extra) => ({ field, label, sortable: false, ...extra })

export const SUPPLIER_TABLE = {
  key: 'purchases.suppliers.table',
  kind: 'TABLE',
  schema: {
    apiPath: '/purchases/suppliers',
    primaryField: 'name',
    cardMedia: 'avatar',
    pagination: { defaultPageSize: 25 },
    searchable: true,
    searchPlaceholder: 'Nombre, RFC o código',
    // The screen's "Proveedores / Todo el directorio" control changes it.
    defaultFilters: { scope: 'suppliers' },
    columns: [
      col('avatarUrl', 'Foto', { type: 'image', avatarLabelField: 'name' }),
      col('name', 'Proveedor', { link: true }),
      col('profile.supplierCode', 'Código'),
      col('taxId', 'RFC'),
      col('profile.paymentTerms', 'Condiciones'),
      col('documents', 'Documentos'),
      col('spend', 'Compra 12 meses', { type: 'currency' }),
      col('stats.payable', 'Por pagar', { type: 'currency', defaultVisible: false }),
    ],
    card: { subtitleFields: ['profile.supplierCode', 'taxId'], footer: { start: 'documents', end: 'spend' } },
    emptyState: { icon: 'Building2', title: 'Sin proveedores', message: 'Agrega contactos en el directorio para comprarles.' },
  },
}
