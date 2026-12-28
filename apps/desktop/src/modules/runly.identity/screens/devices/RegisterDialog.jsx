import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, ConfirmDialog, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@runly/ui'
import { MonitorSmartphone } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'
import { activeSeriesOf, ago, deviceState, permitExpiry } from './deviceState.js'
import SeriesForm from './SeriesForm.jsx'
import RegisterQuotas from './RegisterQuotas.jsx'

const Section = ({ title, children }) => <section className="space-y-2"><h3 className="text-sm font-semibold">{title}</h3>{children}</section>
const number = (v) => Number(v).toLocaleString('es-MX')
const date = (v) => new Date(v).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })

function Folios({ terminal, device, series }) {
  const { token, can } = useSession()
  const queryClient = useQueryClient()
  const [revoking, setRevoking] = useState(false)
  const active = activeSeriesOf(series, terminal.id)
  const past = (series ?? []).filter((s) => s.terminalId === terminal.id && s.status !== 'ACTIVE')
  const revoke = useMutation({
    mutationFn: () => runly.posCommercial.revokeSeries(active.id, token),
    onSuccess: () => { toast.success('Serie revocada'); setRevoking(false); queryClient.invalidateQueries({ queryKey: ['pos-commercial'] }) },
    onError: (e) => toast.error(e?.message ?? 'No se pudo revocar la serie'),
  })
  if (!series) return <p className="text-sm text-muted-foreground">No se pudieron cargar las series.</p>
  if (!active) {
    return can('pos.admin.update')
      ? <><p className="text-sm text-muted-foreground">Sin serie, esta caja no puede numerar comprobantes.</p><SeriesForm terminal={terminal} allowServer={!device} /></>
      : <p className="text-sm text-muted-foreground">Sin serie. Pídele a quien administra el punto de venta que la cree.</p>
  }
  const left = active.maxNumber ? active.maxNumber - active.nextNumber + 1 : null
  const last = active.leases?.at(-1)
  return (
    <div className="space-y-2 text-sm">
      <p><span className="font-semibold">Serie {active.code}</span>{left !== null && <>: quedan {number(left)} folios por repartir.</>}</p>
      <p className="text-muted-foreground">
        {active.issuer === 'DEVICE'
          ? (last ? `La caja recibió su último bloque ${ago(last.grantedAt)}. Pide más sola cuando tiene internet.` : 'La caja todavía no ha pedido folios. Lo hace sola al conectarse.')
          : 'Esta caja numera desde el servidor (cobro en el navegador). Runly POS instalado necesita una serie de dispositivo: usa otra caja para el equipo.'}
      </p>
      <details className="rounded-md border border-[hsl(var(--border))] px-3 py-2">
        <summary className="cursor-pointer text-muted-foreground pointer-coarse:py-2">Detalle técnico</summary>
        <dl className="mt-2 space-y-1 text-muted-foreground tabular-nums">
          <div>Siguiente número por repartir: {active.nextNumber}</div>
          <div>Bloques entregados: {active.leases?.length ? active.leases.map((l) => `${l.from}-${l.to}`).join(', ') : 'ninguno'}</div>
          {past.map((s) => <div key={s.id}>Serie anterior {s.code} (revocada)</div>)}
        </dl>
        {can('pos.admin.update') && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => setRevoking(true)}>Revocar serie</Button>}
      </details>
      <ConfirmDialog open={revoking} onOpenChange={setRevoking} title="Revocar serie" confirmLabel="Revocar" loading={revoke.isPending} onConfirm={() => revoke.mutate()}
        description="La caja dejará de emitir folios con esta serie. Los números ya entregados quedan bloqueados para siempre." />
    </div>
  )
}

function StateNotice({ device, series }) {
  const state = deviceState(device, series)
  if (state.key !== 'expired' && state.key !== 'expiring') return null
  return (
    <Alert variant="warning">
      <AlertTitle>{state.key === 'expired' ? 'El permiso de este equipo venció' : `El permiso vence el ${date(permitExpiry(device))}`}</AlertTitle>
      <AlertDescription>En el equipo: conéctalo a internet, abre Runly POS y toca «Renovar autorización». No se pierde ninguna venta.</AlertDescription>
    </Alert>
  )
}

/** Everything about one register: folios, stock set apart, people and disconnect. `device` or `terminal` may be null. */
export default function RegisterDialog({ open, onClose, device, terminal, outlet, series, appName, onDisconnect }) {
  const { can } = useSession()
  const live = device && device.status === 'ACTIVE'
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl" scrollable className="p-0 md:p-0">
        <DialogHeader icon={MonitorSmartphone} className="mb-0 px-6 pt-6 pb-3">
          <DialogTitle>{terminal?.name ?? device?.label}</DialogTitle>
          <DialogDescription>{[outlet?.name, device ? device.label : 'Sin equipo conectado', appName].filter(Boolean).join(' · ')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-3">
          {device && <StateNotice device={device} series={series} />}
          {terminal && can('pos.admin.read') && <>
            <Section title="Folios"><Folios terminal={terminal} device={device} series={series} /></Section>
            <Section title="Existencias apartadas"><RegisterQuotas terminal={terminal} /></Section>
          </>}
          {device && (
            <Section title="Personas que pueden usarlo">
              {device.users?.length
                ? <ul className="flex flex-wrap gap-2">{device.users.map((u) => <li key={u.userId} className="rounded-md bg-[hsl(var(--muted))] px-2 py-1 text-sm">{u.name ?? 'Usuario sin nombre'}</li>)}</ul>
                : <p className="text-sm text-muted-foreground">Nadie por ahora.</p>}
              <p className="text-xs text-muted-foreground">Las personas se agregan desde el propio equipo, con una cuenta administradora.</p>
            </Section>
          )}
          {live && can('identity.devices.revoke') && (
            <Section title="Desconectar">
              <p className="text-sm text-muted-foreground">Si cambias de equipo, se perdió o ya no se usa. Lo que ya vendió no se borra.</p>
              <Button type="button" variant="outline" onClick={() => onDisconnect(device)}>Desconectar equipo</Button>
            </Section>
          )}
        </div>
        <DialogFooter className="border-t px-6 py-4"><Button type="button" variant="ghost" onClick={onClose}>Cerrar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
