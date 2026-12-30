import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ConfirmDialog, EmptyState, ErrorState, PasswordField, SelectField, Skeleton, StatusPill } from '@runly/ui'
import { CreditCard, Link2, Nfc, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { usePosPlaces } from '../hooks/usePosPlaces.js'

const NONE = 'none'

// The provider account and which register charges on each of its terminals. The token is written once and never shown again.
export default function CardTerminalsTab() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const qc = useQueryClient()
  const { places } = usePosPlaces()
  const [connecting, setConnecting] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [accessToken, setAccessToken] = useState('')
  const key = ['pos', 'card-terminals', activeCompanyId, token]
  const query = useQuery({ queryKey: key, queryFn: () => runly.posCards.settings(token).then((r) => r.data), enabled: Boolean(token && activeCompanyId) })
  const action = (fn, done) => ({ mutationFn: (v) => fn(v).then((r) => r.data), onSuccess: (data) => { qc.setQueryData(key, data); qc.invalidateQueries({ queryKey: ['pos-card-context'] }); done?.(data) } })
  const failed = { onError: (e) => toast.error(e?.message ?? 'No se pudo completar') }
  const close = () => { setConnecting(false); setAccessToken(''); connect.reset() }
  const connect = useMutation(action((v) => runly.posCards.connect({ accessToken: v }, token), (d) => { close(); toast.success(d.readers.length === 1 ? 'Cuenta conectada: encontramos 1 terminal' : `Cuenta conectada: encontramos ${d.readers.length} terminales`) }))
  const sync = useMutation({ ...action(() => runly.posCards.sync(token), () => toast.success('Lista de terminales al día')), ...failed })
  const disconnect = useMutation({ ...action(() => runly.posCards.disconnect(token), () => { setLeaving(false); toast.success('Cuenta desconectada') }), ...failed })
  const assign = useMutation({ ...action(({ id, terminalId }) => runly.posCards.assign(id, terminalId, token), () => toast.success('Terminal actualizada')), ...failed })
  const data = query.data
  const registers = places.terminals.filter((t) => t.enabled !== false)
  const outletOf = (t) => places.outlets.find((o) => o.id === t.outletId)?.name

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Terminales de tarjeta</CardTitle>
          <CardDescription>El importe llega solo a la terminal y la venta se cierra cuando el pago se aprueba.</CardDescription>
        </div>
        {data?.connected && <Button type="button" size="sm" variant="outline" className="shrink-0" loading={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Buscar</Button>}
      </CardHeader>
      <CardContent>
        {query.isPending ? <Skeleton className="h-40" aria-label="Cargando terminales" />
          : query.isError ? <ErrorState title="No se pudieron cargar" description={query.error?.message} onRetry={query.refetch} />
            : !data.connected ? <EmptyState icon={CreditCard} title="Conecta tu cuenta de Mercado Pago" description="Funciona con Point Smart 1 y Point Smart 2. Con otras terminales puedes seguir registrando el número de autorización al cobrar." action={{ label: 'Conectar cuenta', onClick: () => setConnecting(true) }} />
              : (
                <div className="flex flex-col gap-6">
                  {data.readers.length === 0 ? <EmptyState icon={Nfc} title="Tu cuenta no tiene terminales" description="Enciende la terminal, inicia sesión en ella con la misma cuenta de Mercado Pago y pulsa Buscar." />
                    : (
                      <ul className="flex flex-col divide-y divide-[hsl(var(--border))]">
                        {data.readers.map((r) => (
                          <li key={r.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] max-sm:hidden"><Nfc className="h-5 w-5" aria-hidden="true" /></span>
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-2 font-semibold text-[hsl(var(--foreground))]">{r.name}{r.test && <StatusPill size="sm" tone="warning">De prueba</StatusPill>}</span>
                              <span className="block break-all text-sm text-[hsl(var(--muted-foreground))]">Serie {r.serial}</span>
                            </span>
                            <SelectField label="Caja que cobra con ella" className="sm:w-64" value={r.terminalId ?? NONE} disabled={assign.isPending}
                              onValueChange={(v) => { const terminalId = v === NONE ? null : v; if (terminalId !== r.terminalId) assign.mutate({ id: r.id, terminalId }) }}
                              options={[{ value: NONE, label: 'Ninguna' }, ...registers.map((t) => ({ value: t.id, label: [t.name, outletOf(t)].filter(Boolean).join(' · ') }))]} />
                          </li>
                        ))}
                      </ul>
                    )}
                  <p className="text-sm text-[hsl(var(--muted-foreground))]">Al elegir la caja, reinicia la terminal para que empiece a recibir los cobros. Mientras esté conectada, el importe lo manda Runly.</p>
                  <div className="flex flex-wrap gap-2 border-t border-[hsl(var(--border))] pt-4">
                    <Button type="button" variant="outline" onClick={() => setConnecting(true)}>Cambiar de cuenta</Button>
                    <Button type="button" variant="ghost" className="text-destructive" onClick={() => setLeaving(true)}>Desconectar</Button>
                  </div>
                </div>
              )}
      </CardContent>
      {connecting && (
        <FormDialog open onOpenChange={(v) => !v && !connect.isPending && close()} icon={Link2} title="Conectar Mercado Pago" description="Necesitas la cuenta con la que usas tus terminales Point."
          onSubmit={() => connect.mutate(accessToken.trim())}
          footer={<>
            <Button type="button" variant="outline" onClick={close} disabled={connect.isPending}>Cancelar</Button>
            <Button type="submit" loading={connect.isPending} disabled={!accessToken.trim()}>Conectar</Button>
          </>}>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-[hsl(var(--foreground))]">
            <li>Entra a <a className="font-semibold underline underline-offset-2" href="https://www.mercadopago.com.mx/developers/panel/app" target="_blank" rel="noreferrer">Tus integraciones</a> con esa cuenta y crea una aplicación para pagos presenciales con Point.</li>
            <li>Abre sus credenciales y copia el <strong>Access Token</strong>: el de producción para cobrar de verdad, el de prueba para ensayar.</li>
            <li>Pégalo aquí. Runly lo guarda cifrado y no lo vuelve a mostrar.</li>
          </ol>
          <PasswordField label="Access Token" required value={accessToken} onChange={(e) => setAccessToken(e.target.value)} autoComplete="off" error={connect.error?.message} />
        </FormDialog>
      )}
      <ConfirmDialog open={leaving} onOpenChange={setLeaving} title="Desconectar Mercado Pago" description="Las cajas dejarán de mandar cobros a las terminales y las devoluciones de esos cobros se harán desde Mercado Pago. Tus ventas no cambian." confirmLabel="Desconectar" loading={disconnect.isPending} onConfirm={() => disconnect.mutate()} />
    </Card>
  )
}
