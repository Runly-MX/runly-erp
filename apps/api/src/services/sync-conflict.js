// Optimistic concurrency for offline updates (F01-B). An offline UPDATE carries the record version it was
// based on (`baseVersion`, the record's updatedAt) and the values it saw for the fields it sends (`base`).
// Nothing is overwritten silently: a different server version either proves the change is already there,
// merges into disjoint fields where the resource allows it, or becomes a conflict a person resolves.

// Bookkeeping keys of nested rows (contact channels, addresses, persons): they change on every rewrite
// and say nothing about what a person edited.
const VOLATILE_KEYS = new Set(['id', 'companyId', 'contactId', 'createdAt', 'updatedAt', 'sortOrder', 'rowVersion'])

function normalize(value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim()
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(normalize)
  if (typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (VOLATILE_KEYS.has(key)) continue
      const v = normalize(value[key])
      if (v !== null) out[key] = v
    }
    return out
  }
  return value
}

export function sameValue(a, b) {
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b))
}

// Records with a database-managed revision (contacts, F01-C) use it: every writer moves it, two changes in
// the same millisecond differ. Others fall back to updatedAt (only reliable for Prisma writes).
export function versionOf(row) {
  if (Number.isInteger(row?.rowVersion)) return `r:${row.rowVersion}`
  const at = row?.updatedAt
  if (!at) return null
  return at instanceof Date ? at.toISOString() : new Date(at).toISOString()
}

// A base version queued before F01-C is an updatedAt ISO string: compared with updatedAt, as it was then.
function sameVersion(baseVersion, current, currentVersion) {
  if (String(baseVersion).startsWith('r:')) return baseVersion === currentVersion
  const at = current?.updatedAt
  return Boolean(at) && new Date(at).toISOString() === new Date(baseVersion).toISOString()
}

// Returns one of:
//   { action: 'apply', payload }                 version unchanged: apply as sent
//   { action: 'apply', payload, merged: true }   server changed other fields only, resource allows merging
//   { action: 'already-applied' }                server already holds exactly these values (a resend)
//   { action: 'conflict', reason, fields }       NO_BASE | DELETED | CHANGED
export function decideUpdate({ payload, base, baseVersion, current, mergeable = false }) {
  const keys = Object.keys(payload ?? {})
  const currentVersion = versionOf(current)
  if (baseVersion && sameVersion(baseVersion, current, currentVersion)) return { action: 'apply', payload }
  const changed = keys.filter((key) => !base || !(key in base) || !sameValue(payload[key], base[key]))
  if (changed.every((key) => sameValue(current?.[key], payload[key]))) return { action: 'already-applied' }
  // Without the version it started from, no one can tell what the change would overwrite.
  if (!baseVersion || !base) return { action: 'conflict', reason: 'NO_BASE', fields: changed }
  if (current?.enabled === false && base.enabled !== false) return { action: 'conflict', reason: 'DELETED', fields: changed }
  const clash = changed.filter((key) => !sameValue(current?.[key], base[key]))
  if (mergeable && clash.length === 0) {
    return { action: 'apply', merged: true, payload: Object.fromEntries(changed.map((key) => [key, payload[key]])) }
  }
  return { action: 'conflict', reason: 'CHANGED', fields: clash.length ? clash : changed }
}
