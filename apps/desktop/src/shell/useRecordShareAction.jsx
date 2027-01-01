import { useQuery } from '@tanstack/react-query'
import { PublicLinksPanel, buildApiHeaders } from '@runly/ui'

// Public links of a generated record, shown inside its "Compartir" dialog: the
// module's public resources for this entity that the user can manage (GET
// /modules/:key/public-resources).
export function useRecordShareAction({ moduleKey, entity, token, companyId, apiBaseUrl }) {
  const enabled = Boolean(moduleKey && entity && token && /^(custom|community)\./.test(moduleKey))

  const resourcesQuery = useQuery({
    queryKey: ['module-public-resources', moduleKey, entity, companyId],
    enabled,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const qs = new URLSearchParams({ entity })
      const res = await fetch(`${apiBaseUrl}/modules/${encodeURIComponent(moduleKey)}/public-resources?${qs}`, {
        headers: buildApiHeaders(token, companyId),
      })
      if (!res.ok) return []
      return (await res.json()).data ?? []
    },
  })

  const resources = enabled ? resourcesQuery.data ?? [] : []
  const shareContent = (record) => (resources.length && record?.id ? (
    <div className="space-y-6">
      {resources.map((resource) => (
        <PublicLinksPanel
          key={resource.key}
          title={resource.title}
          apiBaseUrl={apiBaseUrl}
          token={token}
          companyId={companyId}
          moduleKey={moduleKey}
          resource={resource.key}
          recordId={record.id}
        />
      ))}
    </div>
  ) : null)

  return { shareContent }
}
