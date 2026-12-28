// apps/desktop/src/modules/runly.pos/retail/RetailOrdersScreen.jsx
import { useEffect, useState } from 'react'
import {useSearchParams} from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Button, EmptyState, ErrorState, FilterBar, MobileFiltersSheet, SearchInput, Skeleton, StatusPill } from '@runly/ui'
import { ChevronLeft, ChevronRight, Lock, ReceiptText } from 'lucide-react'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly.js'
import PosListPage, { POS_CARD, POS_ROW_BUTTON } from '../components/PosListPage.jsx'
import OrderDetailDialog from './components/OrderDetailDialog.jsx'
import { classifyPosReadError } from './lib/retailErrors.js'
import { ORDER_STATUS_META, formatMoney } from './lib/retailRules.js'

const PAGE_SIZE = 25
const NO_FILTERS = { outletId: '', experience: '', status: '', from: '', to: '' }
const STATUS_OPTIONS = [{ value: 'OPEN', label: 'Sin cobrar' }, { value: 'SENT', label: 'Enviadas a cocina' }, { value: 'PAID', label: 'Pagadas' }, { value: 'CANCELLED', label: 'Canceladas' }, { value: 'REFUNDED', label: 'Devueltas' }]
const EXPERIENCE_OPTIONS = [{ value: 'RETAIL', label: 'Tienda' }, { value: 'RESTAURANT', label: 'Restaurante' }]

function when(value) {
  try { return new Date(value).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) } catch { return '' }
}

