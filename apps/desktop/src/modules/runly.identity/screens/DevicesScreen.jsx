import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, EmptyState, ErrorState, PageHeader, ChipTabs, Skeleton } from '@runly/ui'
import { Download, MonitorSmartphone, PlayCircle, Plus, Receipt, ReceiptText, Server } from 'lucide-react'
import { runly } from '../../../lib/runly'
import { isPosShell } from '../../../shell/pos/posHost.js'
import { listOf, useRegisters, useSession } from './devices/useDevices.js'
import { APP_LABELS } from './devices/deviceState.js'
import RegisterCards, { EmptyRegisters, PreviousDevices } from './devices/RegisterCards.jsx'
import RegisterDialog from './devices/RegisterDialog.jsx'
import ConnectRegisterDialog from './devices/ConnectRegisterDialog.jsx'
import RevokeDialog from './devices/RevokeDialog.jsx'
import { POS_DOWNLOAD_URL, POS_TUTORIAL_URL } from './devices/posLinks.js'
import CommerceSyncPanel from './CommerceSyncPanel.jsx'
import EdgeEstablishmentsPanel from './EdgeEstablishmentsPanel.jsx'

// Connected registers: who holds a signed grant and what each one needs next. Provisioning starts on the device (it
// proves possession of its own key); this screen never shows keys, PINs or grants.
export default function DevicesScreen() {
  const { token, companyId, can } = useSession()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [selected, setSelected] = useState(null)
  const [connecting, setConnecting] = useState(false)
  const [revoking, setRevoking] = useState(null)
  const query = useQuery({ queryKey: ['offline-devices', companyId], queryFn: () => runly.offlineDevices.list(token), enabled: Boolean(token && companyId && can('identity.devices.read')) })
  const registers = useRegisters()
  const { outlets, terminals, series, sync } = registers
  const devices = listOf(query)
  const active = devices.filter((d) => d.status === 'ACTIVE')
  const attention = sync.reduce((n, t) => n + (t.attention ?? 0), 0)

  if (!can('identity.devices.read')) return <ErrorState title="Sin permiso" description="No tienes permiso para ver las cajas conectadas." />

  const views = [
    { value: 'cajas', label: 'Cajas', icon: MonitorSmartphone, description: 'Cada computadora o tableta que cobra, quién la usa y qué le falta.' },
    ...(can('pos.admin.read') ? [{ value: 'ventas', label: 'Ventas por revisar', badge: attention || null, icon: ReceiptText, description: 'Ventas que llegaron de una caja y necesitan que alguien decida.' }] : []),
    // The independent POS address only reaches the POS part of the API.
    ...(isPosShell() ? [] : [{ value: 'servidores', label: 'Servidores locales', icon: Server, description: 'Solo si el negocio tiene su propio servidor dentro del local.' }]),
  ]
  const view = views.some((v) => v.value === params.get('vista')) ? params.get('vista') : 'cajas'
  const show = (value) => setParams(value === 'cajas' ? {} : { vista: value }, { replace: true })
  const canConnect = can('identity.devices.provision') && can('pos.admin.read')

  const device = devices.find((d) => d.id === selected?.deviceId) ?? null
  const terminal = terminals.find((t) => t.id === (selected?.terminalId ?? device?.terminalId)) ?? null

  return (
    <div className="mx-auto w-full max-w-6xl p-4 md:p-6">
      <PageHeader title="Cajas conectadas" description="Las computadoras y tabletas que pueden vender aunque se caiga el internet." className="pb-4"
        actions={<>
          {can('pos.admin.read') && <Button type="button" variant="outline" onClick={() => navigate('/app/m/runly.pos/pos/admin/comprobante')}><Receipt className="h-4 w-4" aria-hidden="true" />Comprobante de venta</Button>}
          {canConnect && <Button asChild variant="outline"><a href={POS_DOWNLOAD_URL} target="_blank" rel="noreferrer"><Download className="h-4 w-4" aria-hidden="true" />Descargar Runly POS</a></Button>}
          {canConnect && <Button type="button" onClick={() => setConnecting(true)}><Plus className="h-4 w-4" aria-hidden="true" />Conectar una caja</Button>}
        </>} />
      <div className="space-y-4">
        <ChipTabs ariaLabel="Sección" value={view} onChange={show} tabs={views} />

        {view === 'cajas' && <>
          {query.error?.code === 'SCHEMA_INCOMPATIBLE' && <ErrorState title="La instancia necesita actualizarse" description={`${query.error.message} Migraciones pendientes: ${(query.error.details?.missing ?? []).join(', ') || 'sin detalle'}.`} />}
          {attention > 0 && (
            <Alert variant="warning">
              <AlertTitle>{attention === 1 ? '1 venta o movimiento necesita revisión' : `${attention} ventas o movimientos necesitan revisión`}</AlertTitle>
              <AlertDescription><Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => show('ventas')}>Revisar ahora</Button></AlertDescription>
            </Alert>
          )}
          {query.isLoading || registers.loading ? <div className="grid gap-3 md:grid-cols-2">{[0, 1].map((i) => <Skeleton key={i} className="h-44 w-full" />)}</div>
            : query.isError ? <ErrorState title="No se pudieron cargar las cajas" description="Revisa tu conexión e inténtalo de nuevo." onRetry={query.refetch} />
              : active.length === 0 ? <EmptyState icon={MonitorSmartphone} title="Todavía no hay cajas conectadas" description="Conecta una computadora o tableta para cobrar aunque se caiga el internet." action={canConnect ? { label: 'Conectar una caja', onClick: () => setConnecting(true) } : undefined} />
                : <RegisterCards devices={active} outlets={outlets} terminals={terminals} series={series} sync={sync} onOpen={setSelected} />}
          <EmptyRegisters terminals={terminals.filter((t) => !active.some((d) => d.terminalId === t.id))} outlets={outlets} onOpen={setSelected} />
          <PreviousDevices devices={devices.filter((d) => d.status !== 'ACTIVE')} onOpen={setSelected} />
        </>}
        {view === 'cajas' && canConnect && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[hsl(var(--muted-foreground))]">
            <PlayCircle className="h-4 w-4 shrink-0" aria-hidden="true" />¿Primera vez?
            <a className="font-medium text-[var(--brand-primary)] underline underline-offset-2" href={POS_TUTORIAL_URL} target="_blank" rel="noreferrer">Mira el tutorial en video, de la instalación a tu primera venta</a>
          </p>
        )}
        {view === 'ventas' && <CommerceSyncPanel can={can} />}
        {view === 'servidores' && <EdgeEstablishmentsPanel can={can} />}
      </div>

      <RegisterDialog open={Boolean(device || terminal) && Boolean(selected)} onClose={() => setSelected(null)} device={device} terminal={terminal}
        outlet={outlets.find((o) => o.id === (terminal?.outletId ?? device?.branchId))} series={series} appName={device ? APP_LABELS[device.appId] ?? device.appId : null} onDisconnect={setRevoking} />
      {connecting && <ConnectRegisterDialog open onClose={() => setConnecting(false)} outlets={outlets} terminals={terminals} series={series} devices={devices} />}
      <RevokeDialog device={revoking} onClose={() => setRevoking(null)} onRevoked={() => setSelected(null)} />
    </div>
  )
}
