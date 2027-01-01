// apps/desktop/src/modules/runly.ledger/screens/SpreadsheetRegister.jsx
import { useEffect, useMemo, useRef, useState } from 'react'
import { useOfflineStatus } from '@runly/offline'
import { toast } from 'sonner'
import { Layers, SearchX, Tag, Plus, Wallet, ArrowDownLeft, ArrowUpRight, Maximize2, Minimize2, SlidersHorizontal } from 'lucide-react'
import { Button, ConfirmDialog, EmptyState, ErrorState, SearchInput, Skeleton, Combobox, DateRangeFilter, ViewModeSwitch, getStoredViewMode, useIsMobile } from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider'
import { useAccountTransactions, useAccountSummary, useLedgerSQLite } from '../hooks/use-ledger-queries.js'
import { useTransactionMutations } from '../hooks/useTransactionMutations.js'
import { EDITABLE_COLS, PAGE_STEP, emptyRow, buildTransactionPayload, toDateValue } from '../lib/spreadsheet-helpers.js'
import { nextSort, sortRows } from '../lib/register-sort.js'
import MobileTransactionList from '../components/MobileTransactionList.jsx'
import MobileTransactionSheet from '../components/MobileTransactionSheet.jsx'
import DesktopTransactionTable from '../components/DesktopTransactionTable.jsx'
import { computeReorder } from '../components/SortableRegister.jsx'
import { LedgerStatStrip } from '../components/LedgerStatCard.jsx'

function fmtCurrency(amount, currency = 'MXN') {
  return Number(amount ?? 0).toLocaleString('es-MX', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  })
}

