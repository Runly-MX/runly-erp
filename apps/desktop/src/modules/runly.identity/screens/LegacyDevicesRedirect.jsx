// Cajas conectadas, the sale receipt and the Ticket Designer moved from Identidad to Punto de venta. Old links land there;
// whoever manages devices without access to the POS keeps the screen here.
import { Navigate, useLocation } from 'react-router-dom'
import { useSession } from './devices/useDevices.js'
import DevicesScreen from './DevicesScreen.jsx'

const POS = '/app/m/runly.pos/pos'

export default function LegacyDevicesRedirect() {
  const { can } = useSession()
  const { pathname, search } = useLocation()
  const rest = pathname.replace(/^.*\/identity\//, '')
  if (rest === 'devices' && !can('pos.access')) return <DevicesScreen />
  const to = rest === 'devices' ? 'cajas-conectadas' : rest.replace(/^receipt-designs/, 'admin/comprobante/disenos').replace(/^receipt$/, 'admin/comprobante')
  return <Navigate to={`${POS}/${to}${search}`} replace />
}
