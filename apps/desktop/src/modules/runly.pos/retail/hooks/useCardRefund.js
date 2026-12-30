import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { runly } from '../../../../lib/runly.js'

/** Payments charged on a connected terminal go back to the card by themselves; the refund keeps the reference this returns. */
export function useCardRefund(paymentIds, token) {
  const [manual, setManual] = useState({})
  const [error, setError] = useState(null)
  const [pending, setPending] = useState(false)
  const found = useQueries({ queries: paymentIds.map((id) => ({ queryKey: ['pos-card-refundable', id], queryFn: () => runly.posCards.refundable(id, token).then((r) => r.data.available), enabled: Boolean(token), staleTime: 60_000 })) })
  const at = (id) => found[paymentIds.indexOf(id)]
  const automatic = (id) => !manual[id] && at(id)?.data === true
  /** Returns { [paymentId]: reference }, or null when the money did not go back. Asking again never returns it twice. */
  async function run(list) {
    setError(null); setPending(true)
    const out = {}
    try {
      for (const { id, amount } of list) {
        try { out[id] = (await runly.posCards.refund(id, amount, token)).data.reference } catch (e) {
          // The provider said no (too old, for example): it is returned by hand and its reference is typed.
          if (e?.code === 'CARD_PROVIDER_REFUSED') setManual((m) => ({ ...m, [id]: true }))
          setError(e?.message ?? 'No se pudo devolver a la tarjeta.')
          return null
        }
      }
      return out
    } finally { setPending(false) }
  }
  return { automatic, checking: found.some((q) => q.isLoading), run, pending, error }
}
