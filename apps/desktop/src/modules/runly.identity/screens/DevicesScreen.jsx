import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, EmptyState, ErrorState, PageHeader, SegmentedControl, Skeleton } from '@runly/ui'
import { MonitorSmartphone, Plus, Receipt } from 'lucide-react'
import { runly } from '../../../lib/runly'
import { listOf, useRegisters, useSession } from './devices/useDevices.js'
import { APP_LABELS } from './devices/deviceState.js'
import RegisterCards, { EmptyRegisters, PreviousDevices } from './devices/RegisterCards.jsx'
import RegisterDialog from './devices/RegisterDialog.jsx'
import ConnectRegisterDialog from './devices/ConnectRegisterDialog.jsx'
import RevokeDialog from './devices/RevokeDialog.jsx'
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
    { value: 'cajas', label: 'Cajas' },
    ...(can('pos.admin.read') ? [{ value: 'ventas', label: attention ? `Ventas por revisar (${attention})` : 'Ventas por revisar' }] : []),
    { value: 'servidores', label: 'Servidores locales' },
  ]
  const view = views.some((v) => v.value === params.get('vista')) ? params.get('vista') : 'cajas'
  const show = (value) => setParams(value === 'cajas' ? {} : { vista: value }, { replace: true })
  const canConnect = can('identity.devices.provision') && can('pos.admin.read')

  const device = devices.find((d) => d.id === selected?.deviceId) ?? null
  const terminal = terminals.find((t) => t.id === (selected?.terminalId ?? device?.terminalId)) ?? null

  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Cajas conectadas" description="Las computadoras y tabletas que pueden vender aunque se caiga el internet." className="pb-4"
        actions={<>
          {can('pos.admin.read') && <Button type="button" variant="outline" onClick={() => navigate('/app/m/runly.identity/identity/receipt')}><Receipt className="h-4 w-4" aria-hidden="true" />Comprobante de venta</Button>}
          {canConnect && <Button type="button" onClick={() => setConnecting(true)}><Plus className="h-4 w-4" aria-hidden="true" />Conectar una caja</Button>}
        </>} />
      <div className="space-y-4">
        <SegmentedControl ariaLabel="Sección" value={view} onChange={show} options={views} className="sm:w-fit" />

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
