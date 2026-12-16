import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../auth/AuthProvider'
import { runly } from '../../../lib/runly'

const clean = (f) => Object.fromEntries(Object.entries(f ?? {}).filter(([, v]) => v !== '' && v != null))

// report: a runly.posAnalytics method name. The query key carries every filter, so a filter change refetches and nothing is shared across filters.
export function useAnalytics(report, filters, enabled = true) {
  const { session } = useAuth()
  const token = session?.access_token
  return useQuery({
    queryKey: ['pos', 'analytics', report, typeof filters === 'string' ? filters : clean(filters)],
    queryFn: () => runly.posAnalytics[report](typeof filters === 'string' ? filters : clean(filters), token),
    select: (res) => res?.data ?? res,
    enabled: Boolean(token) && enabled,
    staleTime: 60 * 1000,
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey?.[2] === report ? prev : undefined), // keep the page while filtering/paging the SAME report; never lend another report's rows
  })
}

export async function downloadReport(query, token) {
  const blob = await runly.posAnalytics.exportReport(clean(query), token)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `analitica-${query.report}-${query.from}-${query.to}.${query.format}`
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
