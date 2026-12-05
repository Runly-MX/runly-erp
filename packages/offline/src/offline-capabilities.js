// Offline capability contract (F01-B). One entry per resource (module + entity) that a device may keep a
// copy of. Anything not listed here is ONLINE_ONLY: not downloaded, not served locally, never queued.
//
//   read:        OFFLINE_READ: list/detail served from the device when the instance is unreachable.
//   write:       OFFLINE_WRITE operations queued while unreachable (each needs a version-checked push
//                handler on the server, see apps/api/src/services/sync-push-service.js).
//   conflict:    'version' (any concurrent change is a conflict) or 'version-merge' (disjoint fields merge).
//   permission:  permission base; `<base>.read` gates the local copy, `<base>.update` the conflict actions.
//   maxAgeMs:    the local copy is not shown once its last complete download is older than this.
//   omitted:     fields the server never sends to devices (data minimization); shown as not available.
//   runtimes:    'web' (IndexedDB in browser, PWA and the current native host) and/or 'native' (ADR-04).
// LOCAL_AUTONOMOUS (operating without any server, e.g. the attendance kiosk) is out of this registry.
const DAY = 24 * 60 * 60 * 1000

export const OFFLINE_RESOURCES = [
  {
    moduleKey: 'runly.contacts', entityType: 'contact', permission: 'contacts.contacts',
    read: true, write: ['CREATE', 'UPDATE'], conflict: 'version-merge', maxAgeMs: 7 * DAY, runtimes: ['web'],
    writeRoutes: [
      { pattern: /^\/contacts$/, method: 'POST', operation: 'CREATE' },
      { pattern: /^\/contacts\/([^/?#]+)$/, method: 'PUT', operation: 'UPDATE' },
    ],
  },
  {
    moduleKey: 'runly.hr', entityType: 'employee', permission: 'hr.employee',
    read: true, write: [], conflict: 'version', maxAgeMs: 3 * DAY, runtimes: ['web'],
    omitted: ['personalEmail', 'phone', 'emergencyContactName', 'emergencyContactPhone', 'notesMarkdown', 'metadata', 'terminationDate'],
  },
  { moduleKey: 'runly.hr', entityType: 'department', permission: 'hr.department', read: true, write: [], conflict: 'version', maxAgeMs: 7 * DAY, runtimes: ['web'] },
  { moduleKey: 'runly.hr', entityType: 'job_title', permission: 'hr.job_title', read: true, write: [], conflict: 'version', maxAgeMs: 7 * DAY, runtimes: ['web'] },
  // Calendar keeps its own local reads (useCalendarData); no age limit, as before F01-B.
  { moduleKey: 'runly.calendar', entityType: 'calendar', permission: 'calendar.calendars', read: true, write: [], conflict: 'version', maxAgeMs: null, runtimes: ['web'] },
  { moduleKey: 'runly.calendar', entityType: 'event', permission: 'calendar.events', read: true, write: [], conflict: 'version', maxAgeMs: null, runtimes: ['web'] },
]

export function findResource(moduleKey, entityType) {
  return OFFLINE_RESOURCES.find((r) => r.moduleKey === moduleKey && r.entityType === entityType) ?? null
}

// A queueable write route for (path, method), or null: only declared OFFLINE_WRITE operations.
export function matchWriteRoute(path, method) {
  const cleanPath = String(path).split('?')[0].replace(/\/+$/, '')
  const upper = String(method ?? 'GET').toUpperCase()
  for (const resource of OFFLINE_RESOURCES) {
    for (const route of resource.writeRoutes ?? []) {
      if (route.method !== upper || !resource.write.includes(route.operation)) continue
      const match = cleanPath.match(route.pattern)
      if (match) return { resource, operation: route.operation, recordId: match[1] ?? null }
    }
  }
  return null
}

// Version an offline write starts from; must match apps/api/src/services/sync-conflict.js versionOf().
export function recordVersion(data) {
  if (Number.isInteger(data?.rowVersion)) return `r:${data.rowVersion}`
  return data?.updatedAt ?? null
}

export function hasPermission(session, key) {
  const profile = session?.userProfile
  return Boolean(profile?.isAdmin || (profile?.permissions ?? []).includes(key))
}
