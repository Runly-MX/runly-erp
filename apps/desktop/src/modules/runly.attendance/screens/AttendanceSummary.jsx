import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ClipboardList, MonitorSmartphone, Radio, Target } from 'lucide-react'
import { Button, EmptyState, ErrorState } from '@runly/ui'
import { PendingReviewCards } from '../components/PendingReviewCards.jsx'
import { KioskStatusBadge, kioskTile } from '../components/KioskStatusChips.jsx'
import { PresenceChart } from '../components/PresenceChart.jsx'
import { QuotaCards } from '../components/QuotaCards.jsx'
import { CardSkeletons, PageShell, RowSkeletons, ScreenHeader, SectionCard } from '../components/shared.jsx'
import { SummaryStats } from '../components/SummaryStats.jsx'
import { useAttendancePermissions, useKiosks, useSummary } from '../hooks/useAttendanceData.js'
import { useLookups } from '../hooks/useLookups.js'
import { formatDateTime, tallyBy } from '../lib/attendanceLabels.js'

const BASE = '/app/m/runly.attendance'

export default function AttendanceSummary() {
  const navigate = useNavigate()
  const summary = useSummary()
  // The summary payload only carries a slim kiosk list; the full list knows who awaits approval.
  const kiosks = useKiosks({ refetchInterval: 20_000 })
  const lookups = useLookups()
  const { canConfigure } = useAttendancePermissions()
  const data = summary.data

  const byGroup = useMemo(() => tallyBy(data?.present?.byGroup, lookups.groups, 'Sin grupo'), [data, lookups.groups])
  const byCategory = useMemo(() => tallyBy(data?.present?.byCategory, lookups.categories, 'Sin categoría'), [data, lookups.categories])

  if (summary.isError) {
    return <PageShell><ScreenHeader title="Resumen" /><ErrorState onRetry={() => summary.refetch()} /></PageShell>
  }
  const kioskRows = (kiosks.data ?? []).filter((k) => k.enabled !== false)

  return (
    <PageShell>
      <ScreenHeader
        title="Resumen"
        description="Quién está presente ahora, cumplimiento de cuotas y estado de los kioskos. Se actualiza cada 20 segundos."
        actions={<Button variant="outline" onClick={() => navigate(`${BASE}/punches`)}><ClipboardList className="h-4 w-4" />Ver checadas</Button>}
      />

      <SummaryStats data={data} loading={summary.isLoading} />
      <PendingReviewCards pendingCorrections={data?.pendingCorrections ?? 0} />

      <SectionCard title="Presencia en vivo" description="Personas dentro en este momento" icon={Radio}>
        {summary.isLoading ? <CardSkeletons count={2} /> : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <PresenceChart title="Por grupo" data={byGroup} bare />
            <PresenceChart title="Por categoría" data={byCategory} bare />
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Cumplimiento de cuotas" description="Presentes contra el mínimo requerido" icon={Target}
        actions={<Button variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => navigate(`${BASE}/setup?tab=quotas`)}>Configurar cuotas</Button>}
      >
        {summary.isLoading ? <CardSkeletons /> : <QuotaCards rows={data?.quotas?.rows ?? []} lookups={lookups} />}
      </SectionCard>

      <SectionCard
        title="Kioskos" description="Dispositivos de registro" icon={MonitorSmartphone}
        actions={<Button variant="ghost" size="sm" className="max-sm:min-h-11" onClick={() => navigate(`${BASE}/kiosks`)}>Administrar</Button>}
      >
        {kiosks.isLoading ? <RowSkeletons /> : kioskRows.length === 0 ? (
          <EmptyState
            icon={MonitorSmartphone} title="Aún no hay kioskos" description="Crea un kiosko y ábrelo en una tableta para empezar a registrar checadas."
            action={canConfigure ? { label: 'Crear kiosko', onClick: () => navigate(`${BASE}/kiosks`) } : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {kioskRows.map((kiosk) => (
              <div key={kiosk.id} className="flex min-h-14 items-center gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${kioskTile(kiosk)}`}><MonitorSmartphone className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{kiosk.name}</p>
                  <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">Última señal: {formatDateTime(kiosk.lastSeenAt)}</p>
                </div>
                <KioskStatusBadge kiosk={kiosk} />
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </PageShell>
  )
}
