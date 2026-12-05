import { test } from 'node:test'
import assert from 'node:assert/strict'
import { syncStatusView } from '../sync-status.js'

test('synced only when nothing is pending, failed, in error or left to download', () => {
  assert.equal(syncStatusView({}).kind, 'synced')
  assert.equal(syncStatusView({ pendingCount: 1 }).kind, 'pending')
  assert.equal(syncStatusView({ pullIncomplete: true }).label, 'Descarga incompleta')
  assert.equal(syncStatusView({ syncError: 'x' }).kind, 'retrying')
  // Stuck or rejected work outranks an active sync and is never hidden behind "Sincronizado".
  assert.equal(syncStatusView({ attentionCount: 2, busy: true }).kind, 'attention')
  assert.equal(syncStatusView({ isOnline: false, attentionCount: 2 }).kind, 'offline')
  assert.equal(syncStatusView({ busy: true, pendingCount: 3 }).kind, 'syncing')
})

test('scenario 1-2 in the UI: no network, no server and a failing server are told apart', () => {
  assert.equal(syncStatusView({ isOnline: false, connectivity: 'offline' }).label, 'Sin conexion')
  assert.equal(syncStatusView({ isOnline: false, connectivity: 'unreachable' }).label, 'Servidor no disponible')
  assert.equal(syncStatusView({ isOnline: false, connectivity: 'degraded' }).label, 'Servidor con fallas')
})
