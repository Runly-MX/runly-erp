import { isValidElement } from 'react'
import { cn } from '../lib/utils.js'
import { Button } from './Button.jsx'

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  children,
  variant = 'default',
  className,
}) {
  if (variant === 'compact') {
    return (
      <div className={cn('flex items-center gap-3 rounded-lg border border-dashed border-[hsl(var(--border))] px-4 py-3 text-sm text-[hsl(var(--muted-foreground))]', className)}>
        {Icon && <Icon className="h-4 w-4 shrink-0" />}
        <span>{title}</span>
        {isValidElement(action) ? <div className="ml-auto">{action}</div> : action && (
          <Button size="sm" variant="ghost" onClick={action.onClick} className="ml-auto">
            {action.label}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div data-empty-state="" className={cn('flex flex-col items-center justify-center gap-4 surface-card rounded-2xl px-6 py-16 text-center', className)}>
      {Icon && (
        <div className="media-placeholder flex h-20 w-20 items-center justify-center rounded-2xl">
          <Icon className="h-9 w-9" strokeWidth={1.4} aria-hidden="true" />
        </div>
      )}
      <div className="space-y-1.5">
        <p className="text-base font-semibold tracking-tight text-[hsl(var(--foreground))]">{title}</p>
        {description && (
          <p className="max-w-md text-sm text-[hsl(var(--muted-foreground))] leading-relaxed sm:max-w-lg">{description}</p>
        )}
      </div>
      {/* `action` accepts either { label, onClick } or a ready-made element
          (e.g. a <Button>); rendering an element as action.label produced an
          empty button that showed up as a lone colored dot. */}
      {isValidElement(action) ? action : action && (
        <Button size="sm" onClick={action.onClick}>
          {action.label}
        </Button>
      )}
      {children}
    </div>
  )
}
