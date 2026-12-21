import test from 'node:test'
import assert from 'node:assert/strict'
import { createWebsiteOrdersService } from '../website-orders-service.js'

function fakePrisma() {
  const calls = []
  return {
    calls,
    websiteOrder: {
      groupBy: async (args) => { calls.push(['groupBy', args]); return [{ currency: 'mxn', _count: { _all: 3 }, _sum: { totalAmount: '1200.50', refundedAmount: '200' } }, { currency: 'usd', _count: { _all: 1 }, _sum: { totalAmount: null, refundedAmount: null } }] },
      count: async (args) => { calls.push(['count', args]); return args.where.status === 'review' ? 2 : args.where.status === 'pending' ? 4 : 5 },
    },
  }
}

test('sales summary is scoped to the site, counts only orders paid in the window and reports per currency', async () => {
  const prisma = fakePrisma()
  const orders = createWebsiteOrdersService({ prisma, payments: {}, checkout: {}, stock: {} })
  const result = await orders.summary({ companyId: 'c1', siteId: 's1', days: '7' })
  assert.equal(result.days, 7)
  assert.deepEqual(result.currencies, [{ currency: 'mxn', orders: 3, revenue: 1200.5, refunded: 200 }, { currency: 'usd', orders: 1, revenue: 0, refunded: 0 }])
  assert.equal(result.toFulfill, 5); assert.equal(result.inReview, 2); assert.equal(result.awaitingPayment, 4)
  const where = prisma.calls.find(([kind]) => kind === 'groupBy')[1].where
  assert.equal(where.siteId, 's1'); assert.equal(where.companyId, 'c1')
  assert.deepEqual(where.status.in, ['paid', 'partially_refunded', 'refunded'])
  assert.ok(where.paidAt.gte instanceof Date)
  for (const [, args] of prisma.calls) assert.equal(args.where.siteId, 's1')
})

test('the window is clamped to 1..365 days', async () => {
  const orders = createWebsiteOrdersService({ prisma: fakePrisma(), payments: {}, checkout: {}, stock: {} })
  assert.equal((await orders.summary({ companyId: 'c', siteId: 's', days: '9999' })).days, 365)
  assert.equal((await orders.summary({ companyId: 'c', siteId: 's', days: 'x' })).days, 30)
})
