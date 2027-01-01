import { useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { RunlyCrudView, Button, PageHeader } from '@runly/ui'
import { Plus } from 'lucide-react'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { componentRegistry } from '../../../lib/moduleComponentRegistry'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { useFleetLive } from '../hooks/useFleetLive.js'
import { useCrudRoute } from '../../../hooks/useCrudRoute.js'
import { useRecordViewDesign } from '../../../hooks/useRecordViewDesign.jsx'

const API_BASE = getApiUrl()
const BASE_PATH = '/app/m/runly.fleet/insurance'

// status is computed by insurance-service.js.
const INSURANCE_STATUS_OPTIONS = [
  { value: 'active', label: 'Vigente', color: '#059669' },
  { value: 'expired', label: 'Vencida', color: '#dc2626' },
  { value: 'disabled', label: 'Inactiva', color: '#64748b' },
]

const COVERAGE_TYPE_OPTIONS = [
  { value: 'basic', label: 'Básica', color: '#64748b' },
  { value: 'comprehensive', label: 'Integral', color: '#0f766e' },
  { value: 'third_party', label: 'Terceros', color: '#2563eb' },
  { value: 'other', label: 'Otro', color: '#64748b' },
]

const INSURANCE_TABLE = {
  key: 'fleet.insurance_policy.table',
  kind: 'TABLE',
  schema: {
    entity: 'insurance_policy',
    component: 'RunlyTable',
    apiPath: '/fleet/insurance',
    primaryField: 'policy_number',
    searchable: false,
    urlFilters: true,
    // Disabled policies are not listed, so they have no counter or filter.
    filters: [{ field: 'status', label: 'Estado', type: 'select', options: INSURANCE_STATUS_OPTIONS.slice(0, 2) }],
    counters: { field: 'status', options: INSURANCE_STATUS_OPTIONS.slice(0, 2) },
    export: { apiPath: '/fleet/insurance/export', formats: ['xlsx'] },
    columns: [
      { field: 'vehicle_plate', label: 'Matrícula', sortable: false },
      { field: 'insurer_name', label: 'Aseguradora', sortable: true },
      { field: 'policy_number', label: 'No. Póliza', sortable: true, link: true },
      { field: 'coverage_type', label: 'Cobertura', sortable: false, type: 'select', options: COVERAGE_TYPE_OPTIONS },
      { field: 'start_date', label: 'Inicio vigencia', sortable: true, type: 'date', defaultVisible: false },
      { field: 'expiry_date', label: 'Fin vigencia', sortable: true, type: 'date' },
      { field: 'status', label: 'Estado', sortable: false, type: 'select', options: INSURANCE_STATUS_OPTIONS },
    ],
    actions: [{ label: 'Nueva póliza', permission: 'fleet.insurance.create', variant: 'primary' }],
    rowActions: [
      { label: 'Ver detalle', permission: 'fleet.insurance.read' },
      { label: 'Editar', permission: 'fleet.insurance.update' },
      { label: 'Desactivar', permission: 'fleet.insurance.delete' },
    ],
    emptyState: {
      icon: 'ShieldCheck',
      title: 'Aún no hay pólizas',
      message: 'Registra las pólizas de tus vehículos para recibir avisos antes de que venzan.',
      actionLabel: 'Crear póliza',
    },
  },
}

const INSURANCE_FORM = {
  key: 'fleet.insurance_policy.form',
  kind: 'FORM',
  schema: {
    entity: 'insurance_policy',
    component: 'RunlyForm',
    apiPath: '/fleet/insurance',
    sections: [
      {
        label: 'Datos de la póliza',
        icon: 'ShieldCheck',
        collapsible: true,
        fields: [
          {
            field: 'vehicle_id',
            label: 'Vehículo',
            type: 'relation',
            required: true,
            relation: {
              apiPath: '/fleet/vehicles',
              labelField: 'plate',
              pageSize: 50,
              preload: false,
              clearable: false,
              disabledField: 'enabled',
            },
          },
          { field: 'insurer_name', label: 'Aseguradora', type: 'text', required: true, hint: 'Nombre de la compañía aseguradora' },
          { field: 'policy_number', label: 'Número de póliza', type: 'text', required: true, hint: 'Identificador único de la póliza' },
          {
            field: 'coverage_type',
            label: 'Tipo de cobertura',
            type: 'select',
            options: COVERAGE_TYPE_OPTIONS,
          },
        ],
      },
      {
        label: 'Vigencia y costos',
        icon: 'CalendarDays',
        collapsible: true,
        fields: [
          { field: 'start_date', label: 'Inicio de vigencia', type: 'date', required: true },
          { field: 'expiry_date', label: 'Fin de vigencia', type: 'date', required: true },
          { field: 'premium', label: 'Prima anual', type: 'currency' },
          { field: 'currency', label: 'Moneda', type: 'text', hint: 'Código de 3 letras (ej. MXN, USD)' },
        ],
      },
      {
        label: 'Notas y adjunto',
        icon: 'FileText',
        collapsible: true,
        fields: [
          { field: 'notes', label: 'Notas adicionales', type: 'markdown' },
          { field: 'document_asset_id', label: 'Certificado (PDF)', type: 'file' },
        ],
      },
    ],
    submitLabel: 'Guardar póliza',
    cancelLabel: 'Cancelar',
  },
}

const INSURANCE_DETAIL = {
  key: 'fleet.insurance_policy.detail',
  kind: 'DETAIL',
  schema: {
    entity: 'insurance_policy',
    component: 'RunlyDetail',
    apiPath: '/fleet/insurance',
    hero: {
      titleField: 'insurer_name',
      subtitleFields: ['policy_number'],
      statusField: 'status',
      statusOptions: INSURANCE_STATUS_OPTIONS,
      fallbackIcon: 'ShieldCheck',
      metaChips: [
        { field: 'vehicle_plate', label: 'Vehículo', icon: 'Truck' },
        { field: 'coverage_type_label', label: 'Cobertura', icon: 'Shield' },
      ],
    },
    alerts: [
      { field: 'status', equals: 'expired', label: 'Póliza vencida', tone: 'bad', action: { label: 'Renovar', edit: true } },
    ],
    kpis: [
      { label: 'Cobertura', field: 'coverage_type_label', icon: 'Shield' },
      { label: 'Prima anual', field: 'premium', type: 'currency', icon: 'DollarSign' },
      { label: 'Inicio', field: 'start_date', type: 'date', icon: 'CalendarDays' },
      { label: 'Fin vigencia', field: 'expiry_date', type: 'date', icon: 'CalendarDays' },
    ],
    sections: [
      {
        label: 'Datos de la póliza',
        columns: 2,
        fields: [
          { field: 'vehicle_plate', label: 'Vehículo (matrícula)', icon: 'Truck' },
          { field: 'insurer_name', label: 'Aseguradora', icon: 'ShieldCheck' },
          { field: 'policy_number', label: 'Número de póliza', icon: 'Hash' },
          { field: 'status', label: 'Estado', type: 'select', options: INSURANCE_STATUS_OPTIONS, icon: 'Activity' },
        ],
      },
      {
        label: 'Vigencia y costos',
        columns: 2,
        fields: [
          { field: 'start_date', label: 'Inicio de vigencia', type: 'date', icon: 'CalendarDays' },
          { field: 'expiry_date', label: 'Fin de vigencia', type: 'date', icon: 'CalendarDays' },
          { field: 'premium', label: 'Prima anual', type: 'currency', icon: 'DollarSign' },
          { field: 'currency', label: 'Moneda', icon: 'Tag' },
        ],
      },
      {
        label: 'Notas',
        fields: [{ field: 'notes', label: 'Notas adicionales', type: 'markdown', icon: 'FileText' }],
      },
      {
        id: 'certificate',
        type: 'file-preview',
        label: 'Certificado de seguro',
        filePreview: {
          fileAssetIdField: 'document_asset_id',
          signedUrl: { endpointTemplate: '/files/:fileId/signed-url' },
          permissions: { read: 'fleet.insurance.read', fileRead: 'files.assets.read' },
        },
      },
    ],
    actions: [
      { label: 'Editar', permission: 'fleet.insurance.update' },
      { label: 'Desactivar', permission: 'fleet.insurance.delete' },
    ],
  },
}

function parseModeAndId(wildcard) {
  const segs = String(wildcard ?? '').replace(/^\/+/, '').replace(/^insurance\/?/, '').split('/').filter(Boolean)
  if (segs[0] === 'new') return { initialMode: 'create', recordId: null }
  if (segs[1] === 'edit') return { initialMode: 'edit', recordId: segs[0] }
  if (segs[0]) return { initialMode: 'detail', recordId: segs[0] }
  return { initialMode: 'list', recordId: null }
}

export default function InsuranceScreen() {
  const { '*': wildcard } = useParams()
  const navigate = useNavigate()
  const { session, userProfile } = useAuth()
  const token = session?.access_token ?? null
  const { activeCompanyId } = useActiveCompany()
  const liveSignal = useFleetLive()
  const canCreate = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes('fleet.insurance.create'))

  const { initialMode, recordId } = useMemo(() => parseModeAndId(wildcard), [wildcard])

  const { handleNavigate, recordHref } = useCrudRoute(BASE_PATH)
  const design = useRecordViewDesign(initialMode === 'detail' ? INSURANCE_DETAIL.key : null, INSURANCE_DETAIL)

  return (
    <div className="p-4 md:p-6 space-y-6 min-h-dvh">
      {initialMode === 'list' && (
        <PageHeader
          eyebrow="Runly Fleet"
          title="Seguros"
          description="Pólizas de seguro vigentes y vencidas de la flota."
          actions={
            canCreate && (
              <Button onClick={() => navigate(`${BASE_PATH}/new`)}>
                <Plus className="mr-2 h-4 w-4" />
                Nueva póliza
              </Button>
            )
          }
        />
      )}
      <RunlyCrudView
        tableBlueprint={INSURANCE_TABLE}
        formBlueprint={INSURANCE_FORM}
        detailBlueprint={design.blueprint}
        extraDetailActions={design.action ? [design.action] : []}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        refreshSignal={liveSignal}
        initialMode={initialMode}
        recordId={recordId}
        onNavigate={handleNavigate}
        recordHref={recordHref}
        componentRegistry={componentRegistry}
        suppressToolbarCreate
        showEmptyCreate={canCreate}
      />
      {design.dialog}
    </div>
  )
}
