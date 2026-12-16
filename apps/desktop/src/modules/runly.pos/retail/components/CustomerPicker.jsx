// apps/desktop/src/modules/runly.pos/retail/components/CustomerPicker.jsx
// F05-C: the customer of the current sale (Contacts + POS profile). Assigning one reprices the order with the customer's
// price group and unlocks credit and points payments. Online only.
import { useQuery } from '@tanstack/react-query'
import { ComboboxField } from '@runly/ui'
import { UserRound } from 'lucide-react'
import { useAuth } from '../../../../auth/AuthProvider.jsx'
import { runly } from '../../../../lib/runly.js'

export default function CustomerPicker({ sale, disabled }) {
  const { session, userProfile } = useAuth()
  const token = session?.access_token
  const can = userProfile?.isAdmin || (userProfile?.permissions ?? []).some((k) => ['pos.customers.read', 'pos.customers.manage', 'pos.credit.collect'].includes(k))
  const q = useQuery({ queryKey: ['pos-customers-picker', token], queryFn: () => runly.posCustomers.list({ pageSize: 100 }, token), enabled: Boolean(token && can), staleTime: 60_000 })
  if (!can) return null
  const rows = q.data?.data?.rows ?? []
  const options = [{ value: '', label: 'Público en general' }, ...rows.map((r) => ({ value: r.id, label: `${r.name}${r.phone ? ` · ${r.phone}` : ''}` }))]
  const order = sale.order
  return (
    <div className="flex items-end gap-2 border-b border-[hsl(var(--border))] px-4 py-2">
      <UserRound size={16} className="mb-3 shrink-0 text-[hsl(var(--muted-foreground))]" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <ComboboxField label="Cliente" options={options} value={order?.customerId ?? ''} disabled={disabled || Boolean(sale.pending) || Number(order?.paidAmount ?? 0) > 0}
          onChange={(v) => sale.setCustomer(v || null)} placeholder="Público en general" searchPlaceholder="Buscar cliente..." emptyText="Sin resultados" />
      </div>
    </div>
  )
}
