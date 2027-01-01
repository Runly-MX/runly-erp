// apps/desktop/src/modules/runly.ledger/components/LedgerStatCard.jsx
// A more colorful, bigger-icon KPI card than @runly/ui's
// generic StatCard/StatStrip — built specifically for runly.ledger after
// feedback that the generic strip read as too small/monochrome/empty. Still
// built from real numbers only (accepts whatever `value`/`hint` the caller
// computed from actual data) — this is a presentation component, not a data source.

import { Skeleton } from '@runly/ui'

const TONE = {
  brand: {
    chip: 'bg-(--brand-soft) text-(--brand-primary)',
  },
  success: {
    chip: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  },
  destructive: {
    chip: 'bg-rose-500/15 text-rose-600 dark:text-rose-400',
  },
  amber: {
    chip: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  },
  violet: {
    chip: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  },
  neutral: {
    chip: 'bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))]',
  },
}

export function LedgerStatCard({ label, value, icon: Icon, tone = 'neutral', hint, className = '' }) {
  const t = TONE[tone] ?? TONE.neutral
  return (
    <div className={`surface-card flex flex-col gap-2 rounded-2xl p-3.5 sm:flex-row sm:items-center sm:gap-4 sm:p-5 ${className}`}>
      {Icon && (
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg sm:h-12 sm:w-12 sm:rounded-xl ${t.chip}`}>
          <Icon className="h-[18px] w-[18px] sm:h-[22px] sm:w-[22px]" aria-hidden="true" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-medium text-[hsl(var(--muted-foreground))]">{label}</div>
        <div className="text-xl font-bold leading-7 sm:text-2xl sm:leading-8 tracking-tight tabular-nums [overflow-wrap:anywhere]">{value}</div>
        {hint && <div className="truncate text-xs text-[hsl(var(--muted-foreground))]">{hint}</div>}
      </div>
    </div>
  )
}

// Static per-count column maps — Tailwind needs literal class names in
// source (no runtime string interpolation), so this mirrors the same
// pattern @runly/ui's own StatStrip uses internally.
const SM_COLS = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-2' }
const LG_COLS = { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4' }

export function LedgerStatStrip({ items, className = '' }) {
  const list = Array.isArray(items) ? items.filter(Boolean) : []
  if (list.length === 0) return null
  const n = Math.max(1, Math.min(list.length, 4))
  return (
    // Two per row on phones; an odd one takes the first row whole.
    <div className={`grid grid-cols-2 gap-3 max-sm:[&>*:first-child:nth-last-child(odd)]:col-span-2 ${SM_COLS[n]} ${LG_COLS[n]} ${className}`}>
      {list.map(({ key, ...item }) => <LedgerStatCard key={key} {...item} />)}
    </div>
  )
}

// Loading shape of a Ledger list screen: the stat strip and a few cards.
export function LedgerListSkeleton({ stats = 3, cards = 6 }) {
  return (
    <div className="space-y-5 p-4 sm:p-6" aria-busy="true" aria-label="Cargando">
      <Skeleton className="h-7 w-48" />
      <div className={`grid grid-cols-2 gap-3 ${SM_COLS[stats]} ${LG_COLS[stats]}`}>
        {Array.from({ length: stats }, (_, i) => (
          <div key={i} className="surface-card flex items-center gap-4 rounded-2xl p-5">
            <Skeleton className="h-12 w-12 rounded-xl" />
            <div className="flex-1 space-y-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-6 w-32" /></div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: cards }, (_, i) => (
          <div key={i} className="surface-card space-y-4 rounded-2xl p-5">
            <div className="flex items-center gap-3">
              <Skeleton className="h-11 w-11 rounded-xl" />
              <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div>
            </div>
            <Skeleton className="h-7 w-1/2" />
          </div>
        ))}
      </div>
    </div>
  )
}
