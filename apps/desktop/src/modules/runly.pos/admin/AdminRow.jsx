import { ChevronRight, Trash2 } from 'lucide-react'
import { Button, StatusPill } from '@runly/ui'

// One line of an administration list: the whole row opens it. Only what is off carries a mark; "active" is the normal state.
// extra: a second control beside the row (never inside it). onRemove: the row can be deleted.
export default function AdminRow({ icon: Icon, title, detail, enabled = true, onOpen, label, extra, onRemove, removeLabel = 'Eliminar' }) {
  return (
    <li className="flex items-center gap-1">
      <button type="button" onClick={onOpen} aria-label={label}
        className="group flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left outline-none hover:bg-[hsl(var(--muted))] focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] group-hover:bg-[hsl(var(--card))]"><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-[hsl(var(--foreground))]">{title}</span>
          {detail && <span className="block truncate text-sm text-[hsl(var(--muted-foreground))]">{detail}</span>}
        </span>
        {!enabled && <StatusPill tone="neutral">Inactiva</StatusPill>}
        {!extra && !onRemove && <ChevronRight className="h-4 w-4 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />}
      </button>
      {extra}
      {onRemove && <Button type="button" variant="ghost" size="icon" onClick={onRemove} aria-label={`${removeLabel} ${title}`} title={removeLabel} className="shrink-0 text-[hsl(var(--muted-foreground))] hover:text-destructive"><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>}
    </li>
  )
}
