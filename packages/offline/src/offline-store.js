import { createStore } from 'zustand/vanilla'
import { create } from 'zustand'

const stateCreator = (set) => ({
  isOnline: true,
  // online | degraded | unreachable | offline (OnlineDetector). isOnline is connectivity === 'online'.
  connectivity: 'online',
  // Last local answer while the instance was unreachable: { moduleKey, entityType, syncedAt, complete, omitted } or null.
  localRead: null,
  // pendingCount: waiting or in flight. attentionCount: failed, conflict or reconcile (a person acts).
  pendingCount: 0,
  attentionCount: 0,
  // True while the last pull stopped with pages still on the server.
  pullIncomplete: false,
  lastSyncAt: null,
  isSyncing: false,
  syncError: null,
  // Registered by OfflineProvider; null when no provider is mounted.
  reconnect: null,
  syncNow: null,
  retryMutation: null,
  getConflict: null,
  resolveConflict: null,
  discardMutation: null,
  setControls: ({ reconnect = null, syncNow = null, retryMutation = null, getConflict = null, resolveConflict = null, discardMutation = null } = {}) =>
    set({ reconnect, syncNow, retryMutation, getConflict, resolveConflict, discardMutation }),
  setConnectivity: (connectivity) => set({ connectivity }),
  setLocalRead: (localRead) => set({ localRead }),
  setCounts: ({ pending = 0, attention = 0 }) => set({ pendingCount: pending, attentionCount: attention }),
  setPullIncomplete: (pullIncomplete) => set({ pullIncomplete }),
  setOnline: (isOnline) => set({ isOnline }),
  setPendingCount: (pendingCount) => set({ pendingCount }),
  incrementPending: () => set((s) => ({ pendingCount: s.pendingCount + 1 })),
  decrementPending: () => set((s) => ({ pendingCount: Math.max(0, s.pendingCount - 1) })),
  setLastSyncAt: (lastSyncAt) => set({ lastSyncAt }),
  setSyncing: (isSyncing) => set({ isSyncing }),
  setSyncError: (syncError) => set({ syncError }),
})

export function createOfflineStore() {
  return createStore(stateCreator)
}

export const useOfflineStore = create(stateCreator)
