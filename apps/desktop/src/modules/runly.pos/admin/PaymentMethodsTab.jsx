import { useState } from 'react'
import { ArrowLeftRight, Banknote, CreditCard, HandCoins, Star } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, Button, ChoiceCardGroup, EmptyState, ErrorState, Skeleton, TextField, SwitchField, Label } from '@runly/ui'
import { useCreatePosPaymentMethod, useUpdatePosPaymentMethod } from '../hooks/usePosSettings'
import { usePosPlaces } from '../hooks/usePosPlaces.js'
import { useCan } from '../../../auth/useCan.js'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'
import AdminRow from './AdminRow.jsx'
import { DeletedPlaces, RemovePlaceDialog } from './RemovePlace.jsx'

const KINDS = {
  CASH: { label: 'Efectivo', icon: Banknote },
  CARD: { label: 'Tarjeta', icon: CreditCard },
  TRANSFER: { label: 'Transferencia', icon: ArrowLeftRight },
  CREDIT: { label: 'Crédito de la casa', icon: HandCoins },
  POINTS: { label: 'Puntos de lealtad', icon: Star },
}
const NEW_KINDS = ['CASH', 'CARD', 'TRANSFER'].map((value) => ({ value, ...KINDS[value] }))

// form: { id?, name, kind, enabled }. The kind decides how it is charged and counted, so it is chosen once.
export default function PaymentMethodsTab() {
  const { places, isPending, isError, error, refetch } = usePosPlaces()
  const canManage = useCan('pos.settings.manage')
  const create = useCreatePosPaymentMethod()
  const update = useUpdatePosPaymentMethod()
  const [form, setForm] = useState(null)
  const [removing, setRemoving] = useState(null)
  const methods = places.paymentMethods
  const saving = create.isPending || update.isPending
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const add = () => setForm({ name: '', kind: 'CASH', enabled: true })
  const save = (e) => {
    e.preventDefault()
    const done = { onSuccess: () => setForm(null) }
    if (form.id) update.mutate({ id: form.id, name: form.name.trim(), enabled: form.enabled }, done)
    else create.mutate({ name: form.name.trim() || KINDS[form.kind].label, kind: form.kind }, done)
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Formas de pago</CardTitle>
            <CardDescription>Con qué te pueden pagar tus clientes.</CardDescription>
          </div>
          {canManage && <Button size="sm" className="shrink-0 whitespace-nowrap" onClick={add}>Agregar</Button>}
        </CardHeader>
        <CardContent>
          {isPending ? <Skeleton className="h-40" aria-label="Cargando formas de pago" />
            : isError ? <ErrorState title="No se pudieron cargar" description={error?.message} onRetry={refetch} />
              : methods.length === 0 ? <EmptyState icon={Banknote} title="Sin formas de pago" description="Agrega al menos una para poder cobrar." action={{ label: 'Agregar', onClick: add }} />
                : (
                  <ul className="-mx-2 flex flex-col">
                    {methods.map((m) => (
                      <AdminRow key={m.id} icon={KINDS[m.kind]?.icon ?? CreditCard} title={m.name} detail={KINDS[m.kind]?.label === m.name ? null : KINDS[m.kind]?.label} enabled={m.enabled}
                        label={`Editar ${m.name}`} onOpen={() => setForm(m)} onRemove={canManage ? () => setRemoving(m) : undefined} />
                    ))}
                  </ul>
                )}
        </CardContent>
      </Card>
      <DeletedPlaces kind="payment-methods" rows={places.deleted.filter((d) => d.kind === 'payment-methods')} onErase={setRemoving} />
      {removing && <RemovePlaceDialog kind="payment-methods" target={removing} onClose={() => setRemoving(null)} />}

      {form && (
        <FormDialog open onOpenChange={(v) => !v && setForm(null)} icon={KINDS[form.kind]?.icon ?? CreditCard} title={form.id ? 'Editar forma de pago' : 'Nueva forma de pago'} description={form.id ? KINDS[form.kind]?.label : 'Elige cómo te pagan y ponle el nombre que verá el cajero.'} size="md" onSubmit={save}
          footer={<>
                <Button type="button" variant="outline" onClick={() => setForm(null)}>Cancelar</Button>
                <Button type="submit" loading={saving} disabled={!canManage || Boolean(form.id && !form.name.trim())}>{form.id ? 'Guardar cambios' : 'Agregar'}</Button>
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
              {!form.id && (
                <div className="flex flex-col gap-1.5">
                  <Label>Cómo te pagan</Label>
                  <ChoiceCardGroup ariaLabel="Cómo te pagan" value={form.kind} onChange={(kind) => set({ kind })} options={NEW_KINDS} />
                </div>
              )}
              <TextField label="Nombre" required={Boolean(form.id)} value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={100} placeholder={KINDS[form.kind]?.label}
                hint={form.id ? undefined : 'Por ejemplo «Tarjeta BBVA» si tienes más de una terminal bancaria.'} />
              {form.id && <SwitchField touchTarget id="edit-pm-enabled" label="Activa" description="Apagada no aparece al cobrar." checked={form.enabled} onChange={(enabled) => set({ enabled })} />}
          </div>
    </FormDialog>
      )}
    </div>
  )
}
