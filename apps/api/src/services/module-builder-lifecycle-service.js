// Module Builder lifecycle (phase 5): named immutable revisions, restore as a new draft, semantic diff,
// optimistic draft concurrency and the update run log (one update at a time per module, enforced by the
// database; interrupted runs are detected and reported, never silently resumed).
import { createHash } from 'node:crypto'
import { RME3_ENGINE_CONTRACT } from '@runly/module-engine'

const RME3_CONTRACT_VERSION = RME3_ENGINE_CONTRACT.schemaVersion
import { assignFieldIds, diffDefinitions, normalizeModuleDefinition, requiredFeatures } from '@runly/module-compiler'

export class LifecycleError extends Error {
  constructor(message, { code, statusCode = 400, details = null } = {}) {
    super(message)
    this.name = 'LifecycleError'
    this.code = code
    this.statusCode = statusCode
    this.details = details
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const RUN_STALE_MS = 10 * 60 * 1000

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}
export const hashDefinition = (definition) => createHash('sha256').update(canonicalJson(definition)).digest('hex')

export function featuresOf(definition) {
  const out = {}
  try { for (const need of requiredFeatures(definition)) out[need.feature] = Math.max(out[need.feature] ?? 0, need.version) } catch { /* an invalid draft still gets a revision */ }
  return out
}

const summarize = (row) => row && ({
  id: row.id, revisionNumber: row.revisionNumber, kind: row.kind, name: row.name, description: row.description, definitionHash: row.definitionHash,
  published: row.published, packageHash: row.packageHash, sourceRevisionId: row.sourceRevisionId, contractVersion: row.contractVersion,
  requiredFeatures: row.requiredFeatures, draftVersion: row.draftVersion, version: row.definition?.version ?? null, createdAt: row.createdAt, createdById: row.createdById,
})

// Reversibility of an update, from its semantic diff (what can be undone and how).
export function classifyReversibility(diff) {
  if (!diff || diff.impact === 'none') return { level: 'NONE', summary: 'No hay cambios.' }
  if (diff.destructive) return { level: 'DATA_PROTECTION_REQUIRED', summary: 'Hay cambios que pueden perder o invalidar datos: se necesita un respaldo del módulo antes de aplicar. Revertir la definición no recupera datos eliminados.' }
  if (diff.requiresMigration) return { level: 'DEFINITION_ONLY', summary: 'Se puede publicar la revisión anterior; el esquema añadido permanece (las columnas nuevas se archivan, no se borran).' }
  return { level: 'FULLY_REVERSIBLE', summary: 'Cambios de definición sin efecto en el esquema: publicar la revisión anterior los deshace.' }
}

export function createModuleBuilderLifecycleService({ prisma, now = () => new Date() }) {
  async function requireProject({ companyId, projectId }) {
    if (!UUID_RE.test(projectId ?? '')) throw new LifecycleError('Proyecto de Builder no encontrado.', { code: 'BUILDER_PROJECT_NOT_FOUND', statusCode: 404 })
    const project = await prisma.moduleBuilderProject.findUnique({ where: { id: projectId } })
    if (!project || project.companyId !== companyId) throw new LifecycleError('Proyecto de Builder no encontrado.', { code: 'BUILDER_PROJECT_NOT_FOUND', statusCode: 404 })
    return project
  }

  const safeNormalize = (definition) => { try { return normalizeModuleDefinition(definition) } catch { return definition } }

  async function nextRevisionNumber(tx, projectId) {
    const last = await tx.moduleBuilderRevision.findFirst({ where: { projectId }, orderBy: { revisionNumber: 'desc' }, select: { revisionNumber: true } })
    return (last?.revisionNumber ?? 0) + 1
  }

  // Immutable snapshot of the current draft. Saving more draft changes never touches it.
  async function createRevision({ companyId, actorId, projectId, name, description = null, expectedDraftVersion = null }) {
    const project = await requireProject({ companyId, projectId })
    const title = String(name ?? '').trim()
    if (!title || title.length > 120) throw new LifecycleError('Indica un nombre de hasta 120 caracteres.', { code: 'REVISION_NAME_REQUIRED', statusCode: 422 })
    if (expectedDraftVersion !== null && expectedDraftVersion !== project.draftVersion) throw conflict(project)
    const definition = assignFieldIds(safeNormalize(project.definition), [project.publishedDefinition]).definition
    for (let attempt = 0; ; attempt += 1) {
      try {
        const row = await prisma.$transaction(async (tx) => {
          const source = await tx.moduleBuilderRevision.findFirst({ where: { projectId }, orderBy: { revisionNumber: 'desc' }, select: { id: true } })
          return tx.moduleBuilderRevision.create({ data: {
            projectId, revisionNumber: await nextRevisionNumber(tx, projectId), definition, definitionHash: hashDefinition(definition), kind: 'NAMED', name: title,
            description: description ? String(description).slice(0, 2000) : null, sourceRevisionId: source?.id ?? null, contractVersion: RME3_CONTRACT_VERSION,
            requiredFeatures: featuresOf(definition), draftVersion: project.draftVersion, createdById: actorId ?? null,
          } })
        })
        return summarize(row)
      } catch (error) {
        if (error.code === 'P2002' && attempt < 3) continue
        throw error
      }
    }
  }

  async function listRevisions({ companyId, projectId, limit = 100 }) {
    const project = await requireProject({ companyId, projectId })
    const rows = await prisma.moduleBuilderRevision.findMany({ where: { projectId: project.id }, orderBy: { revisionNumber: 'desc' }, take: Math.min(limit, 200) })
    return rows.map(summarize)
  }

  async function getRevision({ companyId, projectId, revisionId, withDefinition = false }) {
    const project = await requireProject({ companyId, projectId })
    if (!UUID_RE.test(revisionId ?? '')) throw new LifecycleError('Revisión no encontrada.', { code: 'REVISION_NOT_FOUND', statusCode: 404 })
    const row = await prisma.moduleBuilderRevision.findUnique({ where: { id: revisionId } })
    if (!row || row.projectId !== project.id) throw new LifecycleError('Revisión no encontrada.', { code: 'REVISION_NOT_FOUND', statusCode: 404 })
    return { ...summarize(row), ...(withDefinition ? { definition: row.definition } : {}) }
  }

  const conflict = (project) => new LifecycleError('El borrador cambió desde que lo abriste. Revisa los cambios antes de guardar.', {
    code: 'BUILDER_DRAFT_CONFLICT', statusCode: 409, details: { currentDraftVersion: project.draftVersion, updatedAt: project.updatedAt, serverDefinition: project.definition },
  })

  // Restoring never rewrites history: the draft takes the revision's definition and a RESTORE revision records where it came from.
  async function restoreRevision({ companyId, actorId, projectId, revisionId, expectedDraftVersion = null }) {
    const project = await requireProject({ companyId, projectId })
    if (project.detachedAt) throw new LifecycleError('Este proyecto está en modo desarrollador y no admite edición visual.', { code: 'BUILDER_PROJECT_DETACHED', statusCode: 409 })
    const revision = await getRevision({ companyId, projectId, revisionId, withDefinition: true })
    if (expectedDraftVersion !== null && expectedDraftVersion !== project.draftVersion) throw conflict(project)
    const definition = { ...revision.definition, key: project.moduleKey }
    const updated = await prisma.$transaction(async (tx) => {
      const swapped = await tx.moduleBuilderProject.updateMany({ where: { id: project.id, draftVersion: project.draftVersion }, data: { definition, status: 'DRAFT', draftVersion: { increment: 1 }, updatedById: actorId ?? null } })
      if (swapped.count !== 1) throw conflict(await tx.moduleBuilderProject.findUnique({ where: { id: project.id } }))
      await tx.moduleBuilderRevision.create({ data: {
        projectId: project.id, revisionNumber: await nextRevisionNumber(tx, project.id), definition, definitionHash: hashDefinition(definition), kind: 'RESTORE',
        name: `Restaurada desde #${revision.revisionNumber}`, sourceRevisionId: revision.id, contractVersion: revision.contractVersion, requiredFeatures: revision.requiredFeatures,
        draftVersion: project.draftVersion + 1, createdById: actorId ?? null,
      } })
      return tx.moduleBuilderProject.findUnique({ where: { id: project.id } })
    })
    return { draftVersion: updated.draftVersion, restoredFrom: revision.id, definition: updated.definition }
  }

  // refs: 'draft' | 'published' | 'installed' (published snapshot) | revision id.
  async function resolveRef({ project, companyId, ref }) {
    if (ref === 'draft') return safeNormalize(project.definition)
    if (ref === 'published' || ref === 'installed') {
      if (!project.publishedDefinition) throw new LifecycleError('Todavía no hay una versión publicada.', { code: 'NOT_PUBLISHED', statusCode: 404 })
      return project.publishedDefinition
    }
    return (await getRevision({ companyId, projectId: project.id, revisionId: ref, withDefinition: true })).definition
  }

  async function diff({ companyId, projectId, from, to }) {
    const project = await requireProject({ companyId, projectId })
    // Both sides go through the same normalization so a snapshot and a draft restored from it compare as equal.
    const [a, b] = [safeNormalize(await resolveRef({ project, companyId, ref: from })), safeNormalize(await resolveRef({ project, companyId, ref: to }))]
    const result = diffDefinitions(a, b)
    return { from, to, ...result, reversibility: classifyReversibility(result) }
  }

  // ---- update runs --------------------------------------------------------------------------------
  async function markInterrupted(moduleKey) {
    const cutoff = new Date(now().getTime() - RUN_STALE_MS)
    return prisma.moduleBuilderUpdateRun.updateMany({ where: { moduleKey, status: 'RUNNING', heartbeatAt: { lt: cutoff } }, data: { status: 'INTERRUPTED', error: 'La actualización se interrumpió (sin señal de vida).', finishedAt: now() } })
  }

  async function startRun({ project, actorId, kind = 'PUBLISH', plan = null, planHash = null, toRevisionId = null }) {
    await markInterrupted(project.moduleKey)
    try {
      return await prisma.moduleBuilderUpdateRun.create({ data: {
        projectId: project.id, companyId: project.companyId, moduleKey: project.moduleKey, kind, startedBy: actorId ?? null, plan, planHash, toRevisionId,
        checkpoints: [{ phase: 'PLANNED', at: now().toISOString() }],
      } })
    } catch (error) {
      if (error.code === 'P2002') throw new LifecycleError('Ya hay una actualización de este módulo en curso. Espera a que termine.', { code: 'BUILDER_UPDATE_IN_PROGRESS', statusCode: 409 })
      throw error
    }
  }

  async function checkpoint(run, phase, extra = {}) {
    const current = await prisma.moduleBuilderUpdateRun.findUnique({ where: { id: run.id }, select: { checkpoints: true, status: true } })
    if (current?.status !== 'RUNNING') return
    await prisma.moduleBuilderUpdateRun.update({ where: { id: run.id }, data: { phase, heartbeatAt: now(), checkpoints: [...(current.checkpoints ?? []), { phase, at: now().toISOString(), ...extra }] } })
  }

  async function finishRun(run, { ok, error = null, toRevisionId = null, reversibility = null }) {
    await prisma.moduleBuilderUpdateRun.updateMany({ where: { id: run.id, status: 'RUNNING' }, data: { status: ok ? 'SUCCEEDED' : 'FAILED', phase: ok ? 'VERIFIED' : 'FAILED', error: error ? String(error).slice(0, 1000) : null, finishedAt: now(), ...(toRevisionId ? { toRevisionId } : {}), ...(reversibility ? { reversibility } : {}) } })
  }

  async function listRuns({ companyId, projectId, limit = 30 }) {
    const project = await requireProject({ companyId, projectId })
    await markInterrupted(project.moduleKey)
    return prisma.moduleBuilderUpdateRun.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: Math.min(limit, 100) })
  }

  return { createRevision, listRevisions, getRevision, restoreRevision, diff, startRun, checkpoint, finishRun, listRuns, markInterrupted, hashDefinition }
}
