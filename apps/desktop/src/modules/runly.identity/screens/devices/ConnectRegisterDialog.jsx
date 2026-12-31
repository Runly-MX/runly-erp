import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Alert, AlertDescription, AlertTitle, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SelectField } from '@runly/ui'
import { Copy, ExternalLink, Plug } from 'lucide-react'
import { toast } from 'sonner'
import { getApiUrl } from '../../../../lib/runtimeConfig'
import { useSession } from './useDevices.js'
import { activeSeriesOf, registerAddress } from './deviceState.js'
import SeriesForm from './SeriesForm.jsx'
import { POS_DOWNLOAD_URL, POS_TUTORIAL_URL } from './posLinks.js'

const STEPS = ['Elige la caja', 'Folios', 'En el equipo']

/** Guided connection: outlet and register, its folio series, then what to do on the computer or tablet. */
export default function ConnectRegisterDialog({ open, onClose, outlets, terminals, series, devices, initialTerminalId }) {
  const { can } = useSession()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [outletId, setOutletId] = useState('')
  const [terminalId, setTerminalId] = useState(initialTerminalId ?? '')
  const terminal = terminals.find((t) => t.id === terminalId)
  const outlet = terminal?.outletId || outletId || (outlets.length === 1 ? outlets[0].id : '')
  const active = terminal ? activeSeriesOf(series, terminal.id) : null
  const connected = devices.find((d) => d.terminalId === terminalId && d.status === 'ACTIVE' && d.appId === 'runly.pos')
  const address = registerAddress(new URL(getApiUrl() || '/', window.location.origin).href)
  const copy = () => navigator.clipboard?.writeText(address).then(() => toast.success('Dirección copiada'), () => toast.error('No se pudo copiar'))
  const ready = active?.issuer === 'DEVICE'
  const creating = step === 1 && terminal && !active && can('pos.admin.update')
  // What each register is used for today, so nobody has to guess which one to pick.
  const useOf = (t) => {
    if (devices.some((d) => d.terminalId === t.id && d.status === 'ACTIVE' && d.appId === 'runly.pos')) return ' (ya tiene un equipo)'
    return activeSeriesOf(series, t.id)?.issuer === 'SERVER' ? ' (cobra en el navegador)' : ''
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg" scrollable className="p-0 md:p-0">
        <DialogHeader icon={Plug} className="mb-0 px-6 pt-6 pb-3">
          <DialogTitle>Conectar una caja</DialogTitle>
          <DialogDescription>Paso {step + 1} de {STEPS.length}: {STEPS[step]}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-3">
          {step === 0 && (outlets.length === 0 || terminals.length === 0 ? (
            <>
              <p className="text-sm">Todavía no hay cajas dadas de alta. Créalas en Punto de venta, Administración, y vuelve aquí.</p>
              <Button type="button" variant="outline" onClick={() => navigate('/app/m/runly.pos/pos/admin')}>Ir a Administración</Button>
            </>
          ) : (
            <>
              <SelectField label="Sucursal" value={outlet} onChange={(v) => { setOutletId(v); setTerminalId('') }} options={outlets.map((o) => ({ value: o.id, label: o.name }))} />
              <SelectField label="Caja" value={terminalId} onChange={setTerminalId} disabled={!outlet} options={terminals.filter((t) => t.outletId === outlet).map((t) => ({ value: t.id, label: `${t.name}${useOf(t)}` }))} />
              {connected && <Alert variant="warning"><AlertTitle>Esta caja ya tiene un equipo</AlertTitle><AlertDescription>Está conectada con «{connected.label}». Si lo vas a reemplazar, desconéctalo después.</AlertDescription></Alert>}
            </>
          ))}
          {step === 1 && terminal && (ready ? (
            <p className="text-sm">{terminal.name} ya tiene sus folios (<strong>{active.code}</strong>). Continúa al siguiente paso.</p>
          ) : active ? (
            <Alert variant="warning"><AlertTitle>Esta caja numera desde el navegador</AlertTitle><AlertDescription>Sus folios ({active.code}) son para cobrar en la web. Para el programa instalado usa otra caja.</AlertDescription></Alert>
          ) : can('pos.admin.update') ? (
            <SeriesForm key={terminal.id} terminal={terminal} formId="connect-series" onCreated={() => setStep(2)} />
          ) : <p className="text-sm">No tienes permiso para crear folios. Pídeselo a quien administra el punto de venta.</p>)}
          {step === 2 && terminal && (
            <ol className="list-decimal space-y-4 pl-5 text-sm">
              <li>Instala Runly POS en la computadora con Windows o en el teléfono Android.{' '}
                <a className="inline-flex items-center gap-1 font-medium text-[var(--brand-primary)] underline underline-offset-2" href={POS_DOWNLOAD_URL} target="_blank" rel="noreferrer">Descargar<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>
              </li>
              <li className="space-y-2">
                <span>Ábrelo y escribe la dirección de tu negocio:</span>
                <span className="flex flex-wrap items-center gap-2">
                  <code className="break-all rounded-md bg-[hsl(var(--muted))] px-2 py-1">{address}</code>
                  <Button type="button" variant="outline" size="sm" onClick={copy}><Copy className="h-4 w-4" aria-hidden="true" />Copiar</Button>
                </span>
              </li>
              <li>Inicia sesión con una cuenta administradora.</li>
              <li>Elige <strong>{outlets.find((o) => o.id === outlet)?.name}</strong> y <strong>{terminal.name}</strong>, agrega a quienes van a cobrar y pon un PIN a cada quien.</li>
              <li>Listo: la caja aparecerá en esta pantalla.</li>
            </ol>
          )}
          {step === 2 && terminal && (
            <p className="text-sm text-[hsl(var(--muted-foreground))]">¿Prefieres verlo en video?{' '}
              <a className="inline-flex items-center gap-1 font-medium text-[var(--brand-primary)] underline underline-offset-2" href={`${POS_TUTORIAL_URL}#conectar`} target="_blank" rel="noreferrer">Ver cómo se conecta<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>
            </p>
          )}
        </div>
        <DialogFooter className="border-t px-6 py-4">
          <Button type="button" variant="ghost" onClick={step === 0 ? onClose : () => setStep(step - 1)}>{step === 0 ? 'Cancelar' : 'Atrás'}</Button>
          {/* Distinct keys: a reused button would turn into the submit one mid-click and create the folios unasked. */}
          {step < 2
            ? creating ? <Button key="create" type="submit" form="connect-series">Crear y continuar</Button> : <Button key="next" type="button" disabled={step === 0 ? !terminal : !ready} onClick={() => setStep(step + 1)}>Continuar</Button>
            : <Button type="button" onClick={onClose}>Terminar</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
