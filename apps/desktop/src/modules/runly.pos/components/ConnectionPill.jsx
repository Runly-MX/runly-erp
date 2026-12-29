import { CloudAlert, Wifi, WifiOff } from 'lucide-react'
import { StatusPill } from '@runly/ui'
import { useConnection } from '../hooks/useConnection.js'

const STATES = {
  online: { tone: 'success', icon: Wifi, label: 'En línea', title: 'Conectado con Runly' },
  unreachable: { tone: 'warning', icon: CloudAlert, label: 'Sin respuesta', title: 'Hay red, pero Runly no contesta. Se vuelve a intentar solo.' },
  offline: { tone: 'danger', icon: WifiOff, label: 'Sin conexión', title: 'Este equipo no tiene internet' },
}

/** Connection of the operating screens: green, amber or red, always with its words. */
export default function ConnectionPill() {
  const state = useConnection()
  const { label, ...view } = STATES[state]
  return <span role="status" data-connection={state} className="inline-flex"><StatusPill {...view}>{label}</StatusPill></span>
}
