import { ReceiptText } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Button, Skeleton, ErrorState, Badge } from '@runly/ui'
import { useAnalytics } from './useAnalytics'
import { fmtDate, fmtMoney } from './analytics-format'

export default function TransactionDialog({ id, onClose }) {
  const q = useAnalytics('transaction', id, Boolean(id))
  const d = q.data
  return (
    <Dialog open={Boolean(id)} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent size="lg">
        <DialogHeader icon={ReceiptText}>
          <DialogTitle>{d ? `Venta #${d.sale.orderNumber}` : 'Venta'}</DialogTitle>
          <DialogDescription>{d ? fmtDate(d.sale.paidAt) : 'Detalle documental'}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 overflow-y-auto">
          {q.isLoading ? <Skeleton className="h-40 w-full" /> : q.error ? <ErrorState title="No se pudo cargar la venta" description={q.error.message} /> : d ? (
            <>
              {d.cancellation ? <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm"><Badge variant="destructive">Cancelada</Badge> {d.cancellation.reason} · {fmtDate(d.cancellation.createdAt)}</div> : null}
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-[hsl(var(--muted-foreground))]"><th className="py-1">Producto</th><th className="text-right">Cant.</th><th className="text-right">Desc.</th><th className="text-right">Imp.</th><th className="text-right">Total</th></tr></thead>
                <tbody>{d.lines.map((l) => (
                  <tr key={l.id} className="border-t border-[hsl(var(--border))]"><td className="py-1.5">{l.name}</td><td className="text-right tabular-nums">{Number(l.quantity)} {l.unit === 'PIECE' ? 'pz' : l.unit.toLowerCase()}{Number(l.returnedQuantity) > 0 ? ` (dev. ${Number(l.returnedQuantity)})` : ''}</td>
                    <td className="text-right tabular-nums">{fmtMoney(l.discount)}</td><td className="text-right tabular-nums">{fmtMoney(l.tax)}</td><td className="text-right tabular-nums">{fmtMoney(l.total)}</td></tr>
                ))}</tbody>
              </table>
              <div className="grid gap-4 sm:grid-cols-2">
                <section><h4 className="mb-1 text-xs font-medium uppercase text-[hsl(var(--muted-foreground))]">Cobros</h4>
                  {d.payments.map((p) => <p key={p.id} className="flex justify-between text-sm"><span>{p.method}</span><span className="tabular-nums">{fmtMoney(p.amount)}</span></p>)}</section>
                <section><h4 className="mb-1 text-xs font-medium uppercase text-[hsl(var(--muted-foreground))]">Devoluciónes y cancelación</h4>
                  {d.refunds.length ? d.refunds.map((r) => <p key={r.id} className="flex justify-between text-sm"><span>{r.kind === 'CANCELLATION' ? 'Cancelación' : 'Devolución'} · {r.reason}</span><span className="tabular-nums">{fmtMoney(r.amount)}</span></p>) : <p className="text-sm text-[hsl(var(--muted-foreground))]">Sin devoluciónes.</p>}</section>
              </div>
              <p className="flex justify-between border-t border-[hsl(var(--border))] pt-2 text-sm font-semibold"><span>Total (impuestos incluidos)</span><span className="tabular-nums">{fmtMoney(d.sale.total)}</span></p>
            </>
          ) : null}
        </div>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cerrar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
