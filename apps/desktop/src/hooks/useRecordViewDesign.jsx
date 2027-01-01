// "Personalizar vista" of one record screen: the company's saved view applied to
// the DETAIL blueprint, the RecordHeader action and the designer dialog.
import { useMemo, useState } from 'react'
import { DetailViewDesigner, applyDetailView } from '@runly/ui'
import { LayoutDashboard } from 'lucide-react'
import { useAuth } from '../auth/AuthProvider'
import { useDetailView } from './useDetailView.js'

const NO_FIELDS = []

export function useRecordViewDesign(viewKey, baseBlueprint, { canDesign, extraFields = NO_FIELDS } = {}) {
  const { userProfile } = useAuth()
  const allowed = Boolean(viewKey) && (canDesign ?? Boolean(userProfile?.isAdmin))
  const [open, setOpen] = useState(false)
  const { view, save, reset } = useDetailView(viewKey)
  const blueprint = useMemo(() => applyDetailView(baseBlueprint, view, extraFields), [baseBlueprint, view, extraFields])
  const action = allowed
    ? { key: 'design', label: 'Personalizar vista', icon: <LayoutDashboard className="h-4 w-4" />, placement: 'menu', onClick: () => setOpen(true) }
    : null
  const dialog = allowed ? (
    <DetailViewDesigner
      open={open}
      onOpenChange={setOpen}
      blueprint={baseBlueprint}
      view={view}
      extraFields={extraFields}
      saving={save.isPending || reset.isPending}
      onSave={(next) => save.mutate(next, { onSuccess: () => setOpen(false) })}
      onReset={() => reset.mutateAsync().then(() => setOpen(false)).catch(() => null)}
    />
  ) : null
  return { blueprint, view, open, action, dialog }
}
