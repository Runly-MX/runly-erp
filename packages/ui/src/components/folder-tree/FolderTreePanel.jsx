import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Folder, FolderOpen, FolderTree, Inbox, Layers, PanelLeftClose } from 'lucide-react'
import { Button } from '../Button.jsx'
import { TooltipProvider } from '../Tooltip.jsx'
import { cn } from '../../lib/utils.js'
import { FolderRowTooltip } from './FolderRowTooltip.jsx'
import { FOLDER_NONE, ancestorFolderIds, buildFolderTree, folderPathLabel, treeKeyAction, visibleTreeRows } from '../../lib/folder-tree.js'

const DEFAULT_NONE = { value: FOLDER_NONE, label: 'General' }

const LINE = 'bg-[hsl(var(--border))]'

// One indent column of the tree guide lines. The last column of a folder row is its elbow:
// a vertical line (full height, or only to the middle for the last child) plus a short horizontal stub.
function GuideCell({ continues, elbow, isLast, touch }) {
  return (
    <span aria-hidden="true" className={cn('relative shrink-0 self-stretch', touch ? 'w-9' : 'w-6')}>
      {elbow ? (
        <>
          <span className={cn('absolute left-1/2 top-0 w-px', LINE, isLast ? 'h-1/2' : 'h-full')} />
          <span className={cn('absolute left-1/2 right-0 top-1/2 h-px', LINE)} />
        </>
      ) : continues ? <span className={cn('absolute inset-y-0 left-1/2 w-px', LINE)} /> : null}
    </span>
  )
}

