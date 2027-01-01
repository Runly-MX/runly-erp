import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { Button, EmptyState, PageHeader, RunlyTable, Skeleton, StatusCounters } from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider.jsx'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { useCapabilities, usePurchasesCan, useViewCounts } from '../hooks/usePurchases.js'
import { usePurchaseRoute } from '../hooks/usePurchaseRoute.js'
import { documentTableBlueprint, sectionConfig } from '../blueprints/document-tables.blueprint.js'
import { activeView, filtersForView, viewFilters, viewParams } from '../lib/list-config.js'
import { KINDS, ROOT, STATUS, TONES, toneColor } from '../lib/purchases-constants.js'
import { purchaseCellRegistry } from '../components/PurchaseListCells.jsx'
import { SupplierField } from '../components/SupplierField.jsx'
import { CaseCreateDialog } from '../components/CaseCreateDialog.jsx'
import { ReadOnlyNotice } from '../components/ReadOnlyNotice.jsx'
import { RelationSuggestions } from '../components/RelationSuggestions.jsx'

const API_BASE = getApiUrl()

function viewColor(kind, chip) {
  const { status, overdue, withoutInvoice, withoutOrder } = viewParams(chip)
  if (overdue) return TONES.rose
  if (withoutInvoice || withoutOrder) return TONES.amber
  const meta = status && !status.includes(',') ? STATUS[kind][status] : null
  return meta ? toneColor(meta.tone) : undefined
}

// One screen for every document list (orders, invoices, requests, receipts,
// cases, payments), driven by lib/list-config.js.
export default function PurchaseDocumentList() {
  const { section, searchParams } = usePurchaseRoute()
  const { activeCompanyId } = useActiveCompany()
  const caps = useCapabilities()
  if (caps.isLoading) return <div className="min-h-dvh p-4 md:p-6"><Skeleton className="h-96 w-full rounded-md" /></div>
  const estado = searchParams.get('estado')
  return <SectionList key={`${activeCompanyId}:${section}:${caps.documentary}:${estado}`} section={section} estado={estado} caps={caps} />
}

function SectionList({ section, estado, caps }) {
  const navigate = useNavigate()
  const { session } = useAuth()
  const token = session?.access_token
  const { activeCompanyId } = useActiveCompany()
  const can = usePurchasesCan()
  const canReadInvoices = can(KINDS.invoices.read)
  const config = useMemo(() => sectionConfig(section, { documentary: caps.documentary, has: caps.has }), [section, caps.documentary, caps.has])
  const blueprint = useMemo(
    () => documentTableBlueprint(section, { documentary: caps.documentary, canReadInvoices, has: caps.has }),
    [section, caps.documentary, canReadInvoices, caps.has],
  )
  const { kind, chips } = config
  const kindMeta = KINDS[kind]

  // ?estado=<chip> opens the list on that view (links from Inicio).
  const [initialFilters] = useState(() => (chips.some((c) => c.value === estado) ? filtersForView(chips, estado) : null))
  const [view, setView] = useState(() => ({ filters: initialFilters ?? blueprint.schema.defaultFilters, search: '' }))
  // The table owns the view (it restores it on Volver); mirror what it reports.
  const onContextChange = useCallback(({ filters, search }) => {
    const next = { filters: viewFilters(chips, filters), search }
    setView((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
  }, [chips])
  const active = activeView(chips, view.filters)
  const [refreshSignal, setRefreshSignal] = useState(0)

  const enabled = !config.capability || caps.has(config.capability) || (section === 'cases' && ['requests', 'quotes', 'approvals'].some(caps.has))
  // A section turned off stays readable while it holds documents (history).
  const readOnly = !enabled && Boolean(caps.history?.[section])
  const countViews = useMemo(() => chips.map((chip) => ({ value: chip.value, params: viewParams(chip) })), [chips])
  const countParams = {
    ...(view.search ? { search: view.search } : {}),
    ...(view.filters.supplierId ? { supplierId: view.filters.supplierId } : {}),
  }
  const counts = useViewCounts(kind, countViews, countParams, { enabled: enabled || readOnly })

  const [caseOpen, setCaseOpen] = useState(false)
  const canCreate = enabled && kindMeta?.newLabel && can(kindMeta.create) && section !== 'payments'
  const onCreate = () => (section === 'cases' ? setCaseOpen(true) : navigate(`${ROOT}/${kind}/new`))
  const openRow = (row) => navigate(`${ROOT}/${kind}/${row.id}`)

  if (!enabled && !readOnly) {
    return (
      <div className="min-h-dvh p-4 md:p-6">
        <EmptyState icon={kindMeta?.icon} title="Esta sección no está activa"
          description="Tu flujo de compras no usa esta etapa. Puedes activarla en Configuración."
          action={can('purchases.settings.manage') ? { label: 'Ir a Configuración', onClick: () => navigate(`${ROOT}/settings`) } : null} />
      </div>
    )
  }

  return (
    <div className="min-h-dvh space-y-5 p-4 pb-24 md:p-6 md:pb-24">
      <PageHeader eyebrow="Compras" title={config.title} description={config.description}
        actions={canCreate ? <Button onClick={onCreate}><Plus className="h-4 w-4" />{kindMeta.newLabel}</Button> : null} />

      {readOnly ? <ReadOnlyNotice subject={`La sección ${config.title}`} /> : null}

      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <StatusCounters className="min-w-0 md:flex-1" active={active}
          items={chips.map((chip) => ({ value: chip.value, label: chip.label, color: viewColor(kind, chip), count: counts[chip.value] ?? '—' }))}
          onSelect={(value) => setView((current) => ({ ...current, filters: filtersForView(chips, value, current.filters.supplierId) }))} />
        {config.supplierFilter ? (
          <SupplierField label={null} value={view.filters.supplierId || null} placeholder="Todos los proveedores" className="w-full md:w-60 md:shrink-0"
            onChange={(id) => setView((current) => ({ ...current, filters: { ...current.filters, supplierId: id ?? '' } }))} />
        ) : null}
      </div>

      {section === 'invoices' && active === 'NO_ORDER' ? <RelationSuggestions onDone={() => setRefreshSignal((n) => n + 1)} /> : null}

      <RunlyTable
        blueprint={blueprint}
        componentRegistry={purchaseCellRegistry}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        initialFilters={initialFilters}
        externalFilters={view.filters}
        onContextChange={onContextChange}
        onView={openRow}
        rowHref={(row) => `${ROOT}/${kind}/${row.id}`}
        onEmptyCreate={canCreate ? onCreate : undefined}
        refreshSignal={refreshSignal}
      />

      {section === 'cases' ? <CaseCreateDialog open={caseOpen} onOpenChange={setCaseOpen} /> : null}
    </div>
  )
}
