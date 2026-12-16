// F03-C: applies the central instance's signed downstream bundle to a hybrid Edge's PostgreSQL in ONE transaction:
// either the whole version becomes active or none of it does (an interrupted download never mixes two versions).
// Central owns these rows; the Edge never edits them. Local stock is never overwritten (it moves only through the
// ledger by delegation), and what disappeared upstream is disabled, never deleted (sales still reference it).
import { verifyB64 } from '@runly/local-identity/node'
import { sha256, bundleMessage, EDGE_BUNDLE_VERSION } from './edge-sync-protocol.js'

const without = (o, keys) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)))

export async function verifyBundle(b, { trust, edgeId, companyId, outletId }) {
  if (!b?.content || b.content.v !== EDGE_BUNDLE_VERSION) return 'BUNDLE_MALFORMED'
  if (sha256(b.content) !== b.version) return 'BUNDLE_HASH'
  const key = (trust?.keys ?? []).find((k) => k.kid === b.signature?.kid)
  if (!key || !await verifyB64(key.publicKey, bundleMessage({ centralInstanceId: trust.instanceId, edgeId, version: b.version }), String(b.signature?.sig ?? ''))) return 'BUNDLE_SIGNATURE'
  if (b.content.edgeId !== edgeId || b.content.companyId !== companyId || b.content.outletId !== outletId) return 'BUNDLE_SCOPE'
  return null
}

/**
 * Where the Edge leases next and up to which number: the delegated block containing `next`, or the first block after it
 * once `next` ran past the previous one. A gap belongs to someone else: never lease into it.
 */
/** The profile row as the Edge stores it: the logo arrives as base64 (or, from an older central, as a serialized Buffer). */
export function reviveProfile(p) {
  const l = p?.logoPng
  if (typeof l === 'string') return { ...p, logoPng: Buffer.from(l, 'base64') }
  if (l?.type === 'Buffer' && Array.isArray(l.data)) return { ...p, logoPng: Buffer.from(l.data) }
  return p
}

export function leasableWindow(ranges, next) {
  const sorted = [...ranges].map((r) => ({ from: BigInt(r.from), to: BigInt(r.to) })).sort((a, b) => (a.from < b.from ? -1 : 1))
  const first = sorted.find((r) => r.to >= next)
  if (!first) return null
  let start = first.from > next ? first.from : next, end = first.to
  for (const r of sorted) if (r.from > first.from && r.from <= end + 1n && r.to > end) end = r.to
  return { start, end }
}

