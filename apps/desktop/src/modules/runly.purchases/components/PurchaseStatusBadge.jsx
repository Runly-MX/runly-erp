import { StatusPill } from '@runly/ui'
import { statusMeta, toneColor } from '../lib/purchases-constants.js'

export function PurchaseStatusBadge({ kind, status, label, tone, className }) {
  const meta = statusMeta(kind, status)
  return <StatusPill label={label ?? meta.label} color={toneColor(tone ?? meta.tone)} className={className} />
}
