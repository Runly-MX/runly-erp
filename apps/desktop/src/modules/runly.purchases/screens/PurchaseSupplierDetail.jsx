import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { BarChart3, ClipboardList, ContactRound, History, Pencil, ReceiptText } from 'lucide-react'
import { Button, EmptyState, ErrorState, PageHeader, StatStrip, DetailSkeleton } from '@runly/ui'
import { usePurchasesCan, useSupplier } from '../hooks/usePurchases.js'
import { usePurchaseRoute } from '../hooks/usePurchaseRoute.js'
import { KINDS, ROOT, TONES, kindOf } from '../lib/purchases-constants.js'
import { formatDate, formatMoney, formatMoneyCompact, initials, monthLabel } from '../lib/format.js'
import { AXIS, ChartTooltip, Panel } from '../components/dashboard/dashboard-theme.jsx'
import { PurchaseStatusBadge } from '../components/PurchaseStatusBadge.jsx'
import { SupplierProfileDialog } from '../components/SupplierProfileDialog.jsx'
import { RecordScreenSplit } from '../../../components/RecordScreenSplit.jsx'
import { SUPPLIER_TABLE } from '../blueprints/supplier-table.blueprint.js'

// Supplier profile: who they are (contact), how we buy from them (profile,
// spend by month) and the documents we have with them.
export default function PurchaseSupplierDetail() {
  const { id } = usePurchaseRoute()
  return (
    <RecordScreenSplit blueprint={SUPPLIER_TABLE} storageKey="purchases" listPath={`${ROOT}/suppliers`} activeId={id}>
      {(showListAction) => <SupplierRecord key={id} id={id} showListAction={showListAction} />}
    </RecordScreenSplit>
  )
}

function SupplierRecord({ id, showListAction }) {
  const navigate = useNavigate()
  const can = usePurchasesCan()
  const query = useSupplier(id)
  const [editing, setEditing] = useState(false)

  if (query.isLoading) return <div className="min-h-dvh p-4 md:p-6"><DetailSkeleton /></div>
  if (query.isError || !query.data) return <div className="min-h-dvh p-4 md:p-6"><ErrorState title="No se pudo cargar el proveedor" onRetry={() => query.refetch()} /></div>

  const data = query.data
  const s = data.supplier ?? data.contact ?? data
  const profile = data.profile ?? s.profile ?? {}
  const stats = data.stats ?? {}
  const monthly = (data.monthly ?? []).map((m) => ({ ...m, label: monthLabel(m.month), ordered: Number(m.ordered ?? 0), invoiced: Number(m.invoiced ?? 0) }))
  const hasMonthly = monthly.some((m) => m.ordered || m.invoiced)
  const recent = data.recent ?? []

  return (
    <div className="@container min-h-dvh space-y-5 p-4 pb-24 md:p-6 md:pb-24">
      <PageHeader compact eyebrow="Compras · Proveedores" onBack={() => navigate(`${ROOT}/suppliers`)} backLabel="Volver a proveedores"
        title={(
          <span className="flex min-w-0 items-center gap-3">
            {s.avatarUrl
              ? <img src={s.avatarUrl} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
              : <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[hsl(var(--muted))] text-sm font-semibold text-[hsl(var(--muted-foreground))]">{initials(s.name)}</span>}
            <span className="min-w-0 truncate">{s.name}</span>
          </span>
        )}
        description={[profile.supplierCode, s.taxId, s.email, s.phone, profile.paymentTerms && `Condiciones: ${profile.paymentTerms}`].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
        actions={(
          <>
            {showListAction ? <Button variant="ghost" size="icon-sm" aria-label={showListAction.label} title={showListAction.label} onClick={showListAction.onClick}>{showListAction.icon}</Button> : null}
            <Button variant="outline" onClick={() => navigate(`/app/m/runly.contacts/contacts/${s.id ?? id}`)}><ContactRound className="h-4 w-4" />Ver contacto</Button>
            {can('purchases.supplier.manage') ? <Button onClick={() => setEditing(true)}><Pencil className="h-4 w-4" />Perfil de compras</Button> : null}
          </>
        )}
      />

      <StatStrip items={[
        { key: 'spend', label: 'Comprado', value: formatMoney(stats.invoiced || stats.ordered || 0), icon: 'Wallet' },
        { key: 'orders', label: 'Órdenes', value: stats.orders ?? 0, icon: 'ClipboardList' },
        { key: 'invoices', label: 'Facturas', value: stats.invoices ?? 0, icon: 'ReceiptText' },
        stats.payable != null && { key: 'payable', label: 'Por pagar', value: formatMoney(stats.payable), icon: 'Clock' },
      ]} />

      <div className="grid gap-4 @5xl:grid-cols-5">
        <Panel title="Compra por mes" subtitle="Últimos 12 meses" icon={BarChart3} className="@5xl:col-span-3">
          {!hasMonthly ? <EmptyState variant="compact" icon={BarChart3} title="Sin compras registradas" /> : (
            <div className="h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 1, height: 1 }}>
                <BarChart data={monthly} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.5)" vertical={false} />
                  <XAxis dataKey="label" tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={56} tickFormatter={(v) => formatMoneyCompact(v)} />
                  <Tooltip content={<ChartTooltip formatter={(v) => formatMoney(v)} />} cursor={{ fill: 'hsl(var(--muted) / 0.4)' }} />
                  <Bar dataKey="ordered" name="Ordenado" fill={TONES.teal} radius={[6, 6, 2, 2]} />
                  <Bar dataKey="invoiced" name="Facturado" fill={TONES.sky} radius={[6, 6, 2, 2]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
        <Panel title="Documentos recientes" icon={History} tone={TONES.slate} className="@5xl:col-span-2">
          {!recent.length ? <EmptyState variant="compact" icon={History} title="Aún no hay documentos con este proveedor" /> : (
            <ul className="divide-y divide-[hsl(var(--border))]">
              {recent.map((d) => {
                const kind = kindOf(d.kind ?? d.type) ?? 'orders'
                const Icon = KINDS[kind]?.icon ?? (kind === 'invoices' ? ReceiptText : ClipboardList)
                return (
                  <li key={`${kind}:${d.id}`}>
                    <button type="button" onClick={() => navigate(`${ROOT}/${kind}/${d.id}`)} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-[hsl(var(--muted))]/40">
                      <Icon className="h-4 w-4 shrink-0 text-(--brand-primary-computed)" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold tabular-nums">{d.number}</span>
                        <span className="block text-xs text-[hsl(var(--muted-foreground))]">{formatDate(d.date ?? d.issueDate)}</span>
                      </span>
                      <span className="text-sm tabular-nums">{formatMoney(d.total, d.currency)}</span>
                      <PurchaseStatusBadge kind={kind} status={d.status} />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Panel>
      </div>

      {profile.notes ? <p className="rounded-md border border-dashed border-[hsl(var(--border))] px-4 py-3 text-sm text-[hsl(var(--muted-foreground))]">{profile.notes}</p> : null}
      <SupplierProfileDialog contactId={s.id ?? id} name={s.name} profile={profile} open={editing} onOpenChange={setEditing} />
    </div>
  )
}
