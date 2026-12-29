import { useId, useState } from 'react'
import { cn } from '@runly/ui'
import { ChevronDown } from 'lucide-react'

// Small layout pieces shared by the Etiquetas studio.

// Single choice for 2-4 short options, with the look of the shared SegmentedControl (sliding pill) plus counts and
// icon-only options. The columns are equal, so the pill only moves by whole columns.
// compactIcons: below the sm breakpoint options with an icon show only the icon (label stays for screen readers).
export function SegmentTabs({ options, value, onChange, ariaLabel, size = 'md', className, disabled = false, compactIcons = false }) {
  const index = options.findIndex((o) => o.value === value)
  return (
    <div role="radiogroup" aria-label={ariaLabel}
      className={cn('relative grid rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/60 p-1', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {index >= 0 ? (
        <span aria-hidden="true" className="absolute inset-y-1 left-1 rounded-xl bg-[var(--brand-solid,var(--brand-primary))] shadow-md shadow-black/15 transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${index * 100}%)` }} />
      ) : null}
      {options.map((option) => {
        const active = option.value === value
        const Icon = option.icon
        return (
          <button key={option.value} type="button" role="radio" aria-checked={active} disabled={disabled} title={compactIcons ? option.label : undefined}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative flex min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 font-medium transition-colors',
              size === 'sm' ? 'min-h-8 text-xs' : size === 'touch' ? 'min-h-11 text-sm lg:min-h-10' : 'min-h-10 text-sm',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]',
              'disabled:cursor-not-allowed disabled:opacity-50',
              active
                ? 'text-(--brand-primary-foreground) font-semibold'
                : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]',
            )}>
            {Icon ? <Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : null}
            <span className={cn('truncate', compactIcons && Icon && 'sr-only sm:not-sr-only')}>{option.label}</span>
            {option.count != null ? (
              <span className={cn('rounded-md px-1.5 text-[11px] tabular-nums', active ? 'bg-black/15' : 'bg-[hsl(var(--background)/0.7)]')}>
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

// Collapsible settings section (progressive disclosure). The header is a real
// button with aria-expanded; the summary shows the current value when closed.
export function StudioSection({ title, icon: Icon, summary, defaultOpen = true, children, actions, className }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <section className={cn('border-b border-[hsl(var(--border))] last:border-b-0', className)}>
      <div className="flex items-center gap-2">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
          {Icon ? <Icon className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" /> : null}
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold">{title}</span>
            {!open && summary ? <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{summary}</span> : null}
          </span>
          <ChevronDown className={cn('h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))] transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden="true" />
        </button>
        {actions}
      </div>
      <div id={id} hidden={!open} className="space-y-4 pb-5 pt-1">{open ? children : null}</div>
    </section>
  )
}

export function FieldHint({ children, tone = 'muted' }) {
  return (
    <p className={cn('text-xs leading-relaxed', tone === 'warning' ? 'text-amber-700 dark:text-amber-300' : tone === 'error' ? 'text-[hsl(var(--destructive))]' : 'text-[hsl(var(--muted-foreground))]')}>
      {children}
    </p>
  )
}

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
