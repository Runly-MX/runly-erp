// apps/desktop/src/modules/runly.pos/retail/components/SellablePanel.jsx
import { useEffect, useRef, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Button, EmptyState, ErrorState, Input, Skeleton, StatusPill, cn } from '@runly/ui'
import { Barcode, Layers, PackageSearch, Search, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly.js'
import { classifyPosError, classifyPosReadError } from '../lib/retailErrors.js'
import { MONOGRAM, formatMoney, formatQuantity, grossPrice, monogramHue, productInitials } from '../lib/retailRules.js'
import ScanMatchesDialog from './ScanMatchesDialog.jsx'

const PAGE_SIZE = 30

// C1 sellables of this outlet: search by name/SKU/barcode (debounced), exact
// scan on Enter or from a keyboard-wedge reader, categories and "Cargar
// más". Searching or scanning never charges; an ambiguous code asks.
// disabled: nothing can be added. busy: an add is in flight, so reads wait their turn in a queue (a reader is faster
// than the network). failed: the last add was refused; reads still waiting are named, never dropped in silence.
export default function SellablePanel({ token, outletId, currency, inCart = {}, disabled: blocked, busy = false, failed = false, onAdd, onQuickSale }) {
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [categoryId, setCategoryId] = useState(null)
  const [choice, setChoice] = useState(null)
  const [scanning, setScanning] = useState(false)
  const disabled = blocked || busy || scanning
  const [queue, setQueue] = useState([]) // codes read, waiting for the add before them
  const inputRef = useRef(null)

  // While a code is being looked up the field is empty only because it was taken: the list stays as it is.
  useEffect(() => { if (scanning) return undefined; const t = setTimeout(() => setSearch(text.trim()), 250); return () => clearTimeout(t) }, [text, scanning])

  const categories = useQuery({
    queryKey: ['pos-retail-categories', outletId, token],
    queryFn: () => runly.commerce.categories({ outletId }, token),
    enabled: Boolean(token && outletId),
    staleTime: 60_000,
  })
  const list = useInfiniteQuery({
    queryKey: ['pos-retail-sellables', outletId, search, categoryId, token],
    queryFn: ({ pageParam }) => runly.commerce.sellables({ outletId, page: pageParam, pageSize: PAGE_SIZE, ...(search ? { search } : {}), ...(categoryId ? { categoryId } : {}) }, token),
    initialPageParam: 1,
    getNextPageParam: (last) => (last?.pagination?.hasMore ? last.pagination.page + 1 : undefined),
    enabled: Boolean(token && outletId),
    staleTime: 15_000,
  })
  const items = list.data?.pages.flatMap((p) => p.data ?? []) ?? []
  const total = list.data?.pages[0]?.pagination?.total ?? 0

  function pick(item) {
    if (disabled) return
    if (item.requiresVariant) { setChoice({ kind: 'variants', item }); return }
    if (!item.available) { toast.error(`${item.name}: ${item.unavailableMessage ?? 'No se puede vender aquí.'}`); return }
    onAdd(item)
  }

  /** Takes the read at once, so the next one never joins its text. The focus moves now, not when the answer
   *  arrives: moving it in the middle of the next read would cut that code in two. */
  function read(code) {
    const value = code.trim()
    if (!value) return
    setText('')
    inputRef.current?.focus()
    setQueue((q) => [...q, value])
  }
  function dropQueue() {
    if (!queue.length) return
    toast.error(queue.length === 1 ? `No se agregó el código ${queue[0]}. Vuelve a escanearlo.` : `No se agregaron ${queue.length} códigos: ${queue.join(', ')}. Vuelve a escanearlos.`)
    setQueue([])
  }
  useEffect(() => {
    if (!queue.length) return
    if (blocked) dropQueue()
    else if (!busy && !scanning && !choice) { setQueue((q) => q.slice(1)); scan(queue[0]) }
  })
  useEffect(() => { if (failed) dropQueue() }, [failed]) // eslint-disable-line react-hooks/exhaustive-deps -- only when the refusal arrives

  async function scan(value) {
    setScanning(true)
    try {
      const { matches = [], ambiguous } = (await runly.commerce.scan({ outletId, code: value }, token)).data ?? {}
      const visible = matches.filter((m) => m.unavailableReason !== 'DISABLED')
      if (!visible.length) {
        toast.error(`No se encontró el código ${value}. Prueba buscar por nombre.`)
        // Back in the field and selected: the list searches it, and the next read replaces it.
        if (!inputRef.current?.value) { setText(value); setTimeout(() => inputRef.current?.select(), 0) }
        return
      }
      if (ambiguous || visible.length > 1) { setChoice({ kind: 'matches', code: value, matches: visible }); return }
      pick(visible[0])
    } catch (error) {
      toast.error(classifyPosError(error).message)
    } finally {
      setScanning(false)
    }
  }

  // Keyboard-wedge readers type fast and end with Enter; capture them even
  // when the search field is not focused (dialogs keep their own input).
  useEffect(() => {
    let buffer = ''
    let last = 0
    function onKey(event) {
      const target = event.target
      if (target?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return
      const now = Date.now()
      if (now - last > 60) buffer = ''
      last = now
      if (event.key === 'Enter') {
        if (buffer.length >= 4) { event.preventDefault(); read(buffer) }
        buffer = ''
      } else if (event.key.length === 1) {
        buffer += event.key
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label="Productos">
      <form onSubmit={(e) => { e.preventDefault(); read(text) }} role="search" className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
        <Input
          ref={inputRef}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Buscar o escanear"
          aria-label="Buscar producto por nombre o SKU, o escanear código de barras y presionar Enter"
          inputMode="search"
          enterKeyHint="search"
          className="h-14 w-full rounded-md border-2 border-[hsl(var(--input))] bg-[hsl(var(--card))] pl-12 pr-24 text-base text-[hsl(var(--foreground))] placeholder:text-[hsl(var(--muted-foreground))] focus-visible:border-(--brand-primary) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
        />
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {text && <Button type="button" variant="ghost" size="icon" className="h-11 w-11 sm:h-11 sm:w-11" onClick={() => { setText(''); inputRef.current?.focus() }} aria-label="Borrar búsqueda"><X className="h-5 w-5" aria-hidden="true" /></Button>}
          <Button type="submit" variant="ghost" size="icon" className="h-11 w-11 sm:h-11 sm:w-11" disabled={!text.trim()} aria-label="Buscar este código exacto"><Barcode className="h-5 w-5" aria-hidden="true" /></Button>
        </div>
      </form>

      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Categorías">
        {[{ id: null, name: 'Todos' }, ...(categories.data?.data ?? [])].map((c) => (
          <button
            key={c.id ?? 'all'}
            type="button"
            aria-pressed={categoryId === c.id}
            onClick={() => setCategoryId(c.id)}
            className={cn(
              'h-11 shrink-0 whitespace-nowrap rounded-md border px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]',
              categoryId === c.id ? 'border-[hsl(var(--input))] bg-[hsl(var(--card))] text-[hsl(var(--foreground))] shadow-[inset_0_-3px_0_var(--brand-primary)]' : 'border-[hsl(var(--border))] bg-[hsl(var(--card))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
            )}
          >
            {c.name}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-24 lg:pb-2" aria-busy={list.isFetching}>
        {list.isPending ? (
          <div className={GRID} aria-label="Cargando productos">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-56 rounded-[20px]" />)}
          </div>
        ) : list.isError ? (
          <ErrorState title="No se pudieron cargar los productos" description={classifyPosReadError(list.error).message} onRetry={list.refetch} />
        ) : items.length === 0 ? (
          <div className="flex flex-col gap-3">
            {/* A shop without catalog can still charge a free amount. */}
            {onQuickSale && !search && !categoryId && (
              <div className={GRID}><div className={CELL}><QuickSaleTile disabled={disabled} onClick={onQuickSale} /></div></div>
            )}
            <EmptyState icon={PackageSearch} title={search ? 'Sin resultados' : 'No hay productos a la venta'} description={search ? `Nada coincide con «${search}». Si es un código, presiona Enter para buscarlo exacto.` : 'Agrega productos en Catálogo y habilítalos para esta sucursal.'} />
          </div>
        ) : (
          <>
            <ul className={GRID} aria-label={`${total} productos`}>
              {onQuickSale && !search && !categoryId && (
                <li className={CELL}><QuickSaleTile disabled={disabled} onClick={onQuickSale} /></li>
              )}
              {items.map((item) => (
                <li key={item.id} className={CELL}><SellableCard item={item} currency={currency} quantity={inCart[item.productId] ?? 0} disabled={disabled} onPick={() => pick(item)} /></li>
              ))}
            </ul>
            <div className="mt-3 flex flex-col items-center gap-1 text-sm text-[hsl(var(--muted-foreground))]">
              <span aria-live="polite">{items.length} de {total} productos</span>
              {list.hasNextPage && (
                <Button variant="outline" size="lg" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>Cargar más</Button>
              )}
            </div>
          </>
        )}
      </div>

      {choice && (
        <ScanMatchesDialog
          choice={choice}
          token={token}
          outletId={outletId}
          currency={currency}
          onClose={() => { setChoice(null); inputRef.current?.focus() }}
          onPick={(item) => { if (item.requiresVariant) { setChoice({ kind: 'variants', item }); return } setChoice(null); onAdd(item); inputRef.current?.focus() }}
        />
      )}
    </section>
  )
}

// Product cards (AirFlow tile): an inset rounded picture or pastel monogram, name, price; the whole card adds.
const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(176px,1fr))]'
const CELL = 'min-w-0'
const CARD = 'group relative flex h-full w-full flex-col overflow-hidden rounded-[20px] bg-[hsl(var(--card))] p-1.5 pb-2.5 text-left shadow-[0_1px_2px_rgba(11,21,48,0.06),0_6px_16px_-10px_rgba(11,21,48,0.18)] transition-[box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] focus-visible:ring-offset-2 disabled:cursor-not-allowed'
const ART = 'relative block aspect-[1.12] w-full overflow-hidden rounded-[15px]'

function QuickSaleTile({ disabled, onClick }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={cn(CARD, 'hover:-translate-y-0.5')}>
      <span className={cn(ART, 'flex items-center justify-center bg-(--brand-primary) text-(--brand-primary-foreground)')}><Zap className="h-10 w-10" aria-hidden="true" /></span>
      <span className="flex flex-1 flex-col gap-0.5 px-1.5 pt-2">
        <span className="text-sm font-bold text-[hsl(var(--foreground))]">Venta rápida</span>
        <span className="text-sm text-[hsl(var(--muted-foreground))]">Cobra un monto libre</span>
      </span>
    </button>
  )
}

function SellableCard({ item, currency, quantity, disabled, onPick }) {
  const off = !item.available && !item.requiresVariant
  const price = grossPrice(item.price, item.tax?.rate, item.tax?.included)
  const low = item.trackStock && item.available && item.stock != null && item.stock > 0 && item.stock <= 5
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      aria-label={`${item.name}, ${item.requiresVariant ? `desde ${formatMoney(price, item.currency ?? currency)}, elegir opción` : formatMoney(price, item.currency ?? currency)}${quantity ? `, ${formatQuantity(quantity)} en la venta` : ''}${off ? `, no disponible: ${item.unavailableMessage ?? ''}` : ''}`}
      className={cn(
        CARD,
        off ? 'opacity-55' : 'hover:-translate-y-0.5 active:translate-y-0 active:scale-[.98]',
        quantity > 0 && 'shadow-[0_0_0_2px_var(--brand-primary)]',
      )}
    >
      <span className={ART}>
        {item.imageUrl ? (
          <img src={item.imageUrl} alt="" className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" loading="lazy" />
        ) : (
          <span aria-hidden="true" style={{ '--h': monogramHue(item.categoryId ?? item.name) }} className={cn(MONOGRAM, 'flex h-full w-full items-center justify-center text-4xl font-bold tracking-tight')}>{productInitials(item.name)}</span>
        )}
        {item.requiresVariant && <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-[hsl(var(--card))] px-2 py-0.5 text-xs font-semibold text-[hsl(var(--foreground))] shadow-sm"><Layers className="h-3.5 w-3.5" aria-hidden="true" />Opciones</span>}
        {quantity > 0 && <span className="absolute bottom-1.5 right-1.5 inline-flex h-8 min-w-8 items-center justify-center rounded-full bg-(--brand-primary) px-2.5 text-sm font-bold text-(--brand-primary-foreground) shadow-[0_0_0_3px_hsl(var(--card))]" aria-hidden="true">{formatQuantity(quantity)}</span>}
        {off && <span className="absolute inset-x-2 bottom-2"><StatusPill size="sm" tone={item.unavailableReason === 'OUT_OF_STOCK_AT_OUTLET' ? 'danger' : 'neutral'} className="bg-[hsl(var(--card))]">{item.unavailableReason === 'OUT_OF_STOCK_AT_OUTLET' ? 'Agotado' : 'No disponible'}</StatusPill></span>}
      </span>
      <span className="flex flex-1 flex-col gap-1.5 px-1.5 pt-2">
        <span className="line-clamp-2 text-sm font-semibold leading-snug text-[hsl(var(--foreground))]">{item.name}</span>
        <span className="mt-auto flex items-end justify-between gap-2">
          {low ? <span className="text-xs font-semibold text-amber-900 dark:text-amber-300">Quedan {item.stock}</span> : <span />}
          <span className="text-base font-bold leading-none text-[hsl(var(--foreground))]">
            {item.requiresVariant && item.price ? <span className="mr-1 text-xs font-medium text-[hsl(var(--muted-foreground))]">Desde</span> : null}
            {item.price ? formatMoney(price, item.currency ?? currency) : '—'}
          </span>
        </span>
      </span>
    </button>
  )
}
