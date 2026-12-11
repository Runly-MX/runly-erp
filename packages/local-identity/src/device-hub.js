// F04-A: Device Hub contract shared by every surface that may ask for a peripheral (Runly POS, Desktop, authorized
// modules). It is a CLOSED, typed vocabulary: there is no operation that carries raw bytes, a port, a path, a URL or a
// command, and nothing here grants hardware access to a module by itself. The native runtime (Rust) enforces the same
// rules; this file lets the SDK, the RME3 compiler and the docs reject a request before it ever reaches the native side.
// Only what is implemented is listed: a device type or operation that does not exist is absent, not "coming soon".

export const DEVICE_SURFACES = Object.freeze({
  'runly-pos-windows': { native: true },
  'runly-desktop-windows': { native: true },
  'runly-edge-host': { native: false },
  browser: { native: false },
  'rme3-custom-view': { native: false },
})

/** device.* operations -> the capability the native runtime requires (same names as the POS capability matrix). */
export const DEVICE_OPERATIONS = Object.freeze({
  list: { capability: 'pos.receipt.read', effect: 'read' },
  capabilities: { capability: 'pos.receipt.read', effect: 'read' },
  status: { capability: 'pos.receipt.read', effect: 'read' },
  configure: { capability: 'pos.printer.manage', effect: 'write' },
  testPrint: { capability: 'pos.printer.manage', effect: 'physical' },
  printDocument: { capability: 'pos.receipt.read', effect: 'physical' },
  reprintDocument: { capability: 'pos.receipt.read', effect: 'physical' },
  jobStatus: { capability: 'pos.receipt.read', effect: 'read' },
  // Visual confirmation of a SENT job only. Deciding an UNKNOWN job or declaring it NOT printed additionally needs a
  // supervisor, which the native runtime checks (F04-B); a resend is always a new job linked to the old one.
  resolveJob: { capability: 'pos.receipt.read', effect: 'write' },
})

/** What a printDocument request may name: an ISSUED document by id. Never content. */
export const PRINTABLE_KINDS = Object.freeze(['SALE', 'REFUND', 'CASH_CLOSE'])

export const DEVICE_ERRORS = Object.freeze([
  'DEVICE_NOT_CONFIGURED', 'DEVICE_NOT_AVAILABLE', 'DEVICE_OFFLINE', 'PAPER_OUT', 'TIMEOUT', 'UNSUPPORTED', 'PERMISSION_DENIED', 'DOCUMENT_TOO_LARGE', 'RESULT_UNKNOWN',
])

/** Request keys that would turn the Hub into a generic hardware pipe. Their presence refuses the request outright. */
export const FORBIDDEN_KEYS = Object.freeze([
  'bytes', 'raw', 'escpos', 'command', 'cmd', 'shell', 'sql', 'path', 'file', 'url', 'host', 'port', 'address', 'ip', 'usb', 'serial', 'vendorId', 'productId', 'driver',
])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Validates a request against the closed vocabulary. `granted` is the set of capabilities the SIGNED grant of the current
 * user gives (resolved by the runtime, never by the caller); `surface` the host the code runs in.
 * Returns { ok:true, capability, effect } or { ok:false, reason }.
 */
export function checkDeviceRequest(req, { surface, granted }) {
  if (!req || typeof req !== 'object' || Array.isArray(req)) return { ok: false, reason: 'BAD_REQUEST' }
  const op = DEVICE_OPERATIONS[req.op]
  if (!op || !Object.hasOwn(DEVICE_OPERATIONS, req.op)) return { ok: false, reason: 'UNKNOWN_OPERATION' }
  const walk = (o) => { for (const [k, v] of Object.entries(o)) { if (FORBIDDEN_KEYS.includes(k) || (v && typeof v === 'object' && walk(v))) return true } return false }
  if (walk(req)) return { ok: false, reason: 'FORBIDDEN_FIELD' }
  const host = DEVICE_SURFACES[surface]
  if (!host) return { ok: false, reason: 'UNKNOWN_SURFACE' }
  if (!host.native) return { ok: false, reason: 'NO_NATIVE_RUNTIME' } // browsers and custom views never print silently or reach USB
  if (!(granted instanceof Set ? granted.has(op.capability) : Array.isArray(granted) && granted.includes(op.capability))) return { ok: false, reason: 'PERMISSION_DENIED' }
  if (req.op === 'printDocument' || req.op === 'reprintDocument') {
    if (!PRINTABLE_KINDS.includes(req.kind) || !UUID.test(String(req.documentId ?? ''))) return { ok: false, reason: 'BAD_DOCUMENT' }
  }
  if (req.op === 'jobStatus' || req.op === 'resolveJob') { if (!UUID.test(String(req.jobId ?? ''))) return { ok: false, reason: 'BAD_JOB' } }
  return { ok: true, capability: op.capability, effect: op.effect }
}