// Order history on C2 (filters by outlet, register, status, folio and dates,
// as the contract defines). Detail, receipts, cancel and refund open from a row.
function RetailOrdersView() {
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const { activeCompanyId } = useActiveCompany()
  const [filters, setFiltersState] = useState(NO_FILTERS)
  const { outletId, experience, status, from, to } = filters
  const setFilters = (next) => { setFiltersState(next); setPage(1) }
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [params,setParams]=useSearchParams()
  const requested=params.get('order')
  const [openId, setOpenId] = useState(()=>/^[0-9a-f-]{36}$/i.test(requested??'')?requested:null)
  useEffect(() => { const t = setTimeout(() => { setSearch(text.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [text])
  const validSearch = /^#?\d{1,9}$|^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/.test(search) ? search : ''

  const context = useQuery({
    queryKey: ['pos-retail-context', activeCompanyId, null, null, token],
    queryFn: () => runly.commerce.context({}, token),
    enabled: Boolean(token && activeCompanyId),
    staleTime: 60_000,
  })
  const outlets = context.data?.data?.outlets ?? []
  const retailOnly = outlets.length > 0 && outlets.every((o) => o.mode === 'RETAIL')
  const query = {
    ...(experience ? { experience } : {}),
    ...(outletId ? { outletId } : {}),
    ...(status ? { status } : {}),
    ...(validSearch ? { search: validSearch } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    hideEmpty: true,
    page,
    pageSize: PAGE_SIZE,
  }
  const list = useQuery({
    queryKey: ['pos-retail-orders', activeCompanyId, query, token],
    queryFn: () => runly.commerce.listOrders(query, token),
    enabled: Boolean(token && activeCompanyId),
    placeholderData: keepPreviousData,
  })
  const rows = list.data?.data ?? []
  const pagination = list.data?.pagination
  const totalPages = pagination ? Math.max(1, Math.ceil(pagination.total / PAGE_SIZE)) : 1
  const error = list.error ? classifyPosReadError(list.error) : null
  const activeFilters = Object.values(filters).filter(Boolean).length
  const filterDefs = [
    { key: 'dates', label: 'Fecha', type: 'daterange', fromKey: 'from', toKey: 'to' },
    ...(outlets.length > 1 ? [{ key: 'outletId', label: 'Sucursal', type: 'select', options: outlets.map((o) => ({ value: o.id, label: o.name })) }] : []),
    ...(!retailOnly ? [{ key: 'experience', label: 'Tipo', type: 'select', options: EXPERIENCE_OPTIONS }] : []),
    { key: 'status', label: 'Estado', type: 'select', options: STATUS_OPTIONS },
  ]

  return (
    <PosListPage title="Ventas">

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={text} onChange={(e) => setText(e.target.value)} onClear={() => setText('')} placeholder="Folio, venta o comprobante" aria-label="Buscar por folio, número de venta o comprobante anterior" className="min-w-60 flex-1" />
        <div className="hidden items-center gap-2 md:flex">
          <FilterBar filters={filterDefs} value={filters} onChange={setFilters} />
        </div>
        <MobileFiltersSheet activeCount={activeFilters} onClear={() => setFilters(NO_FILTERS)}>
          <FilterBar filters={filterDefs} value={filters} onChange={setFilters} />
        </MobileFiltersSheet>
      </div>
      {search && !validSearch && <p className="text-sm text-amber-900 dark:text-amber-300">Escribe el número de la venta (125) o el folio completo (CAJA-1-00000125).</p>}

      <div aria-busy={list.isFetching}>
        {list.isPending ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-lg" />)}</div>
        ) : error ? (
          error.kind === 'forbidden'
            ? <EmptyState icon={Lock} title="No tienes acceso a las ventas" description={error.message} />
            : <ErrorState title="No se pudieron cargar las ventas" description={error.message} onRetry={list.refetch} />
        ) : rows.length === 0 ? (
          <EmptyState icon={ReceiptText} title="Sin ventas" description={validSearch ? `No hay ventas con el folio ${validSearch}.` : 'No hay ventas con estos filtros.'} />
        ) : (
          <ul className={`divide-y divide-[hsl(var(--border))] overflow-hidden ${POS_CARD}`}>
            {rows.map((o) => {
              const meta = ORDER_STATUS_META[o.status] ?? { label: o.status, tone: 'neutral' }
              const fullRefund = o.refundStatus === 'FULL'
              const detail = [
                when(o.openedAt),
                o.lineCount === 1 ? '1 artículo' : `${o.lineCount} artículos`,
                o.folioText ? `folio ${o.folioText}` : o.receiptNumber ? `comprobante #${o.receiptNumber}` : null,
                o.experience === 'RESTAURANT' ? o.waiterName : null,
                outlets.length > 1 ? outlets.find((x) => x.id === o.outletId)?.name : null,
                o.source === 'OFFLINE_DEVICE' ? `registrada sin conexión, recibida ${when(o.importedAt)}` : null,
              ].filter(Boolean).join(' · ')
              return (
                <li key={o.id}>
                  <button type="button" onClick={() => setOpenId(o.id)} className={`block min-h-16 w-full px-4 py-3 text-left hover:bg-[hsl(var(--muted))]/50 ${POS_ROW_BUTTON}`}>
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 font-semibold text-[hsl(var(--foreground))]">{o.experience !== 'RESTAURANT' ? `Venta #${o.orderNumber}` : o.orderLabel ? `${o.orderLabel} · cuenta #${o.orderNumber}` : `Cuenta #${o.orderNumber}`}</span>
                      <span className="shrink-0 text-base font-bold tabular-nums text-[hsl(var(--foreground))]">{o.historicalCurrencyUnknown ? 'Moneda desconocida' : formatMoney(o.totalAmount, o.currency)}</span>
                    </span>
                    <span className="mt-1 flex items-end justify-between gap-3">
                      <span className="min-w-0 text-xs text-[hsl(var(--muted-foreground))]">{detail}</span>
                      <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row">
                        {!(o.status === 'REFUNDED' && !o.cancelled && fullRefund) && <StatusPill size="sm" tone={o.cancelled ? 'danger' : meta.tone}>{o.cancelled ? 'Cancelada' : meta.label}</StatusPill>}
                        {o.refundStatus && o.refundStatus !== 'NONE' && <StatusPill size="sm" tone="warning">{fullRefund ? 'Devuelta completa' : 'Devolución parcial'}</StatusPill>}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {pagination && pagination.total > 0 && (
        <nav className="flex flex-wrap items-center justify-between gap-3 text-sm text-[hsl(var(--muted-foreground))]" aria-label="Paginación de ventas">
          <span aria-live="polite">{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, pagination.total)} de {pagination.total}</span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="Página anterior" className="max-sm:h-11"><ChevronLeft className="h-4 w-4" aria-hidden="true" />Anterior</Button>
              <span className="tabular-nums">Página {page} de {totalPages}</span>
              <Button variant="outline" onClick={() => setPage(page + 1)} disabled={!pagination.hasMore} aria-label="Página siguiente" className="max-sm:h-11">Siguiente<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
          )}
        </nav>
      )}

      {openId && (
        <OrderDetailDialog
          orderId={openId}
          token={token}
          companyId={activeCompanyId}
          userProfile={userProfile}
          outlets={outlets}
          capabilities={context.data?.data?.capabilities ?? {}}
          methods={context.data?.data?.paymentMethods ?? []}
          onClose={() => {setOpenId(null);if(params.has('order')){const next=new URLSearchParams(params);next.delete('order');setParams(next,{replace:true})}}}
          onChanged={() => list.refetch()}
        />
      )}
    </PosListPage>
  )
}

export default function RetailOrdersScreen(){
  const {activeCompanyId}=useActiveCompany()
  const {userProfile}=useAuth()
  return <RetailOrdersView key={`${userProfile?.id}:${activeCompanyId}`} />
}
