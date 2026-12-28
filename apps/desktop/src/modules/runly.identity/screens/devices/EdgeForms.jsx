import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SelectField, TextField } from '@runly/ui'
import { Hash, Package, Server } from 'lucide-react'
import { toast } from 'sonner'
import { runly } from '../../../../lib/runly'
import { useSession } from './useDevices.js'
import ProductPicker from './ProductPicker.jsx'

const FORMS = {
  register: { icon: Server, title: 'Agregar servidor local', text: 'Al registrarlo obtienes un código para vincular el equipo de la sucursal.', submit: 'Registrar' },
  stock: { icon: Package, title: 'Apartar existencias para el servidor', text: 'Salen de las existencias libres de la sucursal y solo las venden las cajas de ese servidor.', submit: 'Apartar' },
  folios: { icon: Hash, title: 'Dar folios al servidor', text: 'El servidor numera las ventas de una caja mientras no hay internet.', submit: 'Dar folios' },
}

/** `form` = { kind: 'register' | 'stock' | 'folios', edge? }. */
export default function EdgeFormDialog({ form, onClose, onRegistered, outlets, terminals }) {
  const { token } = useSession()
  const queryClient = useQueryClient()
  const [values, setValues] = useState({ outletId: '', name: '', quantity: '1', terminalId: '', code: '' })
  const [picked, setPicked] = useState(null)
  const set = (k) => (v) => setValues((s) => ({ ...s, [k]: v }))
  const { kind, edge } = form
  const meta = FORMS[kind]
  const measured = picked && picked.quantityUnit !== 'PIECE'
  const save = useMutation({
    mutationFn: () => {
      if (kind === 'register') return runly.edgeCentral.register({ outletId: values.outletId, name: values.name }, token)
      if (kind === 'stock') return runly.edgeCentral.assignStock(edge.id, { productId: picked.productId, ...(picked.variantId ? { variantId: picked.variantId } : {}), quantity: Number(values.quantity), requestId: crypto.randomUUID() }, token)
      return runly.edgeCentral.delegateFolios(edge.id, { terminalId: values.terminalId, code: values.code, requestId: crypto.randomUUID() }, token)
    },
    onSuccess: (r) => {
      if (kind === 'register') onRegistered(r.data ?? r)
      else toast.success(kind === 'stock' ? 'Existencias apartadas' : 'Folios entregados')
      queryClient.invalidateQueries({ queryKey: ['edge-central'] }); onClose()
    },
    onError: (e) => toast.error(e?.message ?? 'No se pudo completar la operación'),
  })
  const ready = kind === 'register' ? values.outletId && values.name.trim().length >= 2 : kind === 'stock' ? picked && Number(values.quantity) > 0 : values.terminalId

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="lg">
        <DialogHeader icon={meta.icon}>
          <DialogTitle>{meta.title}</DialogTitle>
          <DialogDescription>{edge ? `${edge.name}. ${meta.text}` : meta.text}</DialogDescription>
        </DialogHeader>
        <form id="edge-form" className="space-y-3 py-2" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate() }}>
          {kind === 'register' && <>
            <SelectField label="Sucursal" value={values.outletId} onChange={set('outletId')} options={outlets.map((o) => ({ value: o.id, label: o.name }))} />
            <TextField label="Nombre del servidor" value={values.name} onChange={(e) => set('name')(e.target.value)} placeholder="Ej. Servidor sucursal Centro" />
          </>}
          {kind === 'stock' && <>
            <ProductPicker outletId={edge.outletId} onChange={setPicked} />
            <TextField label={measured ? 'Cantidad (kg, L o m)' : 'Cantidad'} type="number" inputMode="decimal" min="0.001" step="0.001" value={values.quantity} onChange={(e) => set('quantity')(e.target.value)} />
          </>}
          {kind === 'folios' && <>
            <SelectField label="Caja" value={values.terminalId} onChange={set('terminalId')} options={terminals.filter((t) => t.outletId === edge.outletId).map((t) => ({ value: t.id, label: t.name }))} />
            <TextField label="Código de serie (solo si es nueva)" value={values.code} onChange={(e) => set('code')(e.target.value.toUpperCase())} placeholder="Ej. CTR-E01" />
          </>}
        </form>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button type="submit" form="edge-form" disabled={!ready || save.isPending} loading={save.isPending}>{meta.submit}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
