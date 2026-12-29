import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useAuth } from '../../../auth/AuthProvider'
import { useActiveCompany } from '../../../company/ActiveCompanyProvider'
import { runly } from '../../../lib/runly'

const EMPTY = { outlets: [], terminals: [], paymentMethods: [], deleted: [] }

// What the administration manages: unlike the operating lists it also has what is switched off and what can be recovered.
export function usePosPlaces() {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const token = session?.access_token
  const query = useQuery({
    queryKey: ['pos', 'places', activeCompanyId, token],
    queryFn: () => runly.pos.places.list(token),
    enabled: Boolean(token && activeCompanyId),
  })
  return { ...query, places: query.data?.data ?? EMPTY }
}

export function usePlaceDeletion(kind, id) {
  const { session } = useAuth()
  const token = session?.access_token
  return useQuery({
    queryKey: ['pos-place-deletion', kind, id, token],
    queryFn: async () => (await runly.pos.places.deletion(kind, id, token)).data,
    enabled: Boolean(token && id),
    staleTime: 0,
    gcTime: 0,
  })
}

export function usePlaceAction() {
  const { session } = useAuth()
  const token = session?.access_token
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ action, kind, id, immediate, confirmation }) => action === 'restore' ? runly.pos.places.restore(kind, id, token) : runly.pos.places.remove(kind, id, { immediate, confirmation }, token),
    onSuccess: (_, { action, name, immediate }) => {
      toast.success(action === 'restore' ? `${name} está de vuelta` : immediate ? `${name} se eliminó` : `${name} se eliminó. Tienes 7 días para recuperarlo`)
      // Branches, registers and payment methods feed the menu, the register and the connected registers.
      for (const key of ['pos', 'pos-nav-modes', 'pos-retail-context', 'pos-commercial', 'pos-device-links']) qc.invalidateQueries({ queryKey: [key] })
    },
    // A refused deletion is explained inside its dialog.
    onError: (err, { action }) => { if (action === 'restore') toast.error(err?.message ?? 'No se pudo recuperar') },
  })
}
