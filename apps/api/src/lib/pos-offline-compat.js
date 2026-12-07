// F02-F: compatibility between this API, its PostgreSQL schema and offline POS terminals.
//
// POS code reads columns added by the offline migrations (Prisma selects every scalar), so a server started on a
// database that lacks one of them used to answer HTTP 500 on POS and device routes. This check looks for one
// sentinel object of each required migration (it works with or without `_prisma_migrations`) and lets the POS and
// device routes answer 503 SCHEMA_INCOMPATIBLE with the missing migration names instead. Other modules keep working.
// A complete schema is cached for the process lifetime; an incomplete one is re-checked after RECHECK_MS, so
// applying the migrations does not need a restart. Nothing here applies, repairs or hides a migration.

export const OFFLINE_POS_SCHEMA = [
  { migration: '20270126000000_offline_device_identity', table: 'offline_device' },
  { migration: '20270128000000_pos_commercial_foundation', table: 'pos_commercial_identity' },
  { migration: '20270129000000_pos_terminal_allocations', table: 'pos_terminal_stock_quota' },
  { migration: '20270130000000_pos_receipt_profile', table: 'pos_receipt_profile' },
  { migration: '20270131000000_pos_commerce_sync', table: 'pos_commerce_inbox' },
  { migration: '20270203000000_pos_offline_refunds', table: 'pos_refund', column: 'source' },
]

/** Contracts this server accepts from terminals (diagnostics and terminal-side compatibility). */
export const OFFLINE_POS_PROTOCOLS = {
  provision: 'runly.offline-provision/v1', renew: 'runly.offline-renew/v1', sale: 'runly.sale-envelope/v2',
  receipt: 'runly.receipt-snapshot/v2', refund: 'runly.refund/v1', refundRelease: 'runly.refund-release/v1',
  refundReceipt: 'runly.refund-snapshot/v1', ack: 'runly.commerce-ack/v1',
}
export const OFFLINE_POS_COMPAT_VERSION = 1
const RECHECK_MS = 30_000

export function createOfflinePosCompat({ prisma, now = () => Date.now() }) {
  let complete = false, last = null
  async function check() {
    if (complete) return last
    if (last && now() - last.checkedAt < RECHECK_MS) return last
    const rows = await prisma.$queryRaw`
      SELECT t.table_name, c.column_name FROM information_schema.tables t
      LEFT JOIN information_schema.columns c ON c.table_schema = t.table_schema AND c.table_name = t.table_name
      WHERE t.table_schema = current_schema() AND t.table_name = ANY(${OFFLINE_POS_SCHEMA.map((s) => s.table)}::text[])`
    const have = new Set(rows.flatMap((r) => [r.table_name, `${r.table_name}.${r.column_name}`]))
    const missing = OFFLINE_POS_SCHEMA.filter((s) => !have.has(s.column ? `${s.table}.${s.column}` : s.table)).map((s) => s.migration)
    last = { ok: missing.length === 0, missing, compatVersion: OFFLINE_POS_COMPAT_VERSION, protocols: OFFLINE_POS_PROTOCOLS, checkedAt: now() }
    complete = last.ok
    return last
  }
  /** Hono middleware: 503 with the missing migrations when the schema is incomplete; never a silent fallback. */
  const guard = async (c, next) => {
    let state
    try { state = await check() } catch (err) {
      console.error('[pos-compat]', err?.message ?? err)
      return c.json({ error: 'No se pudo comprobar el esquema de la base de datos.', code: 'SCHEMA_CHECK_FAILED' }, 503)
    }
    if (!state.ok) {
      return c.json({ error: 'La base de datos de esta instancia no tiene las migraciones del punto de venta. Un administrador debe actualizar la instancia; las operaciones de las cajas se conservan hasta entonces.',
        code: 'SCHEMA_INCOMPATIBLE', missing: state.missing }, 503)
    }
    return next()
  }
  return { check, guard }
}

const shared = new WeakMap()
/** One checker per Prisma client, so every router shares the cached result. */
export function offlinePosCompatFor(prisma) {
  if (!shared.has(prisma)) shared.set(prisma, createOfflinePosCompat({ prisma }))
  return shared.get(prisma)
}
