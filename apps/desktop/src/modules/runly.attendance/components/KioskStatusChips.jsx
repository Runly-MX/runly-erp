import { Badge } from '@runly/ui'
import { kioskStatus } from '../lib/attendanceLabels.js'

// Icon tile tint per kioskStatus().key.
const IDLE_TILE = 'bg-slate-500/10 text-slate-600 dark:text-slate-300'
const TILES = {
  online: 'bg-emerald-600/10 text-emerald-700 dark:text-emerald-300',
  pending: 'bg-amber-600/10 text-amber-700 dark:text-amber-300',
  revoked: 'bg-rose-600/10 text-rose-700 dark:text-rose-300',
}
export const kioskTile = (kiosk) => TILES[kioskStatus(kiosk).key] ?? IDLE_TILE

export function KioskStatusBadge({ kiosk }) {
  const status = kioskStatus(kiosk)
  return (
    <Badge variant={status.variant} className="shrink-0 whitespace-nowrap">
      {status.key === 'online' ? <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> : null}
      {status.label}
    </Badge>
  )
}