export async function applyBundle({ prisma, bundle, folioRanges = [] }) {
  const c = bundle.content
  const up = (tx, model, row, { omit = [], create = {} } = {}) => tx[model].upsert({ where: { id: row.id }, update: without(row, ['id', ...omit]), create: { ...row, ...create } })
  await prisma.$transaction(async (tx) => {
    await up(tx, 'company', c.company)
    for (const p of c.permissions) {
      const other = await tx.permission.findUnique({ where: { key: p.key } })
      if (other && other.id !== p.id) continue // a seeded permission with the same key already serves the same check
      await up(tx, 'permission', p)
    }
    const permissionIds = new Map((await tx.permission.findMany({ where: { key: { in: c.permissions.map((p) => p.key) } } })).map((p) => [p.key, p.id]))
    for (const r of c.roles) await up(tx, 'role', r)
    for (const rp of c.rolePermissions) {
      const key = c.permissions.find((p) => p.id === rp.permissionId)?.key
      const permissionId = permissionIds.get(key) ?? rp.permissionId
      await tx.rolePermission.upsert({ where: { roleId_permissionId: { roleId: rp.roleId, permissionId } }, update: {}, create: { id: rp.id, roleId: rp.roleId, permissionId } })
    }
    for (const u of c.users) await up(tx, 'userProfile', u)
    for (const m of c.memberships) await tx.membership.upsert({ where: { companyId_userId: { companyId: m.companyId, userId: m.userId } }, update: without(m, ['id', 'companyId', 'userId']), create: m })
    await up(tx, 'posOutlet', c.outlet)
    for (const t of c.terminals) await up(tx, 'posTerminal', t)
    await tx.posTerminal.updateMany({ where: { companyId: c.companyId, outletId: c.outletId, id: { notIn: c.terminals.map((t) => t.id) } }, data: { enabled: false } })
    if (c.settings) await up(tx, 'posSettings', c.settings)
    for (const m of c.paymentMethods) await up(tx, 'posPaymentMethod', m)
    if (c.receiptProfile) {
      const rp = reviveProfile(c.receiptProfile)
      await up(tx, 'posReceiptProfile', rp)
      // R04/R05: the Edge keeps every logo it has been given, by hash, so its registers can recover the one a historical receipt used.
      if (rp.logoPng && rp.logoSha256) await tx.posReceiptLogoAsset.createMany({ data: [{ companyId: rp.companyId, sha256: rp.logoSha256, png: rp.logoPng }], skipDuplicates: true })
    }
    // F05-B: templates as published centrally. Versions are immutable: insert the missing ones, never rewrite one.
    for (const t of c.receiptTemplates ?? []) await up(tx, 'posReceiptTemplate', t)
    for (const v of c.receiptTemplateVersions ?? []) {
      const have = await tx.posReceiptTemplateVersion.findUnique({ where: { id: v.id } })
      if (!have) await tx.posReceiptTemplateVersion.create({ data: v })
      else if (have.sha256 !== v.sha256) throw new Error('EDGE_BUNDLE_TEMPLATE_VERSION_CONFLICT')
      else if (have.state !== v.state) await tx.posReceiptTemplateVersion.update({ where: { id: v.id }, data: { state: v.state } })
    }
    if (c.receiptTemplateAssignments) {
      await tx.posReceiptTemplateAssignment.deleteMany({ where: { companyId: c.companyId, id: { notIn: c.receiptTemplateAssignments.map((a) => a.id) } } })
      for (const a of c.receiptTemplateAssignments) await up(tx, 'posReceiptTemplateAssignment', a)
    }
    // Categories: parents may come after children; link them in a second pass.
    for (const k of c.categories) await up(tx, 'catalogCategory', { ...k, parentId: null }, { omit: ['parentId'] })
    for (const k of c.categories.filter((x) => x.parentId)) await tx.catalogCategory.update({ where: { id: k.id }, data: { parentId: k.parentId } })
    // Local stock is the Edge's (ledger + delegations): central figures never overwrite it.
    for (const p of c.products) await up(tx, 'catalogProduct', p, { omit: ['stock'], create: { stock: 0 } })
    await tx.catalogProduct.updateMany({ where: { companyId: c.companyId, id: { notIn: c.products.map((p) => p.id) } }, data: { enabled: false } })
    for (const v of c.variants) await up(tx, 'catalogProductVariant', v, { omit: ['stock'], create: { stock: 0 } })
    if (c.priceRules) {
      await tx.catalogPriceRule.deleteMany({ where: { companyId: c.companyId, id: { notIn: c.priceRules.map((r) => r.id) } } })
      for (const r of c.priceRules) await up(tx, 'catalogPriceRule', r)
      if (c.priceRuleSet) await tx.catalogPriceRuleSet.upsert({ where: { companyId: c.companyId }, update: { version: c.priceRuleSet.version }, create: { companyId: c.companyId, version: c.priceRuleSet.version } })
      if (c.priceRuleSetVersions?.length) await tx.catalogPriceRuleSetVersion.createMany({ data: c.priceRuleSetVersions, skipDuplicates: true })
    }
    for (const a of c.availability) await up(tx, 'catalogPosAvailability', a)
    await tx.catalogPosAvailability.deleteMany({ where: { companyId: c.companyId, outletId: c.outletId, id: { notIn: c.availability.map((a) => a.id) } } })
    for (const s of c.series) {
      const ranges = folioRanges.filter((r) => r.seriesId === s.id && r.status === 'ACTIVE')
      const current = await tx.posReceiptSeries.findUnique({ where: { id: s.id } })
      const next = current ? BigInt(current.nextNumber) : BigInt(s.from ?? 1)
      const w = s.status === 'ACTIVE' ? leasableWindow(ranges, next) : null
      const data = { companyId: s.companyId, outletId: s.outletId, terminalId: s.terminalId, code: s.code, issuer: 'DEVICE', generation: s.generation,
        status: w ? 'ACTIVE' : 'REVOKED', maxNumber: w ? w.end : (current?.maxNumber ?? next - 1n), nextNumber: w ? w.start : next }
      if (current) await tx.posReceiptSeries.update({ where: { id: s.id }, data })
      else await tx.posReceiptSeries.create({ data: { id: s.id, ...data } })
    }
    await tx.instanceConfig.upsert({ where: { key: 'edge_bundle_version' }, update: { value: bundle.version }, create: { key: 'edge_bundle_version', value: bundle.version } })
  }, { timeout: 120_000, maxWait: 15_000 })
}
