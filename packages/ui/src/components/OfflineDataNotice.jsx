import { CloudOff } from 'lucide-react'
import { connectivityDetail, formatRelativeTime } from '../lib/sync-status.js'

const TITLE = {
  offline: 'Sin conexion',
  unreachable: 'Servidor no disponible',
  degraded: 'Servidor con fallas',
}

/**
 * Thin bar under the Topbar while the Runly instance cannot be used. Says whether the screen shows
 * data saved on this device, how old it is, and whether that copy is incomplete or leaves out fields.
 * localRead: { syncedAt, complete, omitted } from the last local answer, or null.
 */
export function OfflineDataNotice({ connectivity = 'online', localRead = null }) {
  if (!connectivity || connectivity === 'online') return null
  const parts = []
  if (localRead) {
    parts.push(`Mostrando datos guardados en este dispositivo, actualizados ${formatRelativeTime(localRead.syncedAt) ?? 'sin fecha'}.`)
    if (!localRead.complete) parts.push('La copia esta incompleta.')
    if (localRead.omitted?.length) parts.push('Los datos personales sensibles no se guardan en el dispositivo.')
  } else {
    parts.push(connectivityDetail(connectivity))
    parts.push('Solo funcionan los modulos con datos guardados en este dispositivo.')
  }
  return (
    <div
      role="status"
      className="flex items-start gap-2 border-b border-amber-300/60 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
    >
      <CloudOff size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0">
        <span className="font-semibold">{TITLE[connectivity] ?? TITLE.offline}.</span> {parts.filter(Boolean).join(' ')}
      </p>
    </div>
  )
}
