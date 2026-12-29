import { useState } from 'react'
import { MonitorSmartphone, Store } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, EmptyState, ErrorState, Skeleton, Separator, TextField, SelectField, SwitchField, Label } from '@runly/ui'
import { useCreatePosOutlet, useUpdatePosOutlet, useCreatePosTerminal, useUpdatePosTerminal, usePosStations } from '../hooks/usePosSettings'
import { usePosPlaces } from '../hooks/usePosPlaces.js'
import { useCan } from '../../../auth/useCan.js'
import OutletFlagsFields from '../components/OutletFlagsFields.jsx'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import TerminalFolioSeries from '../components/TerminalFolioSeries.jsx'
import AdminRow from './AdminRow.jsx'
import { DeletedPlaces, RemovePlaceDialog } from './RemovePlace.jsx'
import { MODE_LABELS } from './modes.js'

const CODE_HINT = 'Opcional. Una clave corta para reconocerla, por ejemplo en tus folios.'

function ListCard({ title, description, action, query, empty, children }) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </div>
        {action}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {query.isPending ? <Skeleton className="h-32" aria-label="Cargando" />
          : query.isError ? <ErrorState title="No se pudo cargar" description={query.error?.message} onRetry={query.refetch} />
            : empty ?? children}
      </CardContent>
    </Card>
  )
}

