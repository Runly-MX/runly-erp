import test from 'node:test'
import assert from 'node:assert/strict'
import { createPublicWebsiteServicesRouter } from '../services-routes.js'
import { hashToken } from '../../bookings/bookings-links.js'

const siteId = '00000000-0000-4000-8000-000000000002', companyId = '00000000-0000-4000-8000-000000000001'
const mine = '00000000-0000-4000-8000-0000000000e1', foreign = '00000000-0000-4000-8000-0000000000e2'
const goodToken = 'a'.repeat(43), otherToken = 'b'.repeat(43)

function harness() {
  const calls = []
  const prisma = {
    websiteSite: { findFirst: async ({ where }) => (where.id === siteId ? { id: siteId, companyId, commerceSettings: { bookingPageIds: [mine, foreign] } } : null) },
    // The foreign page belongs to another company, so the company filter drops it.
    bookingPage: { findMany: async ({ where }) => [{ id: mine, slug: 'cortes', companyId }, { id: foreign, slug: 'ajena', companyId: 'x' }].filter((p) => where.id.in.includes(p.id) && p.companyId === where.companyId) },
    $queryRaw: async (_s, hash) => (hash === hashToken(goodToken) ? [{ page_id: mine }] : hash === hashToken(otherToken) ? [{ page_id: foreign }] : []),
  }
  const portal = new Proxy({}, { get: (_t, name) => async (...args) => { calls.push([name, args[0]]); return { embed: { allowedOrigins: ['x'] }, slug: args[0], ok: true } } })
  return { app: createPublicWebsiteServicesRouter({ prisma, portal, env: {} }), calls }
}
const get = (app, path, headers = {}) => app.request(path, { headers: { 'X-Site-Id': siteId, ...headers } })

test('a site reaches only the booking pages it lists from its own company', async () => {
  const { app, calls } = harness()
  const ok = await get(app, '/services/cortes')
  assert.equal(ok.status, 200)
  assert.equal('embed' in (await ok.json()).data, false)
  assert.equal((await get(app, '/services/ajena')).status, 404)
  assert.equal((await get(app, '/services/otra-pagina')).status, 404)
  assert.equal((await get(app, '/services/cortes', { 'X-Site-Id': '00000000-0000-4000-8000-000000000099' })).status, 404)
  const list = await (await get(app, '/services')).json()
  assert.deepEqual(list.data.map((p) => p.slug), ['cortes'])
  assert.deepEqual(calls.map((c) => c[1]), ['cortes', 'cortes'])
})

test('a manage token works here only for a booking made on one of this site\'s pages', async () => {
  const { app } = harness()
  assert.equal((await get(app, '/services/booking', { 'x-booking-token': goodToken })).status, 200)
  assert.equal((await get(app, '/services/booking', { 'x-booking-token': otherToken })).status, 404)
  assert.equal((await get(app, '/services/booking', { 'x-booking-token': 'short' })).status, 404)
})
