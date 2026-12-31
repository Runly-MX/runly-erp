import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ConfirmDialog, EmptyState, ErrorState, PasswordField, SelectField, Skeleton, StatusPill } from '@runly/ui'
import { Link2, Nfc, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { usePosPlaces } from '../hooks/usePosPlaces.js'

const NONE = 'none'
const link = 'font-semibold underline underline-offset-2'
// What the owner reads before connecting each company: which terminals work, where the key is, and what is different.
const PROVIDER = {
  MERCADO_PAGO: { models: 'Point Smart 1 y Point Smart 2', key: 'Access Token', intro: 'Necesitas la cuenta con la que usas tus terminales Point.',
    empty: 'Enciende la terminal, inicia sesión en ella con la misma cuenta de Mercado Pago y pulsa Buscar.',
    steps: [
      <>Entra a <a className={link} href="https://www.mercadopago.com.mx/developers/panel/app" target="_blank" rel="noreferrer">Tus integraciones</a> con esa cuenta y crea una aplicación para pagos presenciales con Point.</>,
      <>Abre sus credenciales y copia el <strong>Access Token</strong>: el de producción para cobrar de verdad, el de prueba para ensayar.</>,
      <>Pégalo aquí. Runly lo guarda cifrado y no lo vuelve a mostrar.</>] },
  CLIP: { models: 'Clip Ultra, Total 3, Stand 2 y PinPad', key: 'Clave de API', intro: 'Clip debe activar primero tu terminal para recibir cobros desde otro sistema.',
    empty: 'Abre la app PinPad en la terminal, espera a que quede lista y pulsa Buscar.',
    steps: [
      <>Escribe a <a className={link} href="mailto:sdk@payclip.com">sdk@payclip.com</a> con el número de serie de tu terminal y pide la app PinPad. Clip la instala a distancia.</>,
      <>Crea tu clave en el <a className={link} href="https://dashboard.developer.clip.mx/credentials" target="_blank" rel="noreferrer">panel de desarrolladores de Clip</a> y pégala aquí. Runly la guarda cifrada.</>,
      <>Clip no tiene modo de prueba: <strong>cada cobro es real</strong>. Empieza con un importe pequeño. Las devoluciones se hacen en tu cuenta o terminal Clip.</>] },
}

// The provider account and which register charges on each of its terminals. The token is written once and never shown again.
export default function CardTerminalsTab() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const qc = useQueryClient()
  const { places } = usePosPlaces()
  const [connecting, setConnecting] = useState(null)
  const [leaving, setLeaving] = useState(null)
  const [accessToken, setAccessToken] = useState('')
  const key = ['pos', 'card-terminals', activeCompanyId, token]
  const query = useQuery({ queryKey: key, queryFn: () => runly.posCards.settings(token).then((r) => r.data), enabled: Boolean(token && activeCompanyId) })
  const action = (fn, done) => ({ mutationFn: (v) => fn(v).then((r) => r.data), onSuccess: (data) => { qc.setQueryData(key, data); qc.invalidateQueries({ queryKey: ['pos-card-context'] }); done?.(data) } })
  const failed = { onError: (e) => toast.error(e?.message ?? 'No se pudo completar') }
  const close = () => { setConnecting(null); setAccessToken(''); connect.reset() }
  const connect = useMutation(action((v) => runly.posCards.connect({ provider: connecting.provider, accessToken: v }, token), (d) => { const n = d.readers.filter((x) => x.provider === connecting.provider).length; close(); toast.success(n === 1 ? 'Cuenta conectada: encontramos 1 terminal' : `Cuenta conectada: encontramos ${n} terminales`) }))
  const sync = useMutation({ ...action(() => runly.posCards.sync(token), () => toast.success('Lista de terminales al día')), ...failed })
  const disconnect = useMutation({ ...action(() => runly.posCards.disconnect(leaving.provider, token), () => { setLeaving(null); toast.success('Cuenta desconectada') }), ...failed })
  const assign = useMutation({ ...action(({ id, terminalId }) => runly.posCards.assign(id, terminalId, token), () => toast.success('Terminal actualizada')), ...failed })
  const data = query.data
  const connected = data?.accounts.filter((a) => a.connected) ?? []
  const registers = places.terminals.filter((t) => t.enabled !== false)
  const outletOf = (t) => places.outlets.find((o) => o.id === t.outletId)?.name

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Terminales de tarjeta</CardTitle>
          <CardDescription>El importe llega solo a la terminal y la venta se cierra cuando el pago se aprueba.</CardDescription>
        </div>
        {connected.length > 0 && <Button type="button" size="sm" variant="outline" className="shrink-0" loading={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="h-4 w-4" aria-hidden="true" />Buscar</Button>}
      </CardHeader>
      <CardContent>
        {query.isPending ? <Skeleton className="h-40" aria-label="Cargando terminales" />
          : query.isError ? <ErrorState title="No se pudieron cargar" description={query.error?.message} onRetry={query.refetch} />
            : (
              <div className="flex flex-col gap-8">
                <ul className="flex flex-col divide-y divide-[hsl(var(--border))]" aria-label="Empresas de cobro">
                  {data.accounts.map((a) => (
                    <li key={a.provider} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-2 font-semibold text-[hsl(var(--foreground))]">{a.name}{a.connected && <StatusPill size="sm" tone="success">Conectada</StatusPill>}</span>
                        <span className="block text-sm text-[hsl(var(--muted-foreground))]">{PROVIDER[a.provider].models}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant={a.connected ? 'outline' : 'default'} onClick={() => setConnecting(a)}>{a.connected ? 'Cambiar cuenta' : 'Conectar cuenta'}<span className="sr-only"> de {a.name}</span></Button>
                        {a.connected && <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setLeaving(a)}>Desconectar<span className="sr-only"> {a.name}</span></Button>}
                      </span>
                    </li>
                  ))}
                </ul>
                {connected.length === 0 ? <p className="text-sm text-[hsl(var(--muted-foreground))]">Con otras terminales puedes seguir cobrando: anota el número de autorización al registrar el pago.</p> : (
                  <section className="flex flex-col gap-4" aria-labelledby="card-readers">
                    <h3 id="card-readers" className="text-base font-semibold text-[hsl(var(--foreground))]">Qué caja cobra con cada terminal</h3>
                    {connected.filter((a) => !data.readers.some((r) => r.provider === a.provider)).map((a) => <EmptyState key={a.provider} icon={Nfc} title={`${a.name} no tiene terminales`} description={PROVIDER[a.provider].empty} />)}
                    {data.readers.length > 0 && (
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
                    {data.readers.some((r) => r.provider === 'MERCADO_PAGO') && <p className="text-sm text-[hsl(var(--muted-foreground))]">Al elegir la caja de una Point, reinicia la terminal para que empiece a recibir los cobros.</p>}
                    {data.readers.some((r) => r.provider === 'CLIP') && <p className="text-sm text-[hsl(var(--muted-foreground))]">En tu Clip, deja abierta la app PinPad mientras cobras.</p>}
                  </section>
                )}
              </div>
            )}
      </CardContent>
      {connecting && (
        <FormDialog open onOpenChange={(v) => !v && !connect.isPending && close()} icon={Link2} title={`Conectar ${connecting.name}`} description={PROVIDER[connecting.provider].intro}
          onSubmit={() => connect.mutate(accessToken.trim())}
          footer={<>
            <Button type="button" variant="outline" onClick={close} disabled={connect.isPending}>Cancelar</Button>
            <Button type="submit" loading={connect.isPending} disabled={!accessToken.trim()}>Conectar</Button>
          </>}>
          <ol className="list-decimal space-y-2 pl-5 text-sm text-[hsl(var(--foreground))]">
            {PROVIDER[connecting.provider].steps.map((step, i) => <li key={i}>{step}</li>)}
          </ol>
          <PasswordField label={PROVIDER[connecting.provider].key} required value={accessToken} onChange={(e) => setAccessToken(e.target.value)} autoComplete="off" error={connect.error?.message} />
        </FormDialog>
      )}
      <ConfirmDialog open={Boolean(leaving)} onOpenChange={(v) => !v && setLeaving(null)} title={`Desconectar ${leaving?.name ?? ''}`} description="Las cajas dejarán de mandar cobros a sus terminales y las devoluciones de esos cobros se harán desde tu cuenta. Tus ventas no cambian." confirmLabel="Desconectar" loading={disconnect.isPending} onConfirm={() => disconnect.mutate()} />
    </Card>
  )
}
