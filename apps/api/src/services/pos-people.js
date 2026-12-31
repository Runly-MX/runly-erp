// Who operates a register: Runly users by permission, and POS staff (HR employees, no account needed) by role.
// The only place that knows about staff; the device service, online register routes, audits and reports ask it.
import { Prisma } from '@prisma/client'
import { resolveCompanyPermissions, hasCompanyPermission } from '../lib/company-scoped-permissions.js'

const CASHIER = Object.freeze(['pos.catalog.read', 'pos.sale.create', 'pos.session.open', 'pos.session.close', 'pos.cash.movement',
  'pos.receipt.read', 'pos.receipt.reprint', 'pos.return.create'])
export const STAFF_CAPABILITIES = Object.freeze({
  CASHIER,
  SUPERVISOR: Object.freeze([...CASHIER, 'device.recover', 'pos.discount.apply', 'pos.print.exception', 'pos.printer.manage', 'pos.receipt.designTest']),
})
export const WORKING_STATUSES = Object.freeze(['active', 'vacation'])

export const staffName = (employee) => `${employee.firstName} ${employee.lastName}`.trim()

/** SQL display name of an operator id column: the user first, then the company's staff (even disabled: old sales keep their name). */
export const personNameSql = (idColumn, companyId) => Prisma.sql`COALESCE(
  (SELECT pu.display_name FROM user_profile pu WHERE pu.id = ${idColumn}),
  (SELECT concat_ws(' ', he.first_name, he.last_name) FROM pos_staff ps JOIN hr_employee he ON he.id = ps.employee_id
     WHERE ps.person_id = ${idColumn} AND ps.company_id = ${companyId}::uuid))`

/** audit_log.actor_id references user_profile: a register operator without an account travels in metadata.operatorId. */
export async function auditOperator(db, data) {
  if (data.actorId && !await db.userProfile.findUnique({ where: { id: data.actorId }, select: { id: true } })) {
    data = { ...data, actorId: null, metadata: { ...data.metadata, operatorId: data.actorId } }
  }
  return db.auditLog.create({ data })
}

export function createPosPeople({ prisma }) {
  /** Active staff of the company (optionally only these person ids). */
  async function staffFor(companyId, personIds) {
    const rows = await prisma.posStaff.findMany({
      where: {
        companyId, enabled: true, ...(personIds ? { personId: { in: personIds } } : {}),
        employee: { companyId, enabled: true, status: { in: [...WORKING_STATUSES] }, OR: [{ userProfileId: null }, { userProfile: { enabled: true, isBot: false } }] },
      },
      include: { employee: { select: { firstName: true, lastName: true } } },
    })
    return rows.map((r) => ({ personId: r.personId, name: staffName(r.employee), role: r.role, capabilities: [...(STAFF_CAPABILITIES[r.role] ?? [])] }))
  }

  async function may(companyId, personId, capability, permissionKey) {
    const perms = await resolveCompanyPermissions({ prisma, profileId: personId, companyId })
    if ([permissionKey].flat().some((key) => hasCompanyPermission(perms, key))) return true
    const [person] = await staffFor(companyId, [personId])
    return Boolean(person?.capabilities.includes(capability))
  }

  async function personNames(companyId, ids) {
    const wanted = [...new Set(ids.filter(Boolean))]
    if (!wanted.length) return new Map()
    const [users, staff] = await Promise.all([
      prisma.userProfile.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } }),
      prisma.posStaff.findMany({ where: { companyId, personId: { in: wanted } }, include: { employee: { select: { firstName: true, lastName: true } } } }),
    ])
    return new Map([...staff.map((s) => [s.personId, staffName(s.employee)]), ...users.filter((u) => u.displayName).map((u) => [u.id, u.displayName])])
  }

  return { staffFor, may, personNames }
}
