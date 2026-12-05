import { createStore } from 'zustand/vanilla'
import { create } from 'zustand'

const stateCreator = (set) => ({
  isOnline: true,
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
  setControls: ({ reconnect = null, syncNow = null, retryMutation = null } = {}) => set({ reconnect, syncNow, retryMutation }),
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
