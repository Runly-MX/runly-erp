import { StatusPill } from '@runly/ui'

export default function EnabledPill({ active }) {
  return <StatusPill tone={active ? 'success' : 'neutral'}>{active ? 'Activa' : 'Inactiva'}</StatusPill>
}
