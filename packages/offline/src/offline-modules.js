// Modules with any offline read capability (offline-capabilities.js). Doubles as the /sync/pull module
// list and the navigation guard's allow-list, so it stays canonical-only (runly.*): listing both
// spellings would pull every record twice. isModuleOfflineBlocked (apps/desktop/src/lib/moduleLauncher.js)
// normalizes an atlas.*-keyed module before comparing here.
// Not listed (ONLINE_ONLY, F01-B): runly.fleet (no screen reads a local copy), runly.catalog (its lists
// come from the Commerce contract; local rows cannot reproduce prices, variants and stock) and
// runly.ledger (needs the local trusted runtime, ADR-04). Their server push handlers stay so operations
// queued by older clients still drain.
import { OFFLINE_RESOURCES } from './offline-capabilities.js'

export const OFFLINE_MODULES = [...new Set(OFFLINE_RESOURCES.filter((r) => r.read).map((r) => r.moduleKey))]
