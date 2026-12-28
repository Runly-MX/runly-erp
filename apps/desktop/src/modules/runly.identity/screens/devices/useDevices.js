import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../../auth/AuthProvider'
import { useActiveCompany } from '../../../../company/ActiveCompanyProvider'
import { runly } from '../../../../lib/runly'

export function useSession() {
  const { session, userProfile } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const permissions = userProfile?.permissions ?? []
  const can = (key) => Boolean(userProfile?.isAdmin || permissions.includes(key))
  return { token: session?.access_token, companyId: activeCompanyId, can }
}

export const listOf = (query) => query.data?.data ?? (Array.isArray(query.data) ? query.data : [])

/** Outlets, registers, folio series and what each register delivered: shared by the cards, the detail and the wizard. */
export function useRegisters() {
  const { token, companyId, can } = useSession()
  const enabled = Boolean(token && companyId && can('pos.admin.read'))
  const outlets = useQuery({ queryKey: ['pos-commercial', 'outlets', companyId], queryFn: () => runly.pos.listOutlets(token), enabled })
  const terminals = useQuery({ queryKey: ['pos-commercial', 'terminals', companyId], queryFn: () => runly.pos.listTerminals(token), enabled })
  const series = useQuery({ queryKey: ['pos-commercial', 'series', companyId], queryFn: () => runly.posCommercial.listSeries({}, token), enabled })
  const sync = useQuery({ queryKey: ['pos-sync', 'terminals', companyId], queryFn: () => runly.posCommercial.syncTerminals(token), enabled, refetchInterval: 30_000 })
  return {
    outlets: listOf(outlets), terminals: listOf(terminals), series: series.data ? listOf(series) : null, sync: listOf(sync),
    loading: enabled && [outlets, terminals, series].some((q) => q.isLoading),
  }
}
