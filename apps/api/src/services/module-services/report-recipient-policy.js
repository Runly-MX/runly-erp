// Commercial (POS) reports may only be e-mailed to people of the company who are allowed to read that information.
// An address outside the company, or a member without the analytics permission, is refused: the unattended run has no user
// whose permission could vouch for them, so the recipient's own permission is the authorization. Reports that are not
// commercial are unaffected. Costs never reach these reports (see pos-report-services.js).
import { resolveCompanyPermissions, hasCompanyPermission } from '../../lib/company-scoped-permissions.js'

export const COMMERCIAL_REPORT_PERMISSION = 'pos.analytics.read'
export const isCommercialReport = (metadata) => String(metadata?.report?.source ?? '').startsWith('pos_')

export async function assertReportRecipients({ prisma, companyId, recipients, ServiceError, resolve = resolveCompanyPermissions }) {
  const emails = [...recipients]
  const members = await prisma.userProfile.findMany({ where: { email: { in: emails, mode: 'insensitive' }, enabled: true, memberships: { some: { companyId, enabled: true } } }, select: { id: true, email: true } })
  const known = new Map(members.map((m) => [m.email.toLowerCase(), m]))
  const refused = []
  for (const to of emails) {
    const member = known.get(to)
    if (!member) { refused.push(to); continue }
    if (!hasCompanyPermission(await resolve({ prisma, profileId: member.id, companyId }), COMMERCIAL_REPORT_PERMISSION)) refused.push(to)
  }
  if (refused.length) throw new ServiceError(`El reporte contiene ventas de la empresa y solo puede enviarse a personas de la empresa con permiso para verlas. Sin autorización: ${refused.join(', ')}.`, 403, 'report_recipient_not_authorized')
}
