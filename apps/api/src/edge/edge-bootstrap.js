// F03-D checkpoint 1: a PERMANENT Edge from an empty database, without any cloud. One transaction creates the company,
// the outlet, the initial administrator's profile, the POS roles (administrator, supervisor, cashier) built from the
// permission catalog, POS settings and the cash payment method. No default passwords: the administrator's local
// password is set by the command line right after (addAdmin), and nothing here is a universal credential.
import { PERMISSION_CATALOG } from '../permission-catalog.js'
import { EdgeError } from './edge-runtime.js'

const OPERATE = ['pos.access', 'pos.terminal.use', 'pos.orders.create', 'pos.orders.read', 'pos.caja.operate', 'pos.caja.read']
export const EDGE_ROLES = Object.freeze({
  cashier: { key: 'edge-cashier', name: 'Cajero', permissions: OPERATE },
  // identity.devices.provision is what the register maps to device.recover: the supervisor approvals (PIN) at the till.
  supervisor: { key: 'edge-supervisor', name: 'Supervisor', permissions: [...OPERATE, 'pos.receipts.reprint', 'pos.print.exception', 'pos.discounts.apply', 'pos.caja.close', 'pos.cash.manage', 'pos.refunds.create', 'pos.orders.cancel', 'identity.devices.provision'] },
  admin: { key: 'edge-admin', name: 'Administrador', permissions: [...OPERATE, 'pos.receipts.reprint', 'pos.print.exception', 'pos.discounts.apply', 'pos.caja.close', 'pos.cash.manage', 'pos.refunds.create', 'pos.orders.cancel', 'pos.settings.manage', 'pos.admin.read', 'pos.admin.update', 'identity.access', 'identity.devices.read', 'identity.devices.provision', 'identity.devices.revoke'] },
})

const text = (v, field, max = 120) => {
  const s = String(v ?? '').trim()
  if (s.length < 2 || s.length > max) throw new EdgeError(`${field} inválido.`, 'VALIDATION_ERROR')
  return s
}

export async function bootstrapEstablishment({ prisma, companyName, outletName, adminName, adminEmail, currency = 'MXN', taxRate = 16, pricesIncludeTax = true }) {
  const company = text(companyName, 'Nombre de la empresa'), outlet = text(outletName, 'Nombre de la sucursal'), name = text(adminName, 'Nombre del administrador')
  const email = String(adminEmail ?? '').trim().toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new EdgeError('Correo del administrador inválido.', 'VALIDATION_ERROR')
  if (!/^[A-Z]{3}$/.test(currency)) throw new EdgeError('Moneda inválida.', 'VALIDATION_ERROR')
  const rate = Number(taxRate)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new EdgeError('Tasa de impuesto inválida.', 'VALIDATION_ERROR')
  // Only an empty database: bootstrapping twice would create a second company the identity does not name.
  if (await prisma.company.count() > 0 || await prisma.instanceConfig.findUnique({ where: { key: 'edge_id' } })) throw new EdgeError('La base de datos no está vacía.', 'DATABASE_NOT_EMPTY')
  const uuid = async (tx) => (await tx.$queryRaw`SELECT uuidv7()::text AS id`)[0].id
  return prisma.$transaction(async (tx) => {
    const keys = [...new Set(Object.values(EDGE_ROLES).flatMap((r) => r.permissions))]
    const perms = {}
    for (const key of keys) {
      const meta = PERMISSION_CATALOG[key]
      if (!meta) throw new EdgeError(`Permiso desconocido: ${key}`, 'UNKNOWN_PERMISSION')
      perms[key] = await tx.permission.upsert({ where: { key }, update: {}, create: { key, name: meta.displayNameEs ?? key } })
    }
    const c = await tx.company.create({ data: { id: await uuid(tx), name: company, slug: `edge-${Date.now().toString(36)}` } })
    const roles = {}
    for (const [kind, r] of Object.entries(EDGE_ROLES)) {
      roles[kind] = await tx.role.create({ data: { id: await uuid(tx), companyId: c.id, key: r.key, name: r.name } })
      for (const k of r.permissions) await tx.rolePermission.create({ data: { roleId: roles[kind].id, permissionId: perms[k].id } })
    }
    // authUserId is a local placeholder: this profile never signs in to a cloud identity provider.
    const admin = await tx.userProfile.create({ data: { id: await uuid(tx), authUserId: await uuid(tx), email, displayName: name } })
    await tx.membership.create({ data: { companyId: c.id, userId: admin.id, roleId: roles.admin.id } })
    const o = await tx.posOutlet.create({ data: { id: await uuid(tx), companyId: c.id, name: outlet, mode: 'RETAIL' } })
    await tx.posSettings.create({ data: { companyId: c.id, mode: 'RETAIL', currency, defaultTaxRate: rate, pricesIncludeTax: pricesIncludeTax === true } })
    await tx.posPaymentMethod.create({ data: { companyId: c.id, name: 'Efectivo', code: 'cash', kind: 'CASH' } })
    return { companyId: c.id, outletId: o.id, adminProfileId: admin.id, roles: Object.fromEntries(Object.entries(roles).map(([k, r]) => [k, r.id])) }
  })
}
