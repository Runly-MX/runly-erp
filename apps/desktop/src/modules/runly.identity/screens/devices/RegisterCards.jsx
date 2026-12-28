import { Badge, Button, Card } from '@runly/ui'
import { APP_LABELS, ago, deviceState, latest } from './deviceState.js'
import { KIND_LABELS } from '../commerceSyncShared.jsx'

const NEXT = { ready: 'Ver caja', noSeries: 'Crear folios', expiring: 'Cómo renovar', expired: 'Cómo renovar' }
const names = (users) => {
  const list = (users ?? []).map((u) => u.name).filter(Boolean)
  if (!list.length) return 'Nadie todavía'
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} y ${list.length - 3} más` : list.join(', ')
}

function RegisterCard({ title, subtitle, state, lines, action, onOpen }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold break-words">{title}</h3>
          <p className="text-sm text-muted-foreground break-words">{subtitle}</p>
        </div>
        <Badge variant={state.tone}>{state.label}</Badge>
      </div>
      <dl className="space-y-1 text-sm">
        {lines.map(([label, value]) => <div key={label} className="flex gap-2"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
      </dl>
      <Button type="button" variant="outline" className="mt-auto self-start pointer-coarse:h-11" onClick={onOpen} aria-label={`${action}: ${title}`}>{action}</Button>
    </Card>
  )
}

export default function RegisterCards({ devices, outlets, terminals, series, sync, onOpen }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
      {devices.map((d) => {
        const terminal = terminals.find((t) => t.id === d.terminalId)
        const outlet = outlets.find((o) => o.id === (terminal?.outletId ?? d.branchId))
        const state = deviceState(d, series)
        const last = latest(d.lastRenewedAt ?? d.createdAt, sync.find((s) => s.id === d.id)?.lastReceivedAt)
        const app = APP_LABELS[d.appId] ?? d.appId
        return (
          <RegisterCard key={d.id} state={state} title={terminal?.name ?? d.label}
            subtitle={(terminal ? [outlet?.name, d.label] : [app, outlet?.name]).filter(Boolean).join(' · ')}
            lines={[['La usan', names(d.users)], ['Último contacto', ago(last)]]}
            action={terminal ? NEXT[state.key] : state.key === 'ready' ? 'Ver equipo' : NEXT[state.key]} onOpen={() => onOpen({ deviceId: d.id })} />
        )
      })}
    </div>
  )
}

const Fold = ({ title, count, children }) => (
  <details className="rounded-md border border-[hsl(var(--border))]">
    <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{title} ({count})</summary>
    <ul className="divide-y divide-[hsl(var(--border))] border-t border-[hsl(var(--border))]">{children}</ul>
  </details>
)

function Row({ title, detail, onClick }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-[hsl(var(--muted))]">
        <span className="min-w-0"><span className="block text-sm font-medium break-words">{title}</span><span className="block text-xs text-muted-foreground break-words">{detail}</span></span>
        <span className="shrink-0 text-sm text-muted-foreground">Ver</span>
      </button>
    </li>
  )
}

/** Registers of the point of sale with no device: their folios and set-apart stock stay reachable. */
export function EmptyRegisters({ terminals, outlets, onOpen }) {
  if (!terminals.length) return null
  return (
    <Fold title="Cajas sin equipo conectado" count={terminals.length}>
      {terminals.map((t) => <Row key={t.id} title={t.name} detail={outlets.find((o) => o.id === t.outletId)?.name} onClick={() => onOpen({ terminalId: t.id })} />)}
    </Fold>
  )
}

export function PreviousDevices({ devices, onOpen }) {
  if (!devices.length) return null
  return (
    <Fold title="Anteriores" count={devices.length}>
      {devices.map((d) => <Row key={d.id} title={d.label} onClick={() => onOpen({ deviceId: d.id })}
        detail={[APP_LABELS[d.appId] ?? d.appId, `Desconectado ${ago(d.revokedAt)}`, d.revocationKind ? KIND_LABELS[d.revocationKind] : null].filter(Boolean).join(' · ')} />)}
    </Fold>
  )
}
