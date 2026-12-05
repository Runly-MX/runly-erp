// Single answer to "what is the sync state?" for the Topbar control. "Sincronizado" only when
// nothing waits to go up, nothing needs a person and nothing is left to come down.
export function syncStatusView({ isOnline = true, busy = false, pendingCount = 0, attentionCount = 0, pullIncomplete = false, syncError = null } = {}) {
  if (!isOnline) return { kind: 'offline', label: 'Sin conexion' }
  if (attentionCount > 0) return { kind: 'attention', label: 'Requiere atencion' }
  if (busy) return { kind: 'syncing', label: 'Sincronizando...' }
  if (syncError) return { kind: 'retrying', label: 'Reintentando' }
  if (pendingCount > 0) return { kind: 'pending', label: 'Cambios pendientes' }
  if (pullIncomplete) return { kind: 'pending', label: 'Descarga incompleta' }
  return { kind: 'synced', label: 'Sincronizado' }
}
