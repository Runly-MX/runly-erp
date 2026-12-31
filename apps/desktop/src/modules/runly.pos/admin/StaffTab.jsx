import { useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ChoiceCardGroup, ComboboxField, ConfirmDialog, EmptyState, ErrorState, Label, Skeleton, TextField } from '@runly/ui'
import { ShieldCheck, User, UserPlus, Users } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useCan } from '../../../auth/useCan.js'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { useDebouncedValue } from '../../runly.inventory/hooks/useLabelStudio.js'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import AdminRow from './AdminRow.jsx'

const ROLES = [
  { value: 'CASHIER', label: 'Cajero', description: 'Vende, abre y cierra la caja', icon: User },
  { value: 'SUPERVISOR', label: 'Supervisor', description: 'También autoriza descuentos y devoluciones', icon: ShieldCheck },
]
const ORIGINS = [
  { value: 'existing', label: 'Ya está en Recursos Humanos', icon: Users },
  { value: 'new', label: 'Crear persona nueva', icon: UserPlus },
]
const REASONS = { EMPLOYEE_INACTIVE: 'Inactivo en Recursos Humanos', ACCOUNT_DISABLED: 'Su cuenta de Runly está desactivada' }
const EMPTY = { origin: 'existing', employee: null, firstName: '', lastName: '', role: 'CASHIER' }

function RoleChoice({ value, onChange, disabled }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label>Qué puede hacer</Label>
      <ChoiceCardGroup ariaLabel="Qué puede hacer" columns={2} value={value} onChange={onChange} disabled={disabled} options={ROLES} />
    </div>
  )
}

