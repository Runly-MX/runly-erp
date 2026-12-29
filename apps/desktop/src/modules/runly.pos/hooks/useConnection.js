import { useQuery } from '@tanstack/react-query'
import { getApiUrl } from '../../../lib/runtimeConfig.js'
import { useOnline } from './useOnline.js'

const TIMEOUT = 8_000

// What the person sees about the connection: 'online' only when Runly answered, 'unreachable' when there is network but
// two checks in a row failed, 'offline' without network. It only informs: what blocks an operation is still useOnline().
export function useConnection() {
  const online = useOnline()
  const { isError } = useQuery({
    queryKey: ['pos-connection'],
    queryFn: async () => { if (!(await fetch(`${getApiUrl()}/health`, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT) })).ok) throw new Error('sin respuesta'); return true },
    enabled: online,
    networkMode: 'always',
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: 1,
    retryDelay: 2_000,
    staleTime: 10_000,
    gcTime: 0,
  })
  return !online ? 'offline' : isError ? 'unreachable' : 'online'
}
