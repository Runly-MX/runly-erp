import { useState } from 'react'
import { MonitorSmartphone, Store } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, EmptyState, Separator, Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription, TextField, SelectField, SwitchField, Label } from '@runly/ui'
import { usePosOutlets, useCreatePosOutlet, useUpdatePosOutlet, usePosTerminals, useCreatePosTerminal, useUpdatePosTerminal, usePosStations } from '../hooks/usePosSettings'
import OutletFlagsFields from '../components/OutletFlagsFields.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import TerminalFolioSeries from '../components/TerminalFolioSeries.jsx'
import AdminRow from './AdminRow.jsx'
import { MODE_LABELS } from './modes.js'

// section: 'outlets' | 'terminals' | 'both' (the admin screen shows them apart).
export default function OutletsTab({ section = 'both' }) {
  const { data: outlets = [], isLoading: loadingOutlets } = usePosOutlets()
  const { data: terminals = [], isLoading: loadingTerminals } = usePosTerminals()
  const createOutlet = useCreatePosOutlet()
  const updateOutlet = useUpdatePosOutlet()
  const createTerminal = useCreatePosTerminal()
  const updateTerminal = useUpdatePosTerminal()

  // Create outlet
  const [outletDialog, setOutletDialog] = useState(false)
  const [outletName, setOutletName] = useState('')
  const [outletCode, setOutletCode] = useState('')

  // Edit outlet
  const [editingOutlet, setEditingOutlet] = useState(null)
  const [editOutletName, setEditOutletName] = useState('')
  const [editOutletCode, setEditOutletCode] = useState('')
  const [editOutletEnabled, setEditOutletEnabled] = useState(true)
  const [editOutletFlags, setEditOutletFlags] = useState({
    allowTableCharge: false,
    defaultStationId: null,
    kitchenKdsEnabled: true,
    kitchenPrintEnabled: false,
  })
  const { data: editOutletStations = [] } = usePosStations(
    editingOutlet ? { outletId: editingOutlet.id } : {},
  )

  // Create terminal
  const [terminalDialog, setTerminalDialog] = useState(false)
  const [terminalName, setTerminalName] = useState('')
  const [terminalCode, setTerminalCode] = useState('')
  const [terminalOutletId, setTerminalOutletId] = useState('')

  // Edit terminal
  const [editingTerminal, setEditingTerminal] = useState(null)
  const [editTerminalName, setEditTerminalName] = useState('')
  const [editTerminalCode, setEditTerminalCode] = useState('')
  const [editTerminalEnabled, setEditTerminalEnabled] = useState(true)

  // Filter
  const [terminalFilter, setTerminalFilter] = useState('__all__')

  function openEditOutlet(o) {
    setEditingOutlet(o)
    setEditOutletName(o.name)
    setEditOutletCode(o.code ?? '')
    setEditOutletEnabled(o.enabled)
    setEditOutletFlags({
      allowTableCharge: Boolean(o.allowTableCharge),
      defaultStationId: o.defaultStationId ?? null,
      kitchenKdsEnabled: Boolean(o.kitchenKdsEnabled),
      kitchenPrintEnabled: Boolean(o.kitchenPrintEnabled),
      timezone: o.timezone ?? null,
    })
  }

  function openEditTerminal(t) {
    setEditingTerminal(t)
    setEditTerminalName(t.name)
    setEditTerminalCode(t.code ?? '')
    setEditTerminalEnabled(t.enabled)
  }

  function handleCreateOutlet() {
    createOutlet.mutate({ name: outletName, code: outletCode || undefined }, {
      onSuccess: () => { setOutletDialog(false); setOutletName(''); setOutletCode('') },
    })
  }

  function handleUpdateOutlet() {
    updateOutlet.mutate(
      {
        id: editingOutlet.id,
        name: editOutletName,
        code: editOutletCode || null,
        enabled: editOutletEnabled,
        ...editOutletFlags,
      },
      { onSuccess: () => setEditingOutlet(null) },
    )
  }

  function handleCreateTerminal() {
    createTerminal.mutate(
      { name: terminalName, code: terminalCode || undefined, outletId: terminalOutletId },
      { onSuccess: () => { setTerminalDialog(false); setTerminalName(''); setTerminalCode(''); setTerminalOutletId('') } },
    )
  }

  function handleUpdateTerminal() {
    updateTerminal.mutate(
      { id: editingTerminal.id, name: editTerminalName, code: editTerminalCode || null, enabled: editTerminalEnabled },
      { onSuccess: () => setEditingTerminal(null) },
    )
  }

  const filteredTerminals = terminalFilter && terminalFilter !== '__all__'
    ? terminals.filter((t) => t.outletId === terminalFilter)
    : terminals

  return (
    <div className="flex flex-col gap-6">
      {/* Outlets card */}
      {section !== 'terminals' && (
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Sucursales</CardTitle>
            <CardDescription>Los lugares donde vendes.</CardDescription>
          </div>
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setOutletDialog(true)}>Nueva sucursal</Button>
        </CardHeader>
        <CardContent>
          {loadingOutlets ? (
            <p className="text-sm text-muted-foreground">Cargando sucursales...</p>
          ) : outlets.length === 0 ? (
            <EmptyState title="Sin sucursales" description="Crea la primera sucursal para continuar." />
          ) : (
            <ul className="-mx-2 flex flex-col">
              {outlets.map((o) => <AdminRow key={o.id} icon={Store} title={o.name} detail={[MODE_LABELS[o.mode], o.code].filter(Boolean).join(' · ')} enabled={o.enabled} label={`Editar sucursal ${o.name}`} onOpen={() => openEditOutlet(o)} />)}
            </ul>
          )}
        </CardContent>
      </Card>
      )}

      {/* Terminals card */}
      {section !== 'outlets' && (
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Cajas</CardTitle>
            <CardDescription>Cada caja cobra en una sucursal y lleva su propio corte.</CardDescription>
          </div>
          <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={() => setTerminalDialog(true)} disabled={outlets.length === 0}>
            Nueva caja
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {outlets.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label>Filtrar por sucursal</Label>
              <SelectField contentClassName={POS_ADMIN_TOUCH}
                value={terminalFilter}
                onChange={setTerminalFilter}
                options={[
                  { value: '__all__', label: 'Todas las sucursales' },
                  ...outlets.map((o) => ({ value: o.id, label: o.name })),
                ]}
              />
            </div>
          )}
          {loadingTerminals ? (
            <p className="text-sm text-muted-foreground">Cargando cajas...</p>
          ) : filteredTerminals.length === 0 ? (
            <EmptyState title="Todavía no hay cajas" description="Crea una por cada lugar donde cobras." />
          ) : (
            <ul className="-mx-2 flex flex-col">
              {filteredTerminals.map((t) => (
                <AdminRow key={t.id} icon={MonitorSmartphone} title={t.name} detail={[outlets.find((o) => o.id === t.outletId)?.name, t.code].filter(Boolean).join(' · ')} enabled={t.enabled}
                  label={`Editar caja ${t.name}`} onOpen={() => openEditTerminal(t)} extra={<TerminalFolioSeries terminal={t} />} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      )}

      {/* Create outlet dialog */}
      <Dialog open={outletDialog} onOpenChange={setOutletDialog}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={Store}>
            <DialogTitle>Nueva sucursal</DialogTitle>
            <DialogDescription>El lugar donde vas a vender.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleCreateOutlet() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la sucursal"
              required
              placeholder="Ej. Sucursal Centro"
              value={outletName}
              onChange={(e) => setOutletName(e.target.value)}
            />
            <TextField
              label="Código"
              placeholder="Ej. SUC-01 (opcional)"
              value={outletCode}
              onChange={(e) => setOutletCode(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOutletDialog(false)}>Cancelar</Button>
              <Button type="submit" disabled={!outletName || createOutlet.isPending}>
                {createOutlet.isPending ? 'Creando...' : 'Crear sucursal'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit outlet dialog */}
      <Dialog open={Boolean(editingOutlet)} onOpenChange={(v) => !v && setEditingOutlet(null)}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={Store}>
            <DialogTitle>Editar sucursal</DialogTitle>
            <DialogDescription>Modifica el nombre, código o estado de la sucursal.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleUpdateOutlet() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la sucursal"
              required
              value={editOutletName}
              onChange={(e) => setEditOutletName(e.target.value)}
            />
            <TextField
              label="Código"
              placeholder="Opcional"
              value={editOutletCode}
              onChange={(e) => setEditOutletCode(e.target.value)}
            />
            <SwitchField touchTarget
              id="edit-outlet-enabled"
              label="Sucursal activa"
              description="Las sucursales inactivas no aparecen al abrir sesiones."
              checked={editOutletEnabled}
              onChange={setEditOutletEnabled}
            />
            <Separator />
            <OutletFlagsFields
              value={editOutletFlags}
              onChange={setEditOutletFlags}
              stations={editOutletStations}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingOutlet(null)}>Cancelar</Button>
              <Button type="submit" disabled={!editOutletName || updateOutlet.isPending}>
                {updateOutlet.isPending ? 'Guardando...' : 'Guardar cambios'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create terminal dialog */}
      <Dialog open={terminalDialog} onOpenChange={setTerminalDialog}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={MonitorSmartphone}>
            <DialogTitle>Nueva caja</DialogTitle>
            <DialogDescription>Dale un nombre que tu equipo reconozca, por ejemplo Mostrador.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleCreateTerminal() }} className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-1.5">
              <Label>Sucursal</Label>
              <SelectField contentClassName={POS_ADMIN_TOUCH}
                value={terminalOutletId}
                onChange={setTerminalOutletId}
                options={outlets.map((o) => ({ value: o.id, label: o.name }))}
                placeholder="Selecciona una sucursal"
              />
            </div>
            <TextField
              label="Nombre de la caja"
              required
              placeholder="Ej. Caja 1"
              value={terminalName}
              onChange={(e) => setTerminalName(e.target.value)}
            />
            <TextField
              label="Código"
              placeholder="Ej. CAJA-01 (opcional)"
              value={terminalCode}
              onChange={(e) => setTerminalCode(e.target.value)}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setTerminalDialog(false)}>Cancelar</Button>
              <Button type="submit" disabled={!terminalName || !terminalOutletId || createTerminal.isPending}>
                {createTerminal.isPending ? 'Creando...' : 'Crear caja'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit terminal dialog */}
      <Dialog open={Boolean(editingTerminal)} onOpenChange={(v) => !v && setEditingTerminal(null)}>
        <DialogContent size="md" className={POS_ADMIN_TOUCH}>
          <DialogHeader icon={MonitorSmartphone}>
            <DialogTitle>Editar caja</DialogTitle>
            <DialogDescription>Modifica el nombre, código o estado de la caja.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); handleUpdateTerminal() }} className="flex flex-col gap-4 py-2">
            <TextField
              label="Nombre de la caja"
              required
              value={editTerminalName}
              onChange={(e) => setEditTerminalName(e.target.value)}
            />
            <TextField
              label="Código"
              placeholder="Opcional"
              value={editTerminalCode}
              onChange={(e) => setEditTerminalCode(e.target.value)}
            />
            <SwitchField touchTarget
              id="edit-terminal-enabled"
              label="Caja activa"
              description="Una caja inactiva no se puede elegir al abrir turno."
              checked={editTerminalEnabled}
              onChange={setEditTerminalEnabled}
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setEditingTerminal(null)}>Cancelar</Button>
              <Button type="submit" disabled={!editTerminalName || updateTerminal.isPending}>
                {updateTerminal.isPending ? 'Guardando...' : 'Guardar cambios'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
