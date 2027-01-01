import { useState } from 'react'
import { Link2, MonitorSmartphone, MoreHorizontal, Pencil, RotateCcw, ShieldOff } from 'lucide-react'
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, RecordContextMenu, TextField,
} from '@runly/ui'
import { KIOSK_MODE_OPTIONS, formatDateTime } from '../lib/attendanceLabels.js'
import { KioskStatusBadge, kioskTile } from './KioskStatusChips.jsx'

const MODE_LABELS = Object.fromEntries(KIOSK_MODE_OPTIONS.map((o) => [o.value, o.label]))

// Secondary kiosk actions, shared by the "..." menu (card and table) and the card's right click.
export function kioskMenuItems(kiosk, { canConfigure, onEdit, onReset, onRevoke }) {
  if (!canConfigure) return []
  return [
    { label: 'Editar', icon: Pencil, onClick: () => onEdit(kiosk) },
    { label: 'Restablecer', icon: RotateCcw, onClick: () => onReset(kiosk) },
    ...(kiosk.revokedAt ? [] : [{ label: 'Revocar', icon: ShieldOff, variant: 'destructive', onClick: () => onRevoke(kiosk) }]),
  ]
}

export function KioskMenu({ items, className }) {
  if (!items.length) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" className={className} aria-label="Más acciones" title="Más acciones"><MoreHorizontal className="h-4 w-4" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map(({ label, icon: Icon, onClick, variant }) => (
          <DropdownMenuItem key={label} className={variant === 'destructive' ? 'text-destructive focus:text-destructive' : undefined} onSelect={onClick}>
            <Icon className="mr-2 h-4 w-4" aria-hidden="true" />{label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function KioskCard({ kiosk, siteName, canConfigure, approving, onApprove, onEdit, onLink, onReset, onRevoke }) {
  const [code, setCode] = useState('')
  const items = kioskMenuItems(kiosk, { canConfigure, onEdit, onReset, onRevoke })
  return (
    <RecordContextMenu items={items} title={kiosk.name}>
    <div className="flex h-full flex-col gap-3 rounded-2xl surface-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${kioskTile(kiosk)}`}><MonitorSmartphone className="h-5 w-5" /></div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{kiosk.name}</p>
            <p className="truncate text-xs text-[hsl(var(--muted-foreground))]">{siteName || 'Sin sitio'} · {MODE_LABELS[kiosk.mode] ?? kiosk.mode}</p>
          </div>
        </div>
        <KioskMenu items={items} className="shrink-0 max-sm:h-11 max-sm:w-11" />
      </div>
      <div><KioskStatusBadge kiosk={kiosk} /></div>
      <p className="text-xs text-[hsl(var(--muted-foreground))]">
        Última señal: {formatDateTime(kiosk.lastSeenAt)}{kiosk.pairingLabel ? ` · ${kiosk.pairingLabel}` : ''}
      </p>

      {kiosk.pairingPending && canConfigure ? (
        <div className="space-y-2 rounded-xl bg-amber-500/10 p-3">
          <p className="text-sm font-medium">Un dispositivo solicita emparejarse</p>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">Escribe el código que se muestra en la pantalla del dispositivo.</p>
          <div className="flex items-end gap-2">
            <TextField className="font-mono tracking-widest" aria-label="Código de emparejamiento" placeholder="Código" value={code} onChange={(e) => setCode(e.target.value)} />
            <Button className="max-sm:min-h-11" disabled={!code.trim() || approving} onClick={() => onApprove(kiosk, code.trim())}>{approving ? 'Aprobando…' : 'Aprobar'}</Button>
          </div>
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={() => onLink(kiosk)}><Link2 className="h-4 w-4" />Enlace</Button>
      </div>
    </div>
    </RecordContextMenu>
  )
}
