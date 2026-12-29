import { useEffect, useState } from 'react'
import { ChefHat } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, ConfirmDialog, EmptyState, Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, TextField, SelectField, SwitchField, Label } from '@runly/ui'
import { usePosOutlets, usePosStations, useCreatePosStation, useUpdatePosStation, useRemovePosStation } from '../hooks/usePosSettings'
import ProductStationsPanel from '../components/ProductStationsPanel.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import AdminRow from './AdminRow.jsx'

export default function StationsTab() {
  const { data: outlets = [] } = usePosOutlets()
  const [outletId, setOutletId] = useState('')
  useEffect(() => { if (!outletId && outlets.length) setOutletId((outlets.find((o) => ['RESTAURANT', 'HYBRID'].includes(o.mode)) ?? outlets[0]).id) }, [outlets, outletId])
  const query = outletId ? { outletId } : {}
  const { data: stations = [], isLoading } = usePosStations(query)
  const createStation = useCreatePosStation()
  const updateStation = useUpdatePosStation()
  const removeStation = useRemovePosStation()
  const [removing, setRemoving] = useState(null)

  // Create
  const [dialog, setDialog] = useState(false)
  const [name, setName] = useState('')

  // Edit
  const [editingStation, setEditingStation] = useState(null)
  const [editName, setEditName] = useState('')
  const [editEnabled, setEditEnabled] = useState(true)

  function openEdit(s) {
    setEditingStation(s)
    setEditName(s.name)
    setEditEnabled(s.enabled)
  }

  function handleCreate() {
    createStation.mutate(
      // The code is internal (one per outlet): it comes from the name, nobody has to invent it.
      { name, code: name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 40), outletId },
      { onSuccess: () => { setDialog(false); setName('') } },
    )
  }

  function handleUpdate() {
    updateStation.mutate(
      { id: editingStation.id, name: editName, enabled: editEnabled },
      { onSuccess: () => setEditingStation(null) },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Estaciones de preparación</CardTitle>
          <CardDescription>Cocina, barra, postres — cada área que recibe comandas.</CardDescription>
        </div>
        <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setDialog(true)} disabled={!outletId}>
          Nueva estación
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label>Sucursal</Label>
          <SelectField contentClassName={POS_ADMIN_TOUCH}
            value={outletId}
            onChange={setOutletId}
            options={outlets.map((o) => ({ value: o.id, label: o.name }))}
            placeholder="Selecciona una sucursal"
          />
        </div>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando estaciones...</p>
        ) : stations.length === 0 ? (
          <EmptyState title="Sin estaciones" description="Crea estaciones como Cocina, Barra o Postres." />
        ) : (
          <ul className="-mx-2 flex flex-col">
            {stations.map((s) => <AdminRow key={s.id} icon={ChefHat} title={s.name} enabled={s.enabled} label={`Editar estación ${s.name}`} onOpen={() => openEdit(s)} onRemove={() => setRemoving(s)} />)}
          </ul>
        )}
      </CardContent>

      {/* Create station dialog */}
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={ChefHat}>
            <DialogTitle>Nueva estación</DialogTitle>
            <DialogDescription>Define un área de preparación que recibirá comandas.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleCreate() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la estación"
              required
              placeholder="Ej. Cocina caliente"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialog(false)}>Cancelar</Button>
              <Button type="submit" disabled={!name.trim() || createStation.isPending}>
                {createStation.isPending ? 'Creando...' : 'Crear estación'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit station dialog */}
      <Dialog open={Boolean(editingStation)} onOpenChange={(v) => !v && setEditingStation(null)}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={ChefHat}>
            <DialogTitle>Editar estación</DialogTitle>
            <DialogDescription>Cambia su nombre o deja de usarla por un tiempo.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleUpdate() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la estación"
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
            <SwitchField touchTarget
              id="edit-station-enabled"
              label="Estación activa"
              description="Las estaciones inactivas no reciben comandas."
              checked={editEnabled}
              onChange={setEditEnabled}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingStation(null)}>Cancelar</Button>
              <Button type="submit" disabled={!editName.trim() || updateStation.isPending}>
                {updateStation.isPending ? 'Guardando...' : 'Guardar cambios'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      </Card>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(v) => !v && setRemoving(null)}
        title={`Eliminar ${removing?.name ?? ''}`}
        description="Dejará de recibir comandas y no se puede deshacer."
        detail="Los productos que preparaba pasan a la estación principal de la sucursal. Las comandas anteriores se conservan."
        confirmLabel="Eliminar estación"
        loading={removeStation.isPending}
        onConfirm={() => removeStation.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />

      <ProductStationsPanel stations={stations} />
    </div>
  )
}
