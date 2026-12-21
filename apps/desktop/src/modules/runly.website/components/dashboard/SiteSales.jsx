import { Button, EmptyState, ErrorState, Skeleton } from '@runly/ui'
import { Lock, ShoppingBag } from 'lucide-react'
import { SitePanel } from '../SitePanel.jsx'
import { Kpi } from './SiteTraffic.jsx'
import { formatMoney } from '../../lib/orders.js'

// Sales of a store site, read from its orders. Revenue is "orders paid in the period"; refunds are the amount refunded
// on those orders (the order keeps no refund date). One row of figures per currency, never mixed.
export function SiteSales({ sales, days, onOpenOrders, onOpenRequests }) {
  const panel = (children, action) => <SitePanel id="sales-title" title="Ventas de la tienda" description={`Pedidos pagados en los últimos ${days} días.`} action={action}>{children}</SitePanel>
  if (!sales.allowed) return panel(<EmptyState icon={Lock} title="Sin acceso a los pedidos" description="Tu rol no incluye la lectura de pedidos del sitio." />)
  if (sales.isPending) return panel(<Skeleton className="h-24" />)
  if (sales.isError || !sales.summary) return panel(<ErrorState title="No pudimos leer las ventas" description="Los pedidos no respondieron. Tu sitio no se ve afectado." onRetry={sales.refetch} />)
  const { currencies, toFulfill, inReview, awaitingPayment } = sales.summary
  return panel(
    <div className="space-y-4">
      {currencies.length === 0
        ? <EmptyState icon={ShoppingBag} variant="compact" title="Sin pedidos pagados en este periodo" description="Cuando un cliente pague aparecerán aquí los ingresos." />
        : currencies.map((row) => (
          <div key={row.currency}>
            {currencies.length > 1 && <p className="mb-1 text-xs font-medium uppercase text-[hsl(var(--muted-foreground))]">{row.currency}</p>}
            <div className="grid grid-cols-3 gap-2 md:gap-3">
              <Kpi label="Pedidos pagados" hint="Pedidos confirmados por el procesador de pagos en el periodo." value={row.orders} />
              <Kpi label="Ingresos" hint="Suma del total de esos pedidos, con envíos e impuestos incluidos." value={formatMoney(row.revenue, row.currency)} />
              <Kpi label="Reembolsado" hint="Importe devuelto en esos mismos pedidos (no es lo devuelto durante el periodo)." value={formatMoney(row.refunded, row.currency)} />
            </div>
          </div>
        ))}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-3">
        <Kpi label="Por preparar o enviar" hint="Pedidos pagados que aún no salen." value={toFulfill} />
        <Kpi label="Pago pendiente" hint="Pedidos creados que todavía no pagan." value={awaitingPayment} />
        <Kpi label="En revisión" hint="Pagos que requieren una revisión manual." value={inReview} />
        <Kpi label="Devoluciones nuevas" hint="Solicitudes de devolución sin atender." value={sales.openReturns ?? '—'} />
      </div>
      <div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" size="sm" onClick={onOpenRequests}>Ver solicitudes</Button><Button variant="ghost" size="sm" onClick={onOpenOrders}>Ver pedidos</Button></div>
    </div>,
  )
}
