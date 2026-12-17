import test from 'node:test'
import assert from 'node:assert/strict'
import { assertReportRecipients, isCommercialReport } from '../report-recipient-policy.js'

class ServiceError extends Error { constructor(m, status, code) { super(m); this.status = status; this.code = code } }
const people = [{ id: 'u1', email: 'Ana@Empresa.mx' }, { id: 'u2', email: 'beto@empresa.mx' }]
const prisma = { userProfile: { findMany: async ({ where }) => people.filter((p) => where.email.in.includes(p.email.toLowerCase())) } }
const resolve = async ({ profileId }) => ({ permissionSet: new Set(profileId === 'u1' ? ['pos.analytics.read'] : []), isCompanyAdmin: false, isSystemAdmin: false })
const run = (recipients) => assertReportRecipients({ prisma, companyId: 'c1', recipients: new Set(recipients), ServiceError, resolve })

test('only POS reports are commercial', () => {
  assert.equal(isCommercialReport({ report: { source: 'pos_sales_daily' } }), true)
  assert.equal(isCommercialReport({ report: { source: 'contacts' } }), false)
  assert.equal(isCommercialReport(null), false)
})
test('a member with analytics permission may receive it', async () => { await run(['ana@empresa.mx']) })
test('an external address and a member without permission are refused, naming who', async () => {
  await assert.rejects(run(['ana@empresa.mx', 'beto@empresa.mx', 'fuera@otra.com']), (e) => e.status === 403 && e.code === 'report_recipient_not_authorized' && /beto@empresa.mx, fuera@otra.com/.test(e.message) && !/ana@/.test(e.message))
})
