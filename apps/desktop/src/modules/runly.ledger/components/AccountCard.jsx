// apps/desktop/src/modules/runly.ledger/components/AccountCard.jsx
import {
  Card, Badge, RecordContextMenu,
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from '@runly/ui'
import { Landmark, FolderOpen, MoreVertical, ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { pickAvatarStyle, splitCurrency } from '../lib/account-visuals.js'
import { useAccountSummary } from '../hooks/use-ledger-queries.js'
import { toLocalIso, toLocalMonth } from '../../../lib/localDate.js'

function fmtShort(amount, currency) {
  return Number(amount ?? 0).toLocaleString('es-MX', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 0 })
}

// Reusable rich account tile — used by AccountsScreen's grid and GroupScreen's
// "Cuentas" tab so both share one visual language instead of two near-duplicate
// card implementations. Every field rendered comes from the real account
// record (name/bank/account_number/currency/current_balance/role/group) —
// nothing here is fabricated to fill space.
//
// `actions`: optional [{ label, icon, onSelect(account), destructive? }] —
// AccountsScreen passes "Editar cuenta", GroupScreen passes "Quitar del
// grupo"; different screens need different per-card actions, so this stays
// a plain list instead of a single hardcoded `onEdit` callback.
export default function AccountCard({ account, group, onSelect, actions = [], onGroupClick, showMonthlyStats = true }) {
  const avatar = pickAvatarStyle(account.bank)
  const { intPart, decPart } = splitCurrency(account.current_balance, account.currency ?? 'MXN')
  const hasActions = actions.length > 0

  // Real current-month ingresos/egresos for this account — same hook/endpoint
  // already used by the Resumen tab, so React Query caches it for free when
  // the user later opens the account. Skipped in table/list view (the caller
  // passes showMonthlyStats=false there) to avoid firing one request per row.
  const monthStart = `${toLocalMonth()}-01`
  const today = toLocalIso()
  const { data: summaryData } = useAccountSummary(showMonthlyStats ? account.id : null, {
    dateFrom: monthStart,
    dateTo: today,
  })
  const monthlyKpis = summaryData?.kpis

  const menuItems = actions.map(({ label, icon, onSelect: run, destructive }) => ({
    label, icon, variant: destructive ? 'destructive' : undefined, onClick: () => run(account),
  }))

  return (
    <RecordContextMenu title={account.name} items={[{ label: 'Abrir cuenta', onClick: () => onSelect(account.id) }, ...menuItems]}>
    <Card
      variant="interactive"
      className="group relative isolate flex flex-col gap-4 overflow-hidden p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
      onClick={() => onSelect(account.id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onSelect(account.id)}
    >
      {/* The bank's colour as light behind the glass. */}
      <span aria-hidden="true" className={`pointer-events-none absolute -right-12 -top-16 -z-10 h-44 w-44 rounded-full blur-3xl ${avatar.bg}`} />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${avatar.bg} ${avatar.fg}`}>
            <Landmark size={20} />
          </div>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{account.name}</div>
            <div className="text-xs text-[hsl(var(--muted-foreground))] truncate">
              {account.bank}
              {account.account_number && ` · •••• ${String(account.account_number).slice(-4)}`}
            </div>
          </div>
        </div>
        {hasActions ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                className="shrink-0 p-1 rounded-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity hover:bg-[hsl(var(--muted))] text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]"
                title="Más acciones"
              >
                <MoreVertical size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
              {actions.map((action) => {
                const Icon = action.icon
                return (
                  <DropdownMenuItem
                    key={action.label}
                    onSelect={() => action.onSelect(account)}
                    className={action.destructive ? 'text-[hsl(var(--destructive))]' : undefined}
                  >
                    {Icon && <Icon size={13} className="mr-2" />} {action.label}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0 h-5">{account.currency}</Badge>
        )}
      </div>

      <div>
        <div className="text-xs text-[hsl(var(--muted-foreground))]">
          Saldo actual
        </div>
        <div className="flex items-baseline gap-1 flex-wrap">
          <span className="text-[1.75rem] font-bold leading-9 tracking-tight tabular-nums">{intPart}</span>
          <span className="text-base font-semibold text-[hsl(var(--muted-foreground))] tabular-nums">.{decPart}</span>
          <span className="ml-0.5 text-xs font-medium text-[hsl(var(--muted-foreground))]">{account.currency}</span>
        </div>
      </div>

      {monthlyKpis && (
        <div className="grid grid-cols-2 gap-4 border-t border-[hsl(var(--foreground))]/[0.07] pt-3">
          <div className="flex items-center gap-1.5 min-w-0">
            <ArrowDownLeft size={13} className="text-success shrink-0" />
            <div className="min-w-0">
              <div className="text-xs text-[hsl(var(--muted-foreground))]">Ingresos del mes</div>
              <div className="text-sm font-semibold tabular-nums text-success truncate">
                {fmtShort(monthlyKpis.total_deposito, account.currency)}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 min-w-0">
            <ArrowUpRight size={13} className="text-destructive shrink-0" />
            <div className="min-w-0">
              <div className="text-xs text-[hsl(var(--muted-foreground))]">Egresos del mes</div>
              <div className="text-sm font-semibold tabular-nums text-destructive truncate">
                {fmtShort(monthlyKpis.total_retiro, account.currency)}
              </div>
            </div>
          </div>
        </div>
      )}

      {(account.role || account.group_id) && (
        <div className="mt-auto flex flex-wrap items-center gap-2">
          {account.role && (
            <Badge variant="outline" className="capitalize text-[10px] px-1.5 py-0 h-5">{account.role}</Badge>
          )}
          {account.group_id && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onGroupClick?.(account.group_id) }}
              className="inline-flex"
              title="Ver grupo"
            >
              <Badge variant="secondary" className="gap-1 text-[10px] px-1.5 py-0 h-5 hover:bg-[hsl(var(--muted-foreground)/0.2)] transition-colors">
                <FolderOpen size={10} />
                {group?.name ?? 'En grupo'}
              </Badge>
            </button>
          )}
        </div>
      )}
    </Card>
    </RecordContextMenu>
  )
}
