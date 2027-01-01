// TABLE blueprint per report type, shared by the list and the pane beside an open report.
export const REPORT_STATUS_OPTIONS = [{ value: 'draft', label: 'Borrador', color: '#b45309' }, { value: 'finalized', label: 'Finalizado', color: '#059669' }]

export const REPAIR_PRIORITIES = [
  { label: 'Baja', value: 'low', color: '#64748b' }, { label: 'Normal', value: 'normal', color: '#2563eb' },
  { label: 'Alta', value: 'high', color: '#b45309' }, { label: 'Urgente', value: 'urgent', color: '#dc2626' },
]

export const REPORT_TABLES = {
  maintenance: {
    key: 'fleet.reports.maintenance.table',
    kind: 'TABLE',
    schema: {
      entity: 'report',
      component: 'RunlyTable',
      apiPath: '/fleet/reports/maintenance',
      primaryField: 'title',
      searchable: true,
      searchPlaceholder: 'Buscar reportes de mantenimiento...',
      columns: [
        { field: 'folio', label: 'Folio', sortable: true, defaultVisible: false },
        { field: 'title', label: 'Título', sortable: true, link: true },
        { field: 'vehicle_plate', label: 'Vehículo' },
        { field: 'status', label: 'Estado', sortable: true, type: 'select', options: REPORT_STATUS_OPTIONS },
        { field: 'report_date', label: 'Fecha', type: 'date', sortable: true },
        { field: 'total_cost', label: 'Total', type: 'currency', sortable: true, defaultVisible: false },
      ],
      rowActions: [
        { label: 'Ver detalle', permission: 'fleet.reports.read' },
        { label: 'Editar', permission: 'fleet.reports.update' },
        { label: 'Desactivar', permission: 'fleet.reports.delete' },
      ],
    },
  },
  service: {
    key: 'fleet.reports.service.table',
    kind: 'TABLE',
    schema: {
      entity: 'report',
      component: 'RunlyTable',
      apiPath: '/fleet/reports/service',
      primaryField: 'title',
      searchable: true,
      searchPlaceholder: 'Buscar reportes de servicio...',
      columns: [
        { field: 'folio', label: 'Folio', sortable: true, defaultVisible: false },
        { field: 'title', label: 'Título', sortable: true, link: true },
        { field: 'vehicle_plate', label: 'Vehículo' },
        { field: 'status', label: 'Estado', sortable: true, type: 'select', options: REPORT_STATUS_OPTIONS },
        { field: 'report_date', label: 'Fecha', type: 'date', sortable: true },
        { field: 'total_cost', label: 'Total', type: 'currency', sortable: true, defaultVisible: false },
      ],
      rowActions: [
        { label: 'Ver detalle', permission: 'fleet.reports.read' },
        { label: 'Editar', permission: 'fleet.reports.update' },
        { label: 'Desactivar', permission: 'fleet.reports.delete' },
      ],
    },
  },
  repair: {
    key: 'fleet.reports.repair.table',
    kind: 'TABLE',
    schema: {
      entity: 'report',
      component: 'RunlyTable',
      apiPath: '/fleet/reports/repair',
      primaryField: 'title',
      searchable: true,
      searchPlaceholder: 'Buscar reportes de reparación...',
      columns: [
        { field: 'folio', label: 'Folio', sortable: true, defaultVisible: false },
        { field: 'title', label: 'Título', sortable: true, link: true },
        { field: 'vehicle_plate', label: 'Vehículo' },
        { field: 'repair_priority', label: 'Prioridad', type: 'select', options: REPAIR_PRIORITIES },
        { field: 'status', label: 'Estado', sortable: true, type: 'select', options: REPORT_STATUS_OPTIONS },
        { field: 'report_date', label: 'Fecha', type: 'date', sortable: true },
        { field: 'total_cost', label: 'Total', type: 'currency', sortable: true, defaultVisible: false },
      ],
      rowActions: [
        { label: 'Ver detalle', permission: 'fleet.reports.read' },
        { label: 'Editar', permission: 'fleet.reports.update' },
        { label: 'Desactivar', permission: 'fleet.reports.delete' },
      ],
    },
  },
  other: {
    key: 'fleet.reports.other.table',
    kind: 'TABLE',
    schema: {
      entity: 'report',
      component: 'RunlyTable',
      apiPath: '/fleet/reports/other',
      primaryField: 'title',
      searchable: true,
      searchPlaceholder: 'Buscar reportes de otro tipo...',
      columns: [
        { field: 'folio', label: 'Folio', sortable: true, defaultVisible: false },
        { field: 'title', label: 'Título', sortable: true, link: true },
        { field: 'other_category_label', label: 'Categoría', defaultVisible: false },
        { field: 'vehicle_plate', label: 'Vehículo' },
        { field: 'status', label: 'Estado', sortable: true, type: 'select', options: REPORT_STATUS_OPTIONS },
        { field: 'report_date', label: 'Fecha', type: 'date', sortable: true },
        { field: 'total_cost', label: 'Total', type: 'currency', sortable: true, defaultVisible: false },
      ],
      rowActions: [
        { label: 'Ver detalle', permission: 'fleet.reports.read' },
        { label: 'Editar', permission: 'fleet.reports.update' },
        { label: 'Desactivar', permission: 'fleet.reports.delete' },
      ],
    },
  },
}