// form: the branch being edited, or {} for a new one.
function OutletDialog({ outlet, canManage, onClose }) {
  const editing = Boolean(outlet.id)
  const [name, setName] = useState(outlet.name ?? '')
  const [code, setCode] = useState(outlet.code ?? '')
  const [enabled, setEnabled] = useState(outlet.enabled ?? true)
  const [flags, setFlags] = useState({
    allowTableCharge: Boolean(outlet.allowTableCharge),
    defaultStationId: outlet.defaultStationId ?? null,
    kitchenKdsEnabled: Boolean(outlet.kitchenKdsEnabled),
    kitchenPrintEnabled: Boolean(outlet.kitchenPrintEnabled),
    timezone: outlet.timezone ?? null,
  })
  const { data: stations = [] } = usePosStations(editing ? { outletId: outlet.id } : {})
  const create = useCreatePosOutlet()
  const update = useUpdatePosOutlet()
  const save = (e) => {
    e.preventDefault()
    if (editing) update.mutate({ id: outlet.id, name, code: code || null, enabled, ...flags }, { onSuccess: onClose })
    else create.mutate({ name, code: code || undefined }, { onSuccess: onClose })
  }
  return (
    <FormDialog open onOpenChange={(v) => !v && onClose()} icon={Store} title={editing ? 'Editar sucursal' : 'Nueva sucursal'} description={editing ? MODE_LABELS[outlet.mode] : 'El lugar donde vas a vender.'} size="md" onSubmit={save}
          footer={<>
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={!canManage || !name.trim()} loading={create.isPending || update.isPending}>{editing ? 'Guardar cambios' : 'Crear sucursal'}</Button>
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
          <TextField label="Nombre de la sucursal" required placeholder="Ej. Sucursal Centro" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="Código" placeholder="Ej. CENTRO" hint={CODE_HINT} value={code} onChange={(e) => setCode(e.target.value)} />
          {editing && (<>
            <SwitchField touchTarget id="edit-outlet-enabled" label="Sucursal activa" description="Apagada no se puede vender en ella." checked={enabled} onChange={setEnabled} />
            <Separator />
            <OutletFlagsFields value={flags} onChange={setFlags} stations={stations} restaurant={outlet.mode !== 'RETAIL'} />
          </>)}
          </div>
    </FormDialog>
  )
}

function TerminalDialog({ terminal, outlets, canManage, onClose }) {
  const editing = Boolean(terminal.id)
  const [name, setName] = useState(terminal.name ?? '')
  const [code, setCode] = useState(terminal.code ?? '')
  const [enabled, setEnabled] = useState(terminal.enabled ?? true)
  const [outletId, setOutletId] = useState(terminal.outletId ?? (outlets.length === 1 ? outlets[0].id : ''))
  const create = useCreatePosTerminal()
  const update = useUpdatePosTerminal()
  const save = (e) => {
    e.preventDefault()
    if (editing) update.mutate({ id: terminal.id, name, code: code || null, enabled }, { onSuccess: onClose })
    else create.mutate({ name, code: code || undefined, outletId }, { onSuccess: onClose })
  }
  return (
    <FormDialog open onOpenChange={(v) => !v && onClose()} icon={MonitorSmartphone} title={editing ? 'Editar caja' : 'Nueva caja'} description={editing ? outlets.find((o) => o.id === outletId)?.name : 'Dale un nombre que tu equipo reconozca, por ejemplo Mostrador.'} size="md" onSubmit={save}
          footer={<>
            <Button type="button" variant="outline" onClick={onClose}>Cancelar</Button>
            <Button type="submit" disabled={!canManage || !name.trim() || !outletId} loading={create.isPending || update.isPending}>{editing ? 'Guardar cambios' : 'Crear caja'}</Button>
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
          {!editing && outlets.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <Label>Sucursal</Label>
              <SelectField contentClassName={POS_ADMIN_TOUCH} value={outletId} onChange={setOutletId} options={outlets.map((o) => ({ value: o.id, label: o.name }))} placeholder="Selecciona una sucursal" />
            </div>
          )}
          <TextField label="Nombre de la caja" required placeholder="Ej. Caja 1" value={name} onChange={(e) => setName(e.target.value)} />
          <TextField label="Código" placeholder="Ej. CAJA-1" hint={CODE_HINT} value={code} onChange={(e) => setCode(e.target.value)} />
          {editing && <SwitchField touchTarget id="edit-terminal-enabled" label="Caja activa" description="Apagada no se puede elegir al abrir turno." checked={enabled} onChange={setEnabled} />}
          </div>
    </FormDialog>
  )
}

// section: 'outlets' | 'terminals'
export default function OutletsTab({ section }) {
  const query = usePosPlaces()
  const canManage = useCan('pos.settings.manage')
  const { outlets, terminals, deleted } = query.places
  const [form, setForm] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [filter, setFilter] = useState('__all__')
  const shown = filter === '__all__' ? terminals : terminals.filter((t) => t.outletId === filter)
  const cajas = (id) => { const n = terminals.filter((t) => t.outletId === id).length; return n === 0 ? 'Sin cajas' : n === 1 ? '1 caja' : `${n} cajas` }
  const add = (label, disabled) => canManage && <Button size="sm" className="shrink-0 whitespace-nowrap" disabled={disabled} onClick={() => setForm({})}>{label}</Button>

  return (
    <div className="flex flex-col gap-6">
      {section === 'outlets' ? (
        <ListCard title="Sucursales" description="Los lugares donde vendes." query={query} action={add('Nueva sucursal')}
          empty={outlets.length ? null : <EmptyState icon={Store} title="Sin sucursales" description="Crea la primera para empezar a vender." />}>
          <ul className="-mx-2 flex flex-col">
            {outlets.map((o) => (
              <AdminRow key={o.id} icon={Store} title={o.name} detail={[MODE_LABELS[o.mode], cajas(o.id), o.code].filter(Boolean).join(' · ')} enabled={o.enabled}
                label={`Editar sucursal ${o.name}`} onOpen={() => setForm(o)} onRemove={canManage ? () => setRemoving(o) : undefined} />
            ))}
          </ul>
        </ListCard>
      ) : (
        <ListCard title="Cajas" description="Cada caja cobra en una sucursal y lleva su propio corte." query={query} action={add('Nueva caja', !outlets.length)}
          empty={terminals.length ? null : <EmptyState icon={MonitorSmartphone} title="Todavía no hay cajas" description={outlets.length ? 'Crea una por cada lugar donde cobras.' : 'Primero crea una sucursal.'} />}>
          {outlets.length > 1 && (
            <SelectField contentClassName={POS_ADMIN_TOUCH} label="Sucursal" value={filter} onChange={setFilter}
              options={[{ value: '__all__', label: 'Todas las sucursales' }, ...outlets.map((o) => ({ value: o.id, label: o.name }))]} />
          )}
          {shown.length === 0 ? <EmptyState icon={MonitorSmartphone} title="Sin cajas en esta sucursal" /> : (
            <ul className="-mx-2 flex flex-col">
              {shown.map((t) => (
                <AdminRow key={t.id} icon={MonitorSmartphone} title={t.name} detail={[outlets.find((o) => o.id === t.outletId)?.name, t.code].filter(Boolean).join(' · ')} enabled={t.enabled}
                  label={`Editar caja ${t.name}`} onOpen={() => setForm(t)} extra={<TerminalFolioSeries terminal={t} />} onRemove={canManage ? () => setRemoving(t) : undefined} />
              ))}
            </ul>
          )}
        </ListCard>
      )}
      <DeletedPlaces kind={section} rows={deleted.filter((d) => d.kind === section)} onErase={setRemoving} />
      {removing && <RemovePlaceDialog kind={section} target={removing} onClose={() => setRemoving(null)} />}
      {form && (section === 'outlets'
        ? <OutletDialog outlet={form} canManage={canManage} onClose={() => setForm(null)} />
        : <TerminalDialog terminal={form} outlets={outlets} canManage={canManage} onClose={() => setForm(null)} />)}
    </div>
  )
}
