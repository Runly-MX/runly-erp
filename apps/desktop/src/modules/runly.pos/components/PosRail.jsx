import { Link, useLocation, useNavigate } from 'react-router-dom'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, Skeleton, cn } from '@runly/ui'
import { Armchair, BarChart3, CalendarCheck, CalendarClock, ChefHat, CircleDot, FileText, LayoutGrid, ListChecks, MonitorSmartphone, Package, ReceiptText, Settings, ShoppingBag, Trash2, Users } from 'lucide-react'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { usePosNavModes } from '../hooks/usePosNavModes.js'
import { buildPosNavigation, isActiveSection } from '../lib/posNavigation.js'
import { usePosTheme } from './PosThemeScope.jsx'

const ICONS = { Armchair, BarChart3, CalendarCheck, CalendarClock, ChefHat, FileText, ListChecks, MonitorSmartphone, ReceiptText, Settings, ShoppingBag, Trash2, Users }
const PHONE_SLOTS = 4 // the bottom bar fits four sections and "Más"; the rest moves into the menu
const iconOf = (item) => ICONS[item.icon] ?? (item.path?.startsWith('/app/m/runly.catalog') ? Package : CircleDot)

const slot = 'group flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] md:w-full md:flex-none'
const tone = (active) => (active ? 'text-(--brand-primary-text) dark:text-(--brand-primary-on-dark)' : 'text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]')
const Pill = ({ icon: Icon, active }) => (
  <span className={cn('flex h-8 w-14 items-center justify-center rounded-full transition-colors', active ? 'bg-(--brand-soft)' : 'group-hover:bg-[hsl(var(--muted))]')}><Icon className="h-5 w-5" aria-hidden="true" /></span>
)

// The only navigation of the POS: a rail on the left, a bar at the bottom on phones. The ERP and the independent shell
// mount the same one, so opening any section never changes the frame around it.
// actions: what else the shell offers ({ id, label, icon, onSelect | to, pinned }); pinned ones also show on the rail.
export default function PosRail({ modules, loading = false, kiosk = false, actions = [] }) {
  const { session, userProfile } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  usePosTheme()
  const { modes, appointments } = usePosNavModes({ token: session?.access_token, companyId: activeCompanyId, userId: userProfile?.id })
  const { main, more } = buildPosNavigation(modules, { modes, appointments, kiosk })
  const phone = window.matchMedia('(max-width: 767px)').matches // a menu beside a full-width button opens off the screen
  const moreActive = more.some((i) => isActiveSection(i, pathname)) || (phone && main.slice(PHONE_SLOTS).some((i) => isActiveSection(i, pathname)))
  const menuItem = (item, className) => {
    const Icon = typeof item.icon === 'string' || !item.icon ? iconOf(item) : item.icon
    const active = item.path && isActiveSection(item, pathname)
    return (
      <DropdownMenuItem key={item.id} onSelect={() => (item.onSelect ? item.onSelect() : navigate(item.path ?? item.to))} aria-current={active ? 'page' : undefined} className={cn('min-h-11 gap-3', active && 'bg-(--brand-soft) font-semibold', className)}>
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />{item.label}
      </DropdownMenuItem>
    )
  }
  return (
    <nav aria-label="Punto de venta" data-pos-shell="rail" className="z-40 flex shrink-0 gap-1 max-md:h-(--pos-nav-h) md:z-20 border-t border-[hsl(var(--border))] bg-[hsl(var(--card))] px-2 pt-1.5 pb-[calc(0.375rem+var(--sab,0px))] md:w-26 md:flex-col md:overflow-y-auto md:border-r md:border-t-0 md:px-2 md:py-4">
      {loading && !main.length ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-13 flex-1 rounded-xl md:flex-none" />) : main.map((item, i) => {
        const active = isActiveSection(item, pathname)
        return (
          <Link key={item.id} to={item.path} aria-current={active ? 'page' : undefined} className={cn(slot, tone(active), i >= PHONE_SLOTS && 'max-md:hidden')}>
            <Pill icon={iconOf(item)} active={active} /><span className="max-w-full truncate">{item.short ? <><span className="md:hidden">{item.short}</span><span className="max-md:hidden">{item.label}</span></> : item.label}</span>
          </Link>
        )
      })}
      {(more.length > 0 || actions.length > 0 || main.length > PHONE_SLOTS) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(slot, tone(moreActive))}><Pill icon={LayoutGrid} active={moreActive} />Más</button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side={phone ? 'top' : 'right'} align={phone ? 'end' : 'start'} collisionPadding={8} className="w-60">
            {main.slice(PHONE_SLOTS).map((i) => menuItem(i, 'md:hidden'))}
            {more.map((i) => menuItem(i))}
            {more.length > 0 && actions.length > 0 && <DropdownMenuSeparator />}
            {actions.map((a) => menuItem(a))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <span className="hidden flex-1 md:block" />
      {actions.filter((a) => a.pinned).map((a) => (
        <button key={a.id} type="button" onClick={() => (a.onSelect ? a.onSelect() : navigate(a.to))} className={cn(slot, tone(false), 'max-md:hidden')}><Pill icon={a.icon} />{a.short ?? a.label}</button>
      ))}
    </nav>
  )
}
