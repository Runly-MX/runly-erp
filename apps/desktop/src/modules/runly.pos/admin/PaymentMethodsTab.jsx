import { useState } from 'react'
import { CreditCard, Pencil } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, EmptyState, Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, TextField, SelectField, SwitchField, Label } from '@runly/ui'
import { usePosPaymentMethods, useCreatePosPaymentMethod, useUpdatePosPaymentMethod } from '../hooks/usePosSettings'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import EnabledPill from './EnabledPill.jsx'

const KIND_OPTIONS = [
  { value: 'CASH', label: 'Efectivo' },
  { value: 'CARD', label: 'Tarjeta' },
  { value: 'TRANSFER', label: 'Transferencia' },
]
const KIND_LABELS = { CASH: 'Efectivo', CARD: 'Tarjeta', TRANSFER: 'Transferencia' }

export default function PaymentMethodsTab() {
  const { data: methods = [], isLoading } = usePosPaymentMethods()
  const create = useCreatePosPaymentMethod()
  const update = useUpdatePosPaymentMethod()

  const [dialog, setDialog] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [kind, setKind] = useState('CASH')

  const [editingMethod, setEditingMethod] = useState(null)
  const [editName, setEditName] = useState('')
  const [editCode, setEditCode] = useState('')
  const [editKind, setEditKind] = useState('CASH')
  const [editEnabled, setEditEnabled] = useState(true)

  function openEdit(m) {
    setEditingMethod(m)
    setEditName(m.name)
    setEditCode(m.code ?? '')
    setEditKind(m.kind)
    setEditEnabled(m.enabled)
  }

  function handleCreate() {
    create.mutate(
      { name, code, kind },
      { onSuccess: () => { setDialog(false); setName(''); setCode(''); setKind('CASH') } },
    )
  }

  function handleUpdate() {
    update.mutate(
      { id: editingMethod.id, name: editName, code: editCode, kind: editKind, enabled: editEnabled },
      { onSuccess: () => setEditingMethod(null) },
    )
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Métodos de pago</CardTitle>
          <CardDescription>Efectivo, tarjeta, transferencia y otros métodos aceptados en el POS.</CardDescription>
        </div>
        <Button size="sm" onClick={() => setDialog(true)}>+ Nuevo método</Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando métodos de pago...</p>
        ) : methods.length === 0 ? (
          <EmptyState
            title="Sin métodos de pago"
            description="Crea al menos un método de pago para poder cobrar."
            action={{ label: 'Crear método', onClick: () => setDialog(true) }}
          />
        ) : (
          <ul className="divide-y divide-border">
            {methods.map((m) => (
              <li key={m.id} className="flex items-center justify-between py-3.5">
                <div>
                  <p className="text-sm font-medium">{m.name}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {KIND_LABELS[m.kind] ?? m.kind}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <EnabledPill active={m.enabled} />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                    onClick={() => openEdit(m)}
                    aria-label={`Editar método ${m.name}`}
                  >
                    <Pencil size={14} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {/* Create dialog */}
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={CreditCard}>
            <DialogTitle>Nuevo método de pago</DialogTitle>
            <DialogDescription>Define cómo los clientes pueden pagar en esta sucursal.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleCreate() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre"
              required
              placeholder="Ej. Efectivo"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <TextField
              label="Código"
              required
              placeholder="Ej. CASH"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <div className="flex flex-col gap-1.5">
              <Label>Tipo</Label>
              <SelectField contentClassName={POS_ADMIN_TOUCH} value={kind} onChange={setKind} options={KIND_OPTIONS} />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialog(false)}>Cancelar</Button>
              <Button type="submit" disabled={!name || !code || create.isPending}>
                {create.isPending ? 'Creando...' : 'Crear método'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit dialog */}
      <Dialog open={Boolean(editingMethod)} onOpenChange={(v) => !v && setEditingMethod(null)}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={CreditCard}>
            <DialogTitle>Editar método de pago</DialogTitle>
            <DialogDescription>Modifica el nombre, tipo o estado del método.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleUpdate() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
            <TextField
              label="Código"
              required
              value={editCode}
              onChange={(e) => setEditCode(e.target.value)}
            />
            <div className="flex flex-col gap-1.5">
              <Label>Tipo</Label>
              <SelectField contentClassName={POS_ADMIN_TOUCH} value={editKind} onChange={setEditKind} options={KIND_OPTIONS} />
            </div>
            <SwitchField touchTarget
              id="edit-pm-enabled"
              label="Método activo"
              description="Los métodos inactivos no aparecen al cobrar."
              checked={editEnabled}
              onChange={setEditEnabled}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingMethod(null)}>Cancelar</Button>
              <Button type="submit" disabled={!editName || !editCode || update.isPending}>
                {update.isPending ? 'Guardando...' : 'Guardar cambios'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
