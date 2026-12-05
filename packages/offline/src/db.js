import Dexie from 'dexie'

export class RunlyOfflineDatabase extends Dexie {
  constructor(name = 'runly-offline') {
    super(name)

    this.version(1).stores({
      offline_records: '[moduleKey+entityType+id], moduleKey, entityType, companyId, dirty, pulledAt',
      mutation_queue: 'id, status, moduleKey, entityType, queuedAt, companyId, userId',
      sync_state: '[moduleKey+entityType]',
      session_vault: 'id',
      conflicts: 'id, status, moduleKey, entityType, recordId, detectedAt',
      _query_cache: 'id',
    })

    this.version(2).stores({
      conflicts: 'id, status, moduleKey, entityType, recordId, detectedAt, mutationId',
    })

    // v3 (F01-A): the session vault kept access/refresh tokens in clear text and nothing ever read
    // them. Dropping the table deletes those tokens in every database as it is opened; the queue,
    // conflicts and read data are untouched. Supabase keeps the live session on its own.
    this.version(3).stores({ session_vault: null })
  }
}

// Singleton instance — created lazily so tests can create their own instances
let _db = null

export function db() {
  if (!_db) {
    _db = new RunlyOfflineDatabase()
  }
  return _db
}
