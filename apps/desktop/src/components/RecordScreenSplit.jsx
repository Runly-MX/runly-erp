// The list beside the open record, for detail screens that do not use RunlyCrudView.
// Keep it outside the loading / not-found branches so the list keeps its scroll.
import { useNavigate } from 'react-router-dom'
import { RecordSplitView, RecordListPane } from '@runly/ui'
import { useAuth } from '../auth/AuthProvider'
import { useActiveCompany } from '../company/ActiveCompanyProvider'
import { getApiUrl } from '../lib/runtimeConfig.js'

export function RecordScreenSplit({ blueprint, storageKey, listPath, activeId, refreshSignal = 0, children }) {
  const { session } = useAuth()
  const { activeCompanyId } = useActiveCompany()
  const navigate = useNavigate()
  const recordHref = (id) => `${listPath}/${id}`
  return (
    <RecordSplitView
      storageKey={storageKey}
      pane={(onHide) => (
        <RecordListPane
          key={activeCompanyId}
          // The record keeps its own padding (full-bleed header); the list gets the left one.
          className="ml-4 md:ml-6"
          blueprint={blueprint}
          token={session?.access_token}
          companyId={activeCompanyId}
          apiBaseUrl={getApiUrl()}
          activeId={activeId}
          recordHref={recordHref}
          // Replace: Back returns to the list, not to the previous record.
          onSelect={(id) => navigate(recordHref(id), { replace: true })}
          onHide={onHide}
          refreshSignal={refreshSignal}
        />
      )}
    >
      {children}
    </RecordSplitView>
  )
}
