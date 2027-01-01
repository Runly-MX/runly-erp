// Cell components of the purchase document lists (RunlyTable column.component).
import { Link } from 'react-router-dom'
import { ItemChips } from './ItemChips.jsx'
import { BillingSummary, ReceptionSummary } from './OrderProgress.jsx'
import { itemsCountText, relatedText } from '../blueprints/document-tables.blueprint.js'
import { toAppPath } from '../lib/purchases-constants.js'

const muted = (text, dim) => <span className={dim ? 'whitespace-nowrap text-[hsl(var(--muted-foreground))]' : 'whitespace-nowrap'}>{text}</span>

const CELLS = {
  PurchaseReceptionCell: ({ row }) => <ReceptionSummary receipt={row.receipt} className="max-w-48" />,
  PurchaseBillingCell: ({ row }) => <BillingSummary billing={row.billing} className="max-w-52" />,
  PurchaseItemsCell: ({ row }) => <ItemChips items={row.items} className="max-w-64" />,
  PurchaseItemsCountCell: ({ row }) => muted(itemsCountText(row), !row.items?.count),
  PurchaseRelatedCell: ({ row }) => {
    const text = relatedText(row.path?.split('/')[2], row)
    return muted(text, text.startsWith('Sin'))
  },
  // The reference people use, linked, with the internal folio under it.
  PurchaseReferenceCell: ({ row }) => (
    <div className="max-w-72">
      <Link to={toAppPath(row.path)} className="block truncate font-medium tabular-nums hover:underline focus-visible:underline focus-visible:outline-none">{row.reference ?? row.number ?? 'Sin folio'}</Link>
      <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{row.economicMode === 'DOCUMENTARY' ? `Folio interno ${row.number}` : `Folio ${row.number} · con importes`}</p>
    </div>
  ),
}

export const purchaseCellRegistry = { resolve: (name) => CELLS[name] ?? null }
