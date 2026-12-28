import { useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ConfirmDialog, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, ErrorState, Skeleton, TextField } from '@runly/ui'
import { MoreHorizontal, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'
import ProductPicker from './ProductPicker.jsx'

const ACTIONS = {
  return: ['Devolver a la sucursal', 'Devolver existencias', 'Confirma que la caja ya envió sus ventas y no usó estas unidades. Si sigue sin conexión, podrías vender dos veces lo mismo.'],
  writeoff: ['Dar por perdido', 'Dar por perdido', 'Para un equipo perdido, robado o dañado: las unidades pendientes se cierran como vendidas y debes registrar el ajuste de inventario.'],
}

function useProductNames(quotas, token) {
  const ids = [...new Set(quotas.map((q) => q.productId))]
  const results = useQueries({ queries: ids.map((id) => ({ queryKey: ['catalog-product-name', id], queryFn: () => runly.catalog.getProduct(id, token), staleTime: 300_000 })) })
  return (quota) => {
    const result = results[ids.indexOf(quota.productId)]
    const product = result?.data?.data
    if (!product) return result?.isLoading ? 'Cargando…' : 'Producto sin nombre disponible'
    const variant = product.variants?.find((v) => v.id === quota.variantId)
    const label = Object.values(variant?.option_values ?? variant?.optionValues ?? {}).join(' / ')
    return label ? `${product.name} (${label})` : product.name
  }
}

// Stock set apart for one register: units it may sell without internet, no longer available to other sales.
export default function RegisterQuotas({ terminal }) {
  const { token, companyId, can } = useSession()
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState(null)
  const [quantity, setQuantity] = useState('1')
  const [action, setAction] = useState(null)
  const quotas = useQuery({ queryKey: ['pos-commercial', 'quotas', companyId, terminal.id], queryFn: () => runly.posCommercial.listQuotas({ terminalId: terminal.id }, token) })
  const rows = (quotas.data?.data ?? []).filter((q) => q.status === 'ACTIVE')
  const nameOf = useProductNames(rows, token)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['pos-commercial'] })
  const fail = (e) => toast.error(e?.message ?? 'No se pudo completar la operación')
  const assign = useMutation({
    mutationFn: () => runly.posCommercial.assignQuota({ outletId: terminal.outletId, terminalId: terminal.id, productId: picked.productId, ...(picked.variantId ? { variantId: picked.variantId } : {}), quantity: Number(quantity), requestId: crypto.randomUUID() }, token),
    onSuccess: () => { toast.success('Existencias apartadas'); setAdding(false); setPicked(null); setQuantity('1'); refresh() }, onError: fail,
  })
  const confirm = useMutation({
    mutationFn: () => (action.kind === 'return'
      ? runly.posCommercial.returnQuota(action.item.id, { quantity: action.item.assigned - action.item.consumed, requestId: crypto.randomUUID(), attestUnused: true }, token)
      : runly.posCommercial.closeQuotaWithWriteOff(action.item.id, { requestId: crypto.randomUUID() }, token)),
    onSuccess: () => { toast.success('Listo'); setAction(null); refresh() }, onError: fail,
  })
  const measured = picked && picked.quantityUnit !== 'PIECE'

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Lo que apartes solo lo vende esta caja, aunque no tenga internet.</p>
      {quotas.isLoading ? <Skeleton className="h-14 w-full" /> : quotas.isError ? <ErrorState title="No se pudieron cargar" onRetry={quotas.refetch} /> : rows.length === 0 ? <p className="text-sm">Nada apartado.</p> : (
        <ul className="divide-y divide-[hsl(var(--border))] rounded-md border border-[hsl(var(--border))]">
          {rows.map((q) => {
            const left = q.assigned - q.consumed
            return (
              <li key={q.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium break-words">{nameOf(q)}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">{Number(q.assigned)} apartadas · {Number(q.consumed)} vendidas</p>
                </div>
                <p className="text-sm font-semibold tabular-nums whitespace-nowrap">{left > 0 ? `Quedan ${Number(left)}` : 'Agotado'}</p>
                {can('pos.admin.update') && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="pointer-coarse:h-11 pointer-coarse:w-11" aria-label={`Opciones de ${nameOf(q)}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {Object.entries(ACTIONS).map(([kind, [label]]) => <DropdownMenuItem key={kind} onSelect={() => setAction({ kind, item: q })}>{label}</DropdownMenuItem>)}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {can('pos.admin.update') && (adding ? (
        <form className="space-y-3 rounded-md border border-[hsl(var(--border))] p-3" onSubmit={(e) => { e.preventDefault(); if (picked) assign.mutate() }}>
          <ProductPicker outletId={terminal.outletId} onChange={setPicked} />
          <TextField label={measured ? 'Cantidad (kg, L o m)' : 'Cantidad (piezas)'} type="number" inputMode="decimal" min={measured ? '0.001' : '1'} step={measured ? '0.001' : '1'} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" disabled={!picked || !(Number(quantity) > 0) || assign.isPending} loading={assign.isPending}>Apartar</Button>
            <Button type="button" variant="ghost" onClick={() => { setAdding(false); setPicked(null) }}>Cancelar</Button>
          </div>
        </form>
      ) : <Button type="button" variant="outline" onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" />Apartar existencias</Button>)}
      <ConfirmDialog open={Boolean(action)} onOpenChange={(o) => !o && setAction(null)} title={action ? ACTIONS[action.kind][1] : ''} description={action ? ACTIONS[action.kind][2] : ''} confirmLabel="Confirmar" loading={confirm.isPending} onConfirm={() => confirm.mutate()} />
    </div>
  )
}
