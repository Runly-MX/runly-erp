import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppRouteGuard } from '../../app/AppRouteGuard.jsx'
import { ActiveCompanyGate, ActiveCompanyProvider } from '../../company/ActiveCompanyProvider.jsx'
import { RealtimeProvider } from '../../providers/RealtimeProvider.jsx'
import { POS_SHELL_HOME } from './posHost.js'

const PosShellLayout = lazy(() => import('./PosShellLayout.jsx'))
const ModuleOutlet = lazy(() => import('../../app/ModuleOutlet.jsx').then((m) => ({ default: m.ModuleOutlet })))
const PosDeviceScreen = lazy(() => import('../../modules/runly.pos/device/PosDeviceScreen.jsx'))
const PublicShell = lazy(() => import('../PublicShell.jsx').then((m) => ({ default: m.PublicShell })))

// What a POS host mounts INSTEAD of the ERP route tree. Only POS and catalog modules exist here; every other
// path lands on the POS home. This is defence in depth: the API's host guard and the user's permissions are the barrier.
export function PosShellRoutes() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/app/login" element={<AppRouteGuard mode="login" />} />
        <Route path="/app/p" element={<PublicShell />}>
          <Route path="pos/:link" element={<PosDeviceScreen />} />
        </Route>
        <Route element={<AppRouteGuard mode="access" />}>
          <Route element={<ActiveCompanyProvider><ActiveCompanyGate><RealtimeProvider><PosShellLayout /></RealtimeProvider></ActiveCompanyGate></ActiveCompanyProvider>}>
            <Route path="/app/m/:moduleKey/*" element={<ModuleOutlet />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to={POS_SHELL_HOME} replace />} />
      </Routes>
    </Suspense>
  )
}
