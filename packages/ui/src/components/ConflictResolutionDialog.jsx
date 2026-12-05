import { GitCompare } from 'lucide-react'
import { Button } from './Button.jsx'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './Dialog.jsx'

const REASON = {
  CHANGED: 'Alguien mas cambio este registro despues de que lo editaste sin conexion.',
  DELETED: 'Este registro fue desactivado o eliminado mientras lo editabas sin conexion.',
  NO_BASE: 'No se sabe en que version se baso tu cambio; revisalo antes de aplicarlo.',
}

const FIELD_LABEL = {
  name: 'Nombre', legalName: 'Razon social', type: 'Tipo', email: 'Correo', phone: 'Telefono', taxId: 'RFC / ID fiscal',
  taxRegime: 'Regimen fiscal', fiscalPostalCode: 'C.P. fiscal', cfdiUse: 'Uso de CFDI', website: 'Sitio web', industry: 'Giro',
  tags: 'Etiquetas', notesMarkdown: 'Notas', channels: 'Canales de contacto', addresses: 'Direcciones', persons: 'Personas clave',
  enabled: 'Estado', metadata: 'Datos adicionales',
}

function display(value) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Activo' : 'Inactivo'
  if (Array.isArray(value)) {
    if (!value.length) return '—'
    return value.map((v) => (v && typeof v === 'object' ? v.value ?? v.name ?? v.street ?? JSON.stringify(v) : String(v))).join(', ')
  }
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/**
 * Shows an offline edit that the server refused because the record changed meanwhile: per field, the
 * value the edit started from, the local change and the current server value. Two explicit actions:
 * keep the server version (the local change is kept on record but not sent) or apply the local change
 * on top of the current version (same operation, checked again by the server). No generic "force".
 * conflict: { reason, fields, baseData, localData, serverData }.
 */
export function ConflictResolutionDialog({ open, onOpenChange, conflict, canApplyMine = false, busy = false, onKeepServer, onApplyMine }) {
  const fields = conflict?.fields?.length ? conflict.fields : Object.keys(conflict?.localData ?? {})
  const deleted = conflict?.reason === 'DELETED'
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent size="lg">
        <DialogHeader icon={GitCompare}>
          <DialogTitle>Resolver conflicto</DialogTitle>
          <DialogDescription>{REASON[conflict?.reason] ?? REASON.CHANGED}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <div className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1.3fr))] gap-x-3 border-b border-[hsl(var(--border))] pb-1 text-xs font-medium text-[hsl(var(--muted-foreground))]">
            <span>Campo</span><span>Original</span><span>Tu cambio</span><span>Servidor ahora</span>
          </div>
          {fields.map((field) => (
            <div key={field} className="grid grid-cols-[minmax(0,1fr)_repeat(3,minmax(0,1.3fr))] gap-x-3 text-sm">
              <span className="font-medium text-[hsl(var(--foreground))]">{FIELD_LABEL[field] ?? field}</span>
              <span className="break-words text-[hsl(var(--muted-foreground))]">{display(conflict?.baseData?.[field])}</span>
              <span className="break-words text-[hsl(var(--foreground))]">{display(conflict?.localData?.[field])}</span>
              <span className="break-words text-[hsl(var(--foreground))]">{display(conflict?.serverData?.[field])}</span>
            </div>
          ))}
          {deleted && (
            <p className="pt-2 text-xs text-[hsl(var(--muted-foreground))]">
              Para recuperar el registro, reactivalo desde su modulo y vuelve a capturar el cambio.
            </p>
          )}
          {!deleted && !canApplyMine && (
            <p className="pt-2 text-xs text-[hsl(var(--muted-foreground))]">No tienes permiso para modificar este registro.</p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onKeepServer}>
            Conservar version del servidor
          </Button>
          {!deleted && canApplyMine && (
            <Button type="button" disabled={busy} onClick={onApplyMine}>
              Aplicar mi cambio sobre la version actual
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
