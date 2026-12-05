import { useState } from 'react'
import { RefreshCw, CheckCircle, WifiOff, AlertTriangle, Clock } from 'lucide-react'
import { Popover, PopoverTrigger, PopoverContent } from './Popover.jsx'
import { Button } from './Button.jsx'
import { PendingMutationsPanel } from './PendingMutationsPanel.jsx'
import { syncStatusView } from '../lib/sync-status.js'

const VIEW_STYLE = {
  offline: { Icon: WifiOff, iconClass: 'text-amber-500 dark:text-amber-400' },
  attention: { Icon: AlertTriangle, iconClass: 'text-[hsl(var(--destructive))]' },
  syncing: { Icon: RefreshCw, iconClass: 'text-[var(--brand-primary)]' },
  retrying: { Icon: Clock, iconClass: 'text-amber-500 dark:text-amber-400' },
  pending: { Icon: Clock, iconClass: 'text-amber-500 dark:text-amber-400' },
  synced: { Icon: CheckCircle, iconClass: 'text-green-500 dark:text-green-400' },
}

function formatRelativeTime(isoString) {
  if (!isoString) return null
  const diffMs = Date.now() - new Date(isoString).getTime()
  if (diffMs < 3_600_000) return `hace ${Math.floor(diffMs / 60_000)} min`
  return `hace ${Math.floor(diffMs / 3_600_000)} h`
}

/**
 * Single-icon site status control for the Topbar. Collapses online/offline,
 * sync-engine activity, react-query network activity, and pending-mutation
 * count into one button; the detail opens in a popover.
 *
 * Replaces the older `SyncStatusBar` + `OfflineIndicator` + inline "Sincronizando..." pill.
 */
export function SyncStatusPopover({
  isOnline = true,
  isSyncing = false,
  lastSyncAt = null,
  pendingCount = 0,
  attentionCount = 0,
  attentionItems = [],
  pullIncomplete = false,
  syncError = null,
  networkBusy = false,
  onSyncNow,
  onReconnect,
  onRetryItem,
}) {
  const [reconnecting, setReconnecting] = useState(false)
  const [reconnectFailed, setReconnectFailed] = useState(false)
  const busy = isSyncing || networkBusy

  async function handleReconnect() {
    setReconnecting(true)
    setReconnectFailed(false)
    try {
      const online = await onReconnect()
      setReconnectFailed(online === false)
    } catch {
      setReconnectFailed(true)
    } finally {
      setReconnecting(false)
    }
  }
  const hasPending = pendingCount > 0
  const view = syncStatusView({ isOnline, busy, pendingCount, attentionCount, pullIncomplete, syncError })
  const { Icon: StatusIcon, iconClass } = VIEW_STYLE[view.kind]
  const statusLabel = view.label

  const triggerLabel =
    attentionCount > 0
      ? `Estado: ${attentionCount} ${attentionCount === 1 ? 'cambio requiere' : 'cambios requieren'} atencion`
      : hasPending && isOnline
        ? `Estado: ${pendingCount} ${pendingCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}`
        : `Estado: ${statusLabel.toLowerCase()}`

  const relTime = formatRelativeTime(lastSyncAt)

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          title={triggerLabel}
          aria-label={triggerLabel}
          className="relative h-9 w-9 flex items-center justify-center rounded-lg cursor-pointer text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors duration-150 outline-none"
        >
          <StatusIcon
            size={16}
            className={view.kind === 'syncing' ? `${iconClass} animate-spin` : iconClass}
          />
          {(hasPending || attentionCount > 0) && (
            <span
              className="absolute top-1 right-1 h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400 pointer-events-none shadow-[0_0_6px_rgba(245,158,11,0.6)]"
              aria-hidden="true"
            />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3">
        <div className="flex items-center gap-2">
          <StatusIcon size={16} className={iconClass} />
          <span className="text-sm font-semibold text-[hsl(var(--foreground))]">
            {statusLabel}
          </span>
        </div>
        <p className="mt-2 text-xs text-[hsl(var(--muted-foreground))]">
          Ultima sincronizacion: {relTime ?? '—'}
        </p>
        {hasPending && (
          <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
            {pendingCount} {pendingCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}
          </p>
        )}
        {attentionCount > 0 && (
          <div className="mt-2 max-h-56 overflow-y-auto">
            <p className="mb-1 text-xs text-[hsl(var(--destructive))]">
              {attentionCount} {attentionCount === 1 ? 'cambio no se pudo confirmar' : 'cambios no se pudieron confirmar'}. No se borran hasta que los reintentes.
            </p>
            <PendingMutationsPanel mutations={attentionItems} onRetry={onRetryItem} />
          </div>
        )}
        {syncError && (
          <p className="mt-1 text-xs text-[hsl(var(--destructive))] break-words">
            {syncError}
          </p>
        )}
        {onReconnect && !isOnline && (
          <>
            {reconnectFailed && !reconnecting && (
              <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                Aun sin conexion con el servidor. Revisa tu red e intenta de nuevo.
              </p>
            )}
            <Button
              variant="outline"
              size="sm"
              className="mt-3 w-full"
              onClick={handleReconnect}
              disabled={reconnecting}
            >
              <RefreshCw className={reconnecting ? 'animate-spin motion-reduce:animate-none' : undefined} />
              {reconnecting ? 'Reconectando...' : 'Reintentar conexion'}
            </Button>
          </>
        )}
        {onSyncNow && isOnline && !isSyncing && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 w-full"
            onClick={onSyncNow}
          >
            Sincronizar ahora
          </Button>
        )}
      </PopoverContent>
    </Popover>
  )
}
