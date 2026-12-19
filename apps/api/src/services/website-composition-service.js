import { assertWebsiteAccess } from './website-authorization-service.js'
import { normalizeWebsiteDocument } from './website-draft-service.js'
import { WebsiteServiceError, notFound } from '../routes/website/service-helpers.js'
import { BLOCK_CATALOG, MAX_BLOCKS } from '../routes/website/page-document.js'

// Saved designs ("Mis diseños") of one site: independent copies of element or section fragments.
// Inserting one copies its blocks into a page draft; publication validates them there like any block.
export const MAX_COMPOSITIONS_PER_SITE = 200
export const MAX_FRAGMENT_BYTES = 512 * 1024
const KINDS = new Set(['element', 'section'])
const KNOWN_TYPES = new Set(BLOCK_CATALOG.blocks.map(block => block.type))
const fail = (message, code = 'validation_failed', status = 422) => new WebsiteServiceError(message, status, code)
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const view = row => ({ id: row.id, name: row.name, kind: row.kind, blockCount: row.blockCount, revision: row.revision, updatedAt: row.updatedAt })

function cleanName(name) {
  const value = typeof name === 'string' ? name.trim() : ''
  if (!value || value.length > 80) throw fail('El nombre debe tener entre 1 y 80 caracteres.')
  return value
}

/** Validates an Atlas fragment ({ rootIds, blocks }) as a closed tree of catalog blocks. Returns its block count. */
export function validateFragment(fragment) {
  if (!plain(fragment) || !Array.isArray(fragment.rootIds) || !fragment.rootIds.length || !plain(fragment.blocks) || Object.keys(fragment).some(key => !['rootIds', 'blocks'].includes(key))) throw fail('Diseño inválido.')
  if (Buffer.byteLength(JSON.stringify(fragment)) > MAX_FRAGMENT_BYTES) throw fail('El diseño es demasiado grande.', 'composition_too_large')
  const count = Object.keys(fragment.blocks).length
  if (count > MAX_BLOCKS) throw fail(`Un diseño admite hasta ${MAX_BLOCKS} bloques.`, 'composition_too_large')
  // Same tree rules as a page: no cycles, no orphans, no duplicated ids.
  normalizeWebsiteDocument({ schemaVersion: 1, regions: { main: { children: fragment.rootIds } }, blocks: fragment.blocks }, { strict: true })
  const unknown = Object.values(fragment.blocks).find(block => !KNOWN_TYPES.has(block.type) || (block.props !== undefined && !plain(block.props)))
  if (unknown) throw fail(`Bloque no admitido en un diseño: ${String(unknown.type).slice(0, 60)}.`, 'unknown_block_type')
  return count
}

export function createWebsiteCompositionService({ prisma }) {
  async function site(tx, companyId, siteId) {
    const rows = await tx.$queryRaw`SELECT id FROM website_site WHERE id=${siteId}::uuid AND company_id=${companyId}::uuid AND enabled=true FOR UPDATE`
    if (!rows.length) throw notFound('Recurso')
  }
  async function owned(tx, args) {
    const row = await tx.websiteComposition.findFirst({ where: { id: args.id, companyId: args.companyId, siteId: args.siteId, enabled: true } })
    if (!row) throw notFound('Diseño')
    if (args.expectedRevision !== undefined && row.revision !== args.expectedRevision) throw fail('El diseño cambió. Actualiza la lista.', 'revision_conflict', 409)
    return row
  }
  async function room(tx, args) {
    const count = await tx.websiteComposition.count({ where: { companyId: args.companyId, siteId: args.siteId, enabled: true } })
    if (count >= MAX_COMPOSITIONS_PER_SITE) throw fail(`El sitio ya tiene ${MAX_COMPOSITIONS_PER_SITE} diseños guardados.`, 'composition_limit', 409)
  }
  const audit = (tx, args, id, action, metadata = {}) => tx.auditLog.create({ data: { actorId: args.actorId ?? null, moduleKey: 'runly.website', entityType: 'website.composition', entityId: id, action, metadata: { companyId: args.companyId, siteId: args.siteId, ...metadata } } })
  const write = run => async args => {
    assertWebsiteAccess(args.access, args.companyId, 'website.pages.update')
    return prisma.$transaction(async tx => { await site(tx, args.companyId, args.siteId); return run(tx, args) })
  }

  async function list(args) {
    assertWebsiteAccess(args.access, args.companyId, 'website.pages.read')
    const rows = await prisma.websiteComposition.findMany({ where: { companyId: args.companyId, siteId: args.siteId, enabled: true, site: { enabled: true } }, orderBy: { updatedAt: 'desc' }, take: MAX_COMPOSITIONS_PER_SITE })
    return rows.map(view)
  }
  async function get(args) {
    assertWebsiteAccess(args.access, args.companyId, 'website.pages.read')
    const row = await owned(prisma, args)
    return { ...view(row), fragment: row.fragment }
  }
  const save = write(async (tx, args) => {
    const name = cleanName(args.name)
    if (!KINDS.has(args.kind)) throw fail('Tipo de diseño inválido.')
    const blockCount = validateFragment(args.fragment)
    if (args.id) {
      const row = await owned(tx, args)
      const saved = await tx.websiteComposition.update({ where: { id: row.id }, data: { name, kind: args.kind, fragment: args.fragment, blockCount, revision: { increment: 1 } } })
      await audit(tx, args, row.id, 'composition.replace', { revision: saved.revision })
      return view(saved)
    }
    await room(tx, args)
    const saved = await tx.websiteComposition.create({ data: { companyId: args.companyId, siteId: args.siteId, name, kind: args.kind, fragment: args.fragment, blockCount, createdBy: args.actorId ?? null } })
    await audit(tx, args, saved.id, 'composition.create')
    return view(saved)
  })
  const rename = write(async (tx, args) => {
    const row = await owned(tx, args)
    const saved = await tx.websiteComposition.update({ where: { id: row.id }, data: { name: cleanName(args.name), revision: { increment: 1 } } })
    await audit(tx, args, row.id, 'composition.rename')
    return view(saved)
  })
  const duplicate = write(async (tx, args) => {
    const row = await owned(tx, args)
    await room(tx, args)
    const name = `${row.name.slice(0, 72)} (copia)`
    const saved = await tx.websiteComposition.create({ data: { companyId: args.companyId, siteId: args.siteId, name, kind: row.kind, fragment: row.fragment, blockCount: row.blockCount, createdBy: args.actorId ?? null } })
    await audit(tx, args, saved.id, 'composition.duplicate', { sourceId: row.id })
    return view(saved)
  })
  // Soft delete: pages that already received a copy keep it.
  const remove = write(async (tx, args) => {
    const row = await owned(tx, args)
    await tx.websiteComposition.update({ where: { id: row.id }, data: { enabled: false, revision: { increment: 1 } } })
    await audit(tx, args, row.id, 'composition.remove')
    return { id: row.id }
  })
  return { list, get, save, rename, duplicate, remove }
}
