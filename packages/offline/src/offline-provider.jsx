import { createContext, useContext, useEffect, useRef } from 'react'
import { onlineManager } from '@tanstack/react-query'
import { RunlyOfflineDatabase } from './db.js'
import { OnlineDetector } from './online-detector.js'
import { offlineDatabaseName } from './offline-scope.js'
import { SyncEngine } from './sync-engine.js'
import { createOfflineTransport } from './offline-transport.js'
import { useOfflineStore } from './offline-store.js'
import { OFFLINE_MODULES } from './offline-modules.js'
import { LedgerSQLiteStore, isTauriAvailable } from './ledger-sqlite.js'
import { LedgerSyncAdapter } from './ledger-sync-adapter.js'
import { createDatabaseLifecycle } from './database-lifecycle.js'
import { sweepOfflineDatabases, takeOfflineWipeRequest, wipeOfflineReadData } from './identity-wipe.js'

const INITIAL_SYNC_DELAY_MS = 4000
const CONTINUE_SYNC_DELAY_MS = 15_000
const PULL_INTERVAL_MS = 10 * 60 * 1000 // 10 minutes
const LEDGER_MODULE_KEY = 'runly.ledger'

const OfflineContext = createContext(null)

export function OfflineProvider({ children, apiBaseUrl, onTransportReady, session }) {
  const sessionRef = useRef(session)
  useEffect(() => { sessionRef.current = session }, [session])
  const companyId = session?.companyId
  const userId = session?.userProfile?.id
  const detectorRef = useRef(null)
  const dbRef = useRef(null)
  const engineRef = useRef(null)
  const intervalRef = useRef(null)
  const ledgerStoreRef = useRef(null)
  const ledgerSyncAdapterRef = useRef(null)

  const setOnline = useOfflineStore((s) => s.setOnline)
  const setLastSyncAt = useOfflineStore((s) => s.setLastSyncAt)
  const setSyncing = useOfflineStore((s) => s.setSyncing)
  const setCounts = useOfflineStore((s) => s.setCounts)
  const setSyncError = useOfflineStore((s) => s.setSyncError)
  const setPullIncomplete = useOfflineStore((s) => s.setPullIncomplete)
  const setControls = useOfflineStore((s) => s.setControls)

  useEffect(() => {
    const databaseName = offlineDatabaseName({ apiBaseUrl, userId, companyId })
    if (!databaseName) return
    const database = new RunlyOfflineDatabase(databaseName)
    dbRef.current = database
    const lifecycle = createDatabaseLifecycle(database, (err) => {
      console.warn('[runly/offline] IndexedDB failed to open - offline features unavailable', err)
    })
    let ledgerStore = null
    let ledgerSyncAdapter = null
    // Databases of other identities are never kept for the next user of this device.
    sweepOfflineDatabases({ apiBaseUrl, shouldWipe: (owner) => owner !== userId }).catch(() => {})

    const getSession = async () => {
      const current = sessionRef.current
      return lifecycle.isActive() && current?.companyId === companyId && current?.userProfile?.id === userId ? current : null
    }
    const getToken = async () => (await getSession())?.accessToken ?? null
    const engine = new SyncEngine({
      db: database,
      apiBaseUrl,
      getToken,
      companyId,
    })
    engineRef.current = engine

    const transport = createOfflineTransport({
      db: database,
      getSession,
    })

    if (onTransportReady) {
      onTransportReady(transport)
    }

    async function updatePendingCount() {
      try {
        const counts = await transport.mutationQueue.getCounts()
        if (lifecycle.isActive()) setCounts(counts)
        return counts
      } catch (err) {
        console.warn('[runly/offline] getPendingCount failed', err?.message ?? err)
      }
    }

    async function disposeLedgerRuntime() {
      const previousStore = ledgerStore
      if (ledgerSyncAdapterRef.current === ledgerSyncAdapter) ledgerSyncAdapterRef.current = null
      if (ledgerStoreRef.current === previousStore) ledgerStoreRef.current = null
      ledgerSyncAdapter = null
      ledgerStore = null
      if (previousStore) {
        await previousStore.close().catch(() => {})
      }
    }

    async function ensureLedgerRuntime() {
      if (!isTauriAvailable()) return null

      const session = await getSession()
      if (!lifecycle.isActive()) return null
      const companyId = session?.companyId ?? null

      if (!companyId) {
        await disposeLedgerRuntime()
        return null
      }

      if (ledgerStore?.companyId === companyId && ledgerSyncAdapter) {
        return ledgerSyncAdapter
      }

      await disposeLedgerRuntime()

      if (!lifecycle.isActive()) return null
      ledgerStore = new LedgerSQLiteStore({ companyId, userId })
      await ledgerStore.open()
      if (!lifecycle.isActive()) return null

      ledgerSyncAdapter = new LedgerSyncAdapter({
        db: database,
        apiBaseUrl,
        getToken,
        companyId,
        ledgerStore,
      })

      ledgerStoreRef.current = ledgerStore
      ledgerSyncAdapterRef.current = ledgerSyncAdapter
      return ledgerSyncAdapter
    }

    let continueTimer = null

    function runSync() {
      return lifecycle.run(async (isActive) => {
        setSyncing(true)
        try {
          let ledgerSyncAdapter = null
          if (isTauriAvailable()) {
            try {
              ledgerSyncAdapter = await ensureLedgerRuntime()
            } catch (err) {
              console.warn('[runly/offline] Ledger SQLite unavailable - runly.ledger stays online-only', err?.message ?? err)
            }
          }

          // Push first, then pull so the server sees our changes before we refresh.
          if (!isActive()) return
          let pushError = null
          await engine.push().catch((err) => {
            pushError = err
            console.warn('[runly/offline] Push failed', err?.message ?? err)
          })
          if (!isActive()) return
          const pullResult = await engine.pull({ modules: OFFLINE_MODULES.filter((moduleKey) => moduleKey !== LEDGER_MODULE_KEY) })
          if (!isActive()) return
          // Not complete (page cap or stalled cursor): continue from the saved cursor soon, and do not report "synced".
          const incomplete = pullResult?.complete === false
          const counts = await updatePendingCount()
          // More queued work than one batch, or a pull page cap: continue soon while progress is made.
          if ((incomplete && pullResult.pulled > 0) || (!pushError && counts?.pending > 0)) {
            clearTimeout(continueTimer)
            continueTimer = setTimeout(runSync, CONTINUE_SYNC_DELAY_MS)
          }
          if (ledgerSyncAdapter) {
            await ledgerSyncAdapter.pull().catch((err) => {
              console.warn('[runly/offline] Ledger pull failed', err?.message ?? err)
            })
          }
          if (!isActive()) return
          setPullIncomplete(incomplete)
          setSyncError(pushError ? 'No se pudieron enviar los cambios pendientes; se reintentará.' : null)
          // "Synced" only when nothing is waiting to go up and nothing is left to come down.
          if (!incomplete && !pushError && !counts?.pending) setLastSyncAt(new Date().toISOString())
        } catch (err) {
          console.warn('[runly/offline] Pull failed', err?.message ?? err)
          if (isActive()) setSyncError('No se pudieron descargar los datos; se reintentará.')
        } finally {
          if (isActive()) {
            setSyncing(false)
            await updatePendingCount()
          }
        }
      }).catch((err) => {
        if (lifecycle.isActive()) console.warn('[runly/offline] Sync failed', err?.message ?? err)
      })
    }

    // Operations a previous run left in flight (crash, closed tab) become safe again before anything else.
    // Not through lifecycle.run: that coalesces calls and would swallow the first sync.
    engine.recover().then(() => lifecycle.isActive() && updatePendingCount()).catch(() => {})

    const detector = new OnlineDetector({
      probeUrl: apiBaseUrl ? `${apiBaseUrl}/health` : null,
    })
    detectorRef.current = detector

    const initialOnline = detector.isOnline()
    setOnline(initialOnline)
    onlineManager.setOnline(initialOnline)

    detector.onChange((online) => {
      setOnline(online)
      onlineManager.setOnline(online)
      if (online) runSync()
    })

    intervalRef.current = setInterval(() => {
      if (detector.isOnline()) runSync()
    }, PULL_INTERVAL_MS)

    // Defer the first sync so the ~200 KB pull does not compete with the Home/shell requests.
    // Pending offline changes keep priority: with any queued, sync (push first, then pull) starts at once.
    const initialSyncTimer = initialOnline ? setTimeout(runSync, INITIAL_SYNC_DELAY_MS) : null
    if (initialOnline) {
      transport.mutationQueue.getCounts().then(({ pending: count }) => {
        if (count > 0 && lifecycle.isActive()) { clearTimeout(initialSyncTimer); runSync() }
      }).catch(() => {})
    }

    setControls({
      // onChange above already runs a sync when the probe flips to online.
      reconnect: () => detector.checkNow(),
      syncNow: () => runSync(),
      // A person resends a failed, conflicting or unconfirmed operation; it keeps its idempotency key.
      retryMutation: async (id) => {
        await transport.mutationQueue.resetToRetry(id)
        await updatePendingCount()
        if (detector.isOnline()) runSync()
      },
    })

    return () => {
      setControls()
      detector.destroy()
      clearInterval(intervalRef.current)
      clearTimeout(initialSyncTimer)
      clearTimeout(continueTimer)
      onTransportReady?.(null)
      setSyncing(false)
      engine.abort()
      lifecycle.dispose(async () => {
        await disposeLedgerRuntime()
        // Runs after any in-flight sync settled, so a late response cannot repopulate what is wiped here.
        if (takeOfflineWipeRequest(userId)) {
          await wipeOfflineReadData(database)
          await sweepOfflineDatabases({ apiBaseUrl, shouldWipe: (owner, name) => owner === userId && name !== databaseName })
        }
      }).catch((err) => {
        console.warn('[runly/offline] Cleanup failed', err?.message ?? err)
      })
    }
  }, [apiBaseUrl, companyId, userId, setOnline, setLastSyncAt, setSyncing, setCounts, setSyncError, setPullIncomplete, setControls, onTransportReady])

  return (
    <OfflineContext.Provider value={{ dbRef, engineRef, ledgerStoreRef, ledgerSyncAdapterRef }}>
      {children}
    </OfflineContext.Provider>
  )
}

export function useOfflineContext() {
  return useContext(OfflineContext)
}