// Folder tree of any list. `items` = [{ id, parentId, name, count? }]; `value` is the folder filter
// ('' = all, noneOption.value = without folder). `noneOption` null hides that row.
// `touch` enlarges rows to 44px for the modal (mobile) presentation.
// `onCollapse` shows the title header with the collapse button (docked panel only).
export function FolderTreePanel({
  items, value, onSelect, touch = false, loading = false, onCollapse, className,
  title = 'Carpetas', allLabel = 'Todas', noneOption = DEFAULT_NONE,
  ariaLabel = title, emptyText = 'Aún no hay carpetas.',
}) {
  const tree = useMemo(() => buildFolderTree(items), [items])
  const [expanded, setExpanded] = useState(() => new Set(ancestorFolderIds(items, value)))
  const [focused, setFocused] = useState(value)
  const refs = useRef(new Map())
  const pendingFocus = useRef(false)

  // Reveal the selected folder when the filter changes from outside (table filter, deep link).
  useEffect(() => {
    const parents = ancestorFolderIds(items, value)
    if (parents.length) setExpanded((cur) => (parents.every((id) => cur.has(id)) ? cur : new Set([...cur, ...parents])))
    setFocused(value)
  }, [items, value])

  const rows = useMemo(() => visibleTreeRows(tree, expanded, noneOption?.value ?? null), [tree, expanded, noneOption?.value])
  const tabbable = rows.some((r) => r.value === focused) ? focused : rows[0].value

  useEffect(() => {
    if (pendingFocus.current) {
      pendingFocus.current = false
      refs.current.get(focused)?.focus()
    }
  }, [focused, rows])

  const toggle = (id, open) => setExpanded((cur) => {
    const next = new Set(cur)
    if (open ?? !next.has(id)) next.add(id)
    else next.delete(id)
    return next
  })

  const onKeyDown = (event, row) => {
    if (event.target !== event.currentTarget) return
    const action = treeKeyAction(rows, row.value, event.key)
    if (!Object.keys(action).length) return
    event.preventDefault()
    if (action.focus != null) { pendingFocus.current = true; setFocused(action.focus) }
    if (action.toggle) toggle(row.value, action.toggle === 'expand')
    if (action.select) onSelect(row.value)
  }

  const renderRow = (row, index) => {
    const selected = row.value === value
    const Icon = row.kind === 'all' ? Layers : row.kind === 'none' ? Inbox : row.isExpanded ? FolderOpen : Folder
    const label = row.kind === 'all' ? allLabel : row.kind === 'none' ? noneOption.label : row.node.name
    const count = row.kind === 'folder' ? row.node.count : null
    // The first rows are top-level shortcuts; a divider separates them from the folder hierarchy.
    const showDivider = row.kind === 'folder' && rows[index - 1]?.kind !== 'folder'
    return (
      <div key={row.kind === 'folder' ? row.value : row.kind} role="none">
        {showDivider ? <div role="separator" className="mx-1 my-1.5 h-px bg-[hsl(var(--border))]" /> : null}
        <FolderRowTooltip
          title={row.kind === 'folder' ? folderPathLabel(items, row.value) : label}
          count={count ?? null}
          disabled={touch}
          setRef={(el) => { if (el) refs.current.set(row.value, el); else refs.current.delete(row.value) }}
          role="treeitem"
          aria-level={row.depth + 1}
          aria-selected={selected}
          aria-expanded={row.hasChildren ? row.isExpanded : undefined}
          tabIndex={row.value === tabbable ? 0 : -1}
          onClick={() => onSelect(row.value)}
          onFocus={(event) => { if (event.target === event.currentTarget) setFocused(row.value) }}
          onKeyDown={(event) => onKeyDown(event, row)}
          className={cn(
            'group flex cursor-pointer items-stretch outline-none',
            row.kind === 'folder' && 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200',
          )}
        >
          {row.guides.map((continues, column) => (
            <GuideCell key={column} continues={continues} elbow={column === row.guides.length - 1} isLast={row.isLast} touch={touch} />
          ))}
          <div
            className={cn(
              'relative my-px flex min-w-0 flex-1 items-center gap-1 rounded-md pr-2 text-sm transition-colors duration-150',
              'group-focus-visible:ring-2 group-focus-visible:ring-[hsl(var(--ring))]',
              touch ? 'min-h-11' : 'min-h-8',
              selected ? 'bg-[var(--brand-primary)]/12 font-medium text-[var(--brand-primary)]' : 'hover:bg-[hsl(var(--muted))]/60',
            )}
          >
            {row.kind === 'folder' && row.hasChildren ? (
              <span
                aria-hidden="true"
                className={cn('flex shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] transition-colors duration-150 hover:bg-[hsl(var(--muted))]', touch ? 'h-9 w-9' : 'h-6 w-6')}
                onClick={(event) => { event.stopPropagation(); toggle(row.value) }}
              >
                <ChevronRight className={cn('h-4 w-4 transition-transform duration-150', row.isExpanded && 'rotate-90')} />
              </span>
            ) : <span className={cn('shrink-0', row.kind === 'folder' ? (touch ? 'w-3' : 'w-2') : 'w-2')} />}
            <Icon className={cn('h-4 w-4 shrink-0', selected ? 'text-[var(--brand-primary)]' : 'text-[hsl(var(--muted-foreground))]')} aria-hidden="true" />
            <span data-tree-label className="min-w-0 flex-1 truncate">{label}</span>
            {count != null ? (
              <span className="ml-1 shrink-0 rounded-md bg-[hsl(var(--muted))]/70 px-1.5 text-xs tabular-nums text-[hsl(var(--muted-foreground))]">{count}</span>
            ) : null}
          </div>
        </FolderRowTooltip>
      </div>
    )
  }

  return (
    <div className={cn('flex flex-col', className)}>
      {onCollapse ? (
        <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-[hsl(var(--border))] pb-2 pl-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FolderTree className="h-4 w-4 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />{title}
          </h2>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7 rounded-md" aria-label={`Ocultar ${title.toLowerCase()}`} title={`Ocultar ${title.toLowerCase()}`} onClick={onCollapse}>
            <PanelLeftClose className="h-4 w-4" />
          </Button>
        </div>
      ) : null}
      {loading ? (
        <div className="space-y-1.5 p-1" aria-busy="true" aria-label="Cargando carpetas">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-7 animate-pulse rounded-md bg-[hsl(var(--muted))]" style={{ width: `${90 - i * 12}%` }} />)}
        </div>
      ) : (
        <TooltipProvider delayDuration={300} skipDelayDuration={150}>
        <div role="tree" aria-label={ariaLabel}>
          {rows.map(renderRow)}
          {items.length === 0 ? (
            <p className="px-3 py-3 text-xs text-[hsl(var(--muted-foreground))]">{emptyText}</p>
          ) : null}
        </div>
        </TooltipProvider>
      )}
    </div>
  )
}
