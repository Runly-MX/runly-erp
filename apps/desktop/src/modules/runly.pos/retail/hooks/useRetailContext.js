// apps/desktop/src/modules/runly.pos/retail/hooks/useRetailContext.js
import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { runly } from '../../../../lib/runly.js'
import { withReadTimeout } from '../lib/retailErrors.js'
import { readSelection, writeSelection } from '../lib/posSelection.js'

// C0 context for the selected outlet/terminal. The selection is an explicit
// choice saved per user + company; C0 validates it on every load and a 404
// clears it (never falls back to the first outlet or terminal).
export function useRetailContext({ token, companyId, userId }) {
  const queryClient = useQueryClient()
  const [selection, setSelection] = useState(() => readSelection(userId, companyId))
  const [notice, setNotice] = useState(null)

  useEffect(() => { setSelection(readSelection(userId, companyId)) }, [userId, companyId])

  const query = useQuery({
    queryKey: ['pos-retail-context', companyId, selection.outletId, selection.terminalId, token],
    queryFn: () => withReadTimeout(runly.commerce.context({
      ...(selection.outletId ? { outletId: selection.outletId } : {}),
      ...(selection.outletId && selection.terminalId ? { terminalId: selection.terminalId } : {}),
    }, token)),
    enabled: Boolean(token && companyId),
    staleTime: 15_000,
    retry: (count, error) => ![401, 403, 404].includes(error?.status) && error?.code !== 'READ_TIMEOUT' && count < 1, // the person is waiting: say it fast, retry is one tap
  })

  useEffect(() => {
    if (query.error?.status !== 404) return
    setNotice('La caja guardada ya no está disponible. Elige otra.')
    const cleared = { outletId: null, terminalId: null }
    writeSelection(userId, companyId, cleared)
    setSelection(cleared)
  }, [query.error, userId, companyId])

  const choose = useCallback((next) => {
    setNotice(null)
    writeSelection(userId, companyId, next)
    setSelection(next)
  }, [userId, companyId])

  return {
    context: query.data?.data ?? null,
    isPending: query.isPending,
    error: query.error?.status === 404 ? null : query.error,
    refetch: query.refetch,
    selection,
    notice,
    chooseOutlet: (outletId) => choose({ outletId, terminalId: null }),
    chooseTerminal: (terminalId) => choose({ outletId: selection.outletId, terminalId }),
    changeCaja: () => choose({ outletId: null, terminalId: null }),
    invalidate: () => queryClient.invalidateQueries({ queryKey: ['pos-retail-context', companyId] }),
  }
}
