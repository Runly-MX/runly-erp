import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, CheckboxField, ChipTabs, DataTable, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, ErrorState, FormSection, PasswordField, SelectField, StatusPill, TextField } from '@runly/ui'
import { CalendarClock, CreditCard, TicketPercent, Truck } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { SiteSectionHeader } from '../components/SiteSectionHeader.jsx'
import { useSite, useWebsiteCapabilities } from '../hooks/useWebsite.js'
import { describeError } from '../lib/websiteErrors.js'
import { draftType } from '../lib/websiteMode.js'
import { formatMoney } from '../lib/orders.js'

const NONE = 'none'
const pad = (n) => String(n).padStart(2, '0')
// datetime-local wants local wall time (YYYY-MM-DDTHH:mm)
const toDateInput = (v) => { if (!v) return ''; const d = new Date(v); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` }

function SettingsSection({ siteId, token, canEdit, ecommerce, part }) {
  const queryClient = useQueryClient()
  const settings = useQuery({ queryKey: ['website-commerce-settings', siteId], queryFn: () => runly.website.getCommerceSettings(siteId, token), enabled: Boolean(token) })
  const options = useQuery({ queryKey: ['website-commerce-options', siteId], queryFn: () => runly.website.getCommerceOptions(siteId, token), enabled: Boolean(token) })
  const [form, setForm] = useState(null)
  const [secret, setSecret] = useState('')
  useEffect(() => { if (settings.data?.data) setForm({ ...settings.data.data }) }, [settings.data])
  const save = useMutation({
    mutationFn: () => runly.website.updateCommerceSettings(siteId, { stockOutletId: form.stockOutletId ?? null, reservationMinutes: Number(form.reservationMinutes), pickupEnabled: form.pickupEnabled, supportEnabled: form.supportEnabled, bookingPageIds: form.bookingPageIds, liveEnabled: form.stripe.liveEnabled, ...(secret ? { webhookSecret: secret } : {}) }, token),
    onSuccess: () => { toast.success('Configuración guardada'); setSecret(''); queryClient.invalidateQueries({ queryKey: ['website-commerce-settings', siteId] }) },
    onError: (error) => toast.error(describeError(error).message),
  })
  if (settings.isError) return <ErrorState title="No se pudo cargar la configuración" description={describeError(settings.error).message} onRetry={() => settings.refetch()} />
  if (!form) return null
  const outlets = [{ value: NONE, label: 'Inventario general (sin sucursal)' }, ...(options.data?.data?.outlets ?? []).map((o) => ({ value: o.id, label: o.name }))]
  const pages = options.data?.data?.bookingPages ?? []
  const webhookUrl = `${window.location.origin.replace(/\/$/, '')}${form.stripe.webhookPath}`
  return <form onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="space-y-6">
    {ecommerce && part === 'store' && <FormSection title="Inventario" description="La tienda vende del mismo inventario que el punto de venta. Mientras el cliente paga, las piezas quedan apartadas.">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Vender desde" value={form.stockOutletId ?? NONE} onChange={(v) => setForm({ ...form, stockOutletId: v === NONE || !v ? null : v })} options={outlets} disabled={!canEdit} />
        <TextField label="Minutos de apartado" type="number" min={30} max={1440} value={String(form.reservationMinutes)} onChange={(e) => setForm({ ...form, reservationMinutes: e.target.value })} hint="De 30 a 1440. Al vencer sin pago, las piezas vuelven al inventario." disabled={!canEdit} />
      </div>
      <CheckboxField label="Permitir recoger en tienda" checked={form.pickupEnabled} onChange={(e) => setForm({ ...form, pickupEnabled: e.target.checked })} disabled={!canEdit} />
    </FormSection>}
    {ecommerce && part === 'store' && <FormSection title="Confirmación de pagos (Stripe)" description="Stripe avisa a Runly de cada pago aunque el cliente cierre el navegador. Crea un webhook en Stripe con esta dirección y los eventos checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired y charge.refunded.">
      <TextField label="Dirección del webhook" value={webhookUrl} readOnly onFocus={(e) => e.target.select()} />
      <PasswordField label="Secreto de firma (whsec_…)" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={form.stripe.webhookConfigured ? 'Guardado. Escribe uno nuevo para reemplazarlo.' : 'whsec_…'} autoComplete="off" disabled={!canEdit} />
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={form.stripe.webhookConfigured ? 'success' : 'warning'} size="sm">{form.stripe.webhookConfigured ? 'Webhook configurado' : 'Webhook sin configurar'}</StatusPill>
      </div>
      <CheckboxField label="Permitir cobros reales (claves live)" checked={form.stripe.liveEnabled} onChange={(e) => setForm({ ...form, stripe: { ...form.stripe, liveEnabled: e.target.checked } })} hint="Apagado: solo se aceptan claves de prueba (sk_test_). Enciéndelo cuando la tienda esté lista para vender." disabled={!canEdit} />
    </FormSection>}
    {part === 'services' && <FormSection title="Servicios y citas" description="Páginas de Reservaciones que el sitio muestra en sus bloques de servicios. Los horarios, confirmaciones y políticas siguen en Reservaciones.">
      {pages.length ? <div className="space-y-2">{pages.map((p) => <CheckboxField key={p.id} label={`${p.title}${p.published ? '' : ' (sin publicar)'}`} checked={form.bookingPageIds.includes(p.id)} onChange={(e) => setForm({ ...form, bookingPageIds: e.target.checked ? [...form.bookingPageIds, p.id] : form.bookingPageIds.filter((id) => id !== p.id) })} disabled={!canEdit} />)}</div>
        : <p className="text-sm text-[hsl(var(--muted-foreground))]">Aún no hay páginas en Reservaciones.</p>}
      <CheckboxField label="Permitir solicitudes de soporte desde Mi cuenta" checked={form.supportEnabled} onChange={(e) => setForm({ ...form, supportEnabled: e.target.checked })} disabled={!canEdit} />
    </FormSection>}
    {canEdit && <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar'}</Button>}
  </form>
}

function CouponDialog({ siteId, token, coupon, onClose }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => ({ code: coupon?.code ?? '', kind: coupon?.kind ?? 'percent', value: String(coupon?.value ?? ''), minSubtotal: String(coupon?.minSubtotal ?? ''), maxRedemptions: coupon?.maxRedemptions != null ? String(coupon.maxRedemptions) : '', validFrom: toDateInput(coupon?.validFrom), validTo: toDateInput(coupon?.validTo), active: coupon?.active ?? true }))
  const save = useMutation({
    mutationFn: () => runly.website.saveCoupon(siteId, coupon?.id ?? null, { ...form, value: Number(form.value), minSubtotal: form.minSubtotal === '' ? 0 : Number(form.minSubtotal), maxRedemptions: form.maxRedemptions === '' ? null : Number(form.maxRedemptions), validFrom: form.validFrom ? new Date(form.validFrom).toISOString() : null, validTo: form.validTo ? new Date(form.validTo).toISOString() : null }, token),
    onSuccess: () => { toast.success('Cupón guardado'); queryClient.invalidateQueries({ queryKey: ['website-coupons', siteId] }); onClose() },
    onError: (error) => toast.error(describeError(error).message),
  })
  return <Dialog open onOpenChange={(o) => { if (!o && !save.isPending) onClose() }}>
    <DialogContent size="md">
      <DialogHeader icon={TicketPercent}><DialogTitle>{coupon ? `Cupón ${coupon.code}` : 'Nuevo cupón'}</DialogTitle><DialogDescription>El descuento se calcula en el servidor y se reparte entre los productos del pedido.</DialogDescription></DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Código" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} maxLength={40} hint="Letras, números, guiones." required />
        <SelectField label="Tipo" value={form.kind} onChange={(v) => setForm({ ...form, kind: v ?? 'percent' })} options={[{ value: 'percent', label: 'Porcentaje' }, { value: 'amount', label: 'Importe fijo' }]} />
        <TextField label={form.kind === 'percent' ? 'Porcentaje' : 'Importe'} type="number" min="0.01" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} required />
        <TextField label="Compra mínima (opcional)" type="number" min="0" step="0.01" value={form.minSubtotal} onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })} />
        <TextField label="Límite de usos (opcional)" type="number" min="1" step="1" value={form.maxRedemptions} onChange={(e) => setForm({ ...form, maxRedemptions: e.target.value })} hint={coupon ? `Usado ${coupon.redeemedCount} veces.` : undefined} />
        <div />
        <TextField label="Vigente desde (opcional)" type="datetime-local" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} />
        <TextField label="Vigente hasta (opcional)" type="datetime-local" value={form.validTo} onChange={(e) => setForm({ ...form, validTo: e.target.value })} />
      </div>
      <CheckboxField label="Activo" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
      <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancelar</Button><Button type="submit" onClick={() => save.mutate()} disabled={save.isPending || !form.code || !form.value}>Guardar</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}

function ShippingDialog({ siteId, token, method, outlets, onClose }) {
  const queryClient = useQueryClient()
  const [form, setForm] = useState(() => ({ name: method?.name ?? '', description: method?.description ?? '', kind: method?.kind ?? 'delivery', price: String(method?.price ?? ''), freeOver: method?.freeOver != null ? String(method.freeOver) : '', outletId: method?.outletId ?? '', position: method?.position ?? 0, active: method?.active ?? true }))
  const save = useMutation({
    mutationFn: () => runly.website.saveShippingMethod(siteId, method?.id ?? null, { ...form, price: form.kind === 'pickup' ? 0 : Number(form.price || 0), freeOver: form.freeOver === '' ? null : Number(form.freeOver), outletId: form.kind === 'pickup' ? form.outletId || null : null }, token),
    onSuccess: () => { toast.success('Método guardado'); queryClient.invalidateQueries({ queryKey: ['website-shipping', siteId] }); onClose() },
    onError: (error) => toast.error(describeError(error).message),
  })
  return <Dialog open onOpenChange={(o) => { if (!o && !save.isPending) onClose() }}>
    <DialogContent size="md">
      <DialogHeader icon={Truck}><DialogTitle>{method ? method.name : 'Nuevo método de entrega'}</DialogTitle><DialogDescription>El cliente lo elige en el carrito; el costo se suma en el servidor.</DialogDescription></DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} required />
        <SelectField label="Tipo" value={form.kind} onChange={(v) => setForm({ ...form, kind: v ?? 'delivery' })} options={[{ value: 'delivery', label: 'Envío a domicilio' }, { value: 'pickup', label: 'Recoger en tienda' }]} />
        {form.kind === 'delivery' ? <>
          <TextField label="Costo" type="number" min="0" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          <TextField label="Gratis desde (opcional)" type="number" min="0" step="0.01" value={form.freeOver} onChange={(e) => setForm({ ...form, freeOver: e.target.value })} />
        </> : <SelectField label="Sucursal de recogida" value={form.outletId} onChange={(v) => setForm({ ...form, outletId: v ?? '' })} options={outlets.map((o) => ({ value: o.id, label: o.name }))} placeholder="Elige la sucursal" />}
        <TextField label="Descripción (opcional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={300} className="sm:col-span-2" />
      </div>
      <CheckboxField label="Activo" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
      <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancelar</Button><Button type="submit" onClick={() => save.mutate()} disabled={save.isPending || !form.name || (form.kind === 'pickup' && !form.outletId)}>Guardar</Button></DialogFooter>
    </DialogContent>
  </Dialog>
}

// "Tienda y servicios": how the site sells (stock outlet, holds, Stripe confirmation, coupons, delivery) and which booking pages it shows.
export default function WebsiteCommerceScreen({ siteId }) {
  const { session } = useAuth()
  const token = session?.access_token
  const caps = useWebsiteCapabilities(siteId)
  const site = useSite(siteId)
  const canEdit = caps.effectivePermissions?.includes('website.commerce.manage')
  const ecommerce = draftType(site.data) === 'ecommerce'
  const [tab, setTab] = useState(null)
  const [coupon, setCoupon] = useState(undefined)
  const [method, setMethod] = useState(undefined)
  const coupons = useQuery({ queryKey: ['website-coupons', siteId], queryFn: () => runly.website.listCoupons(siteId, token), enabled: Boolean(token && ecommerce) })
  const methods = useQuery({ queryKey: ['website-shipping', siteId], queryFn: () => runly.website.listShippingMethods(siteId, token), enabled: Boolean(token && ecommerce) })
  const options = useQuery({ queryKey: ['website-commerce-options', siteId], queryFn: () => runly.website.getCommerceOptions(siteId, token), enabled: Boolean(token) })
  const couponCols = useMemo(() => [
    { id: 'code', header: 'Código', accessorFn: (c) => c.code, cell: ({ row }) => <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setCoupon(row.original)} disabled={!canEdit}>{row.original.code}</button> },
    { id: 'value', header: 'Descuento', accessorFn: (c) => c.value, cell: ({ row }) => (row.original.kind === 'percent' ? `${row.original.value}%` : formatMoney(row.original.value, 'mxn')) },
    { id: 'uses', header: 'Usos', accessorFn: (c) => c.redeemedCount, cell: ({ row }) => `${row.original.redeemedCount}${row.original.maxRedemptions != null ? ` / ${row.original.maxRedemptions}` : ''}` },
    { id: 'active', header: 'Estado', accessorFn: (c) => c.active, cell: ({ row }) => <StatusPill tone={row.original.active ? 'success' : 'neutral'} size="sm">{row.original.active ? 'Activo' : 'Inactivo'}</StatusPill> },
  ], [canEdit])
  const methodCols = useMemo(() => [
    { id: 'name', header: 'Método', accessorFn: (m) => m.name, cell: ({ row }) => <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setMethod(row.original)} disabled={!canEdit}>{row.original.name}</button> },
    { id: 'kind', header: 'Tipo', accessorFn: (m) => m.kind, cell: ({ row }) => (row.original.kind === 'pickup' ? 'Recoger en tienda' : 'Envío') },
    { id: 'price', header: 'Costo', accessorFn: (m) => m.price, cell: ({ row }) => (row.original.price > 0 ? formatMoney(row.original.price, 'mxn') : 'Gratis') },
    { id: 'active', header: 'Estado', accessorFn: (m) => m.active, cell: ({ row }) => <StatusPill tone={row.original.active ? 'success' : 'neutral'} size="sm">{row.original.active ? 'Activo' : 'Inactivo'}</StatusPill> },
  ], [canEdit])
  const tabs = [
    ...(ecommerce ? [{ value: 'store', label: 'Inventario y pagos', icon: CreditCard }, { value: 'coupons', label: 'Cupones', icon: TicketPercent }, { value: 'shipping', label: 'Entregas', icon: Truck }] : []),
    { value: 'services', label: 'Servicios y citas', icon: CalendarClock },
  ]
  const current = tabs.some((item) => item.value === tab) ? tab : tabs[0].value
  return (
    <div className="space-y-5 p-4 md:p-6">
      <SiteSectionHeader title="Tienda y servicios" description="Cómo vende el sitio (inventario, pagos, cupones, entregas) y qué páginas de reservas muestra." />
      <ChipTabs ariaLabel="Secciones de tienda y servicios" showDescription={false} tabs={tabs} value={current} onChange={setTab} />
      {(current === 'store' || current === 'services') && <SettingsSection siteId={siteId} token={token} canEdit={canEdit} ecommerce={ecommerce} part={current} />}
      {ecommerce && current === 'coupons' && <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Cupones</h2>{canEdit && <Button type="button" variant="outline" onClick={() => setCoupon(null)}>Nuevo cupón</Button>}</div>
        <DataTable mobileCards columns={couponCols} data={coupons.data?.data ?? []} getRowId={(c) => c.id} isLoading={coupons.isPending} showToolbar={false} pageSize={10} stateKey={`website-coupons-${siteId}`} emptyIcon={TicketPercent} emptyTitle="Sin cupones" emptyDescription="Crea un código para ofrecer descuentos en el carrito." />
      </section>}
      {ecommerce && current === 'shipping' && <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Entregas</h2>{canEdit && <Button type="button" variant="outline" onClick={() => setMethod(null)}>Nuevo método</Button>}</div>
        <DataTable mobileCards columns={methodCols} data={methods.data?.data ?? []} getRowId={(m) => m.id} isLoading={methods.isPending} showToolbar={false} pageSize={10} stateKey={`website-shipping-${siteId}`} emptyIcon={Truck} emptyTitle="Sin métodos de entrega" emptyDescription="Sin métodos, el carrito no pide dirección ni cobra envío." />
      </section>}
      {coupon !== undefined && <CouponDialog siteId={siteId} token={token} coupon={coupon} onClose={() => setCoupon(undefined)} />}
      {method !== undefined && <ShippingDialog siteId={siteId} token={token} method={method} outlets={options.data?.data?.outlets ?? []} onClose={() => setMethod(undefined)} />}
    </div>
  )
}
