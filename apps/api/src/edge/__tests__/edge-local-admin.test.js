import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEdgeLocalAdminRouter } from '../edge-local-admin.js'

// A hybrid Edge receives operators, catalog, taxes and stock from its central instance: the local routes refuse it
// before touching the database (the delegation never names these operations).
test('hybrid Edge is refused by every local administration route; nothing reaches the database', async () => {
  const prisma = new Proxy({}, { get: () => { throw new Error('database touched') } })
  const admin = async (c, next) => { c.set('actorId', 'a'); return next() }
  const app = createEdgeLocalAdminRouter({ prisma, admin, scope: { companyId: 'c', outletId: 'o' }, topology: 'EDGE_HYBRID', delegation: () => ({ resources: { catalog: ['read'], inventory: ['read', 'consume'], documentConfig: ['read'] } }), audit: async () => {} })
  for (const [method, path] of [['POST', '/edge/admin/operators'], ['POST', '/edge/admin/terminals'], ['POST', '/edge/admin/products'], ['POST', '/edge/admin/products/0190a1b2-0000-7000-8000-000000000000/stock'],
    // F05-B: receipt designs are central's on a hybrid Edge (its delegation names documentConfig/read only).
    ['POST', '/edge/admin/receipt-templates'], ['PUT', '/edge/admin/receipt-templates/0190a1b2-0000-7000-8000-000000000000'], ['POST', '/edge/admin/receipt-templates/0190a1b2-0000-7000-8000-000000000000/publish'], ['PUT', '/edge/admin/receipt-templates-assignments']]) {
    const r = await app.request(path, { method, headers: { 'content-type': 'application/json' }, body: '{}' })
    assert.equal(r.status, 409, path)
  }
})
