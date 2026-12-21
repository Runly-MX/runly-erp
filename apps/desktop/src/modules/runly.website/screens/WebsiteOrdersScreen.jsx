import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { DataTable, ErrorState, SearchInput, SelectField, StatusPill } from '@runly/ui'
import { ShoppingBag } from 'lucide-react'
import { runly } from '../../../lib/runly.js'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { SiteSectionHeader } from '../components/SiteSectionHeader.jsx'
import { OrderDetailSheet } from '../components/OrderDetailSheet.jsx'
import { useWebsiteCapabilities } from '../hooks/useWebsite.js'
import { describeError } from '../lib/websiteErrors.js'
import { formatMoney, fulfillmentLabel, FULFILLMENT_OPTIONS, orderStatus, ORDER_STATUS_OPTIONS } from '../lib/orders.js'

const formatDate = (value) => (value ? new Date(value).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '—')

// "Pedidos": what the site sold. Payment state comes from Stripe (webhook and checks); staff prepare, ship or hand over,
// cancel unpaid orders and refund paid ones. Every action is permission-checked and audited on the server.
export default function WebsiteOrdersScreen({ siteId }) {
  const { session } = useAuth()
  const token = session?.access_token
  const caps = useWebsiteCapabilities(siteId)
  const can = (p) => caps.effectivePermissions?.includes(p)
  const [status, setStatus] = useState('all')
  const [fulfillment, setFulfillment] = useState('all')
  const [search, setSearch] = useState('')
  const [openId, setOpenId] = useState(null)

  const query = { ...(status !== 'all' ? { status } : {}), ...(fulfillment !== 'all' ? { fulfillment } : {}), ...(search.trim() ? { search: search.trim() } : {}), limit: 50 }
  const list = useQuery({ queryKey: ['website-orders', siteId, query], queryFn: () => runly.website.listOrders(siteId, query, token), enabled: Boolean(token && siteId) })
  const orders = list.data?.data?.items ?? []
  const columns = useMemo(() => [
    { id: 'number', header: 'Pedido', accessorFn: (o) => o.number, cell: ({ row }) => <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setOpenId(row.original.id)}>#{row.original.number}</button> },
    { id: 'status', header: 'Pago', accessorFn: (o) => o.status, cell: ({ row }) => { const s = orderStatus(row.original.status); return <StatusPill tone={s.tone} size="sm">{s.label}</StatusPill> } },
    { id: 'fulfillment', header: 'Entrega', accessorFn: (o) => o.fulfillmentStatus, cell: ({ row }) => (['paid', 'partially_refunded', 'review'].includes(row.original.status) ? fulfillmentLabel(row.original.fulfillmentStatus) : '—') },
    { id: 'customer', header: 'Cliente', accessorFn: (o) => o.customer.name ?? o.customer.email ?? 'Visitante' },
    { id: 'total', header: 'Total', accessorFn: (o) => o.total, cell: ({ row }) => formatMoney(row.original.total, row.original.currency) },
    { id: 'date', header: 'Fecha', accessorFn: (o) => o.createdAt, cell: ({ row }) => formatDate(row.original.createdAt) },
  ], [])

  return (
    <div className="space-y-4 p-4 md:p-6">
      <SiteSectionHeader icon={ShoppingBag} tone="emerald" title="Pedidos" description="Lo que tus clientes compran en el sitio. Un pedido queda pagado cuando Stripe lo confirma, aunque el cliente cierre el navegador." />
      <div className="grid gap-3 sm:grid-cols-3">
        <SearchInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por número, nombre o correo" aria-label="Buscar pedidos" />
        <SelectField label="Pago" value={status} onChange={(value) => setStatus(value ?? 'all')} options={ORDER_STATUS_OPTIONS} />
        <SelectField label="Entrega" value={fulfillment} onChange={(value) => setFulfillment(value ?? 'all')} options={FULFILLMENT_OPTIONS} />
      </div>
      {list.isError ? <ErrorState title={describeError(list.error).title} description={describeError(list.error).message} onRetry={() => list.refetch()} /> : (
        <DataTable mobileCards
          columns={columns} data={orders} getRowId={(o) => o.id} isLoading={list.isPending} showToolbar={false} pageSize={10}
          stateKey={`website-orders-${siteId}`} emptyIcon={ShoppingBag}
          emptyTitle={status !== 'all' || fulfillment !== 'all' || search ? 'Sin pedidos con esos filtros' : 'Aún no hay pedidos'}
          emptyDescription="Los pedidos aparecerán aquí cuando alguien compre en el sitio."
        />
      )}
      {list.data?.data?.next && <p className="text-xs text-[hsl(var(--muted-foreground))]">Mostrando los 50 pedidos más recientes; usa los filtros o la búsqueda para acotar.</p>}
      <OrderDetailSheet siteId={siteId} orderId={openId} token={token} canManage={can('website.orders.manage')} canRefund={can('website.orders.refund')} onClose={() => setOpenId(null)} />
    </div>
  )
}
