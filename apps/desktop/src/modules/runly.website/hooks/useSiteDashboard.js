import { useQueries, useQuery } from '@tanstack/react-query'
import { useAuth } from '../../../auth/AuthProvider.jsx'
import { runly } from '../../../lib/runly.js'
import { buildAnalyticsQuery, resolveAnalyticsFilters } from '../../runly.growth/lib/growth-analytics.js'
import { websiteKeys, useSessionPermission, useWebsiteScope } from './useWebsite.js'

// Real signals for the Vista general. Nothing here stores or computes analytics: Growth owns that, the dashboard only
// reads its reports for the Growth property that mirrors this WebsiteSite (property.websiteSiteId === siteId).

// Server verdict on publishing the whole draft (same call the publish sheet makes). Read-only, so safe to run on view.
export function useReadiness(siteId, { enabled = true, pageIds = [] } = {}) {
  const { api, companyId, ready } = useWebsiteScope()
  return useQuery({
    queryKey: [...websiteKeys.site(companyId, siteId), 'readiness', pageIds.join(',')],
    queryFn: async ({ signal }) => (await api.preflight(siteId, { kind: 'builder', changes: { publishPageIds: pageIds, publishPostIds: [], unpublishPageIds: [], unpublishPostIds: [], includeThemeAndMenus: true } }, { signal })).data,
    enabled: ready && enabled && Boolean(siteId),
    staleTime: 30_000,
    retry: false,
  })
}

export function useFormsCount(siteId, enabled = true) {
  const { api, companyId, ready } = useWebsiteScope()
  return useQuery({
    queryKey: [...websiteKeys.site(companyId, siteId), 'forms-count'],
    queryFn: async ({ signal }) => ((await api.listForms(siteId, { signal })).data ?? []).length,
    enabled: ready && enabled && Boolean(siteId),
    staleTime: 30_000,
    retry: false,
  })
}

const REPORTS = ['overview', 'acquisition', 'content', 'conversions']
const LOADERS = {
  overview: (token, query) => runly.growth.getAnalyticsOverview(token, query),
  acquisition: (token, query) => runly.growth.getAnalyticsAcquisition(token, query),
  content: (token, query) => runly.growth.getAnalyticsContent(token, query),
  conversions: (token, query) => runly.growth.getAnalyticsConversions(token, query),
}

// status: no_permission | loading | unavailable (Growth off / failed) | no_property | ready.
// `days` is 7 | 30 | 90 (ranges end yesterday, like the Growth screen).
export function useSiteGrowth(siteId, days = 30) {
  const { session } = useAuth()
  const token = session?.access_token ?? null
  const { companyId } = useWebsiteScope()
  const permission = useSessionPermission('growth.analytics.read')
  const properties = useQuery({
    queryKey: ['website', companyId, 'growth-properties'],
    queryFn: () => runly.growth.listAnalyticsSites(token),
    enabled: Boolean(token && companyId && permission.allowed),
    staleTime: 5 * 60_000,
    retry: false,
  })
  const property = (properties.data?.data ?? []).find((item) => item.websiteSiteId === siteId) ?? null
  const query = buildAnalyticsQuery({ ...resolveAnalyticsFilters(new URLSearchParams({ range: String(days) })), siteId: property?.id ?? '', compare: true })
  const reports = useQueries({
    queries: REPORTS.map((report) => ({
      queryKey: ['website', companyId, 'growth', property?.id, report, query.from, query.to],
      queryFn: () => LOADERS[report](token, query),
      enabled: Boolean(token && property),
      staleTime: 60_000,
      retry: false,
    })),
  })
  const [overview, acquisition, content, conversions] = reports.map((item) => item.data?.data ?? null)
  let status = 'ready'
  if (!permission.allowed) status = 'no_permission'
  else if (properties.isPending) status = 'loading'
  else if (properties.isError) status = 'unavailable'
  else if (!property) status = 'no_property'
  else if (reports[0].isPending) status = 'loading'
  else if (reports[0].isError) status = 'unavailable'
  return { status, property, overview, acquisition, content, conversions, range: { from: query.from, to: query.to }, refetch: () => reports.forEach((item) => item.refetch()) }
}

// Sales of a store site from the Pedidos tables (server aggregate, same permission as the Pedidos tab) plus the
// returns waiting for an answer (customer requests of kind "return"). Bookings have no per-site aggregate yet.
export function useSiteSales(siteId, days = 30, enabled = true) {
  const { session } = useAuth()
  const token = session?.access_token ?? null
  const { companyId } = useWebsiteScope()
  const permission = useSessionPermission('website.orders.read')
  const on = Boolean(enabled && token && siteId && permission.allowed)
  const summary = useQuery({ queryKey: ['website', companyId, 'site', siteId, 'sales', days], queryFn: () => runly.website.getOrdersSummary(siteId, { days }, token), enabled: on, staleTime: 60_000, retry: false })
  const returns = useQuery({ queryKey: ['website', companyId, 'site', siteId, 'returns-open'], queryFn: () => runly.website.listCustomerRequests(siteId, { kind: 'return', status: 'open' }, token), enabled: on, staleTime: 60_000, retry: false })
  return { allowed: permission.allowed, summary: summary.data?.data ?? null, isPending: on && summary.isPending, isError: summary.isError, openReturns: returns.isSuccess ? (returns.data?.data ?? []).length : null, refetch: () => { summary.refetch(); returns.refetch() } }
}
