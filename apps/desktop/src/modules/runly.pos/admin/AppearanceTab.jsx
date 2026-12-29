import { useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ImageUp } from 'lucide-react'
import { toast } from 'sonner'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ConfirmDialog, ErrorState, Skeleton, SwatchField, TextField } from '@runly/ui'
import { useAuth } from '../../../auth/AuthProvider'
import { useCan } from '../../../auth/useCan.js'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'
import { usePosSettings, useUpdatePosSettings } from '../hooks/usePosSettings'
import { settingsPatch } from '../lib/posSettings.js'
import PosBrandMark from '../components/PosBrandMark.jsx'
import { accentVars } from '../components/PosThemeScope.jsx'

// The operating screens' default AirFlow blue (@runly/pos-ui erp.css) first, then by hue, neutrals last.
const DEFAULT_ACCENT = '#2563EB'
const SWATCHES = [
  { value: DEFAULT_ACCENT, name: 'Azul' }, { value: '#0A7BFF', name: 'Azul claro' }, { value: '#0284C7', name: 'Celeste' }, { value: '#0E7490', name: 'Petróleo' },
  { value: '#008C8C', name: 'Turquesa' }, { value: '#059669', name: 'Esmeralda' }, { value: '#16A34A', name: 'Verde' }, { value: '#4D7C0F', name: 'Olivo' },
  { value: '#CA8A04', name: 'Mostaza' }, { value: '#D97706', name: 'Ámbar' }, { value: '#EA580C', name: 'Naranja' }, { value: '#F5411E', name: 'Coral' },
  { value: '#DC2626', name: 'Rojo' }, { value: '#E11D48', name: 'Frambuesa' }, { value: '#DB2777', name: 'Rosa' }, { value: '#7C3AED', name: 'Violeta' },
  { value: '#4F46E5', name: 'Índigo' }, { value: '#1E3A8A', name: 'Azul marino' }, { value: '#92400E', name: 'Café' }, { value: '#475569', name: 'Gris' }, { value: '#0F172A', name: 'Negro' },
]
const MAX_LOGO = 5 * 1024 * 1024
// No accent chosen: undo the saved one inside the preview so it shows the default look.
const NO_ACCENT = Object.fromEntries(Object.keys(accentVars(DEFAULT_ACCENT)).map((k) => [k, 'initial']))

// How the register will look with what is chosen, before saving it.
function Preview({ accent, logoUrl, company }) {
  return (
    <div aria-hidden="true" className="pos-theme overflow-hidden rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))]" style={accent ? accentVars(accent) : NO_ACCENT}>
      <div className="flex items-center gap-3 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))] px-3 py-2">
        <PosBrandMark logoUrl={logoUrl} />
        <span className="min-w-0"><span className="block truncate text-sm font-bold text-[hsl(var(--foreground))]">{company}</span><span className="block text-xs text-[hsl(var(--muted-foreground))]">Caja 1</span></span>
      </div>
      <div className="flex flex-wrap items-center gap-3 p-3">
        <span className="rounded-md bg-(--brand-soft) px-3 py-2 text-sm font-semibold text-(--brand-primary-text) dark:text-(--brand-primary-on-dark)">Seleccionado</span>
        <span className="rounded-md bg-(--brand-primary) px-3 py-2 text-sm font-semibold text-(--brand-primary-foreground)">Botón</span>
        <span className="pos-pay ml-auto rounded-md px-5 py-2 text-sm font-bold">Cobrar $120.00</span>
      </div>
    </div>
  )
}

