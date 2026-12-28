import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { Skeleton } from '@runly/ui'
import { Lock, LogOut, Maximize2, Minimize2 } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider.jsx'
import { useCan } from '../../auth/useCan.js'
import { useActiveCompany } from '../../company/ActiveCompanyProvider.jsx'
import { useRuntimeModules } from '../../app/useRuntimeModules.js'
import PosRail from '../../modules/runly.pos/components/PosRail.jsx'
import { buildPosNavigation, isActiveSection } from '../../modules/runly.pos/lib/posNavigation.js'
import { POS_SHELL_HOME, POS_SHELL_MODULES, isShellPathAllowed } from './posHost.js'
import { DEFAULT_LOCK_AFTER_MS, canExitKiosk, disableKiosk, enableKiosk, lockKiosk, readKiosk, shouldLock, unlockKiosk, writeKiosk } from './kiosk.js'
import { ExitKioskDialog, KioskLockScreen } from './PosKioskControls.jsx'
import { useAirflow } from './useAirflow.js'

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

  const modules = useMemo(() => POS_SHELL_MODULES.map((key) => moduleMap?.get?.(key)), [moduleMap])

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
  // In kiosk mode only the operating screens open; the first one is the landing page. Tables count as operating here
  // whatever the outlet serves: their screen explains itself, and the menu already hides them.
  if (kiosk.enabled && moduleMap) {
    const { main, more } = buildPosNavigation(modules, { modes: ['HYBRID'], appointments: true, kiosk: true })
    const open = [...main, ...more]
    if (open.length && !open.some((item) => isActiveSection(item, location.pathname))) return <Navigate to={open[0].path} replace />
  }

  const actions = [
    ...(kiosk.enabled
      ? [{ id: 'lock', label: 'Bloquear', icon: Lock, onSelect: () => update(lockKiosk(kiosk)), pinned: true }, { id: 'exit-kiosk', label: 'Salir del kiosco', icon: Minimize2, onSelect: () => setExitOpen(true) }]
      : [{ id: 'kiosk', label: 'Modo kiosco', icon: Maximize2, onSelect: () => { lastActivity.current = Date.now(); update(enableKiosk({ ...kiosk, lockAfterMs: kiosk.lockAfterMs ?? DEFAULT_LOCK_AFTER_MS })) } }]),
    { id: 'logout', label: 'Cerrar sesión', short: kiosk.enabled ? undefined : 'Salir', icon: LogOut, onSelect: () => logout(), pinned: true },
  ]

  return (
    <div className="flex h-dvh flex-col-reverse overflow-hidden bg-[hsl(var(--background))] pt-[var(--sat,0px)] text-[hsl(var(--foreground))] md:flex-row">
      {kiosk.locked && <KioskLockScreen company={activeCompany?.name} operator={operator} email={email} onUnlock={() => update(unlockKiosk(kiosk))} onSwitchOperator={async () => { update(unlockKiosk(kiosk)); await logout() }} />}
      <PosRail modules={modules} loading={isPending} kiosk={kiosk.enabled} actions={actions} />
      {/* The page never scrolls: the sale screen splits catalog and cart into their own scroll regions, other screens scroll here. */}
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <Suspense fallback={<Skeleton className="m-6 h-64" />}><Outlet /></Suspense>
      </main>
      <ExitKioskDialog open={exitOpen} onOpenChange={setExitOpen} email={email} canExit={canExitKiosk(() => canAdmin)} onExit={() => { setExitOpen(false); update(disableKiosk(kiosk)) }} />
    </div>
  )
}
