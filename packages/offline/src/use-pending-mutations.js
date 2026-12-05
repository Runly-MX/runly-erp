import { useState, useEffect } from 'react'
import { useOfflineContext } from './offline-provider.jsx'

const ACTIVE_STATUSES = ['PENDING', 'SYNCING', 'CONFLICT', 'FAILED', 'RECONCILE']
const POLL_INTERVAL_MS = 3000

export function usePendingMutations({ statuses = ACTIVE_STATUSES, enabled = true } = {}) {
  const ctx = useOfflineContext()
  const [mutations, setMutations] = useState([])

  useEffect(() => {
    if (!enabled || !ctx?.dbRef?.current) { setMutations([]); return }
    const db = ctx.dbRef.current
    let mounted = true

    async function load() {
      try {
        const items = await db.mutation_queue
          .where('status')
          .anyOf(statuses)
          .sortBy('queuedAt')
        if (mounted) setMutations(items)
      } catch (err) {
        console.warn('[runly/offline] load pending mutations failed', err?.message ?? err)
      }
    }

    load()
    const timer = setInterval(load, POLL_INTERVAL_MS)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [ctx?.dbRef, enabled, statuses.join()])

  return mutations
}