// The company's logo (the same one of Empresa > Marca visual): the register shows it at the top.
function LogoField() {
  const { session } = useAuth()
  const { activeCompany } = useActiveCompany()
  const token = session?.access_token
  const canEdit = useCan('company.branding.update')
  const qc = useQueryClient()
  const input = useRef(null)
  const [removing, setRemoving] = useState(false)
  const save = useMutation({
    mutationFn: async (file) => {
      let logoFileId = null
      if (file) {
        const form = new FormData()
        form.append('file', file)
        form.append('moduleKey', 'runly.company')
        form.append('entityType', 'BrandingConfig')
        logoFileId = (await runly.files.upload(form, token)).data.id
      }
      const { primaryColor } = (await runly.company.getBranding(token)).data
      return runly.company.updateBranding({ primaryColor, logoFileId }, token)
    },
    onSuccess: async (_, file) => {
      await Promise.all(['company-branding', 'instance-status', 'memberships-me'].map((key) => qc.invalidateQueries({ queryKey: [key] })))
      toast.success(file ? 'Logo guardado' : 'Logo quitado')
    },
    onError: (err) => toast.error(err?.message ?? 'No se pudo guardar el logo'),
  })
  const pick = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) toast.error('Elige una imagen PNG, JPG o WebP.')
    else if (file.size > MAX_LOGO) toast.error('La imagen pesa más de 5 MB. Elige una más ligera.')
    else save.mutate(file)
  }
  const logoUrl = activeCompany?.logoUrl
  return (
    <div className="flex flex-wrap items-center gap-4">
      <PosBrandMark logoUrl={logoUrl} size="lg" />
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold text-[hsl(var(--foreground))]">Logo de tu empresa</p>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{canEdit ? 'Aparece arriba en la caja y en el resto de Runly. PNG, JPG o WebP de hasta 5 MB.' : 'Pide a un administrador de la empresa que lo cambie.'}</p>
      </div>
      {canEdit && (
        <div className="flex gap-2">
          <Button type="button" variant="outline" loading={save.isPending} onClick={() => input.current?.click()}><ImageUp className="h-4 w-4" aria-hidden="true" />{logoUrl ? 'Cambiar' : 'Subir logo'}</Button>
          {logoUrl && <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => setRemoving(true)}>Quitar</Button>}
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Elegir logo" onChange={pick} />
        </div>
      )}
      <ConfirmDialog open={removing} onOpenChange={setRemoving} tone="destructive" icon={ImageUp} title="Quitar el logo" description="También deja de verse en el resto de Runly." confirmLabel="Quitar" onConfirm={() => { save.mutate(null); setRemoving(false) }} />
    </div>
  )
}

export default function AppearanceTab() {
  const { data: settings, isLoading, isError, error, refetch } = usePosSettings()
  const { activeCompany } = useActiveCompany()
  const canManage = useCan('pos.settings.manage')
  const update = useUpdatePosSettings()
  const [accent, setAccent] = useState(null)
  const current = accent ?? settings?.accentColor ?? ''
  let patch = {}, invalid = null
  try { patch = settingsPatch('general', { mode: null, tipsEnabled: null, taxRate: null, accentColor: accent }) } catch (e) { invalid = e.message }
  if ((patch.accentColor ?? null) === (settings?.accentColor ?? null)) patch = {}

  if (isLoading) return <Skeleton className="h-48" aria-label="Cargando apariencia" />
  if (isError) return <ErrorState title="No se pudo cargar la apariencia" description={error?.message} onRetry={refetch} />
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader><CardTitle>Logo</CardTitle><CardDescription>La imagen que identifica tu caja.</CardDescription></CardHeader>
        <CardContent><LogoField /></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Color</CardTitle><CardDescription>El de los botones y de lo que está seleccionado, también en las cajas por enlace.</CardDescription></CardHeader>
        <CardContent className="flex flex-col gap-5">
          <SwatchField id="pos-accent" label="Elige un color" value={current || DEFAULT_ACCENT} onChange={(v) => setAccent(v === DEFAULT_ACCENT ? '' : v)} swatches={SWATCHES} disabled={update.isPending} className="gap-3" />
          <TextField id="pos-accent-hex" icon={null} label="O escribe el de tu marca" value={current} onChange={(e) => setAccent(e.target.value)} placeholder={DEFAULT_ACCENT} maxLength={7} className="w-40" error={invalid ?? undefined} />
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium text-[hsl(var(--foreground))]">Así se verá</p>
            <Preview accent={invalid ? null : current || null} logoUrl={activeCompany?.logoUrl} company={activeCompany?.name ?? 'Tu empresa'} />
          </div>
          <div className="flex justify-end gap-2">
            {accent !== null && <Button variant="outline" disabled={update.isPending} onClick={() => setAccent(null)}>Descartar</Button>}
            <Button loading={update.isPending} disabled={!canManage || Boolean(invalid) || !Object.keys(patch).length} onClick={() => update.mutate(patch, { onSuccess: () => setAccent(null) })}>Guardar color</Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
