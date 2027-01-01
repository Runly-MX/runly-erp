// Base of the inventory list, shared by InventoryScreen (which adds its filters and
// the label column) and the list pane beside an open item.
import { ADMIN_STATUSES } from '../lib/admin-status.js'
import { ITEM_STATUSES } from '../lib/inventory-constants.js'

export const STATUS_OPTIONS = ITEM_STATUSES.map(s => ({ value: s.value, label: s.label }))
const ADMIN_OPTIONS = ADMIN_STATUSES.map(s => ({ value: s.value, label: s.label }))

export const INVENTORY_ITEMS_TABLE = {
  key: 'inventory.items.table',
  schema: {
    apiPath: '/inventory/items',
    primaryField: 'name',
    // List/grid cards show the tag under the item's name.
    subtitleField: 'assetTag',
    searchable: true,
    searchPlaceholder: 'Buscar por serie, activo, nombre... (varios separados por coma)',
    columns: [
      {
        field: 'coverImageFileId',
        label: 'Imagen',
        type: 'image-asset',
        sortable: false,
        imagesApiPath: '/inventory/items/:id/files',
      },
      { field: 'folio',          label: 'Folio', sortable: true },
      { field: 'assetTag',       label: 'N.º de activo', sortable: true  },
      { field: 'name',           label: 'Nombre',      sortable: true,  link: true },
      { field: 'categoryName',   label: 'Tipo',        sortable: true  },
      { field: 'brandName',      label: 'Marca',       sortable: true  },
      { field: 'areaName',       label: 'Área',        sortable: true  },
      {
        field: 'status', label: 'Asignación', sortable: true, type: 'select',
        options: STATUS_OPTIONS,
      },
      { field: 'adminStatus',    label: 'Estado',      sortable: true,  type: 'select', options: ADMIN_OPTIONS },
      { field: 'assignedToName', label: 'Responsable', sortable: true  },
      { field: 'componentLabel', label: 'Vínculo', sortable: false },
      { field: 'purchaseInvoiceNumber', label: 'Factura', sortable: false },
      { field: 'purchaseOrderNumber', label: 'Orden de compra', sortable: false },
      { field: 'conditionName',  label: 'Condición',   sortable: false, defaultVisible: false },
      { field: 'locationName',   label: 'Ubicación',   sortable: true,  defaultVisible: false },
      { field: 'serialNumber',   label: 'No. Serie',   sortable: true,  defaultVisible: false },
      { field: 'model',          label: 'Modelo',      sortable: true,  defaultVisible: false },
      { field: 'purchaseDate',   label: 'Compra',      sortable: true,  type: 'date', defaultVisible: false },
      { field: 'warrantyExpiry', label: 'Garantía',    sortable: true,  type: 'date', defaultVisible: false },
      { field: 'createdAt',      label: 'Alta',        sortable: true,  type: 'date', defaultVisible: false },
      { field: 'updatedAt',      label: 'Actualizado', sortable: true,  type: 'date', defaultVisible: false },
    ],
    emptyState: { message: 'No hay activos registrados.' },
  },
}
