import { cn } from '@runly/ui'
import { billingText, receptionText } from '../lib/order-progress-text.js'

// Reading of the list API's per-order summaries (purchase-order-progress.js).
// Text always carries the meaning; the bar only repeats it.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

const TONE = {
  done: 'text-emerald-700 dark:text-emerald-300',
  progress: 'text-[hsl(var(--foreground))]',
  pending: 'text-[hsl(var(--foreground))]',
  warning: 'text-amber-800 dark:text-amber-300',
  danger: 'text-rose-700 dark:text-rose-300',
  muted: 'text-[hsl(var(--muted-foreground))]',
}
const BAR = { done: 'bg-emerald-600 dark:bg-emerald-400', progress: 'bg-(--brand-primary)', pending: 'bg-(--brand-primary)', warning: 'bg-amber-500' }

export function ReceptionSummary({ receipt, className }) {
  const text = receptionText(receipt)
  return (
    <div className={cn('min-w-0', className)}>
      <p className={cn('truncate text-sm', TONE[text.tone])} title={text.main}>{text.main}</p>
      {text.ratio != null ? (
        <span aria-hidden className="mt-1 block h-1 w-full max-w-36 overflow-hidden rounded-full bg-[hsl(var(--border))]">
          <span className={cn('block h-full rounded-full', BAR[text.tone])} style={{ width: `${Math.round(text.ratio * 100)}%` }} />
        </span>
      ) : null}
      {text.sub ? <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{text.sub}</p> : null}
      {receipt?.reversals ? <p className="text-xs text-amber-800 dark:text-amber-300">{plural(receipt.reversals, 'reverso', 'reversos')} de recepción</p> : null}
    </div>
  )
}

export function BillingSummary({ billing, className }) {
  const text = billingText(billing)
  if (!text) return null
  return (
    <div className={cn('min-w-0', className)}>
      <p className={cn('truncate text-sm', TONE[text.tone])} title={text.main}>{text.main}</p>
      {text.sub ? <p className="truncate text-xs text-[hsl(var(--muted-foreground))]" title={text.sub}>{text.sub}</p> : null}
    </div>
  )
}
