// Common contract for local Runly apps (POS, Inventory, Attendance, Ledger...). One runtime and one shared
// UI/SDK code base; an app is a declaration, not a fork. The Launcher, when present, only lists them.
import { MODES } from './policy.js'

const APP_ID = /^runly\.[a-z][a-z0-9-]*$/
const RUNTIMES = ['tauri-windows', 'tauri-android', 'web']

export function defineRunlyApp(def) {
  const errors = []
  if (!APP_ID.test(def?.appId ?? '')) errors.push('appId must look like runly.<name>')
  if (!Number.isInteger(def?.runtimeVersion) || def.runtimeVersion < 1) errors.push('runtimeVersion must be a positive integer')
  if (!Number.isInteger(def?.schemaVersion) || def.schemaVersion < 1) errors.push('schemaVersion must be a positive integer')
  if (!def?.runtimes?.length || def.runtimes.some((r) => !RUNTIMES.includes(r))) errors.push(`runtimes must be within ${RUNTIMES.join(', ')}`)
  for (const [cap, mode] of Object.entries(def?.capabilities ?? {})) {
    if (!Object.values(MODES).includes(mode)) errors.push(`capability ${cap}: unknown mode ${mode}`)
    if (!cap.startsWith(`${def.appId.slice('runly.'.length)}.`) && !cap.startsWith('device.')) errors.push(`capability ${cap} must be namespaced by the app`)
  }
  if (errors.length) throw new Error(`Invalid Runly app ${def?.appId}: ${errors.join('; ')}`)
  return Object.freeze({
    provisioning: 'admin-approved', // a signed grant from the instance; never a local toggle
    auth: { cloud: 'runly-session', local: 'operator-pin' },
    storage: { namespace: def.appId }, // each app has its own vault and data directory
    sync: { transport: 'runly-sync' },
    updates: 'host-managed',
    ...def,
  })
}

export const RUNLY_APPS = Object.freeze({
  pos: defineRunlyApp({
    appId: 'runly.pos', runtimeVersion: 1, schemaVersion: 1, runtimes: ['tauri-windows', 'tauri-android'],
    capabilities: { 'pos.catalog.read': MODES.OFFLINE_AUTHORIZED, 'pos.sale.create': MODES.OFFLINE_AUTHORIZED, 'pos.discount.apply': MODES.OFFLINE_AUTHORIZED,
      'pos.session.open': MODES.OFFLINE_AUTHORIZED, 'pos.session.close': MODES.OFFLINE_AUTHORIZED, 'pos.cash.movement': MODES.OFFLINE_AUTHORIZED,
      // F02-D: read/print/reprint/export local documents; configure this terminal's printer.
      'pos.receipt.read': MODES.OFFLINE_AUTHORIZED, 'pos.printer.manage': MODES.OFFLINE_AUTHORIZED, 'device.recover': MODES.OFFLINE_AUTHORIZED,
      // F05-B: print a test of an installed receipt design (demo data; no sale, folio, payment, drawer or stock).
      'pos.receipt.designTest': MODES.OFFLINE_AUTHORIZED,
      // R08: print NEW copies of an issued receipt (reading one is pos.receipt.read). Never added to an existing grant automatically.
      'pos.receipt.reprint': MODES.OFFLINE_AUTHORIZED,
      // R08: excuse a mandatory print with a reason (audited). Never added to an existing grant automatically.
      'pos.print.exception': MODES.OFFLINE_AUTHORIZED,
      // F02-E2: cash refunds of this terminal's own sales (supervisor PIN, policy in the grant). Never added to an existing grant automatically.
      'pos.return.create': MODES.OFFLINE_AUTHORIZED },
  }),
  inventory: defineRunlyApp({
    appId: 'runly.inventory', runtimeVersion: 1, schemaVersion: 1, runtimes: ['tauri-android', 'tauri-windows'],
    capabilities: { 'inventory.items.read': MODES.OFFLINE_AUTHORIZED, 'inventory.count.create': MODES.OFFLINE_AUTHORIZED },
  }),
  attendance: defineRunlyApp({
    appId: 'runly.attendance', runtimeVersion: 1, schemaVersion: 1, runtimes: ['web', 'tauri-android'],
    capabilities: { 'attendance.punch.create': MODES.OFFLINE_AUTHORIZED },
  }),
  ledger: defineRunlyApp({
    appId: 'runly.ledger', runtimeVersion: 1, schemaVersion: 1, runtimes: ['tauri-windows'],
    capabilities: { 'ledger.accounts.read': MODES.OFFLINE_AUTHORIZED, 'ledger.transactions.create': MODES.ONLINE_ONLY },
  }),
  // Diagnostic app of the ADR-04 cold-start prototype (apps/local-runtime). Synthetic data only.
  prototype: defineRunlyApp({
    appId: 'runly.prototype', runtimeVersion: 1, schemaVersion: 1, runtimes: ['tauri-windows'],
    capabilities: { 'prototype.catalog.read': MODES.OFFLINE_AUTHORIZED, 'prototype.note.create': MODES.OFFLINE_AUTHORIZED, 'prototype.sim.create': MODES.OFFLINE_AUTHORIZED, 'device.recover': MODES.OFFLINE_AUTHORIZED },
  }),
})

export const findApp = (appId) => Object.values(RUNLY_APPS).find((a) => a.appId === appId) ?? null
/** Capabilities a grant may carry for an app: only those the app declares as usable offline. */
export const offlineCapabilities = (app) => Object.entries(app?.capabilities ?? {}).filter(([, m]) => m === MODES.OFFLINE_AUTHORIZED).map(([c]) => c)