// Who sells and who authorizes at the registers. The people are HR employees: nothing here touches their HR record.
export default function StaffTab() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const canManage = useCan('pos.settings.manage')
  const canSeeHr = useCan('hr.employee.read')
  const qc = useQueryClient()
  const [form, setForm] = useState(null)
  const [editing, setEditing] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [added, setAdded] = useState(false)
  const [search, setSearch] = useState('')
  const q = useDebouncedValue(search.trim())
  const key = ['pos', 'staff', activeCompanyId, token]
  const query = useQuery({ queryKey: key, queryFn: () => runly.posStaff.list(token).then((r) => r.data), enabled: Boolean(token && activeCompanyId) })
  const candidates = useQuery({
    queryKey: ['pos', 'staff-candidates', activeCompanyId, token, q],
    queryFn: () => runly.posStaff.candidates(q, token).then((r) => r.data.employees),
    enabled: Boolean(token && activeCompanyId && canManage && form?.origin === 'existing'),
    placeholderData: keepPreviousData,
  })
  const action = (fn, done) => ({
    mutationFn: (v) => fn(v).then((r) => r.data),
    onSuccess: (data) => { qc.setQueryData(key, data); qc.invalidateQueries({ queryKey: ['pos', 'staff-candidates'] }); done() },
    onError: (e) => toast.error(e?.message ?? 'No se pudo completar'),
  })
  const add = useMutation(action((body) => runly.posStaff.add(body, token), () => { setForm(null); setAdded(true); toast.success('Persona agregada') }))
  const update = useMutation(action(({ id, role }) => runly.posStaff.update(id, { role }, token), () => { setEditing(null); toast.success('Cambios guardados') }))
  const remove = useMutation(action((id) => runly.posStaff.remove(id, token), () => { setRemoving(null); toast.success('Se quitó del punto de venta') }))

  const staff = query.data?.staff ?? []
  const open = () => { setSearch(''); setForm(EMPTY) }
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const found = candidates.data ?? []
  // The picked person stays listed while later searches replace the results.
  const people = form?.employee && !found.some((e) => e.id === form.employee.id) ? [form.employee, ...found] : found
  const nobody = !q && candidates.isSuccess && !candidates.isPlaceholderData && found.length === 0
  const ready = form && (form.origin === 'existing' ? Boolean(form.employee) : Boolean(form.firstName.trim() && form.lastName.trim()))
  const save = () => {
    if (!ready || add.isPending) return
    add.mutate(form.origin === 'existing'
      ? { role: form.role, employeeId: form.employee.id }
      : { role: form.role, firstName: form.firstName.trim(), lastName: form.lastName.trim() })
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Cajeros</CardTitle>
          <CardDescription>Quién cobra y quién autoriza en tus cajas.</CardDescription>
        </div>
        {canManage && <Button type="button" size="sm" className="shrink-0 whitespace-nowrap" onClick={open}>Agregar</Button>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {added && <p role="status" className="rounded-md bg-[hsl(var(--muted))] px-3 py-2 text-sm text-[hsl(var(--foreground))]">En la caja instalada, entra a Más &gt; Cajeros &gt; Agregar cajero para que la persona cree su PIN.</p>}
        {query.isPending ? <Skeleton className="h-40" aria-label="Cargando cajeros" />
          : query.isError ? <ErrorState title="No se pudieron cargar" description={query.error?.message} onRetry={query.refetch} />
            : staff.length === 0 ? <EmptyState icon={Users} title="Sin cajeros" description="Agrega a las personas que van a cobrar." action={canManage ? { label: 'Agregar', onClick: open } : undefined} />
              : (
                <ul className="-mx-2 flex flex-col">
                  {staff.map((p) => (
                    <AdminRow key={p.id} icon={p.role === 'SUPERVISOR' ? ShieldCheck : User} title={p.name}
                      detail={<>
                        {[p.role === 'SUPERVISOR' ? 'Supervisor' : 'Cajero', p.jobTitle].filter(Boolean).join(' · ')}
                        {!p.active && <span className="block whitespace-normal font-medium text-[hsl(var(--foreground))]">{REASONS[p.reason]}</span>}
                      </>}
                      label={`${canManage ? 'Editar' : 'Ver'} ${p.name}`} onOpen={() => setEditing(p)} removeLabel="Quitar" onRemove={canManage ? () => setRemoving(p) : undefined} />
                  ))}
                </ul>
              )}
      </CardContent>

      {form && (
        <FormDialog open onOpenChange={(v) => !v && !add.isPending && setForm(null)} icon={UserPlus} title="Agregar al punto de venta" description="No necesita correo ni contraseña." size="md" onSubmit={save}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setForm(null)} disabled={add.isPending}>Cancelar</Button>
            <Button type="submit" loading={add.isPending} disabled={!ready}>Agregar</Button>
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
            <ChoiceCardGroup ariaLabel="De dónde viene la persona" className="grid-cols-1" value={form.origin} onChange={(origin) => set({ origin })} options={ORIGINS} />
            {form.origin === 'new' ? (
              <>
                <TextField label="Nombre" required value={form.firstName} onChange={(e) => set({ firstName: e.target.value })} maxLength={80} autoComplete="off" />
                <TextField label="Apellidos" required value={form.lastName} onChange={(e) => set({ lastName: e.target.value })} maxLength={80} autoComplete="off" hint="La persona también se guarda en Recursos Humanos." />
              </>
            ) : nobody ? (
              <EmptyState icon={Users} title="No hay nadie por agregar" description="Todas las personas activas de Recursos Humanos ya están aquí, o todavía no hay ninguna." action={{ label: 'Crear persona nueva', onClick: () => set({ origin: 'new' }) }} />
            ) : (
              <ComboboxField label="Persona" required placeholder="Buscar por nombre..." filter={false} onSearchChange={setSearch}
                loading={candidates.isFetching} loadError={candidates.error?.message} onRetry={candidates.refetch}
                value={form.employee?.id ?? ''} onChange={(id) => set({ employee: people.find((e) => e.id === id) ?? null })}
                options={people.map((e) => ({ value: e.id, label: e.name, description: e.jobTitle ?? undefined }))} />
            )}
            <RoleChoice value={form.role} onChange={(role) => set({ role })} />
          </div>
        </FormDialog>
      )}

      {editing && (
        <FormDialog open onOpenChange={(v) => !v && !update.isPending && setEditing(null)} icon={editing.role === 'SUPERVISOR' ? ShieldCheck : User} title={editing.name} description={editing.jobTitle ?? 'Persona del punto de venta'} size="md"
          onSubmit={() => canManage && update.mutate({ id: editing.id, role: editing.role })}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setEditing(null)} disabled={update.isPending}>{canManage ? 'Cancelar' : 'Cerrar'}</Button>
            {canManage && <Button type="submit" loading={update.isPending}>Guardar cambios</Button>}
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
            <RoleChoice value={editing.role} onChange={(role) => setEditing((p) => ({ ...p, role }))} disabled={!canManage} />
            <p className="text-sm text-[hsl(var(--muted-foreground))]">
              Su nombre y sus datos se cambian en Recursos Humanos.
              {canSeeHr && <> <Link className="font-semibold text-[hsl(var(--foreground))] underline underline-offset-2" to={`/app/m/runly.hr/hr/employees/${editing.employeeId}`}>Abrir su ficha</Link></>}
            </p>
          </div>
        </FormDialog>
      )}

      <ConfirmDialog open={Boolean(removing)} onOpenChange={(v) => !v && setRemoving(null)} title={`Quitar a ${removing?.name ?? ''} del punto de venta`} description="Deja de entrar a las cajas cuando se conecten. Sus ventas y su ficha de Recursos Humanos se conservan." confirmLabel="Quitar" loading={remove.isPending} onConfirm={() => remove.mutate(removing.id)} />
    </Card>
  )
}
