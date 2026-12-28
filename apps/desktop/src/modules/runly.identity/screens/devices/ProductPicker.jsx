import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ComboboxField } from '@runly/ui'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'

const variantName = (v) => v.variantLabel || Object.values(v.optionValues ?? {}).join(' / ') || v.sku || 'Variante'
const detail = (s) => [s.sku, s.barcode, s.trackStock && s.stock !== null ? `${s.stock} libres` : null].filter(Boolean).join(' · ')

/** Product chosen by name, SKU or barcode among what the outlet sells with stock control. `onChange(null)` until complete. */
export default function ProductPicker({ outletId, onChange }) {
  const { token } = useSession()
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [product, setProduct] = useState(null)
  const [variantId, setVariantId] = useState('')
  useEffect(() => { const t = setTimeout(() => setTerm(search), 250); return () => clearTimeout(t) }, [search])

  const found = useQuery({ queryKey: ['catalog-sellables', 'pick', outletId, term], queryFn: () => runly.commerce.sellables({ outletId, page: 1, pageSize: 30, ...(term ? { search: term } : {}) }, token), enabled: Boolean(outletId && token) })
  const variants = useQuery({ queryKey: ['catalog-sellables', 'variants', outletId, product?.productId], queryFn: () => runly.commerce.variants(product.productId, { outletId }, token), enabled: Boolean(product?.requiresVariant && token) })

  const rows = (found.data?.data ?? found.data?.items ?? []).filter((s) => s.trackStock)
  const options = rows.map((s) => ({ value: s.productId, label: s.name, description: detail(s) }))
  if (product && !options.some((o) => o.value === product.productId)) options.unshift({ value: product.productId, label: product.name })

  const pick = (id) => {
    const next = rows.find((s) => s.productId === id) ?? null
    setProduct(next); setVariantId('')
    onChange(next && !next.requiresVariant ? { productId: next.productId, variantId: null, quantityUnit: next.quantityUnit } : null)
  }
  const pickVariant = (id) => { setVariantId(id); onChange(id ? { productId: product.productId, variantId: id, quantityUnit: product.quantityUnit } : null) }

  return (
    <div className="space-y-3">
      <ComboboxField label="Producto" value={product?.productId ?? ''} onChange={pick} options={options} filter={false} onSearchChange={setSearch}
        loading={found.isFetching && !rows.length} loadError={found.isError ? 'No se pudieron buscar productos.' : null} onRetry={found.refetch}
        placeholder="Buscar por nombre o código de barras" searchPlaceholder="Nombre, clave o código de barras" emptyText="Sin productos con control de existencias" />
      {product?.requiresVariant && (
        <ComboboxField label="Presentación" value={variantId} onChange={pickVariant} placeholder="Elegir presentación"
          options={(variants.data?.data ?? []).map((v) => ({ value: v.variantId ?? v.id, label: variantName(v), description: detail(v) }))} />
      )}
    </div>
  )
}
