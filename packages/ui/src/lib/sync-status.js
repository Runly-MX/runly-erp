// Single answer to "what is the sync state?" for the Topbar control. "Sincronizado" only when
// nothing waits to go up, nothing needs a person and nothing is left to come down.
// connectivity (F01-B): offline (no network) | unreachable (network, no server) | degraded (server errors).
const NOT_CONNECTED = {
  offline: 'Sin conexion',
  unreachable: 'Servidor no disponible',
  degraded: 'Servidor con fallas',
}

export function syncStatusView({ isOnline = true, connectivity = null, busy = false, pendingCount = 0, attentionCount = 0, pullIncomplete = false, syncError = null } = {}) {
  if (!isOnline) return { kind: 'offline', label: NOT_CONNECTED[connectivity] ?? NOT_CONNECTED.offline }
  if (attentionCount > 0) return { kind: 'attention', label: 'Requiere atencion' }
  if (busy) return { kind: 'syncing', label: 'Sincronizando...' }
  if (syncError) return { kind: 'retrying', label: 'Reintentando' }
  if (pendingCount > 0) return { kind: 'pending', label: 'Cambios pendientes' }
  if (pullIncomplete) return { kind: 'pending', label: 'Descarga incompleta' }
  return { kind: 'synced', label: 'Sincronizado' }
}

const DETAIL = {
  offline: 'Este equipo no tiene conexion a una red.',
  unreachable: 'Hay red, pero el servidor de Runly no responde.',
  degraded: 'El servidor responde con errores; los cambios se guardan en este equipo.',
}
export function connectivityDetail(connectivity) {
  return DETAIL[connectivity] ?? null
}

// "hace 5 min", "hace 3 h", "hace 2 d"; null without a date.
export function formatRelativeTime(isoString, now = Date.now()) {
  if (!isoString) return null
  const diffMs = Math.max(0, now - new Date(isoString).getTime())
  if (diffMs < 3_600_000) return `hace ${Math.floor(diffMs / 60_000)} min`
  if (diffMs < 86_400_000) return `hace ${Math.floor(diffMs / 3_600_000)} h`
  return `hace ${Math.floor(diffMs / 86_400_000)} d`
}
