import { isPosShell } from '../../../../shell/pos/posHost.js'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card, ErrorState, PageHeader, SegmentedControl, Skeleton, SwitchField, TextField } from '@runly/ui'
import { ChevronDown, ImageOff, ImagePlus, LayoutTemplate } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'

const GROUPS = {
  Negocio: [['businessName', 'Nombre comercial', 80], ['address', 'Dirección', 160], ['phone', 'Teléfono', 40], ['taxId', 'RFC', 20]],
  Mensajes: [['thanks', 'Mensaje de agradecimiento', 160], ['promo', 'Mensaje promocional', 160], ['returnPolicy', 'Política de devoluciones', 160]],
}
const TEXTS = Object.values(GROUPS).flat()
const FLAGS = [['showLogo', 'Mostrar logotipo'], ['showSku', 'Mostrar la clave de cada artículo'], ['showTaxBreakdown', 'Desglosar impuestos por tasa'], ['showCashier', 'Mostrar quién cobró']]
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
  r.onerror = () => reject(r.error)
  r.readAsDataURL(file)
})

const Group = ({ title, children }) => <Card className="space-y-3 p-4"><h2 className="text-sm font-semibold">{title}</h2>{children}</Card>

// F02-D basic ticket customization. Saved per company and versioned; every new sale document copies the version it was
// issued with, so edits never change receipts already issued. Terminals download it with their key for offline use.
export default function ReceiptScreen() {
  const { token, companyId, can } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const location = useLocation()
  const fileRef = useRef(null)
  const [draft, setDraft] = useState(null)
  const [preview, setPreview] = useState(null)
  const [showPreview, setShowPreview] = useState(true)
  const canEdit = can('pos.admin.update')
  const query = useQuery({ queryKey: ['pos-commercial', 'receipt-profile', companyId], queryFn: () => runly.posCommercial.getReceiptProfile(token), enabled: Boolean(token && companyId && can('pos.admin.read')) })
  const loaded = query.data?.data
  useEffect(() => { if (loaded) setDraft({ ...loaded }) }, [loaded])
  const paper = String(draft?.paperWidth ?? 58)

  // Debounced server preview of the unsaved draft (the same layout the printers use).
  useEffect(() => {
    if (!draft || !token) return undefined
    const t = setTimeout(() => {
      runly.posCommercial.previewReceiptProfile(draft, token).then((r) => setPreview(r.data)).catch(() => setPreview(false))
    }, 300)
    return () => clearTimeout(t)
  }, [draft, token])

  const save = useMutation({
    mutationFn: () => {
      const body = { version: loaded.version, paperWidth: Number(paper) }
      for (const [k] of TEXTS) body[k] = draft[k] ?? null
      for (const [k] of FLAGS) body[k] = Boolean(draft[k])
      if (draft.logoPngBase64 !== loaded.logoPngBase64) body.logoPngBase64 = draft.logoPngBase64 ?? null
      return runly.posCommercial.updateReceiptProfile(body, token)
    },
    onSuccess: () => { toast.success('Comprobante guardado. Se usa en las ventas nuevas.'); queryClient.invalidateQueries({ queryKey: ['pos-commercial', 'receipt-profile'] }) },
    onError: (e) => toast.error(e?.message ?? 'No se pudo guardar el comprobante'),
  })

  async function pickLogo(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.type !== 'image/png' || file.size > 64 * 1024) { toast.error('El logotipo debe ser PNG de hasta 64 KB y 576 px por lado.'); return }
    setDraft((d) => ({ ...d, logoPngBase64: null }))
    const b64 = await toBase64(file)
    setDraft((d) => ({ ...d, logoPngBase64: b64, showLogo: true }))
  }

  if (!can('pos.admin.read')) return <ErrorState title="Sin permiso" description="No tienes permiso para ver el comprobante de venta." />
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }))
  const dirty = Boolean(draft && loaded) && JSON.stringify(draft) !== JSON.stringify(loaded)
  const back = () => (location.key === 'default' ? navigate('..', { relative: 'path' }) : navigate(-1))
  const field = ([k, label, max]) => <TextField key={k} label={label} value={draft[k] ?? ''} onChange={(e) => set(k, e.target.value)} maxLength={max} disabled={!canEdit} />

  return (
    <div className="p-4 md:p-6">
      <PageHeader title="Comprobante de venta" description="El ticket que recibe tu cliente. Los cambios aplican a las ventas nuevas; los ya emitidos no cambian." onBack={back} collapseOnScroll={false} className="pb-4"
        actions={can('pos.receiptDesign.view') && !isPosShell() && <Button type="button" variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => navigate('/app/m/runly.identity/identity/receipt-designs')}><LayoutTemplate className="h-4 w-4" aria-hidden="true" />Diseñador de tickets</Button>} />
      {query.isError ? <ErrorState title="No se pudo cargar el comprobante" description="Revisa tu conexión e inténtalo de nuevo." onRetry={query.refetch} />
        : !draft ? <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]"><Skeleton className="h-112 w-full" /><Skeleton className="h-112 w-full" /></div>
          : (
            <form onSubmit={(e) => { e.preventDefault(); if (dirty && canEdit) save.mutate() }}>
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_26rem]">
                <figure className="min-w-0 rounded-lg bg-[hsl(var(--muted))] p-4 lg:sticky lg:top-4">
                  <figcaption className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
                    <span>Vista previa en papel de {paper} mm, con una venta de ejemplo</span>
                    <Button type="button" variant="ghost" size="sm" className="lg:hidden pointer-coarse:h-11" aria-expanded={showPreview} onClick={() => setShowPreview((v) => !v)}>
                      <ChevronDown className={`h-4 w-4 ${showPreview ? 'rotate-180' : ''}`} aria-hidden="true" />{showPreview ? 'Ocultar' : 'Mostrar'}
                    </Button>
                  </figcaption>
                  <div className={`${showPreview ? 'flex' : 'hidden'} justify-center pt-3 lg:flex`}>
                    {preview ? <iframe title={`Vista previa del comprobante ${paper} mm`} sandbox="" srcDoc={preview[paper]} className="h-[60dvh] max-w-full rounded-md border border-[hsl(var(--border))] bg-white shadow-sm lg:h-[70dvh]" style={{ width: paper === '80' ? '26rem' : '18rem' }} />
                      : preview === false ? <p className="py-10 text-sm text-muted-foreground">No se pudo generar la vista previa.</p> : <Skeleton className="h-[60dvh] w-72" />}
                  </div>
                </figure>
                <div className="min-w-0 space-y-4">
                  <Group title="Negocio">
                    {GROUPS.Negocio.map(field)}
                    <div className="flex flex-wrap items-center gap-2">
                      <input ref={fileRef} type="file" accept="image/png" className="hidden" onChange={pickLogo} aria-hidden="true" tabIndex={-1} />
                      <Button type="button" variant="outline" onClick={() => fileRef.current?.click()} disabled={!canEdit}><ImagePlus className="h-4 w-4" aria-hidden="true" />{draft.logoPngBase64 ? 'Cambiar logotipo' : 'Subir logotipo'}</Button>
                      {draft.logoPngBase64 && <Button type="button" variant="ghost" onClick={() => set('logoPngBase64', null)} disabled={!canEdit}><ImageOff className="h-4 w-4" aria-hidden="true" />Quitar</Button>}
                    </div>
                    <p className="text-xs text-muted-foreground">PNG de hasta 64 KB y 576 px por lado. Se imprime en blanco y negro.</p>
                  </Group>
                  <Group title="Mensajes">{GROUPS.Mensajes.map(field)}</Group>
                  <Group title="Formato">
                    <SegmentedControl ariaLabel="Ancho de papel" value={paper} onChange={(v) => set('paperWidth', Number(v))} disabled={!canEdit} options={[{ value: '58', label: 'Papel de 58 mm' }, { value: '80', label: 'Papel de 80 mm' }]} />
                    {FLAGS.map(([k, label]) => <SwitchField key={k} id={`receipt-${k}`} label={label} checked={Boolean(draft[k])} onChange={(v) => set(k, v)} disabled={!canEdit} />)}
                  </Group>
                </div>
              </div>
              {dirty && canEdit && (
                <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-3 shadow-lg">
                  <p className="mr-auto text-sm" role="status">Tienes cambios sin guardar.</p>
                  <Button type="button" variant="ghost" onClick={() => setDraft({ ...loaded })}>Descartar</Button>
                  <Button type="submit" loading={save.isPending}>Guardar cambios</Button>
                </div>
              )}
            </form>
          )}
    </div>
  )
}
