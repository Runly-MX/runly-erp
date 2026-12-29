import { useState } from 'react'
import { CalendarClock, RotateCcw, Trash2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ChoiceCardGroup, ErrorState, Skeleton, TextField } from '@runly/ui'
import { usePlaceAction, usePlaceDeletion } from '../hooks/usePosPlaces.js'
import FormDialog from '../../runly.catalog/components/FormDialog.jsx'
import { POS_ADMIN_TOUCH } from '../components/adminTouch.js'

const day = (date) => new Date(date).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`

function consequences(kind, contents) {
  return [
    kind === 'outlets' && contents.terminals > 0 && `También se ${contents.terminals === 1 ? 'va su caja' : `van sus ${contents.terminals} cajas`}.`,
    kind === 'outlets' && contents.products > 0 && `Las existencias de ${count(contents.products, 'producto pasan', 'productos pasan')} a «Sin asignar» en Catálogo. No se pierden.`,
    kind === 'terminals' && contents.links > 0 && `${count(contents.links, 'enlace deja', 'enlaces dejan')} de abrir esta caja.`,
    kind === 'payment-methods' && 'Ya no aparece al cobrar.',
    'Tus ventas, cortes y tickets anteriores se conservan.',
  ].filter(Boolean)
}

// Deletes a branch, a register or a payment method: within 7 days it can come back, or right now by writing its name.
// target: { id, name, deletesAt? }; something already deleted can only be erased now.
export function RemovePlaceDialog({ kind, target, onClose }) {
  const [when, setWhen] = useState(target.deletesAt ? 'now' : 'later')
  const [typed, setTyped] = useState('')
  const check = usePlaceDeletion(kind, target.id)
  const action = usePlaceAction()
  const blocked = !target.deletesAt && check.data?.blockers.length > 0
  const now = when === 'now'
  const ready = check.data && !blocked && (!now || typed.trim() === target.name.trim())
  const submit = (e) => {
    e.preventDefault()
    if (ready) action.mutate({ kind, id: target.id, name: target.name, immediate: now, ...(now ? { confirmation: typed } : {}) }, { onSuccess: onClose })
  }
  return (
    <FormDialog open onOpenChange={(v) => !v && !action.isPending && onClose()} icon={Trash2} tone="destructive" title={`Eliminar ${target.name}`} description={blocked ? 'Todavía no se puede eliminar.' : target.deletesAt ? 'Ya no la podrás recuperar.' : 'Elige cuándo se borra.'} size="md" onSubmit={submit}
          footer={<>
            <Button type="button" variant="outline" onClick={onClose} disabled={action.isPending}>{blocked ? 'Entendido' : 'Cancelar'}</Button>
            {!blocked && <Button type="submit" variant="destructive" disabled={!ready} loading={action.isPending}>{now ? 'Eliminar para siempre' : 'Eliminar'}</Button>}
          </>}>
          <div className={`flex flex-col gap-5 ${POS_ADMIN_TOUCH}`}>
          {check.isPending ? <Skeleton className="h-32" aria-label="Revisando" />
            : check.isError ? <ErrorState title="No se pudo revisar" description={check.error?.message} onRetry={check.refetch} />
              : blocked ? (
                <Alert variant="warning">
                  <AlertTitle>Resuelve esto primero</AlertTitle>
                  <AlertDescription><ul className="mt-1 list-disc space-y-1.5 pl-4">{check.data.blockers.map((b) => <li key={b}>{b}</li>)}</ul></AlertDescription>
                </Alert>
              ) : (<>
                {!target.deletesAt && (
                  <ChoiceCardGroup ariaLabel="Cuándo se borra" columns={2} value={when} onChange={setWhen} disabled={action.isPending}
                    options={[
                      { value: 'later', label: 'En 7 días', icon: CalendarClock, description: `Deja de usarse hoy. Recupérala hasta el ${day(Date.now() + check.data.graceDays * 86400000)}.` },
                      { value: 'now', label: 'Ahora mismo', icon: Trash2, description: 'No se puede deshacer.' },
                    ]} />
                )}
                <ul className="list-disc space-y-1.5 pl-5 text-sm text-[hsl(var(--muted-foreground))]">{consequences(kind, check.data.contents).map((c) => <li key={c}>{c}</li>)}</ul>
                {now && <TextField label={`Escribe «${target.name}» para confirmar`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />}
              </>)}
          {action.isError && <p role="alert" className="text-sm font-medium text-destructive">{action.error?.message ?? 'No se pudo eliminar.'}</p>}
          </div>
    </FormDialog>
  )
}

// What can still be recovered, under its own list. Nothing deleted, nothing shown.
export function DeletedPlaces({ kind, rows, onErase }) {
  const action = usePlaceAction()
  if (!rows.length) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Eliminadas</CardTitle>
        <CardDescription>Puedes recuperarlas hasta su fecha. Después se borran solas.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-[hsl(var(--border))]">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0">
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate font-semibold text-[hsl(var(--foreground))]">{row.name}</p>
                <p className="text-sm text-[hsl(var(--muted-foreground))]">Se borra el {day(row.deletesAt)}</p>
              </div>
              <Button type="button" variant="outline" size="sm" disabled={action.isPending} onClick={() => action.mutate({ action: 'restore', kind, id: row.id, name: row.name })}><RotateCcw className="h-4 w-4" aria-hidden="true" />Recuperar</Button>
              <Button type="button" variant="ghost" size="sm" className="text-red-700 dark:text-red-300" onClick={() => onErase(row)} aria-label={`Borrar ya ${row.name}`}>Borrar ya</Button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
