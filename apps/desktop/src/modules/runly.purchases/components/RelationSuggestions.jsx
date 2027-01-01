import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, EyeOff, Link2, TriangleAlert } from 'lucide-react'
import { Button } from '@runly/ui'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider.jsx'
import { useCapabilities, usePurchasesCan, useRelationSuggestions } from '../hooks/usePurchases.js'
import { countsText, hiddenKey, readHidden, reasonText, splitHidden, takeText, writeHidden } from '../lib/relation-suggestions.js'
import { documentLabel } from '../lib/documentary.js'
import { formatMoney } from '../lib/format.js'
import { ROOT } from '../lib/purchases-constants.js'
import { Panel } from './dashboard/dashboard-theme.jsx'
import { RelateInvoiceOrderConfirm } from './RelateInvoiceOrderConfirm.jsx'

const LINK = 'rounded-md font-semibold tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50'

// "Relaciones por revisar": nothing is related without the confirmation.
// `limit` (Inicio) shows the first rows and a link to the "Sin orden" view.
// `onDone` lets a list that does not use react-query reload after the dialog.
export function RelationSuggestions({ limit, onDone }) {
  const caps = useCapabilities()
  const can = usePurchasesCan()
  const { activeCompanyId } = useActiveCompany()
  const allowed = caps.has('purchaseOrders') && caps.has('invoices') && can('purchases.relation.read')
  const { data } = useRelationSuggestions(allowed)
  const storageKey = hiddenKey(activeCompanyId)
  const [stored, setStored] = useState(null)
  const [pair, setPair] = useState(null)
  const hidden = stored?.key === storageKey ? stored.list : readHidden(storageKey)
  const { visible, hiddenCount } = splitHidden(data?.suggestions, hidden)
  const save = (list) => { writeHidden(storageKey, list); setStored({ key: storageKey, list }) }

  if (!allowed || (!visible.length && !hiddenCount)) return null
  const restore = hiddenCount ? <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-9" onClick={() => save([])}>Mostrar ocultas ({hiddenCount})</Button> : null
  if (!visible.length) return <div className="flex justify-end">{restore}</div>

  const canRelate = can('purchases.relation.manage')
  return (
    <Panel title="Relaciones por revisar" subtitle={countsText(data.counts)} icon={Link2} action={restore}>
      <ul className="-mx-2 divide-y divide-[hsl(var(--border))]" aria-label="Relaciones por revisar">
        {(limit ? visible.slice(0, limit) : visible).map((s) => {
          const names = `la factura ${documentLabel(s.invoice)} con la orden ${documentLabel(s.order)}`
          return (
            <li key={s.key} className="flex flex-col gap-2 px-2 py-2.5 text-sm md:flex-row md:items-center md:gap-4">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 break-all">
                  <Link to={`${ROOT}/invoices/${s.invoice.id}`} className={LINK}>{documentLabel(s.invoice)}</Link>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[hsl(var(--muted-foreground))]" aria-label="con la orden" />
                  <Link to={`${ROOT}/orders/${s.order.id}`} className={LINK}>{documentLabel(s.order)}</Link>
                  {s.invoice.total != null ? <span className="text-xs tabular-nums text-[hsl(var(--muted-foreground))]">{formatMoney(s.invoice.total, s.invoice.currency)}</span> : null}
                </p>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  {[s.invoice.supplierName ?? 'Sin proveedor', ...(s.reasons ?? []).map(reasonText), takeText(s.willTake ?? 0)].filter(Boolean).join(' · ')}
                </p>
                {s.differentSupplier ? (
                  <p className="flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                    <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />Proveedores distintos
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" className="min-h-11 sm:min-h-9" aria-label={`Ocultar la sugerencia de relacionar ${names}`} onClick={() => save([...hidden, s.key])}>
                  <EyeOff className="h-4 w-4" />Ocultar
                </Button>
                {canRelate ? (
                  <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" aria-label={`${s.kind === 'COMPLETE' ? 'Completar la relación de' : 'Relacionar'} ${names}`} onClick={() => setPair(s)}>
                    <Link2 className="h-4 w-4" />{s.kind === 'COMPLETE' ? 'Completar' : 'Relacionar'}
                  </Button>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
      {limit ? (
        <Link to={`${ROOT}/invoices?estado=NO_ORDER`} className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-md px-1 text-sm font-medium text-(--brand-primary-computed) hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50">
          Ver todas<ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      ) : null}
      <RelateInvoiceOrderConfirm pair={pair} onClose={() => { setPair(null); onDone?.() }} />
    </Panel>
  )
}
