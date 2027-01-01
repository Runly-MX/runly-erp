import { StatusCounters } from '@runly/ui'
import { ADMIN_STATUSES } from '../lib/admin-status.js'

// Counters of the inventory list: total plus one per administrative status with
// its share of the total. `onSelect(adminStatus | 'all')` lets the list filter
// by one; `active` is the current filter.
export function InventoryAdminKpis({ summary, isLoading, active = null, onSelect = null }) {
  const total = summary?.total ?? 0
  const items = [
    { value: 'all', label: 'Total', count: total, color: 'var(--brand-primary)' },
    ...ADMIN_STATUSES.map((s) => {
      const count = summary?.byAdminStatus?.[s.value] ?? 0
      return { value: s.value, label: s.label, color: s.color, count, percent: total ? Math.round((count / total) * 100) : null }
    }),
  ]
  return <StatusCounters items={items} active={active} onSelect={onSelect ?? undefined} isLoading={isLoading} skeletonCount={ADMIN_STATUSES.length + 1} />
}
