// apps/desktop/src/modules/runly.catalog/screens/CatalogPricingScreen.jsx
// F05-C price rules: lists/tiers, percent and fixed discounts, 2x1 / 3x2, bundles. One versioned rule set per company,
// evaluated by the same engine at the till (central, Edge and the offline register). A sale keeps the rules it used.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, ConfirmDialog, DateField, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, EmptyState, ErrorState, PageHeader, SelectField, Skeleton, TextField, ComboboxField } from '@runly/ui'
import { Percent, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../lib/runly.js'
import { useCatalogAccess, useCatalogCategories } from '../lib/catalogData.js'
import { useTuckFloatingChat } from '../../../stores/shellLayout.js'

const KINDS = [
  { value: 'PRICE', label: 'Lista de precios / mayoreo' }, { value: 'PERCENT', label: 'Descuento porcentual' }, { value: 'AMOUNT', label: 'Descuento fijo por unidad' },
  { value: 'BUY_PAY', label: 'Lleva X, paga Y (2x1, 3x2)' }, { value: 'BUNDLE', label: 'Paquete o combo' },
]
const kindLabel = (k) => KINDS.find((x) => x.value === k)?.label ?? k
// Local midnight of the chosen day, written as the UTC instant the engine compares.
const iso = (d) => {
  if (!d) return undefined
  const t = new Date(`${d}T00:00:00`), p = (n) => String(n).padStart(2, '0')
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:00Z`
}
const day = (i) => (i ? new Date(i).toLocaleDateString('es-MX') : null)
const EMPTY = { name: '', kind: 'PERCENT', priority: '100', active: true, minQty: '', unitPrice: '', percent: '', amount: '', buy: '2', pay: '1', bundlePrice: '', productId: '', categoryId: '', customerGroup: '', from: '', to: '', components: [{ productId: '', quantity: '1' }, { productId: '', quantity: '1' }] }

function summary(r) {
  const parts = []
  if (r.kind === 'PRICE') parts.push(`Precio ${r.unitPrice}${r.minQty ? ` desde ${r.minQty} u.` : ''}`)
  if (r.kind === 'PERCENT') parts.push(`${r.percent}% de descuento`)
  if (r.kind === 'AMOUNT') parts.push(`${r.amount} menos por unidad`)
  if (r.kind === 'BUY_PAY') parts.push(`Lleva ${r.buy}, paga ${r.pay}`)
  if (r.kind === 'BUNDLE') parts.push(`Paquete de ${r.components?.length ?? 0} productos a ${r.bundlePrice}`)
  if (r.customerGroups?.length) parts.push(`Grupo ${r.customerGroups.join(', ')}`)
  return parts.join(' · ')
}

function toForm(r) {
  return { ...EMPTY, ...r, priority: String(r.priority ?? 100), minQty: r.minQty ?? '', unitPrice: r.unitPrice ?? '', percent: r.percent ?? '', amount: r.amount ?? '', buy: String(r.buy ?? 2), pay: String(r.pay ?? 1), bundlePrice: r.bundlePrice ?? '',
    productId: r.target?.productIds?.[0] ?? '', categoryId: r.target?.categoryIds?.[0] ?? '', customerGroup: r.customerGroups?.[0] ?? '', from: r.validFrom?.slice(0, 10) ?? '', to: r.validTo?.slice(0, 10) ?? '', components: r.components ?? EMPTY.components }
}
function toBody(f) {
  const b = { kind: f.kind, name: f.name.trim(), priority: Number(f.priority) || 0, active: f.active }
  if (f.minQty) b.minQty = f.minQty
  const target = { ...(f.productId ? { productIds: [f.productId] } : {}), ...(f.categoryId ? { categoryIds: [f.categoryId] } : {}) }
  if (Object.keys(target).length) b.target = target
  if (f.customerGroup.trim()) b.customerGroups = [f.customerGroup.trim()]
  if (f.from) b.validFrom = iso(f.from)
  if (f.to) b.validTo = iso(f.to)
  if (f.kind === 'PRICE') b.unitPrice = f.unitPrice
  if (f.kind === 'PERCENT') b.percent = f.percent
  if (f.kind === 'AMOUNT') b.amount = f.amount
  if (f.kind === 'BUY_PAY') { b.buy = Number(f.buy); b.pay = Number(f.pay) }
  if (f.kind === 'BUNDLE') { b.bundlePrice = f.bundlePrice; b.components = f.components.filter((c) => c.productId) }
  return b
}

export default function CatalogPricingScreen() {
  useTuckFloatingChat()
  const { token, canUpdate } = useCatalogAccess()
  const qc = useQueryClient()
  const categories = useCatalogCategories(token)
  const [form, setForm] = useState(null)
  const [editId, setEditId] = useState(null)
  const [del, setDel] = useState(null)
  const [probe, setProbe] = useState({ productId: '', quantity: '1' })
  const rules = useQuery({ queryKey: ['catalog-price-rules', token], queryFn: () => runly.catalogCommerce.priceRules(token), enabled: Boolean(token) })
  const products = useQuery({ queryKey: ['catalog-price-products', token], queryFn: () => runly.catalog.listProducts(token, { limit: 200 }), enabled: Boolean(token), staleTime: 60_000 })
  const productOptions = [{ value: '', label: 'Todos los productos' }, ...((products.data?.data ?? products.data?.items ?? products.data ?? []).map?.((p) => ({ value: p.id, label: p.name })) ?? [])]
  const categoryOptions = [{ value: '', label: 'Todas las categorías' }, ...categories.map((c) => ({ value: c.id, label: c.name }))]
  const refresh = () => qc.invalidateQueries({ queryKey: ['catalog-price-rules'] })
  const save = useMutation({
    mutationFn: () => runly.catalogCommerce.savePriceRule(editId, toBody(form), token),
    onSuccess: () => { toast.success('Regla guardada.'); setForm(null); refresh() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo guardar la regla.'),
  })
  const remove = useMutation({
    mutationFn: (id) => runly.catalogCommerce.deletePriceRule(id, token),
    onSuccess: () => { toast.success('Regla eliminada.'); setDel(null); refresh() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo eliminar.'),
  })
  const test = useMutation({
    mutationFn: () => runly.catalogCommerce.previewPricing({ lines: [{ productId: probe.productId, quantity: probe.quantity }] }, token),
    onError: (e) => toast.error(e?.message ?? 'No se pudo calcular.'),
  })
  const open = (r) => { setEditId(r?.id ?? null); setForm(r ? toForm(r) : { ...EMPTY }) }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }))
  const data = rules.data?.data ?? rules.data
  const list = data?.rules ?? []
  const line = test.data?.data?.lines?.[0] ?? test.data?.lines?.[0]

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader title="Precios y promociones" description={`Reglas de precio versionadas (versión ${data?.ruleSetVersion ?? 1}). Cada venta conserva las reglas con las que se cobró, también sin conexión.`}
        actions={canUpdate ? <Button type="button" onClick={() => open(null)}><Plus size={14} /> Nueva regla</Button> : null} />
      {rules.isLoading ? <Skeleton className="h-40 w-full" /> : rules.error ? <ErrorState title="No se pudieron cargar las reglas" onRetry={rules.refetch} /> : list.length === 0 ? (
        <EmptyState icon={Percent} title="Sin reglas de precio" description="Crea listas de mayoreo, descuentos, 2x1 o paquetes. Se aplican solos al cobrar." />
      ) : (
        <div className="flex flex-col gap-2">
          {list.map((r) => (
            <div key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] px-4 py-3 md:flex md:items-center">
              {/* Phone: name and state on top, the whole rule below, priority and actions on their own row. */}
              <div className="min-w-0 md:flex-1">
                <p className="text-sm font-medium [overflow-wrap:anywhere] md:truncate">{r.name}</p>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">{kindLabel(r.kind)}</p>
              </div>
              <Badge variant={r.active ? 'default' : 'outline'} className="justify-self-end md:order-2">{r.active ? 'Activa' : 'Inactiva'}</Badge>
              <p className="col-span-2 text-sm md:order-1 md:max-w-[45%] md:text-xs md:text-[hsl(var(--muted-foreground))]">{summary(r)}{r.validFrom || r.validTo ? ` · ${day(r.validFrom) ?? 'siempre'} a ${day(r.validTo) ?? 'sin fin'}` : ''}</p>
              <div className="col-span-2 flex items-center justify-between gap-2 md:contents">
                <span className="text-xs text-[hsl(var(--muted-foreground))] md:order-3">Prioridad {r.priority}</span>
                {canUpdate && <span className="flex gap-2 md:order-4">
                  <Button type="button" size="sm" variant="outline" aria-label={`Editar ${r.name}`} onClick={() => open(r)}><Pencil size={13} /></Button>
                  <Button type="button" size="sm" variant="outline" aria-label={`Eliminar ${r.name}`} onClick={() => setDel(r)}><Trash2 size={13} /></Button>
                </span>}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[hsl(var(--border))] p-3">
        <div className="min-w-[220px] flex-1"><ComboboxField label="Probar con producto" options={productOptions.slice(1)} value={probe.productId} onChange={(v) => setProbe((p) => ({ ...p, productId: v }))} placeholder="Buscar producto..." searchPlaceholder="Buscar producto..." emptyText="Sin resultados" /></div>
        <TextField label="Cantidad" inputMode="decimal" value={probe.quantity} onChange={(e) => setProbe((p) => ({ ...p, quantity: e.target.value }))} />
        <Button type="button" variant="outline" disabled={!probe.productId || test.isPending} onClick={() => test.mutate()}>Calcular</Button>
        {line && <p className="text-sm">Precio unitario {line.unitPrice} · descuento {line.discountAmount} · reglas {line.appliedRuleIds.length}</p>}
      </div>

      <Dialog open={Boolean(form)} onOpenChange={(o) => { if (!o) setForm(null) }}>
        <DialogContent size="md">
          <DialogHeader icon={Percent}><DialogTitle>{editId ? 'Editar regla' : 'Nueva regla'}</DialogTitle><DialogDescription>Se aplica en caja, en el Edge y en cajas sin conexión que hayan sincronizado esta versión.</DialogDescription></DialogHeader>
          {form && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Nombre" value={form.name} onChange={set('name')} />
              <SelectField label="Tipo" value={form.kind} onChange={set('kind')} options={KINDS} />
              {form.kind === 'PRICE' && <TextField label="Precio unitario" inputMode="decimal" value={form.unitPrice} onChange={set('unitPrice')} />}
              {form.kind === 'PERCENT' && <TextField label="Descuento (%)" inputMode="decimal" value={form.percent} onChange={set('percent')} />}
              {form.kind === 'AMOUNT' && <TextField label="Descuento por unidad" inputMode="decimal" value={form.amount} onChange={set('amount')} />}
              {form.kind === 'BUY_PAY' && <><TextField label="Lleva" inputMode="numeric" value={form.buy} onChange={set('buy')} /><TextField label="Paga" inputMode="numeric" value={form.pay} onChange={set('pay')} /></>}
              {form.kind === 'BUNDLE' && <TextField label="Precio del paquete" inputMode="decimal" value={form.bundlePrice} onChange={set('bundlePrice')} />}
              {form.kind !== 'BUNDLE' && <>
                <ComboboxField label="Producto" options={productOptions} value={form.productId} onChange={set('productId')} placeholder="Todos los productos" searchPlaceholder="Buscar producto..." emptyText="Sin resultados" />
                <ComboboxField label="Categoría" options={categoryOptions} value={form.categoryId} onChange={set('categoryId')} placeholder="Todas las categorías" searchPlaceholder="Buscar categoría..." emptyText="Sin resultados" />
                <TextField label="Cantidad mínima" inputMode="decimal" value={form.minQty} onChange={set('minQty')} />
                <TextField label="Grupo de cliente (opcional)" value={form.customerGroup} onChange={set('customerGroup')} />
              </>}
              {form.kind === 'BUNDLE' && form.components.map((c, i) => (
                <div key={i} className="sm:col-span-2 grid grid-cols-[1fr_96px] gap-2">
                  <ComboboxField label={`Producto ${i + 1}`} options={productOptions.slice(1)} value={c.productId} onChange={(v) => setForm((f) => ({ ...f, components: f.components.map((x, j) => (j === i ? { ...x, productId: v } : x)) }))} placeholder="Buscar producto..." searchPlaceholder="Buscar producto..." emptyText="Sin resultados" />
                  <TextField label="Cantidad" inputMode="decimal" value={c.quantity} onChange={(e) => setForm((f) => ({ ...f, components: f.components.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)) }))} />
                </div>
              ))}
              {form.kind === 'BUNDLE' && <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, components: [...f.components, { productId: '', quantity: '1' }] }))}>Agregar producto al paquete</Button>}
              <DateField label="Vigente desde" value={form.from} onChange={set('from')} />
              <DateField label="Vigente hasta (excluye ese día)" value={form.to} onChange={set('to')} />
              <TextField label="Prioridad (menor gana empates)" inputMode="numeric" value={form.priority} onChange={set('priority')} />
              <SelectField label="Estado" value={form.active ? 'on' : 'off'} onChange={(e) => setForm((f) => ({ ...f, active: (e?.target ? e.target.value : e) === 'on' }))} options={[{ value: 'on', label: 'Activa' }, { value: 'off', label: 'Inactiva' }]} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
            <Button type="button" disabled={save.isPending || !form?.name.trim()} onClick={() => save.mutate()}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={Boolean(del)} onOpenChange={(o) => { if (!o) setDel(null) }} title="Eliminar regla" description={`Se eliminará «${del?.name}». Las ventas ya hechas conservan sus importes.`} confirmLabel="Eliminar" destructive onConfirm={() => remove.mutate(del.id)} />
    </div>
  )
}
