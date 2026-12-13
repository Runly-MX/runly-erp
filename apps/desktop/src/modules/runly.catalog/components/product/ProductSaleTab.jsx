// apps/desktop/src/modules/runly.catalog/components/product/ProductSaleTab.jsx
import { useState } from 'react'
import { CurrencyField, SectionCard, SelectField, TextField } from '@runly/ui'
import { Barcode, Ruler, Tag } from 'lucide-react'
import { CURRENCY_OPTIONS, usePosDefaults } from '../../lib/catalogData.js'
import CommercialTaxPanel from './CommercialTaxPanel.jsx'
import PosAvailabilityPanel from './PosAvailabilityPanel.jsx'
import SaveBar from './SaveBar.jsx'

const UNIT_OPTIONS = [
  { value: 'PIECE', label: 'Pieza' }, { value: 'KG', label: 'Kilogramo (kg)' }, { value: 'L', label: 'Litro (L)' }, { value: 'M', label: 'Metro (m)' },
]
const UNIT_SHORT = { PIECE: 'pz', KG: 'kg', L: 'L', M: 'm' }
const UNIT_NAME = { PIECE: 'pieza', KG: 'kilogramo', L: 'litro', M: 'metro' }
const norm = (v, fallback = '1') => { const n = Number(v); return Number.isFinite(n) && n > 0 ? String(+n.toFixed(3)) : fallback }
const QTY = /^\d{1,9}(\.\d{1,3})?$/
const places = (v) => (String(v).split('.')[1] ?? '').length

// Examples of legal quantities from the configured minimum and increment (thousandths, integer arithmetic).
export function quantityExamples(unit, min, step) {
  const toMilli = (v) => Math.round(Number(v) * 1000)
  const m = toMilli(min), s = toMilli(step)
  if (!(m > 0 && s > 0)) return []
  const fmt = (milli) => `${(milli / 1000).toFixed(unit === 'PIECE' ? 0 : 3)} ${UNIT_SHORT[unit]}`
  return [m, m + s, m + 5 * s].map(fmt)
}

function snapshot(product) {
  return {
    quantity_unit: product.quantity_unit ?? 'PIECE',
    quantity_min: norm(product.quantity_min),
    quantity_step: norm(product.quantity_step),
    price: Number(product.price ?? 0),
    compare_price: product.compare_price != null ? Number(product.compare_price) : null,
    currency: product.currency ?? 'MXN',
    sku: product.sku ?? null,
    barcode: product.barcode ?? null,
  }
}

