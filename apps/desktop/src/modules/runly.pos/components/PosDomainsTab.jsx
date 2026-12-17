// Administración > Dominios (F06a): where the independent Runly POS shell opens for this business.
// The server decides what a host may do; this screen only manages the hostnames and shows their setup status.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ConfirmDialog, EmptyState, ErrorState, Skeleton, TextField } from '@runly/ui'
import { Copy, Globe, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'

const STATE = { pending: ['Pendiente de verificar', 'warning'], assigned: ['Activo', 'success'], released: ['Liberado', 'secondary'] }
const HTTPS = { ok: 'Certificado válido', invalid: 'Certificado inválido', unreachable: 'Sin respuesta HTTPS', unknown: 'Sin comprobar' }

const copy = (value) => navigator.clipboard?.writeText(value).then(() => toast.success('Copiado.'), () => toast.error('No se pudo copiar.'))

export default function PosDomainsTab() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const qc = useQueryClient()
  const key = ['pos-app-domains', activeCompanyId]
  const list = useQuery({ queryKey: key, queryFn: () => runly.posAppDomains.list(token), enabled: Boolean(token && activeCompanyId) })
  const [slug, setSlug] = useState('')
  const [host, setHost] = useState('')
  const [releasing, setReleasing] = useState(null)
  const done = (message) => { qc.invalidateQueries({ queryKey: key }); if (message) toast.success(message) }
  const fail = (error) => toast.error(error?.message ?? 'No se pudo completar la operación.')
  const claim = useMutation({ mutationFn: () => runly.posAppDomains.claimSubdomain(slug, token), onSuccess: () => { setSlug(''); done('Subdominio reservado.') }, onError: fail })
  const add = useMutation({ mutationFn: () => runly.posAppDomains.addCustom(host, token), onSuccess: () => { setHost(''); done('Dominio agregado. Configura los registros DNS indicados y verifica.') }, onError: fail })
  const verify = useMutation({ mutationFn: (hostname) => runly.posAppDomains.verify(hostname, token), onSuccess: (r) => done(r?.data?.state === 'assigned' ? 'Dominio verificado.' : null), onError: fail })
  const https = useMutation({ mutationFn: (hostname) => runly.posAppDomains.checkHttps(hostname, token), onSuccess: () => done(), onError: fail })
  const release = useMutation({ mutationFn: (hostname) => runly.posAppDomains.release(hostname, token), onSuccess: () => { setReleasing(null); done('Dominio liberado.') }, onError: fail })

  if (list.isPending) return <Skeleton className="h-48 w-full" />
  if (list.isError) return <ErrorState title="No se pudieron cargar los dominios" description={list.error?.message} onRetry={() => list.refetch()} />
  const data = list.data?.data ?? {}
  const items = data.items ?? []

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Abrir el punto de venta</CardTitle>
          <CardDescription>Cada dirección abre solo el punto de venta de tu negocio, con su propio inicio de sesión. Nunca muestra el resto del sistema.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.officialHost && <p className="text-sm">Dirección oficial: <a className="font-semibold underline" href={`https://${data.officialHost}`} target="_blank" rel="noreferrer">{data.officialHost}</a> (inicias sesión y eliges tu empresa).</p>}
          {data.namespaceRoot && (
            <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); claim.mutate() }}>
              <TextField label={`Subdominio (.${data.namespaceRoot})`} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} placeholder="mi-tienda" className="sm:min-w-64" />
              <Button type="submit" loading={claim.isPending} disabled={slug.length < 3}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Reservar subdominio</Button>
            </form>
          )}
          {data.customAvailable ? (
            <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); add.mutate() }}>
              <TextField label="Dominio propio" value={host} onChange={(e) => setHost(e.target.value)} placeholder="caja.mitienda.mx" className="sm:min-w-64" />
              <Button type="submit" loading={add.isPending} disabled={host.trim().length < 3}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Agregar dominio</Button>
            </form>
          ) : <p className="text-sm text-[hsl(var(--muted-foreground))]">Los dominios propios no están habilitados en esta instalación.</p>}
        </CardContent>
      </Card>

      {!items.length ? <EmptyState icon={Globe} title="Todavía no tienes direcciones propias" description="Reserva un subdominio o agrega el dominio de tu negocio para abrir el punto de venta desde ahí." /> : items.map((d) => {
        const [label, tone] = STATE[d.state] ?? [d.state, 'secondary']
        return (
          <Card key={d.hostname}>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 break-all">{d.hostname}<Badge variant={tone}>{label}</Badge></CardTitle>
              <CardDescription>{d.kind === 'platform' ? 'Subdominio de Runly' : 'Dominio propio'} · {HTTPS[d.httpsState] ?? HTTPS.unknown}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {d.lastError && <p role="alert" className="text-sm font-semibold text-red-700 dark:text-red-300">{d.lastError}</p>}
              {d.state !== 'released' && d.dnsRecords?.length > 0 && (
                <div className="overflow-x-auto rounded-md border border-[hsl(var(--border))]">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-[hsl(var(--muted))] text-xs uppercase"><tr><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Nombre</th><th className="px-3 py-2">Valor</th><th className="px-3 py-2"><span className="sr-only">Copiar</span></th></tr></thead>
                    <tbody>{d.dnsRecords.map((r) => (
                      <tr key={`${r.type}${r.name}`} className="border-t border-[hsl(var(--border))]"><td className="px-3 py-2 font-semibold">{r.type}</td><td className="break-all px-3 py-2">{r.name}</td><td className="break-all px-3 py-2">{r.value}</td>
                        <td className="px-3 py-2"><Button type="button" variant="ghost" size="icon" aria-label={`Copiar valor ${r.type}`} onClick={() => copy(r.value)}><Copy className="h-4 w-4" aria-hidden="true" /></Button></td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {d.state === 'pending' && <Button type="button" loading={verify.isPending && verify.variables === d.hostname} onClick={() => verify.mutate(d.hostname)}>Verificar propiedad</Button>}
                {d.state === 'assigned' && <Button type="button" variant="outline" loading={https.isPending && https.variables === d.hostname} onClick={() => https.mutate(d.hostname)}>Comprobar HTTPS</Button>}
                {d.state === 'assigned' && <Button type="button" variant="outline" onClick={() => window.open(`https://${d.hostname}`, '_blank', 'noopener')}>Abrir</Button>}
                {d.state !== 'released' && <Button type="button" variant="ghost" onClick={() => setReleasing(d.hostname)}>Liberar</Button>}
              </div>
            </CardContent>
          </Card>
        )
      })}

      <ConfirmDialog open={Boolean(releasing)} onOpenChange={(open) => { if (!open) setReleasing(null) }} title="Liberar dominio" description={`${releasing ?? ''} dejará de abrir el punto de venta de inmediato en esta instalación. Podrás conectarlo de nuevo.`} confirmLabel="Liberar" tone="destructive" icon={Globe} onConfirm={() => release.mutate(releasing)} />
    </div>
  )
}
