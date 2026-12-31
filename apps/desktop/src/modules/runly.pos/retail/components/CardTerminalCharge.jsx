// apps/desktop/src/modules/runly.pos/retail/components/CardTerminalCharge.jsx
// Charging on the terminal connected to this register. The server asks the provider; the screen only shows the answer, and a
// charge in progress or approved is picked up again when the dialog reopens, so nobody charges twice.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button } from '@runly/ui'
import { CircleAlert, CircleCheck, Loader2, Nfc } from 'lucide-react'
import { runly } from '../../../../lib/runly.js'

const OPEN = ['PENDING', 'WAITING']

export function useCardCharge({ orderId, sessionId, token, enabled }) {
  const qc = useQueryClient()
  const [charge, setCharge] = useState(null)
  const [error, setError] = useState(null)
  const key = ['pos-card-context', orderId, sessionId, token]
  const context = useQuery({ queryKey: key, queryFn: () => runly.posCards.context({ orderId, sessionId }, token).then((r) => r.data), enabled: Boolean(enabled && orderId && sessionId && token), staleTime: 0, gcTime: 0, retry: 1 })
  useEffect(() => { if (context.data?.charge) setCharge((c) => c ?? context.data.charge) }, [context.data])
  const waiting = OPEN.includes(charge?.state)
  const poll = useQuery({ queryKey: ['pos-card-charge', charge?.id], enabled: waiting, refetchInterval: waiting ? 2500 : false, retry: false, gcTime: 0,
    queryFn: () => runly.posCards.status(charge.id, token).then((r) => r.data) })
  useEffect(() => { if (poll.data) setCharge((c) => (c?.id === poll.data.id ? poll.data : c)) }, [poll.data])
  const run = (fn) => ({ mutationFn: (v) => fn(v).then((r) => r.data), onMutate: () => setError(null), onSuccess: (r) => { if (r) setCharge(r) }, onError: (e) => setError(e?.message ?? 'No se pudo hablar con la terminal.') })
  // Without an answer nobody knows whether the charge began: the server is asked before offering to charge again.
  const start = useMutation({ ...run((amount) => runly.posCards.start({ orderId, sessionId, amount }, token)), onSettled: (_r, e) => { if (e) context.refetch() } })
  const cancel = useMutation(run(() => runly.posCards.cancel(charge.id, token)))
  const simulate = useMutation({ ...run((approved) => runly.posCards.simulate(charge.id, approved, token)), onSuccess: () => poll.refetch() })
  return { reader: context.data?.reader ?? null, loading: context.isPending && context.fetchStatus !== 'idle', charge, waiting, error, offline: poll.isError, start, cancel, simulate,
    clear: () => { setCharge(null); setError(null); qc.removeQueries({ queryKey: key }) } }
}

export default function CardTerminalCharge({ card, money }) {
  const { charge, waiting, reader } = card
  if (!charge) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-[hsl(var(--muted-foreground))]">El importe aparece solo en la terminal. La venta se cierra cuando el pago se aprueba.</p>
        {card.error && <p role="alert" className="text-sm font-semibold text-red-800 dark:text-red-300">{card.error}</p>}
      </div>
    )
  }
  const ok = charge.state === 'APPROVED'
  const Icon = waiting ? Nfc : ok ? CircleCheck : CircleAlert
  const title = charge.state === 'PENDING' ? 'Confirmando con la terminal' : waiting ? 'Pide al cliente que acerque o inserte su tarjeta' : ok ? 'Pago aprobado' : charge.state === 'CANCELLED' ? 'Cobro cancelado' : charge.state === 'EXPIRED' ? 'Se acabó el tiempo del cobro' : charge.state === 'REVIEW' ? 'Este cobro necesita revisión' : 'Pago no aprobado'
  const text = charge.state === 'PENDING' ? 'La respuesta tarda más de lo normal. No vuelvas a cobrar: seguimos preguntando.'
    : waiting ? (card.offline ? 'Sin respuesta por el momento. No vuelvas a cobrar: seguimos preguntando.' : charge.message ?? 'Esperamos la respuesta de la terminal.')
      : ok ? `${charge.reference ?? ''} Se aplica a la venta.` : charge.message ?? 'No se cobró nada. Puedes intentar de nuevo o elegir otra forma de pago.'
  return (
    <div role="status" aria-live="polite" className={`rounded-lg p-4 ${ok ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200' : waiting ? 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]' : 'bg-amber-50 text-amber-950 dark:bg-amber-400/10 dark:text-amber-100'}`}>
      <div className="flex items-start gap-3">
        <Icon className={`mt-0.5 h-7 w-7 shrink-0 ${waiting ? 'motion-safe:animate-pulse' : ''}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="text-3xl font-bold tabular-nums">{money(charge.amount)}</p>
          <p className="mt-1 font-semibold">{title}</p>
          <p className="mt-0.5 text-sm opacity-85">{text}</p>
        </div>
      </div>
      {card.error && <p role="alert" className="mt-3 text-sm font-semibold text-red-800 dark:text-red-300">{card.error}</p>}
      {waiting && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="h-11" disabled={card.cancel.isPending} onClick={() => card.cancel.mutate()}>{card.cancel.isPending ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />Cancelando</> : 'Cancelar cobro'}</Button>
          {reader?.test && charge.state === 'WAITING' && <>
            <Button type="button" variant="ghost" className="h-11" disabled={card.simulate.isPending} onClick={() => card.simulate.mutate(true)}>Simular aprobado</Button>
            <Button type="button" variant="ghost" className="h-11" disabled={card.simulate.isPending} onClick={() => card.simulate.mutate(false)}>Simular rechazado</Button>
          </>}
        </div>
      )}
    </div>
  )
}
