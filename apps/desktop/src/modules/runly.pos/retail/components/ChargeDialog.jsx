// apps/desktop/src/modules/runly.pos/retail/components/ChargeDialog.jsx
import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, AlertDescription, AlertTitle, Button, CurrencyField, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, TextField, cn } from '@runly/ui'
import { Banknote, CreditCard, Delete, Landmark, Loader2, Star, Wallet } from 'lucide-react'
import { runly } from '../../../../lib/runly.js'
import CommandFailureAlert from '../../../runly.catalog/components/CommandFailureAlert.jsx'
import { usePosCommand } from '../hooks/usePosCommand.js'
import CardTerminalCharge, { useCardCharge } from './CardTerminalCharge.jsx'
import { changePreview, formatMoney, keypadAmount, tenderSuggestions, toMoneyString } from '../lib/retailRules.js'

const KIND_ORDER = ['CASH', 'CARD', 'TRANSFER', 'CREDIT', 'POINTS']
const KIND_ICON = { CASH: Banknote, CARD: CreditCard, TRANSFER: Landmark, CREDIT: Wallet, POINTS: Star }

// C3 payment. "Importe a aplicar" (amount) and "Efectivo recibido"
// (tenderedAmount) are separate controls; change shown while typing is a
// preview and the confirmed figure is payment.changeAmount. While
// processing the dialog cannot be dismissed; a lost response retries with
// the same key and the server replays the confirmed payment.
// Restaurant splits pass allocations (+ the amount they add up to): the amount
// is then locked and the server attributes the payment to those lines.
export default function ChargeDialog({ order, sessionId, token, methods, onPaid, onPartial, onClose, onConflict, allocations, fixedAmount, title }) {
  // Credit and points only exist for an order with a customer (the server refuses them otherwise).
  const usable = methods.filter((m) => ['CASH', 'CARD', 'TRANSFER'].includes(m.kind) || (order.customerId && ['CREDIT', 'POINTS'].includes(m.kind)))
  const [methodId, setMethodId] = useState(() => (usable.find((m) => m.kind === 'CASH') ?? usable[0])?.id ?? null)
  const [amount, setAmount] = useState(Number(fixedAmount ?? order.remainingAmount))
  const [tendered, setTendered] = useState(Number(fixedAmount ?? order.remainingAmount))
  // What the keypad has typed; null = the shown amount is a suggestion that the first key replaces.
  const [typed, setTyped] = useState(null)
  const [reference, setReference] = useState('')
  const [errors, setErrors] = useState({})
  // Partial payment is the exception: its amount field stays behind a link.
  const [partial, setPartial] = useState(false)
  const showAmount = partial || Boolean(fixedAmount) || Boolean(errors.amount)
  const method = usable.find((m) => m.id === methodId)
  const cash = method?.kind === 'CASH'
  const isTransfer = method?.kind === 'TRANSFER'
  // A transfer is applied only after another person confirms it in Conciliación; typing a reference only registers it.
  const [transferId, setTransferId] = useState(null)
  const transfer = useQuery({ queryKey: ['pos-transfer-request', transferId], queryFn: () => runly.posCustomers.transferRequest(transferId, token).then((r) => r.data),
    enabled: Boolean(transferId), refetchInterval: (q) => (q.state.data?.state === 'PENDING' ? 5000 : false) })
  const register = useMutation({ mutationFn: (body) => runly.posCustomers.requestTransfer(order.id, body, token).then((r) => r.data), onSuccess: (r) => setTransferId(r.id),
    onError: (e) => setErrors({ reference: e?.message ?? 'No se pudo registrar la transferencia.' }) })
  const tState = transfer.data?.state
  // The terminal connected to this register, if any. A charge left in progress or approved comes back by itself.
  const cardMethod = usable.find((m) => m.kind === 'CARD')
  const card = useCardCharge({ orderId: order.id, sessionId, token, enabled: Boolean(cardMethod) })
  const [otherTerminal, setOtherTerminal] = useState(false)
  const onTerminal = method?.kind === 'CARD' && Boolean(card.charge || (card.reader && !otherTerminal))
  const live = Boolean(card.charge && (card.waiting || card.charge.state === 'APPROVED'))
  useEffect(() => { if (live && cardMethod) setMethodId(cardMethod.id) }, [live, cardMethod?.id])
  const currency = order.currency
  const money = (v) => formatMoney(v, currency)

  const command = usePosCommand({
    prefix: 'pos-pay', scope:order.id, sessionId, terminalId:order.terminalId,
    run: (body, options) => runly.commerce.addPayment(order.id, body, token, options),
    onSuccess: (res) => {
      const result = res.data
      if (result.order.status === 'PAID') onPaid(result)
      else {
        onPartial(result.order)
        setAmount(Number(result.order.remainingAmount))
        setTendered(Number(result.order.remainingAmount)); setTyped(null)
        setReference('')
        setTransferId(null)
        card.clear()
      }
    },
    onError: (info) => { if (info.kind === 'conflict') onConflict?.() },
  })
  const processing = command.isPending
  // Money already taken is applied at once, for exactly what the terminal charged.
  const mismatch = card.charge?.state === 'APPROVED' && fixedAmount && Number(card.charge.amount) !== Number(fixedAmount)
  function applyCard() {
    command.mutate({ expectedVersion: order.version, paymentMethodId: cardMethod.id, sessionId, amount: card.charge.amount, cardChargeId: card.charge.id, ...(allocations?.length ? { allocations } : {}) })
  }
  const approvedId = card.charge?.state === 'APPROVED' && !card.charge.applied && !mismatch ? card.charge.id : null
  useEffect(() => { if (approvedId && cardMethod && !command.failure) applyCard() }, [approvedId, order.version]) // eslint-disable-line react-hooks/exhaustive-deps
  // With a keyboard, focus stays on the field being filled so typing and Enter always work. On touch it is left
  // alone: focusing a field would open the on-screen keyboard over the dialog.
  const entry = useRef(null)
  const focusEntry = () => { if (window.matchMedia?.('(pointer: fine)').matches) setTimeout(() => entry.current?.focus(), 0) }

  function submit() {
    const applied = toMoneyString(amount)
    const next = {}
    if (!method) next.method = 'Elige cómo paga el cliente.'
    if (!applied || Number(applied) <= 0) next.amount = 'El importe a aplicar debe ser mayor que cero.'
    else if (Number(applied) > Number(order.remainingAmount)) next.amount = `No puede ser mayor que lo pendiente (${money(order.remainingAmount)}).`
    if (cash && Number(tendered) < Number(applied)) next.tendered = 'El efectivo recibido no alcanza para el importe a aplicar.'
    // A scanner aimed at this dialog types a barcode and Enter into the cash field.
    if (cash && Number(tendered) - Number(applied) >= 100000) next.tendered = 'Revisa el efectivo recibido: parece demasiado alto.'
    if ((method?.requiresReference || isTransfer) && !reference.trim()) next.reference = 'Este método requiere la referencia de la operación.'
    if (onTerminal) delete next.reference
    setErrors(next)
    if (Object.keys(next).length) return
    if (onTerminal) {
      if (approvedId) return applyCard()
      if (live || card.start.isPending) return
      card.clear()
      return card.start.mutate(applied)
    }
    if (isTransfer && !transferId) return register.mutate({ amount: applied, reference: reference.trim() })
    if (isTransfer && tState !== 'CONFIRMED') return
    command.mutate({
      expectedVersion: order.version,
      paymentMethodId: method.id,
      sessionId,
      amount: applied,
      ...(allocations?.length ? { allocations } : {}),
      ...(cash ? { tenderedAmount: toMoneyString(tendered) } : {}),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
      ...(isTransfer ? { transferReviewId: transferId } : {}),
    })
  }

  const preview = cash ? changePreview(amount, tendered) : null
  const partialPayments = (order.payments ?? []).filter((p) => p.status === 'CAPTURED')

  // Keypad (AirFlow): types the cash received; the first key replaces the suggested amount.
  function key(k) {
    const next = keypadAmount(typed, k)
    setTyped(next); setTendered(Number(next || 0)); setErrors({}); focusEntry()
  }
  const locked = (m) => ['CREDIT', 'POINTS'].includes(m.kind) && !order.customerId
  // What can be used first, in the order people pay; what needs a customer goes last.
  const rank = (m) => (locked(m) ? 10 : 0) + KIND_ORDER.indexOf(m.kind)
  const shown = methods.filter((m) => usable.includes(m) || locked(m)).sort((a, b) => rank(a) - rank(b))
  const confirmLabel = processing ? null : onTerminal ? (live ? (approvedId ? 'Aplicar pago aprobado' : 'Esperando pago') : `${card.charge ? 'Cobrar de nuevo' : 'Cobrar en la terminal'} ${toMoneyString(amount) ? money(toMoneyString(amount)) : ''}`) : isTransfer && !transferId ? 'Registrar transferencia' : isTransfer ? `Aplicar transferencia ${money(toMoneyString(amount))}` : `Confirmar pago ${toMoneyString(amount) ? money(toMoneyString(amount)) : ''}`

  return (
    <Dialog open onOpenChange={(v) => !v && !processing && onClose()}>
      <DialogContent size="2xl" scrollable className="p-0 md:max-w-5xl md:p-0" onOpenAutoFocus={() => focusEntry()} onEscapeKeyDown={(e) => processing && e.preventDefault()} onInteractOutside={(e) => processing && e.preventDefault()}>
        <form onSubmit={(e) => { e.preventDefault(); if (!processing) submit() }} className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1.55fr)_minmax(16rem,1fr)]" noValidate>
          <div className="flex min-h-0 flex-col overflow-y-auto p-5">
            <DialogHeader icon={Banknote} className="md:pr-10 lg:pr-0">
              <DialogTitle>{title ?? `Cobrar${order.orderNumber ? ` venta #${order.orderNumber}` : ''}`}</DialogTitle>
              <DialogDescription className="lg:hidden">Por cobrar <strong className="text-[hsl(var(--foreground))]">{money(order.remainingAmount)} {currency}</strong></DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-4">
              <CommandFailureAlert failure={command.failure} onRetry={command.retry} retrying={processing} />
              {shown.length === 0 ? (
                <p className="text-sm font-medium text-red-800 dark:text-red-300">No hay métodos de pago configurados. Pide a un administrador que los agregue.</p>
              ) : (
                <div role="radiogroup" aria-label="Método de pago" className="grid grid-cols-3 gap-2 lg:grid-cols-5">
                  {shown.map((m) => {
                    const Icon = KIND_ICON[m.kind] ?? Banknote
                    const active = m.id === methodId
                    const off = locked(m)
                    return (
                      <button key={m.id} type="button" role="radio" aria-checked={active} disabled={processing || off || live}
                        onClick={() => { setMethodId(m.id); setErrors({}); setTransferId(null); focusEntry() }}
                        className={cn('flex min-h-16 flex-col items-center justify-center gap-1 rounded-md border px-2 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] disabled:cursor-not-allowed',
                          active ? 'border-(--pos-accent,var(--brand-primary)) bg-(--pos-accent,var(--brand-primary)) text-(--pos-accent-foreground,var(--brand-primary-foreground))'
                            : off ? 'border-[hsl(var(--border))] bg-transparent text-[hsl(var(--muted-foreground))]' : 'border-transparent bg-[hsl(var(--muted))] text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))]')}>
                        <Icon className="h-5 w-5" aria-hidden="true" /><span>{m.name}</span>{off && <span className="text-[11px] font-normal">Elige un cliente</span>}
                      </button>
                    )
                  })}
                </div>
              )}
              {errors.method && <p role="alert" className="text-sm font-semibold text-red-800 dark:text-red-300">{errors.method}</p>}
              {partialPayments.length > 0 && (
                <div className="rounded-md border border-[hsl(var(--border))] p-3 text-sm">
                  <p className="font-semibold text-[hsl(var(--foreground))]">Pagos ya aplicados</p>
                  <ul className="mt-1 space-y-0.5 text-[hsl(var(--muted-foreground))]">
                    {partialPayments.map((p) => <li key={p.id} className="flex justify-between"><span>{methods.find((m) => m.id === p.paymentMethodId)?.name ?? 'Pago'}</span><span className="tabular-nums">{money(p.amount)}</span></li>)}
                  </ul>
                </div>
              )}
              {showAmount && (
                <CurrencyField label="Importe a aplicar" value={amount} onChange={setAmount} currency={currency} min={0} error={errors.amount} disabled={processing || Boolean(fixedAmount) || Boolean(transferId) || live}
                  hint={Number(amount) < Number(order.remainingAmount) ? 'Pago parcial: quedará saldo pendiente.' : 'Lo que se abona a la venta.'} className="h-12 text-lg font-bold" />
              )}
              {cash ? (
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
                  <div className="space-y-3">
                    <CurrencyField ref={entry} label="Recibido" value={tendered} onChange={(v) => { setTendered(v); setTyped(null) }} currency={currency} min={0} error={errors.tendered} disabled={processing} className="h-14 text-right text-2xl font-bold" />
                    <div className="flex flex-wrap gap-2" aria-label="Importes rápidos">
                      {tenderSuggestions(amount).slice(0, 4).map((value, i) => (
                        <Button key={value} type="button" variant="outline" className="h-11 grow px-3 text-sm font-semibold" disabled={processing} onClick={() => { setTendered(Number(value)); setTyped(null); focusEntry() }}>
                          {i === 0 ? 'Exacto' : money(value)}
                        </Button>
                      ))}
                    </div>
                    <div className="flex items-baseline justify-between rounded-md bg-emerald-50 px-4 py-3 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200" aria-live="polite">
                      <span className="text-sm font-semibold">Cambio</span>
                      <span className="text-3xl font-bold tabular-nums">{preview !== null ? money(preview) : '—'}</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 max-sm:hidden" aria-label="Teclado numérico">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'].map((k) => (
                      <button key={k} type="button" disabled={processing} onClick={() => key(k)} aria-label={k === 'back' ? 'Borrar' : k}
                        className="flex h-12 items-center justify-center rounded-md bg-[hsl(var(--muted))] text-xl font-semibold tabular-nums text-[hsl(var(--foreground))] hover:bg-[hsl(var(--accent))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]">
                        {k === 'back' ? <Delete className="h-5 w-5" aria-hidden="true" /> : k}
                      </button>
                    ))}
                  </div>
                </div>
              ) : onTerminal ? (
                <div className="space-y-3">
                  <CardTerminalCharge card={card} money={money} />
                  {mismatch && <p role="alert" className="text-sm font-semibold text-red-800 dark:text-red-300">Esta cuenta tiene un pago aprobado de {money(card.charge.amount)} sin aplicar. Reembólsalo en Conciliación o cobra la cuenta completa.</p>}
                  {!live && <Button type="button" variant="link" className="h-auto p-0" onClick={() => { card.clear(); setOtherTerminal(true) }}>Ya cobré en otra terminal</Button>}
                </div>
              ) : method ? (
                <div className="space-y-3">
                  <p className="text-sm text-[hsl(var(--muted-foreground))]">{isTransfer ? 'Registra la referencia. La transferencia se aplica solo cuando otra persona la confirma contra el banco en Conciliación.' : 'Registra un pago ya realizado en la terminal bancaria. No hay cambio.'}</p>
                  <TextField ref={entry} label={method.requiresReference || isTransfer ? 'Referencia' : 'Referencia (opcional)'} required={method.requiresReference || isTransfer} value={reference} onChange={(e) => setReference(e.target.value)} error={errors.reference} maxLength={120} disabled={processing || Boolean(transferId)} icon={null} />
                  {isTransfer && transferId && (
                    <Alert variant={tState === 'REJECTED' ? 'destructive' : tState === 'CONFIRMED' ? 'success' : 'default'} role="status" aria-live="polite">
                      <AlertTitle>{tState === 'CONFIRMED' ? 'Transferencia confirmada' : tState === 'REJECTED' ? 'Transferencia rechazada' : 'Esperando confirmación'}</AlertTitle>
                      <AlertDescription>
                        {tState === 'CONFIRMED' ? `Movimiento ${transfer.data.bankReference}. Ya puedes aplicarla a la venta.` : tState === 'REJECTED' ? `${transfer.data.note ?? ''} No se cobró: elige otro método o registra otra referencia.` : 'Otra persona la confirma contra el banco en Conciliación. La venta sigue abierta hasta entonces.'}
                        {tState !== 'CONFIRMED' && <Button type="button" variant="link" className="ml-1 h-auto p-0" onClick={() => (tState === 'REJECTED' ? (setTransferId(null), setReference('')) : transfer.refetch())}>{tState === 'REJECTED' ? 'Registrar otra' : 'Verificar ahora'}</Button>}
                      </AlertDescription>
                    </Alert>
                  )}
                </div>
              ) : null}
              {!fixedAmount && !showAmount && (
                <Button type="button" variant="ghost" className="self-start" disabled={processing || Boolean(transferId) || live} onClick={() => setPartial(true)}>Cobrar solo una parte</Button>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-row-reverse gap-3 border-t border-[hsl(var(--border))] bg-[hsl(var(--muted))]/60 px-5 py-4 lg:flex-col lg:border-l lg:border-t-0 lg:px-6 lg:py-6">
            <div className="max-lg:hidden">
              <p className="text-sm font-medium text-[hsl(var(--muted-foreground))]">Total a cobrar</p>
              <p className="text-4xl font-bold tabular-nums text-[hsl(var(--foreground))]">{money(order.remainingAmount)}</p>
              {showAmount && Number(amount) !== Number(order.remainingAmount) && <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">Se aplica {money(toMoneyString(amount) || 0)}</p>}
            </div>
            <span className="flex-1 max-lg:hidden" />
            <Button type="submit" size="lg" className="pos-pay h-14 min-w-0 px-3 text-base font-bold max-lg:flex-1 sm:text-lg lg:w-full" disabled={processing || register.isPending || !method || command.failure?.kind === 'lost' || (onTerminal && (card.start.isPending || card.loading || (live && !approvedId))) || (method?.kind === 'CARD' && card.loading) || (isTransfer && transferId && tState !== 'CONFIRMED')}>
              {processing ? <><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />Procesando pago</> : <>{confirmLabel}<kbd className="ml-2 rounded-sm border border-current/40 px-1.5 text-xs font-medium max-lg:hidden">Enter</kbd></>}
            </Button>
            <Button type="button" variant="ghost" size="lg" className="h-14 px-4 lg:h-11 lg:w-full" onClick={onClose} disabled={processing}>{live ? 'Seguir después' : 'Cancelar'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
