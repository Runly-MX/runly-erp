import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Button, Skeleton } from '@runly/ui'
import { BadgeDollarSign, BarChart3, Boxes, CalendarCheck, CalendarClock, Armchair, ChefHat, FileText, Lock, LogOut, Maximize2, ReceiptText, Settings, Store, Users } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider.jsx'
import { useCan } from '../../auth/useCan.js'
import { useActiveCompany } from '../../company/ActiveCompanyProvider.jsx'
import { useRuntimeModules } from '../../app/useRuntimeModules.js'
import { buildPosShellNav, isShellPathAllowed } from './posShellNav.js'
import { POS_SHELL_HOME, getPosHost } from './posHost.js'
import { DEFAULT_LOCK_AFTER_MS, canExitKiosk, disableKiosk, enableKiosk, lockKiosk, readKiosk, shouldLock, unlockKiosk, writeKiosk } from './kiosk.js'
import { ExitKioskDialog, KioskLockScreen } from './PosKioskControls.jsx'
import { useAirflow } from './useAirflow.js'

const ICONS = { BadgeDollarSign, BarChart3, Boxes, CalendarCheck, CalendarClock, Armchair, ChefHat, FileText, ReceiptText, Settings, Users }
const OPERATING = new Set(['Ventas', 'Restaurante'])

// The independent Runly POS shell: brand, company, commercial navigation by permission, kiosk mode. It mounts only
// the POS and catalog modules (isShellPathAllowed); the API enforces the same limits regardless of this menu.
export default function PosShellLayout() {
  const location = useLocation()
  const { session, userProfile, logout } = useAuth()
  const { activeCompany } = useActiveCompany()
  const { moduleMap, isPending } = useRuntimeModules()
  const canAdmin = useCan('pos.settings.manage')
  const [kiosk, setKiosk] = useState(() => readKiosk())
  const [exitOpen, setExitOpen] = useState(false)
  const lastActivity = useRef(Date.now())
  const update = useCallback((next) => setKiosk(writeKiosk(next)), [])
  useAirflow()

  const nav = useMemo(() => buildPosShellNav(moduleMap), [moduleMap])
  const visible = kiosk.enabled ? nav.filter((item) => OPERATING.has(item.section)) : nav

  useEffect(() => {
    if (!kiosk.enabled) return undefined
    const touch = () => { lastActivity.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'touchstart']
    events.forEach((name) => window.addEventListener(name, touch, { passive: true }))
    const timer = setInterval(() => { if (shouldLock({ state: kiosk, lastActivityAt: lastActivity.current, now: Date.now() })) update(lockKiosk(kiosk)) }, 5000)
    return () => { events.forEach((name) => window.removeEventListener(name, touch)); clearInterval(timer) }
  }, [kiosk, update])

  if (!isShellPathAllowed(location.pathname)) return <Navigate to={POS_SHELL_HOME} replace />
  const email = session?.user?.email
  const operator = userProfile?.displayName ?? email
  // In kiosk mode only the operating screens are reachable from the menu; the first one is the landing page.
  if (kiosk.enabled && visible.length && !visible.some((item) => location.pathname.startsWith(item.path))) return <Navigate to={visible[0].path} replace />

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[hsl(var(--background))] text-[hsl(var(--foreground))]">
      {kiosk.locked && <KioskLockScreen company={activeCompany?.name} operator={operator} email={email} onUnlock={() => update(unlockKiosk(kiosk))} onSwitchOperator={async () => { update(unlockKiosk(kiosk)); await logout() }} />}
      <header data-pos-shell="header" className="z-30 shrink-0 border-b border-[hsl(var(--border))] bg-[hsl(var(--card))]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-(--brand-primary) text-(--brand-primary-foreground)"><Store className="h-5 w-5" aria-hidden="true" /></span>
            <div className="leading-tight"><p className="text-sm font-bold">Runly POS</p><p className="text-xs text-[hsl(var(--muted-foreground))]">{activeCompany?.name ?? getPosHost()?.company?.name ?? ''}</p></div>
          </div>
          <div className="flex items-center gap-1">
            <span className="hidden text-sm text-[hsl(var(--muted-foreground))] md:inline">{operator}</span>
            {kiosk.enabled
              ? <Button type="button" variant="ghost" size="sm" onClick={() => update(lockKiosk(kiosk))}><Lock className="mr-1.5 h-4 w-4" aria-hidden="true" />Bloquear</Button>
              : <Button type="button" variant="ghost" size="sm" onClick={() => { lastActivity.current = Date.now(); update(enableKiosk({ ...kiosk, lockAfterMs: kiosk.lockAfterMs ?? DEFAULT_LOCK_AFTER_MS })) }}><Maximize2 className="mr-1.5 h-4 w-4" aria-hidden="true" />Modo kiosco</Button>}
            {kiosk.enabled && <Button type="button" variant="ghost" size="sm" onClick={() => setExitOpen(true)}>Salir del kiosco</Button>}
            <Button type="button" variant="ghost" size="sm" onClick={() => logout()}><LogOut className="mr-1.5 h-4 w-4" aria-hidden="true" />Cerrar sesión</Button>
          </div>
        </div>
        <nav aria-label="Secciones del punto de venta" className="flex gap-1 overflow-x-auto px-3 pb-2">
          {isPending ? <Skeleton className="h-8 w-64" /> : visible.map((item) => {
            const Icon = ICONS[item.icon] ?? Store
            return (
              <NavLink key={item.key} to={item.path} title={item.section} className={({ isActive }) => `flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-[hsl(var(--muted))] text-[hsl(var(--foreground))]' : 'text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))]'}`}>
                <Icon className="h-4 w-4" aria-hidden="true" /><span>{item.label}</span>
              </NavLink>
            )
          })}
        </nav>
      </header>
      {/* The page never scrolls: the sale screen splits catalog and cart into their own scroll regions, other screens scroll here. */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <Suspense fallback={<Skeleton className="m-6 h-64" />}><Outlet /></Suspense>
      </main>
      <ExitKioskDialog open={exitOpen} onOpenChange={setExitOpen} email={email} canExit={canExitKiosk(() => canAdmin)} onExit={() => { setExitOpen(false); update(disableKiosk(kiosk)) }} />
    </div>
  )
}