export default function ProductSaleTab({ product, token, access, saver, productId }) {
  const isVariable = product.product_type === 'VARIABLE'
  const defaults = usePosDefaults(token)
  const [base, setBase] = useState(() => snapshot(product))
  const [form, setForm] = useState(() => snapshot(product))
  const [errors, setErrors] = useState({})
  const readOnly = !access.canUpdate
  const unitLocked = Boolean(product.unit_locked)
  const measured = form.quantity_unit !== 'PIECE'
  const examples = quantityExamples(form.quantity_unit, form.quantity_min, form.quantity_step)

  const next = {
    price: Number(form.price) || 0,
    compare_price: form.compare_price ? Number(form.compare_price) : null,
    currency: form.currency,
    sku: form.sku?.trim() || null,
    barcode: form.barcode?.trim() || null,
    quantity_unit: form.quantity_unit,
    quantity_min: form.quantity_min,
    quantity_step: form.quantity_step,
  }
  const changed = Object.keys(next).filter((k) => (next[k] ?? null) !== (base[k] ?? null))

  function submit(e) {
    e.preventDefault()
    const nextErrors = {}
    if (next.compare_price != null && next.compare_price <= next.price) nextErrors.compare_price = 'El precio anterior debe ser mayor que el precio actual para mostrarse tachado.'
    if ((next.sku ?? '').length > 100) nextErrors.sku = 'Máximo 100 caracteres.'
    if ((next.barcode ?? '').length > 100) nextErrors.barcode = 'Máximo 100 caracteres.'
    for (const key of ['quantity_min', 'quantity_step']) {
      if (!QTY.test(String(next[key])) || Number(next[key]) <= 0) nextErrors[key] = 'Usa un número mayor que cero con hasta 3 decimales.'
      else if (next.quantity_unit === 'PIECE' && places(next[key]) > 0) nextErrors[key] = 'Una pieza se cuenta en números enteros.'
    }
    if (!nextErrors.quantity_min && !nextErrors.quantity_step && Number(next.quantity_min) < Number(next.quantity_step)) nextErrors.quantity_min = 'El mínimo no puede ser menor que el incremento.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    const data = Object.fromEntries(changed.map((k) => [k, next[k]]))
    saver.save(data, base, { onSaved: () => setBase((b) => ({ ...b, ...data })) })
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="space-y-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title={isVariable ? 'Precio base' : measured ? `Precio por ${UNIT_NAME[form.quantity_unit]}` : 'Precio'} icon={Tag} description={isVariable ? 'Las variantes que no tienen precio propio usan este precio.' : 'Lo que paga el cliente. El impuesto se configura abajo.'}>
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
                <CurrencyField label="Precio" required value={form.price} onChange={(v) => setForm((f) => ({ ...f, price: v }))} currency={form.currency} min={0} disabled={readOnly} />
                <SelectField label="Moneda" options={CURRENCY_OPTIONS} value={form.currency} onValueChange={(v) => setForm((f) => ({ ...f, currency: v }))} disabled={readOnly} />
              </div>
              {defaults.currency && form.currency !== defaults.currency && (
                <p className="text-sm font-medium text-amber-900 dark:text-amber-300">
                  El punto de venta cobra en {defaults.currency}. Con {form.currency} este producto no se podrá vender en POS.
                </p>
              )}
              <CurrencyField
                label="Precio anterior (opcional)"
                value={form.compare_price ?? 0}
                onChange={(v) => setForm((f) => ({ ...f, compare_price: v > 0 ? v : null }))}
                currency={form.currency}
                min={0}
                error={errors.compare_price}
                hint="Se muestra tachado en la web para indicar una rebaja."
                disabled={readOnly}
              />
            </div>
          </SectionCard>

          {!isVariable ? (
            <SectionCard title="Códigos" icon={Barcode} description="El escáner del punto de venta busca primero el código de barras y después el SKU.">
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="SKU" value={form.sku ?? ''} onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))} error={errors.sku} placeholder="Código interno" maxLength={100} disabled={readOnly} icon={null} />
                <TextField label="Código de barras" value={form.barcode ?? ''} onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))} error={errors.barcode} placeholder="EAN o UPC" inputMode="numeric" maxLength={100} disabled={readOnly} icon={null} hint="Se guarda tal cual, con ceros iniciales." />
              </div>
            </SectionCard>
          ) : (
            <SectionCard title="Códigos" icon={Barcode}>
              <p className="text-sm text-[hsl(var(--muted-foreground))]">Cada variante tiene su SKU y su código de barras en la pestaña Variantes.</p>
            </SectionCard>
          )}
        </div>
        <SectionCard title="Unidad de venta" icon={Ruler} description="Cómo se mide lo que se vende: por pieza, o por peso, volumen o longitud con cantidades decimales.">
          <div className="grid gap-4 sm:grid-cols-3">
            <SelectField label="Unidad" aria-label="Unidad" options={UNIT_OPTIONS} value={form.quantity_unit}
              onValueChange={(v) => setForm((f) => ({ ...f, quantity_unit: v, ...(v === 'PIECE' ? { quantity_min: '1', quantity_step: '1' } : f.quantity_unit === 'PIECE' ? { quantity_min: '0.050', quantity_step: '0.010' } : {}) }))}
              disabled={readOnly || unitLocked} hint={unitLocked ? 'Ya tiene movimientos o ventas: para cambiar de unidad crea un artículo nuevo.' : undefined} />
            <TextField label="Cantidad mínima" value={form.quantity_min} onChange={(e) => setForm((f) => ({ ...f, quantity_min: e.target.value }))} error={errors.quantity_min} inputMode="decimal" disabled={readOnly} icon={null} />
            <TextField label="Incremento permitido" value={form.quantity_step} onChange={(e) => setForm((f) => ({ ...f, quantity_step: e.target.value }))} error={errors.quantity_step} inputMode="decimal" disabled={readOnly} icon={null} />
          </div>
          <p className="mt-3 text-sm text-[hsl(var(--muted-foreground))]" data-testid="unit-example">
            {examples.length
              ? `Se vende por ${UNIT_NAME[form.quantity_unit]}. Cantidades válidas: ${examples.join(', ')}. ${measured ? 'La caja siempre pide la cantidad; no cobra uno por defecto.' : ''}`
              : 'Define un mínimo y un incremento para ver ejemplos.'}
          </p>
          {measured && <p className="mt-1 text-sm text-amber-900 dark:text-amber-300">Los artículos medidos solo se cobran con conexión a la instancia; la caja sin conexión aún no los admite.</p>}
        </SectionCard>
        {!readOnly && <SaveBar dirty={changed.length > 0} saving={saver.saving} onDiscard={() => { setForm(base); setErrors({}) }} label="Guardar precio y códigos" />}
      </form>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <PosAvailabilityPanel productId={productId} token={token} canUpdate={access.canUpdate} published={product.published} />
        <CommercialTaxPanel productId={productId} token={token} canUpdate={access.canUpdate} />
      </div>
    </div>
  )
}
