import { cn } from '../lib/utils.js'
import { Card } from './Card.jsx'
import { Skeleton } from './Skeleton.jsx'
import { TrendingUp, TrendingDown } from 'lucide-react'

export function StatCard({ label, value, icon: Icon, trend, loading, className }) {
  return (
    <Card variant="solid" className={cn('relative min-w-0 overflow-hidden p-4 sm:p-5', className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm leading-snug text-[hsl(var(--muted-foreground))]">{label}</p>
        {Icon && (
          <span className="media-placeholder flex h-8 w-8 shrink-0 items-center justify-center rounded-lg sm:h-9 sm:w-9">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
      </div>
      <div className="mt-2">
        {loading ? (
          <Skeleton className="h-9 w-20" />
        ) : (
          <p className="truncate text-2xl font-bold tabular-nums tracking-tight text-[hsl(var(--foreground))] sm:text-3xl">{value}</p>
        )}
      </div>
      {trend != null && !loading && (
        <div className={cn('mt-2 flex items-center gap-1 text-xs font-medium', trend >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>
          {trend >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
          <span>{Math.abs(trend)}%</span>
        </div>
      )}
    </Card>
  )
}
