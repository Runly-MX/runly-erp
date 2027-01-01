import { useCallback, useMemo } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { RunlyTable, Button, PageHeader, ChipTabs } from '@runly/ui'
import { Plus } from 'lucide-react'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { componentRegistry } from '../../../lib/moduleComponentRegistry'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { REPORT_STATUS_OPTIONS, REPORT_TABLES } from '../blueprints/report-tables.blueprint.js'
import { useFleetLive } from '../hooks/useFleetLive.js'

const API_BASE = getApiUrl()

const REPORT_TABS = [
  { key: 'maintenance', label: 'Mantenimiento' },
  { key: 'service',     label: 'Servicio'      },
  { key: 'repair',      label: 'Reparación'    },
  { key: 'other',       label: 'Otro'          },
]

const CREATE_LABELS = {
  maintenance: 'Nuevo reporte',
  service: 'Nuevo reporte',
  repair: 'Nuevo reporte',
  other: 'Nuevo reporte',
}

export default function ReportsScreen() {
  const { '*': wildcard } = useParams()
  const navigate = useNavigate()
  const { session, userProfile } = useAuth()
  const canCreate = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes('fleet.reports.create'))
  const token = session?.access_token ?? null
  const { activeCompanyId } = useActiveCompany()
  const liveSignal = useFleetLive()

  const reportType = useMemo(() => {
    const segs = String(wildcard ?? '').replace(/^\/+/, '').split('/')
    const found = segs.find((s) => REPORT_TABS.some((t) => t.key === s))
    return found ?? 'maintenance'
  }, [wildcard])

  const currentBlueprint = useMemo(() => {
    const base = REPORT_TABLES[reportType]
    return {
      ...base,
      schema: {
        ...base.schema,
        urlFilters: true,
        filters: [{ field: 'status', label: 'Estado', type: 'select', options: REPORT_STATUS_OPTIONS }],
        counters: { field: 'status' },
        export: { apiPath: `/fleet/reports/export?type=${reportType}`, formats: ['xlsx'] },
        emptyState: {
          icon: 'ClipboardList',
          title: 'Aún no hay reportes de este tipo',
          message: 'Registra el primero para llevar el historial de la unidad. Si indicas la fecha del próximo servicio, se agrega al calendario.',
          actionLabel: CREATE_LABELS[reportType],
        },
      },
    }
  }, [reportType])

  const handleTabChange = useCallback((tab) => {
    navigate(`/app/m/runly.fleet/reports/${tab}`, { replace: true })
  }, [navigate])

  const handleView = useCallback((row) => {
    navigate(`/app/m/runly.fleet/reports/${row.id}`)
  }, [navigate])

  const handleEdit = useCallback((row) => {
    navigate(`/app/m/runly.fleet/reports/${reportType}/${row.id}/edit`)
  }, [navigate, reportType])

  const handleCreate = useCallback(() => {
    navigate(`/app/m/runly.fleet/reports/${reportType}/new`)
  }, [navigate, reportType])

  return (
    <div className="p-4 md:p-6 space-y-4">
      <PageHeader
        eyebrow="Runly Fleet"
        title="Reportes de Flota"
        description="Reportes de mantenimiento, servicio y reparación de la flota."
        actions={
          <Button onClick={handleCreate}>
            <Plus className="mr-2 h-4 w-4" />
            {CREATE_LABELS[reportType]}
          </Button>
        }
      />
      <ChipTabs
        ariaLabel="Tipos de reporte"
        showDescription={false}
        tabs={REPORT_TABS.map((tab) => ({ value: tab.key, label: tab.label }))}
        value={reportType}
        onChange={handleTabChange}
      />
      <RunlyTable
        key={reportType}
        blueprint={currentBlueprint}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        refreshSignal={liveSignal}
        componentRegistry={componentRegistry}
        onView={handleView}
        onEdit={handleEdit}
        rowHref={(row) => (row.id ? `/app/m/runly.fleet/reports/${row.id}` : null)}
        onEmptyCreate={canCreate ? handleCreate : undefined}
      />
    </div>
  )
}
