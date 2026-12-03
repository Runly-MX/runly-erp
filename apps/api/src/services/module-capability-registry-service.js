// Capability registry of a company: every service contract (the catalog modules consume, see
// @runly/module-engine capabilityDescriptor) with its state HERE: is the provider module installed and
// enabled for the company, did an admin grant it to the consuming module, may the caller use it.
// The Builder only offers 'available' ones; the gateway re-checks every call (module-services.js),
// including, since this service exists, that the provider is still installed for the company.
import { listCapabilityDescriptors } from '@runly/module-engine/contracts'

export const CAPABILITY_STATES = Object.freeze(['available', 'provider_missing', 'not_granted', 'no_permission'])

export function createCapabilityRegistryService({ prisma }) {
  async function providerStates(companyId) {
    const modules = await prisma.runlyModule.findMany({ where: { status: 'INSTALLED', enabled: true }, select: { id: true, key: true } })
    const off = companyId ? await prisma.companyModule.findMany({ where: { companyId, enabled: false }, select: { moduleId: true } }) : []
    const disabled = new Set(off.map((row) => row.moduleId))
    return new Set(modules.filter((mod) => !disabled.has(mod.id)).map((mod) => mod.key))
  }

  async function grantedKeys(moduleKey, companyId) {
    if (!moduleKey) return null
    const rows = await prisma.moduleServiceGrant.findMany({ where: { moduleKey, OR: [{ companyId: null }, ...(companyId ? [{ companyId }] : [])] }, select: { serviceKey: true } })
    return new Set(rows.map((row) => row.serviceKey))
  }

  // tenant: { isAdmin, permissionSet } of the caller. moduleKey: the module being designed (null = no grant check).
  async function list({ companyId, moduleKey = null, tenant }) {
    const [installed, granted] = await Promise.all([providerStates(companyId), grantedKeys(moduleKey, companyId)])
    return listCapabilityDescriptors().map((descriptor) => {
      let state = 'available'
      let reason = null
      if (!installed.has(descriptor.provider)) { state = 'provider_missing'; reason = `El módulo ${descriptor.provider} no está instalado o está desactivado en esta empresa.` }
      else if (descriptor.permission && !(tenant?.isAdmin || tenant?.permissionSet?.has(descriptor.permission))) { state = 'no_permission'; reason = `Tu usuario no tiene el permiso ${descriptor.permission}.` }
      else if (granted && !granted.has(descriptor.key)) { state = 'not_granted'; reason = 'Un administrador debe autorizar este servicio para el módulo (se hace al instalarlo o desde Módulos).' }
      // Publishing is the consent when the publisher manages modules (syncAutomationGrants), so the designer may offer it to them.
      const grantable = state === 'not_granted' && Boolean(tenant?.isAdmin || tenant?.permissionSet?.has('core.modules.manage'))
      return { ...descriptor, state, reason, ...(grantable ? { grantable: true } : {}) }
    })
  }

  async function providerAvailable(serviceKey, companyId) {
    return (await providerStates(companyId)).has(String(serviceKey).split(':')[0])
  }

  return { list, providerAvailable }
}