export default function SpreadsheetRegister({
  accountId,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onRowCountChange,
  types = [],
  categories = [],
  canWrite = true,
  currency = 'MXN',
}) {
  const { session } = useAuth()
  const { isOnline } = useOfflineStatus()
  const { isUsingLocalLedger } = useLedgerSQLite()
  const token = session?.access_token ?? null
  const [newRow, setNewRow] = useState(null)
  const [limit, setLimit] = useState(PAGE_STEP)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [mobileSheet, setMobileSheet] = useState(null) // { mode: 'new' | 'edit', draft }
  const [search, setSearch] = useState('')
  const [filterValue, setFilterValue] = useState({ tipo: [], categoria: [] }) // multi-select: arrays of ids
  const [sort, setSort] = useState(null) // { key, dir: 'asc' | 'desc' } | null
  // Mobile only: 'cards' (touch list + sheet editor) or 'table' (the same
  // inline spreadsheet grid desktop uses). Desktop always shows the grid.
  const [mobileView, setMobileView] = useState(() => getStoredViewMode('ledger-register-mobile', 'cards'))
  // CSS overlay rather than the browser Fullscreen API: dialogs, sheets and
  // date pickers portal to <body> and would be invisible outside the
  // fullscreen element.
  const [fullscreen, setFullscreen] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const tableRef = useRef(null)
  const isMobile = useIsMobile(640)
  const showCards = isMobile && mobileView !== 'table'
  const mobileTable = mobileView === 'table'

  useEffect(() => {
    if (!fullscreen) return undefined
    function onKey(e) {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return
      // Escape inside a grid cell cancels the edit; don't also exit.
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return
      setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])
  const canEdit = isOnline && !!token && canWrite

  const queryKey = ['ledger-transactions', accountId, dateFrom ?? null, dateTo ?? null, limit, isUsingLocalLedger ? 'local' : 'remote']
  const { data, isLoading, isError, refetch } = useAccountTransactions(accountId, { dateFrom, dateTo, limit })
  // Reused by the account's "Resumen" tab too (useAccountSummary) — React Query
  // dedupes the identical queryKey, so switching tabs is a cache hit, not a
  // second network call.
  const { data: summaryData } = useAccountSummary(accountId, { dateFrom, dateTo })

  const rows = data?.data ?? []
  const total = data?.pagination?.total ?? rows.length
  const hasMore = total > rows.length

  useEffect(() => {
    onRowCountChange?.(total)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total])

  const normalizedSearch = search.trim().toLowerCase()
  const filtersActive = Boolean(normalizedSearch || filterValue.tipo.length || filterValue.categoria.length)

  function rowMatchesFilters(row) {
    if (filterValue.tipo.length && !filterValue.tipo.some((id) => String(id) === String(row.tipo_id ?? ''))) return false
    if (filterValue.categoria.length && !filterValue.categoria.some((id) => String(id) === String(row.category_id ?? ''))) return false
    if (normalizedSearch) {
      const haystack = [row.nombre, row.concepto, row.referencia, row.numero]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(normalizedSearch)) return false
    }
    return true
  }

  // Filtering hides rows via CSS (visibleRowIds), it never removes them from
  // `rows` — DesktopTransactionTable's keyboard navigation (ArrowUp/Down,
  // data-row indices) depends on `rows`' original indices staying stable.
  const visibleRowIds = useMemo(
    () => new Set(rows.filter(rowMatchesFilters).map((row) => row.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, normalizedSearch, filterValue.tipo, filterValue.categoria],
  )
  const visibleRows = useMemo(() => rows.filter((row) => visibleRowIds.has(row.id)), [rows, visibleRowIds])
  const noFilterMatches = filtersActive && rows.length > 0 && visibleRowIds.size === 0

  const countLabel = rows.length === total
    ? `${total} movimiento${total !== 1 ? 's' : ''}`
    : `${rows.length} de ${total}`

  const kpis = summaryData?.kpis
  const statItems = kpis
    ? [
        { key: 'balance', label: 'Saldo actual', value: fmtCurrency(kpis.current_balance, currency), icon: Wallet, tone: 'brand' },
        { key: 'income', label: 'Ingresos', value: fmtCurrency(kpis.total_deposito, currency), icon: ArrowDownLeft, tone: 'success' },
        { key: 'expense', label: 'Egresos', value: fmtCurrency(kpis.total_retiro, currency), icon: ArrowUpRight, tone: 'destructive' },
      ]
    : []

  const flatCategories = (list, depth = 0) => (list ?? []).flatMap((c) => [
    { value: c.id, label: depth ? `${'— '.repeat(depth)}${c.name}` : c.name },
    ...flatCategories(c.children, depth + 1),
  ])
  const typeOptions = types.map((t) => ({ value: t.id, label: t.code }))
  const categoryOptions = flatCategories(categories)
  const setFilter = (key) => (next) => setFilterValue((v) => ({ ...v, [key]: next ?? [] }))
  const multiFilter = (key, label, icon, options) => options.length > 0 && (
    <Combobox
      multiple
      clearable
      icon={icon}
      options={options}
      value={filterValue[key]}
      onChange={setFilter(key)}
      placeholder={label}
      searchPlaceholder={`Buscar ${label.toLowerCase()}...`}
      maxChips={1}
      minWidth={220}
      dropHeight={320}
      className="w-auto"
      triggerClassName="h-8 min-h-8 w-auto max-w-56 rounded-md py-0 pl-2.5 pr-2 text-xs"
    />
  )
  const typeFilter = multiFilter('tipo', 'Tipo', Tag, typeOptions)
  const categoryFilter = multiFilter('categoria', 'Categoría', Layers, categoryOptions)
  const hasDateFilter = Boolean(onDateFromChange || onDateToChange)
  const hasMobileFilters = Boolean(hasDateFilter || typeFilter || categoryFilter)
  const dateRangeFilter = hasDateFilter && (
    <DateRangeFilter
      filter={{ key: 'fecha', label: 'Fecha', fromKey: 'from', toKey: 'to' }}
      value={{ from: dateFrom || '', to: dateTo || '' }}
      onChange={(next) => {
        if ((next.from || '') !== (dateFrom || '')) onDateFromChange?.(next.from || '')
        if ((next.to || '') !== (dateTo || '')) onDateToChange?.(next.to || '')
      }}
    />
  )
  const sortedRows = useMemo(() => sortRows(rows, sort, { types, categories }), [rows, sort, types, categories])
  const activeFilterCount = (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + filterValue.tipo.length + filterValue.categoria.length

  const { saveMutation, deleteMutation, moveMutation, getDraft, setDraft, clearDraft, saveRow } = useTransactionMutations({
    accountId,
    token,
    queryKey,
    canEdit,
    onNewRowSaved: () => setNewRow(null),
  })

  const dragDisabledReason = !isOnline
    ? 'Reordenar requiere conexión'
    : sort
      ? 'Quita el orden por columna para reordenar'
    : filtersActive
      ? 'Quita la búsqueda y los filtros para reordenar'
      : newRow
        ? 'Guarda la fila nueva antes de reordenar'
        : null

  function handleReorder(activeId, overId) {
    const result = computeReorder(rows, activeId, overId)
    if (!result) return
    moveMutation.mutate({ id: activeId, move: result.move, nextRows: result.next })
  }

  function focusCell(selector) {
    const el = tableRef.current?.querySelector(selector)
    if (!el) return
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    el.focus()
  }

  function handleKeyDown(event, row, rowIdx, colName) {
    if (event.key === 'Escape') {
      event.preventDefault()
      clearDraft(row, rowIdx)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.ctrlKey) { saveRow(row, rowIdx); return }
      const colIdx = EDITABLE_COLS.indexOf(colName)
      if (colIdx < EDITABLE_COLS.length - 1) {
        focusCell(`[data-row="${rowIdx}"][data-col="${EDITABLE_COLS[colIdx + 1]}"]`)
      } else {
        saveRow(row, rowIdx)
      }
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const direction = event.key === 'ArrowUp' ? -1 : 1
      const nextIdx = rowIdx + direction
      if (nextIdx < 0 || nextIdx >= rows.length) return
      const colIdx = EDITABLE_COLS.indexOf(colName)
      focusCell(`[data-row="${nextIdx}"][data-col="${EDITABLE_COLS[colIdx]}"]`)
    }
  }

  function handleRowBlur(event, row, rowIdx) {
    const nextFocused = event.relatedTarget
    const rowEl = event.currentTarget
    if (rowEl.contains(nextFocused)) return
    saveRow(row, rowIdx)
  }

  // ── Mobile sheet handlers ──────────────────────────────────────────────────
  function openMobileNew() {
    setMobileSheet({ mode: 'new', draft: { ...emptyRow(accountId), numero: String(total + 1) } })
  }
  function openMobileEdit(row) {
    setMobileSheet({ mode: 'edit', draft: { ...row } })
  }
  function setSheetField(field, value) {
    setMobileSheet((s) => (s ? { ...s, draft: { ...s.draft, [field]: value } } : s))
  }
  function submitMobileSheet(e) {
    e?.preventDefault?.()
    if (!mobileSheet) return
    const payload = buildTransactionPayload(mobileSheet.draft, { onError: (msg) => toast.error(msg) })
    if (!payload) return
    saveMutation.mutate({ isNew: mobileSheet.mode === 'new', id: mobileSheet.draft.id, payload })
    setMobileSheet(null)
  }

  if (isLoading) {
    return (
      <div className="flex flex-col">
        <div className="grid gap-3 px-4 pt-4 sm:grid-cols-3 sm:px-6">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[88px] rounded-2xl" />)}
        </div>
        <div className="px-4 pt-3 sm:px-6"><Skeleton className="h-9 w-full max-w-xl rounded-md" /></div>
        <div className="surface-card mx-4 mb-5 mt-3 space-y-5 rounded-xl p-4 sm:mx-6">
          {Array.from({ length: 9 }).map((_, i) => (
            <Skeleton key={i} className="h-4" style={{ width: `${96 - (i % 4) * 9}%` }} />
          ))}
        </div>
      </div>
    )
  }

  if (isError) {
    return (
      <div className="p-4">
        <ErrorState description="No se pudieron cargar los movimientos." onRetry={refetch} />
      </div>
    )
  }

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[hsl(var(--background))]'
          : 'flex flex-col'
      }
    >
      {statItems.length > 0 && !fullscreen && (
        <div className="px-4 pt-4 sm:px-6">
          <LedgerStatStrip items={statItems} />
        </div>
      )}

      <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-6">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="hidden sm:inline text-xs text-[hsl(var(--muted-foreground))] shrink-0 whitespace-nowrap">
            {countLabel}
          </span>
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, concepto, referencia..."
            className="flex-1 min-w-0 sm:max-w-md [&_input]:h-8 [&_input]:rounded-md [&_input]:text-xs"
          />
          {hasMobileFilters && (
            <Button
              variant={mobileFiltersOpen ? 'secondary' : 'outline'}
              size="sm"
              className="sm:hidden shrink-0 h-9"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              aria-expanded={mobileFiltersOpen}
              aria-label="Filtros"
            >
              <SlidersHorizontal size={14} />
              {activeFilterCount > 0 && (
                <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-(--brand-primary) px-1 text-[10px] font-semibold text-white">
                  {activeFilterCount}
                </span>
              )}
            </Button>
          )}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            {hasDateFilter && dateRangeFilter}
            {typeFilter}
            {categoryFilter}
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <span className="sm:hidden text-xs text-[hsl(var(--muted-foreground))] whitespace-nowrap mr-auto">
            {countLabel}
          </span>
          <div className="sm:hidden">
            <ViewModeSwitch
              modes={['cards', 'table']}
              value={mobileView}
              onChange={setMobileView}
              storageKey="ledger-register-mobile"
            />
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa'}
            aria-label={fullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </Button>
          {/* Desktop (and mobile table view): inline new row. Mobile cards: sheet form. */}
          <Button
            variant="ghost"
            size="sm"
            className={`${mobileTable ? 'inline-flex' : 'hidden sm:inline-flex'} shrink-0`}
            onClick={() => setNewRow({ ...emptyRow(accountId), numero: String(total + 1) })}
            disabled={!!newRow || !canEdit}
          >
            <Plus size={13} className="mr-1" />
            Agregar
          </Button>
          <Button
            variant="primary"
            size="sm"
            className={`${mobileTable ? 'hidden' : 'sm:hidden'} shrink-0`}
            onClick={openMobileNew}
            disabled={!canEdit}
          >
            <Plus size={13} className="mr-1" />
            Agregar
          </Button>
        </div>
      </div>

      {/* Date filters — mobile only, collapsible panel below search/toolbar */}
      {hasMobileFilters && mobileFiltersOpen && (
        <div className="sm:hidden flex flex-wrap items-center gap-2 px-3 py-2 border-b border-[hsl(var(--border))]">
          {hasDateFilter && dateRangeFilter}
          {typeFilter}
          {categoryFilter}
        </div>
      )}

      {noFilterMatches && (
        <EmptyState
          variant="compact"
          icon={SearchX}
          title="Sin movimientos que coincidan con los filtros."
          className="mx-3 my-2 animate-in fade-in slide-in-from-top-1 duration-200"
          action={<Button variant="ghost" size="sm" onClick={() => { setSearch(''); setFilterValue({ tipo: [], categoria: [] }) }}>Limpiar filtros</Button>}
        />
      )}

      {!canEdit && (
        <div className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted)/0.2)] px-3 py-2 text-xs text-[hsl(var(--muted-foreground))]">
          {!isOnline
            ? 'Viendo movimientos en modo solo lectura offline. Para agregar, editar o eliminar reconecta la app.'
            : 'Tienes acceso de solo lectura a esta cuenta. Pide al propietario permisos de edicion para registrar movimientos.'}
        </div>
      )}

      <div
        className={
          fullscreen
            ? 'flex-1 min-h-0 overflow-auto'
            : `surface-card mx-4 mb-5 rounded-xl sm:mx-6 ${mobileTable ? 'overflow-auto max-h-[calc(100dvh-5rem)]' : 'overflow-x-auto'} sm:overflow-auto sm:max-h-[calc(100dvh-5rem)]`
        }
      >
        {hasMore && (
          <div className="flex justify-center py-2 border-b border-[hsl(var(--border)/0.6)]">
            <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + PAGE_STEP)}>
              Cargar movimientos anteriores
            </Button>
          </div>
        )}

        {showCards ? (
        <MobileTransactionList
          rows={visibleRows}
          canEdit={canEdit}
          onEdit={openMobileEdit}
          onDelete={setDeleteTarget}
          onReorder={handleReorder}
          dragDisabledReason={dragDisabledReason}
        />
        ) : (
        <DesktopTransactionTable
          tableRef={tableRef}
          rows={sortedRows}
          sort={sort}
          onSort={(key) => setSort((current) => nextSort(current, key))}
          balanceRow={rows[rows.length - 1]}
          visibleRowIds={visibleRowIds}
          types={types}
          categories={categories}
          canEdit={canEdit}
          getDraft={getDraft}
          setDraft={setDraft}
          handleKeyDown={handleKeyDown}
          handleRowBlur={handleRowBlur}
          saveRow={saveRow}
          newRow={newRow}
          setNewRow={setNewRow}
          onDelete={setDeleteTarget}
          onReorder={handleReorder}
          dragDisabledReason={dragDisabledReason}
        />
        )}
      </div>

      <MobileTransactionSheet
        mobileSheet={mobileSheet}
        onOpenChange={(open) => { if (!open) setMobileSheet(null) }}
        onFieldChange={setSheetField}
        onSubmit={submitMobileSheet}
        types={types}
        categories={categories}
        isSaving={saveMutation.isPending}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open) setDeleteTarget(null) }}
        title="Eliminar movimiento"
        description={
          deleteTarget
            ? `¿Eliminar el movimiento "${deleteTarget.nombre ?? ''}" del ${toDateValue(deleteTarget.fecha)}? El saldo se recalculara.`
            : ''
        }
        confirmLabel="Eliminar"
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
          setDeleteTarget(null)
        }}
      />
    </div>
  )
}
