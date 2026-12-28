import { useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { runly } from '../../../lib/runly.js'
import { navModes } from '../lib/posNavigation.js'
import { readSelection, subscribeSelection } from '../retail/lib/posSelection.js'

// What the business decides about the POS menu: outlet modes and the appointments switch.
export function usePosNavModes({ token, companyId, userId }) {
  const query = useQuery({
    queryKey: ['pos-nav-modes', companyId, token],
    queryFn: () => runly.commerce.context({}, token),
    enabled: Boolean(token && companyId),
    staleTime: 60_000,
    retry: 1,
  })
  const outletId = useSyncExternalStore(subscribeSelection, () => readSelection(userId, companyId).outletId)
  const data = query.data?.data
  return { modes: navModes(data?.outlets, outletId), appointments: Boolean(data?.appointmentsEnabled) }
}
