import { useState } from 'react'
import { ChefHat, Pencil } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, EmptyState, Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, TextField, SelectField, SwitchField, Label } from '@runly/ui'
import { usePosOutlets, usePosStations, useCreatePosStation, useUpdatePosStation } from '../hooks/usePosSettings'
import ProductStationsPanel from '../components/ProductStationsPanel.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import EnabledPill from './EnabledPill.jsx'

export default function StationsTab() {
  const { data: outlets = [] } = usePosOutlets()
  const [outletId, setOutletId] = useState('')
  const query = outletId ? { outletId } : {}
  const { data: stations = [], isLoading } = usePosStations(query)
  const createStation = useCreatePosStation()
  const updateStation = useUpdatePosStation()

  // Create
  const [dialog, setDialog] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')

  // Edit
  const [editingStation, setEditingStation] = useState(null)
  const [editName, setEditName] = useState('')
  const [editCode, setEditCode] = useState('')
  const [editEnabled, setEditEnabled] = useState(true)

  function openEdit(s) {
    setEditingStation(s)
    setEditName(s.name)
    setEditCode(s.code ?? '')
    setEditEnabled(s.enabled)
  }

  function handleCreate() {
    createStation.mutate(
      { name, code, outletId },
      { onSuccess: () => { setDialog(false); setName(''); setCode('') } },
    )
  }

  function handleUpdate() {
    updateStation.mutate(
      { id: editingStation.id, name: editName, code: editCode, enabled: editEnabled },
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
        <Button size="sm" onClick={() => setDialog(true)} disabled={!outletId}>
          + Nueva estación
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label>Filtrar por sucursal</Label>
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
          <ul className="divide-y divide-border">
            {stations.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-3.5">
                <div>
                  <p className="text-sm font-medium">{s.name}</p>
                  {s.code && <p className="text-xs text-muted-foreground mt-0.5">Código: {s.code}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <EnabledPill active={s.enabled} />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                    onClick={() => openEdit(s)}
                    aria-label={`Editar estación ${s.name}`}
                  >
                    <Pencil size={14} />
                  </Button>
                </div>
              </li>
            ))}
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
            <TextField
              label="Código"
              required
              placeholder="Ej. KITCHEN"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDialog(false)}>Cancelar</Button>
              <Button type="submit" disabled={!name || !code || createStation.isPending}>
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
            <DialogDescription>Modifica el nombre, código o estado de la estación.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleUpdate() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la estación"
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
            <SwitchField touchTarget
              id="edit-station-enabled"
              label="Estación activa"
              description="Las estaciones inactivas no reciben comandas."
              checked={editEnabled}
              onChange={setEditEnabled}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingStation(null)}>Cancelar</Button>
              <Button type="submit" disabled={!editName || !editCode || updateStation.isPending}>
                {updateStation.isPending ? 'Guardando...' : 'Guardar cambios'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      </Card>

      <ProductStationsPanel stations={stations} />
    </div>
  )
}
