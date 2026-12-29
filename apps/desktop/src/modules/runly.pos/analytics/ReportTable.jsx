import { Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, EmptyState, ErrorState, PageFooter, SearchInput } from '@runly/ui'
import { ArrowDown, ArrowUp, FileSearch } from 'lucide-react'
import { cn } from '@runly/ui'

// Server-paged table. columns: { key, label, render?(row), align?, sort? }. Sorting is delegated to the API (sortable columns only).
export default function ReportTable({ columns, rows, total = 0, page, pageSize, onPage, onPageSize, loading, error, onRetry, search, onSearch, sort, dir, onSort, onRow, empty, footerNote, searchPlaceholder = 'Buscar por folio, número o cliente...' }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="flex flex-col gap-3">
      {onSearch ? <SearchInput value={search} onChange={(e) => onSearch(e.target.value)} onClear={() => onSearch('')} placeholder={searchPlaceholder} className="max-w-sm" /> : null}
      {error ? <ErrorState title="No se pudo cargar el reporte" description={error.message} onRetry={onRetry} /> : (
        <div className="overflow-x-auto rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))]">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((c) => (
                  <TableHead key={c.key} className={cn(c.align === 'right' && 'text-right')} aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sort && onSort ? (
                      <button type="button" onClick={() => onSort(c.key)} className="inline-flex items-center gap-1 font-medium hover:text-[hsl(var(--foreground))]">
                        {c.label}{sort === c.key ? (dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : null}
                      </button>
                    ) : c.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && !rows?.length ? Array.from({ length: 6 }, (_, i) => (
                <TableRow key={i}>{columns.map((c) => <TableCell key={c.key}><Skeleton className="h-4 w-full" /></TableCell>)}</TableRow>
              )) : (rows ?? []).map((r, i) => (
                <TableRow key={r.id ?? r.key ?? i} onClick={onRow ? () => onRow(r) : undefined} className={cn(onRow && 'cursor-pointer')}>
                  {columns.map((c) => <TableCell key={c.key} className={cn('tabular-nums', c.align === 'right' && 'text-right')}>{c.render ? c.render(r) : r[c.key] ?? '-'}</TableCell>)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!loading && !rows?.length ? <div className="p-6"><EmptyState icon={FileSearch} title={empty?.title ?? 'Sin resultados'} description={empty?.description ?? 'No hay información para los filtros elegidos.'} /></div> : null}
        </div>
      )}
      {total > 0 ? <div className="print:hidden"><PageFooter total={total} pageIndex={page - 1} pageCount={pageCount} pageSize={pageSize} canPrevious={page > 1} canNext={page < pageCount}
        onPrevious={() => onPage(page - 1)} onNext={() => onPage(page + 1)} onPageChange={(i) => onPage(i + 1)} onPageSizeChange={onPageSize} /></div> : null}
      {total > (rows?.length ?? 0) ? <p className="hidden text-xs print:block">Se imprimen {rows?.length ?? 0} de {total} registros. Para tenerlos todos, exporta a Excel o CSV.</p> : null}
      {footerNote ? <p className="text-xs text-[hsl(var(--muted-foreground))]">{footerNote}</p> : null}
    </div>
  )
}
