// Desactivados providers for Calendario, Flota, Documentos and Archivos (spec
// 2026-10-03-records-trash-design §5.4, "other modules join with the same
// contract"). Canvas (boards are deleted, not archived) and Compras (status
// workflow, no deactivation) have nothing to list.
import { TrashError, TrashInUseError, isForeignKeyViolation } from './trash-errors.js'
import { contains, prismaProvider } from './core-trash-providers.js'
import { createFilesFolders } from '../files/folders.js'

const dateLabel = (value) => (value ? new Date(value).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' }) : null)

export const MORE_TRASH_PROVIDERS = Object.freeze([
  prismaProvider({
    id: 'runly.calendar:event', table: 'calendar_event', moduleKey: 'runly.calendar', moduleName: 'Calendario',
    label: 'Evento', pluralLabel: 'Eventos', restorePermission: 'calendar.events.delete', delegate: 'calendarEvent',
    scope: (companyId) => ({ calendar: { companyId } }),
    select: { id: true, title: true, startAt: true, updatedAt: true },
    toLabel: (row) => [row.title, dateLabel(row.startAt)].filter(Boolean).join(' · '),
    searchWhere: (term) => ({ title: contains(term) }),
  }),
  prismaProvider({
    id: 'runly.fleet:vehicle', table: 'fleet_vehicle', moduleKey: 'runly.fleet', moduleName: 'Flota',
    label: 'Vehículo', pluralLabel: 'Vehículos', restorePermission: 'fleet.vehicles.delete', delegate: 'fleetVehicle',
    select: { id: true, plate: true, brand: true, modelName: true, updatedAt: true },
    toLabel: (row) => [row.plate, [row.brand, row.modelName].filter(Boolean).join(' ')].filter(Boolean).join(' · '),
    searchWhere: (term) => ({ OR: [{ plate: contains(term) }, { brand: contains(term) }, { modelName: contains(term) }] }),
  }),
  prismaProvider({
    id: 'runly.fleet:driver', table: 'fleet_driver', moduleKey: 'runly.fleet', moduleName: 'Flota',
    label: 'Conductor', pluralLabel: 'Conductores', restorePermission: 'fleet.drivers.delete', delegate: 'fleetDriver',
    select: { id: true, firstName: true, lastName: true, updatedAt: true },
    toLabel: (row) => `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim(),
    searchWhere: (term) => ({ OR: [{ firstName: contains(term) }, { lastName: contains(term) }] }),
  }),
  prismaProvider({
    id: 'runly.documents:template', table: 'document_template', moduleKey: 'runly.documents', moduleName: 'Documentos',
    label: 'Plantilla', pluralLabel: 'Plantillas', restorePermission: 'documents.templates.delete', delegate: 'documentTemplate',
    select: { id: true, name: true, updatedAt: true },
    toLabel: (row) => row.name,
    searchWhere: (term) => ({ name: contains(term) }),
  }),
  prismaProvider({
    id: 'runly.documents:generated', table: 'generated_document', moduleKey: 'runly.documents', moduleName: 'Documentos',
    label: 'Documento generado', pluralLabel: 'Documentos generados', restorePermission: 'documents.generated.delete', delegate: 'generatedDocument',
    select: { id: true, createdAt: true, updatedAt: true, template: { select: { name: true } } },
    toLabel: (row) => [row.template?.name ?? 'Documento', dateLabel(row.createdAt)].filter(Boolean).join(' · '),
    searchWhere: (term) => ({ template: { name: contains(term) } }),
  }),
])

// Papelera of Archivos (spec 2026-12-23-files-trash-design): what was deleted from
// Files is purged automatically after FILES_TRASH_DAYS. For files that were already
// disabled before the Papelera existed, the clock starts the first time it runs.
export const FILES_TRASH_DAYS = 30
export async function filesTrashCutoff(prisma, now = Date.now()) {
  const key = 'trash.retention.since.runly.files'
  const row = await prisma.instanceConfig.findUnique({ where: { key } })
  const since = row?.value && !Number.isNaN(Date.parse(row.value)) ? Date.parse(row.value) : now
  if (!row) await prisma.instanceConfig.upsert({ where: { key }, update: {}, create: { key, value: new Date(since).toISOString() } })
  if (now < since + FILES_TRASH_DAYS * 86_400_000) return null
  // Files keep their own 30 days whatever the company retention (a company set to "Nunca" is skipped by runAutoPurge).
  return new Date(now - FILES_TRASH_DAYS * 86_400_000)
}

// Archivos goes through files-service: it enforces restricted-file access and
// removes the stored object on purge (Office files keep their recovery history,
// so files-service only disables them; they cannot be purged from here).
export function createFilesTrashProvider({ filesService }) {
  if (!filesService) return null
  const call = (ctx, extra) => ({ authUserId: ctx.authUserId, activeContext: ctx.activeContext, ...extra })
  return {
    id: 'runly.files:file', table: 'file_asset', transactional: false, moduleKey: 'runly.files', moduleName: 'Archivos',
    label: 'Archivo', pluralLabel: 'Archivos',
    permissions: { restore: 'files.assets.update', purge: 'files.assets.delete' },
    // Files that went with a folder follow that folder (runly.files:folder).
    async count(ctx) {
      return (await filesService.list(call(ctx, { query: { workspace: 'trash', page: 1, pageSize: 1 } }))).pagination?.total ?? 0
    },
    async list(ctx, { search = '', page = 1 } = {}) {
      const result = await filesService.list(call(ctx, { query: { workspace: 'trash', q: search, page, pageSize: 25, sortBy: 'updatedAt' } }))
      return { items: (result.data ?? []).map((file) => ({ id: file.id, label: file.originalName, deactivatedAt: file.updatedAt })), total: result.pagination?.total ?? 0 }
    },
    async expired({ prisma, companyId }, before, limit = 200) {
      const cutoff = await filesTrashCutoff(prisma)
      if (!cutoff) return []
      const rows = await prisma.fileAsset.findMany({ where: { entityId: companyId, enabled: false, trashFolderId: null, updatedAt: { lt: cutoff } }, select: { id: true }, orderBy: { updatedAt: 'asc' }, take: limit })
      return rows.map((row) => row.id)
    },
    async restore(ctx, id) {
      const file = await filesService.setEnabled(call(ctx, { id, enabled: true }))
      return { id: file.id, label: file.originalName }
    },
    async purge(ctx, id) {
      const before = await ctx.prisma.fileAsset.findFirst({ where: { id, ...(ctx.companyId ? { entityId: ctx.companyId } : {}) } })
      if (!before || before.enabled) throw new TrashError('El archivo no está desactivado o no existe.', 404)
      try {
        // Automatic purge runs without a user; the file is already scoped to the company above.
        if (ctx.authUserId) await filesService.delete(call(ctx, { id }))
        else await filesService.purgeAssets([before])
      } catch (error) {
        if (isForeignKeyViolation(error)) throw new TrashInUseError('está adjunto a otros registros')
        throw error
      }
      if (await ctx.prisma.fileAsset.findUnique({ where: { id }, select: { id: true } })) {
        throw new TrashError('Los documentos de Office conservan su historial de versiones y no se pueden eliminar definitivamente.', 409, 'office_history')
      }
      return { id, label: before.originalName }
    },
  }
}

// Folders in the Papelera of Archivos: only the automatic purge after FILES_TRASH_DAYS goes
// through Desactivados; listing, restore and manual purge live in the Files Papelera view.
export function createFilesFolderTrashProvider({ prisma, filesService }) {
  if (!filesService) return null
  const folders = createFilesFolders({ prisma, filesService, people: null })
  return {
    id: 'runly.files:folder', table: null, transactional: false, purgeOnly: true, moduleKey: 'runly.files', moduleName: 'Archivos',
    label: 'Carpeta', pluralLabel: 'Carpetas',
    permissions: { restore: 'files.assets.delete', purge: 'files.assets.delete' },
    async expired({ companyId }, _before, limit = 200) {
      const cutoff = await filesTrashCutoff(prisma)
      if (!cutoff) return []
      const rows = await prisma.fileFolder.findMany({ where: { companyId, trashedAt: { lt: cutoff } }, select: { id: true }, orderBy: { trashedAt: 'asc' }, take: limit })
      return rows.map((row) => row.id)
    },
    async purge(ctx, id) {
      const folder = await prisma.fileFolder.findFirst({ where: { id, companyId: ctx.companyId, trashedAt: { not: null } }, select: { name: true } })
      if (!folder) throw new TrashError('La carpeta no está en la papelera.', 404)
      await folders.purgeById(ctx.companyId, id)
      return { id, label: folder.name }
    },
  }
}
