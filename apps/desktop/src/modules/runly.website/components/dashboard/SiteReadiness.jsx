import { Alert, AlertDescription, AlertTitle, Button, ProgressBar, Skeleton } from '@runly/ui'
import { AlertTriangle, Check, Circle, Loader2 } from 'lucide-react'
import { SitePanel } from '../SitePanel.jsx'
import { describeError } from '../../lib/websiteErrors.js'

// Publication readiness from real data only. `items`: { id, label, hint, done, optional, cta, action, disabled, loading }.
// Progress counts the required items; the server verdict (preflight) is shown as its own line, never as a percentage.
export function SiteReadiness({ items, preflight, preflightLoading, onPreflightAction }) {
  const required = items.filter((item) => !item.optional)
  const done = required.filter((item) => item.done).length
  const pct = required.length ? Math.round((done / required.length) * 100) : 0
  const issues = preflight && !preflight.canPublish ? preflight.issues ?? [] : []
  return (
    <SitePanel id="readiness-title" title="Preparación para publicar" description={required.length ? `${done} de ${required.length} pasos básicos completos.` : undefined}>
      <ProgressBar value={pct} className="mb-4 h-1.5" />
      <ul className="divide-y divide-[hsl(var(--border))]">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${item.done ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' : 'text-[hsl(var(--muted-foreground))]'}`} aria-hidden>
              {item.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : item.done ? <Check className="h-3.5 w-3.5" /> : <Circle className="h-3.5 w-3.5" />}
            </span>
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-sm font-medium">{item.label}{item.optional && <span className="ml-2 text-xs font-normal text-[hsl(var(--muted-foreground))]">Opcional</span>}<span className="sr-only">{item.done ? ' (completo)' : ' (pendiente)'}</span></p>
              {item.hint && <p className="text-xs text-[hsl(var(--muted-foreground))]">{item.hint}</p>}
            </div>
            {!item.done && !item.loading && item.cta && <Button size="sm" variant="outline" onClick={item.action} disabled={item.disabled}>{item.cta}</Button>}
          </li>
        ))}
      </ul>
      <div className="mt-4 border-t border-[hsl(var(--border))] pt-4">
        {preflightLoading ? <Skeleton className="h-10" /> : issues.length > 0 ? (
          <Alert variant="warning" role="status">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            <div>
              <AlertTitle>La revisión de publicación encontró {issues.length} {issues.length === 1 ? 'problema' : 'problemas'}</AlertTitle>
              <AlertDescription>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">{issues.slice(0, 4).map((issue, index) => <li key={`${issue.code}-${index}`}>{describeError({ code: issue.code }).message}</li>)}</ul>
                {onPreflightAction && <Button size="sm" variant="outline" className="mt-2" onClick={onPreflightAction}>Ver en Páginas</Button>}
              </AlertDescription>
            </div>
          </Alert>
        ) : preflight?.canPublish ? <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400"><Check className="h-4 w-4" aria-hidden />La revisión de publicación no encontró problemas.</p>
          : <p className="text-sm text-[hsl(var(--muted-foreground))]">La revisión de publicación se ejecutará cuando haya páginas públicas.</p>}
      </div>
    </SitePanel>
  )
}
