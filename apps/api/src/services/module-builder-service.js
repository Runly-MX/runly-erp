// Module Builder backend service (No-Code Module Builder MVP). This is the
// single domain layer behind builder-routes.js: it owns ModuleBuilderProject
// persistence and is the only place that calls @runly/module-compiler and
// the ModulePackageService wiring for Builder-managed modules. A project's
// `definition` column is the draft ModuleDefinition JSON; it is never
// itself installed. Publishing compiles it, archives the exact same package
// format the CLI/ZIP-upload path produces, and installs it through the
// existing RME3 lifecycle — no parallel compiler, packaging or install
// pipeline. See
// docs/superpowers/specs/2026-09-27-rme3-no-code-module-builder-architecture.md §21.
import { createHash, randomUUID } from 'node:crypto'
import {
  compileModule,
  archiveModule,
  developerDocFiles,
  goldenScreenFiles,
  normalizeModuleDefinition,
  validateModuleDefinition,
  assignFieldIds,
  automationServiceKeys,
} from '@runly/module-compiler'
import { validateManifest, RESERVED_NAMESPACES } from '@runly/module-engine'
import { createModuleBuilderLifecycleService, featuresOf, classifyReversibility } from './module-builder-lifecycle-service.js'
import { diffDefinitions } from '@runly/module-compiler'
import { createModuleArtifactService } from './module-artifact-service.js'
import { resolveActiveModulesDir, resolveModulesDir } from './module-upload-service.js'
import { createModulePackageWiring } from './module-package-wiring-service.js'
import { invalidateModuleCaches } from './module-cache-service.js'
import { buildDefinitionFromTemplate, BUILDER_TEMPLATE_CATALOG, BUILDER_TEMPLATE_KEYS } from './module-builder-templates.js'
import { buildPreview } from './module-builder-preview-service.js'
import { createBuilderPackageSync, extensionFileHashes, extensionsDigestKey, unrecordedExtensionFiles } from './module-builder-package-sync.js'
import { createModuleServices } from './module-services/module-services.js'
import { MODULE_CODE_AUTHORITY } from '../lib/module-code-authority.js'

export class ModuleBuilderError extends Error {
  constructor(message, { code, statusCode = 400, details = null } = {}) {
    super(message)
    this.name = 'ModuleBuilderError'
    this.code = code ?? 'MODULE_BUILDER_ERROR'
    this.statusCode = statusCode
    this.details = details
  }
}

// Extension files are developer code (views/*.custom.js is import()ed by the
// API when the package is staged; components/** runs in every user's browser).
// They may only enter a project from a ZIP the platform owner uploaded
// (module-builder-package-sync.js). A visual edit may keep them as stored or
// remove them, never add or change them (F1B.0).
const EXTENSIONS_READ_ONLY = 'El código personalizado de un módulo solo puede llegar desde un paquete autorizado por el propietario de la plataforma. Desde el editor visual solo se puede conservar o quitar.'
export function guardClientExtensions(incoming, stored = null) {
  if (!unrecordedExtensionFiles(incoming, extensionFileHashes(stored)).length) return
  throw new ModuleBuilderError(EXTENSIONS_READ_ONLY, { code: 'BUILDER_EXTENSIONS_READ_ONLY', statusCode: 403 })
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Builder-managed modules are always under the `custom.` namespace, but the
// slug itself must accept exactly what @runly/module-compiler's own
// MODULE_KEY pattern accepts (packages/module-compiler/src/definition.js) —
// including underscores (e.g. `custom.vehicle_control`). A stricter regex
// here would let the Builder reject a key the compiler would happily
// accept, which is the "Builder says invalid, compiler would say fine"
// inconsistency this project explicitly guards against.
const MODULE_KEY_RE = /^custom\.[a-z][a-z0-9_]*$/

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function definitionHash(definition) {
  return createHash('sha256').update(canonicalJson(definition)).digest('hex')
}

function assertModuleKey(moduleKey) {
  if (!MODULE_KEY_RE.test(moduleKey ?? '')) {
    throw new ModuleBuilderError('El module key debe usar el formato custom.<slug>.', { code: 'INVALID_BUILDER_MODULE_KEY', statusCode: 422 })
  }
  if (RESERVED_NAMESPACES.some((prefix) => moduleKey.startsWith(prefix))) {
    throw new ModuleBuilderError('El namespace del módulo está reservado.', { code: 'RESERVED_MODULE_NAMESPACE', statusCode: 422 })
  }
}

function suggestModuleKey(name) {
  const slug = (name ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 24) || 'modulo'
  return `custom.${/^[a-z]/.test(slug) ? slug : `m${slug}`}`
}

// publishedDefinition is always a fully compiled/normalized snapshot (it's
// literally compileModule()'s `.definition`), but the draft column is
// whatever raw shape the client last PATCHed — missing entity ids, missing
// generated permissions/views/navigation, etc. Hashing them as-is made
// hasUnpublishedChanges report `true` right after every successful publish,
// even with zero real edits, since normalization alone changes the byte
// shape. Normalizing the draft first (the spec's own "comparar por
// definición/hash normalizado") fixes that; normalizeModuleDefinition()
// doesn't validate, so a draft that's incomplete enough to throw (e.g. an
// entity added but not yet labeled) falls back to the safe answer: assume
// unpublished changes, since an invalid draft can't be meaningfully diffed
// against the last published one anyway.
// `status` only describes the draft (every save sets DRAFT, even for an
// installed module), so "is this module installed?" must come from
// publishedAt — otherwise editing a published module unlocks deleting its
// project and blocks converting it to advanced mode.
function wasPublished(project) {
  return Boolean(project.publishedAt)
}

function hasUnpublishedChanges(project) {
  if (!project.publishedDefinition) return true
  try {
    return definitionHash(normalizeModuleDefinition(project.definition)) !== definitionHash(project.publishedDefinition)
  } catch {
    return true
  }
}

function serializeProject(project) {
  return {
    id: project.id,
    companyId: project.companyId,
    moduleKey: project.moduleKey,
    name: project.name,
    description: project.description,
    status: project.status,
    schemaVersion: project.schemaVersion,
    definition: project.definition,
    publishedDefinition: project.publishedDefinition,
    publishedPackageHash: project.publishedPackageHash,
    publishedVersion: project.publishedVersion,
    detachedAt: project.detachedAt,
    hasUnpublishedChanges: hasUnpublishedChanges(project),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    draftVersion: project.draftVersion ?? 1,
    publishedAt: project.publishedAt,
  }
}

export function createModuleBuilderService({ prisma, bundlerSvc = null, routeLoader = null, cacheDel = () => {} }) {
  const wiring = createModulePackageWiring({ prisma, bundlerSvc, routeLoader, cacheDel })
  const packageSync = createBuilderPackageSync({ prisma })
  const moduleServices = createModuleServices({ prisma })
  const lifecycle = createModuleBuilderLifecycleService({ prisma })

  async function requireProject({ companyId, projectId }) {
    // A malformed :id path param (not a UUID) used to reach Prisma's
    // findUnique and throw a raw validation error, surfacing as a bare 500
    // instead of the same 404 a well-formed-but-nonexistent id gets. Found
    // during golden-path QA error-state testing.
    if (!UUID_RE.test(projectId ?? '')) {
      throw new ModuleBuilderError('Proyecto de Builder no encontrado.', { code: 'BUILDER_PROJECT_NOT_FOUND', statusCode: 404 })
    }
    const project = await prisma.moduleBuilderProject.findUnique({ where: { id: projectId } })
    if (!project || project.companyId !== companyId) {
      throw new ModuleBuilderError('Proyecto de Builder no encontrado.', { code: 'BUILDER_PROJECT_NOT_FOUND', statusCode: 404 })
    }
    return project
  }

  async function listProjects({ companyId }) {
    const projects = await prisma.moduleBuilderProject.findMany({
      where: { companyId },
      orderBy: { updatedAt: 'desc' },
    })
    return projects.map(serializeProject)
  }

  // Real installation state comes from the module registry rows, never from publishedDefinition (the last published revision).
  async function getInstallation({ companyId, moduleKey }) {
    const row = await prisma.runlyModule.findUnique({
      where: { key: moduleKey },
      select: { id: true, version: true, status: true, enabled: true, hasBundle: true, installedAt: true },
    })
    if (!row || row.status === 'UNINSTALLED') return { state: 'not_installed', version: null }
    const link = await prisma.companyModule.findUnique({ where: { companyId_moduleId: { companyId, moduleId: row.id } }, select: { enabled: true } })
    const active = row.status === 'INSTALLED' && row.enabled && link?.enabled !== false
    return { state: active ? 'installed' : 'disabled', status: row.status, version: row.version, hasBundle: row.hasBundle, installedAt: row.installedAt }
  }

  async function getProject({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    return { ...serializeProject(project), installation: await getInstallation({ companyId, moduleKey: project.moduleKey }) }
  }

  async function createProject({ companyId, actorId, name, moduleKey, description, icon, color, template = 'blank', definition }) {
    const trimmedName = (name ?? '').trim()
    if (!trimmedName) throw new ModuleBuilderError('El nombre del módulo es obligatorio.', { code: 'REQUIRED', statusCode: 422 })
    const resolvedKey = (moduleKey ?? '').trim() || suggestModuleKey(trimmedName)
    assertModuleKey(resolvedKey)

    const existingByKey = await prisma.moduleBuilderProject.findUnique({ where: { moduleKey: resolvedKey } })
    if (existingByKey) throw new ModuleBuilderError('Ya existe un proyecto con ese module key.', { code: 'BUILDER_MODULE_KEY_TAKEN', statusCode: 409 })
    const existingModule = await prisma.runlyModule.findUnique({ where: { key: resolvedKey } })
    if (existingModule) throw new ModuleBuilderError('Ya existe un módulo instalado con ese key.', { code: 'MODULE_KEY_ALREADY_INSTALLED', statusCode: 409 })

    if (!BUILDER_TEMPLATE_KEYS.includes(template) && !definition) {
      throw new ModuleBuilderError('Plantilla desconocida.', { code: 'UNKNOWN_BUILDER_TEMPLATE', statusCode: 422 })
    }
    guardClientExtensions(definition?.extensions)
    const draft = definition ?? buildDefinitionFromTemplate(template, { moduleKey: resolvedKey, name: trimmedName, description, icon, color })
    draft.key = resolvedKey

    const project = await prisma.moduleBuilderProject.create({
      data: {
        companyId,
        moduleKey: resolvedKey,
        name: trimmedName,
        description: description ?? null,
        status: 'DRAFT',
        definition: draft,
        createdById: actorId,
        updatedById: actorId,
      },
    })
    return serializeProject(project)
  }

  async function updateDefinition({ companyId, actorId, projectId, definition, name, description, expectedDraftVersion = null }) {
    const project = await requireProject({ companyId, projectId })
    // Optimistic concurrency: an editor that holds an older draft is told, never silently merged over newer work.
    if (expectedDraftVersion !== null && expectedDraftVersion !== project.draftVersion) {
      throw new ModuleBuilderError('El borrador cambió desde que lo abriste. Revisa los cambios antes de guardar.', { code: 'BUILDER_DRAFT_CONFLICT', statusCode: 409, details: { currentDraftVersion: project.draftVersion, updatedAt: project.updatedAt, serverDefinition: project.definition } })
    }
    if (project.status === 'PUBLISHED' && project.detachedAt) {
      throw new ModuleBuilderError('Este proyecto está en modo desarrollador (se edita como código) y ya no admite edición visual.', { code: 'BUILDER_PROJECT_DETACHED', statusCode: 409 })
    }
    if (definition && Object.prototype.hasOwnProperty.call(definition, 'extensions')) guardClientExtensions(definition.extensions, project.definition?.extensions)
    const nextDefinition = { ...(definition ?? project.definition), key: project.moduleKey }
    // React screens captured from an uploaded ZIP live in `extensions`. An
    // editor that loaded the draft before the capture autosaves without the
    // key: keep the stored ones. Removing them sends an explicit value.
    if (definition && !Object.prototype.hasOwnProperty.call(definition, 'extensions') && project.definition?.extensions) {
      nextDefinition.extensions = project.definition.extensions
    }
    // Keep stable field ids an editor with a stale draft did not send.
    const withIds = assignFieldIds(nextDefinition, [project.definition, project.publishedDefinition])
    // The version check and the write are one statement: two saves of the same version cannot both win.
    const swapped = await prisma.moduleBuilderProject.updateMany({
      where: { id: project.id, draftVersion: project.draftVersion },
      data: {
        definition: withIds.definition,
        name: name ?? project.name,
        description: description !== undefined ? description : project.description,
        status: 'DRAFT',
        updatedById: actorId,
        draftVersion: { increment: 1 },
      },
    })
    if (swapped.count !== 1) {
      const latest = await prisma.moduleBuilderProject.findUnique({ where: { id: project.id } })
      throw new ModuleBuilderError('El borrador cambió mientras lo guardabas. Revisa los cambios antes de guardar.', { code: 'BUILDER_DRAFT_CONFLICT', statusCode: 409, details: { currentDraftVersion: latest?.draftVersion, updatedAt: latest?.updatedAt, serverDefinition: latest?.definition } })
    }
    return serializeProject(await prisma.moduleBuilderProject.findUnique({ where: { id: project.id } }))
  }

  function normalizeAndValidate(rawDefinition) {
    const normalized = normalizeModuleDefinition(rawDefinition)
    const result = validateModuleDefinition(normalized)
    return { normalized, ...result }
  }

  async function validateProject({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    const { normalized, valid, errors, warnings } = normalizeAndValidate(project.definition)
    await prisma.moduleBuilderProject.update({
      where: { id: project.id },
      data: { status: valid ? 'VALIDATED' : 'DRAFT' },
    })
    return { valid, errors, warnings, definition: normalized }
  }

  function compileDefinition(rawDefinition) {
    const { normalized, valid, errors, warnings } = normalizeAndValidate(rawDefinition)
    if (!valid) throw new ModuleBuilderError('ModuleDefinition inválida.', { code: 'INVALID_MODULE_DEFINITION', statusCode: 422, details: { errors, warnings } })
    return compileModule(normalized)
  }

  async function compileProject({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    const compiled = compileDefinition(project.definition)
    return {
      moduleKey: compiled.moduleKey,
      packageHash: compiled.packageHash,
      files: compiled.files.map((file) => ({ path: file.path, bytes: Buffer.byteLength(file.content) })),
      entityCount: compiled.definition.entities.length,
      fieldCount: compiled.definition.entities.reduce((sum, entity) => sum + entity.fields.length, 0),
      viewCount: compiled.definition.views.length,
      permissionCount: compiled.definition.permissions.length,
      diagnostics: compiled.diagnostics,
    }
  }

  async function previewProject({ companyId, projectId, viewKey }) {
    const project = await requireProject({ companyId, projectId })
    const normalized = normalizeModuleDefinition(project.definition)
    return buildPreview(normalized, viewKey)
  }

  async function exportPackage({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    const compiled = compileDefinition(project.definition)
    // The download also carries docs/ (offline developer docs) and docs/ejemplos/
    // (golden screens for the first entity); publish/install packages do not.
    const buffer = await archiveModule({ ...compiled, files: [...compiled.files, ...developerDocFiles(), ...goldenScreenFiles(compiled.definition)] })
    return { buffer, filename: `${project.moduleKey}-${compiled.definition.version}.zip`, packageHash: compiled.packageHash }
  }

  async function getPublishImpact({ companyId, projectId, canGrant = false }) {
    const project = await requireProject({ companyId, projectId })
    const compiled = compileDefinition(project.definition)
    const existingModule = await prisma.runlyModule.findUnique({ where: { key: project.moduleKey } })
    // Services the automations call that are not authorized yet: publishing authorizes them only for publishers who manage modules.
    const services = automationServiceKeys(compiled.definition)
    const granted = new Set((await moduleServices.listGrants(project.moduleKey)).map((grant) => grant.serviceKey))
    const newServices = moduleServices.describe(services.filter((key) => !granted.has(key)))
    return {
      moduleKey: project.moduleKey,
      action: existingModule ? 'UPDATE' : 'PUBLISH',
      serviceGrants: { canGrant: Boolean(canGrant), willAuthorize: canGrant ? newServices : [], pending: canGrant ? [] : newServices },
      currentVersion: existingModule?.version ?? null,
      nextVersion: compiled.definition.version,
      entityCount: compiled.definition.entities.length,
      fieldCount: compiled.definition.entities.reduce((sum, entity) => sum + entity.fields.length, 0),
      viewCount: compiled.definition.views.length,
      permissionCount: compiled.definition.permissions.length,
      packageHash: compiled.packageHash,
      installed: existingModule?.status === 'INSTALLED',
      schemaNote: existingModule
        ? 'Los cambios de estructura se revisan al publicar: si alguno necesita un dato (por ejemplo, un campo obligatorio nuevo en una tabla con registros), te lo pediremos. Antes de aplicar se guarda un respaldo.'
        : 'Se creará un módulo nuevo; no hay esquema previo que comparar.',
    }
  }

  // Dry run of an update: what changes (semantic diff), how reversible it is and the verified migration plan
  // (operations, preflight counts, blockers, drift) for the draft against what is installed. Applies nothing.
  async function getUpdatePlan({ companyId, projectId, decisions = {} }) {
    const project = await requireProject({ companyId, projectId })
    const compiled = compileDefinition(project.definition)
    const diff = diffDefinitions(project.publishedDefinition ?? { entities: [] }, compiled.definition)
    const reversibility = classifyReversibility(diff)
    const modulesDir = await resolveModulesDir()
    let plan = null
    if (modulesDir && wiring.packageSvc?.checkZip) {
      const report = await wiring.packageSvc.checkZip({ key: project.moduleKey, fileBuffer: await archiveModule(compiled), modulesDir, decisions, authority: MODULE_CODE_AUTHORITY.BUILDER_COMPILER })
      plan = { blocked: Boolean(report.blocked), blockers: report.blockers ?? [], changes: report.changes ?? [], warnings: report.warnings ?? [], structure: report.structure ?? null, decisionsPending: Boolean(report.decisionsPending), noChanges: Boolean(report.noChanges), versionNotIncreased: Boolean(report.versionNotIncreased) }
    }
    const blocked = Boolean(plan?.blocked)
    const running = await prisma.moduleBuilderUpdateRun.findFirst({ where: { moduleKey: project.moduleKey, status: 'RUNNING' }, select: { id: true, startedAt: true } })
    return { moduleKey: project.moduleKey, fromVersion: project.publishedDefinition?.version ?? null, toVersion: compiled.definition.version, packageHash: compiled.packageHash, draftVersion: project.draftVersion, diff, reversibility, plan, canApply: !blocked && !running, blockedBy: running ? 'UPDATE_IN_PROGRESS' : blocked ? 'MIGRATION_BLOCKERS' : null }
  }

  // Services the automations call (spec 2026-10-04-builder-automations §4.4):
  // publishing is the consent when the publisher manages modules; otherwise
  // they stay pending for an administrator (Módulos > detalle del módulo).
  async function syncAutomationGrants({ moduleKey, definition, actorId, canGrant }) {
    const services = automationServiceKeys(definition)
    if (canGrant) {
      await moduleServices.setGrants({ moduleKey, serviceKeys: services, grantedBy: actorId })
      return { services, pendingGrants: [] }
    }
    const granted = new Set((await moduleServices.listGrants(moduleKey)).map((grant) => grant.serviceKey))
    return { services, pendingGrants: services.filter((key) => !granted.has(key)) }
  }

  // Any failure after the run started (compile errors before it never start one) closes it as FAILED.
  async function publishProject(args) {
    const ctx = { run: null }
    try { return await publishProjectCore(args, ctx) } catch (error) {
      if (ctx.run) await lifecycle.finishRun(ctx.run, { ok: false, error: error?.message, reversibility: ctx.reversibility }).catch(() => {})
      throw error
    }
  }

  async function publishProjectCore({ companyId, actorId, projectId, decisions = {}, canGrant = false, rollout = null }, ctx) {
    const project = await requireProject({ companyId, projectId })
    if (project.detachedAt) {
      throw new ModuleBuilderError('Este proyecto está en modo desarrollador: instala su código desde Módulos > Subir módulo.', { code: 'BUILDER_PROJECT_DETACHED', statusCode: 409 })
    }
    // Stable field ids before the first publish that needs them (renames keep data).
    const withIds = assignFieldIds(project.definition, [project.publishedDefinition])
    if (withIds.changed) {
      await prisma.moduleBuilderProject.update({ where: { id: project.id }, data: { definition: withIds.definition } })
    }
    // Extensions compile into server-imported views and browser code: only the
    // exact set captured from an authorized package may be published (F1B.0).
    if (withIds.definition.extensions?.files?.length) {
      const recorded = await prisma.instanceConfig.findUnique({ where: { key: extensionsDigestKey(project.moduleKey) }, select: { value: true } })
      let hashes = []
      try { hashes = JSON.parse(recorded?.value ?? '[]') } catch { hashes = [] }
      const unverified = unrecordedExtensionFiles(withIds.definition.extensions, Array.isArray(hashes) ? hashes : [])
      if (unverified.length) throw new ModuleBuilderError(EXTENSIONS_READ_ONLY, { code: 'BUILDER_EXTENSIONS_UNVERIFIED', statusCode: 403, details: { files: unverified } })
    }
    const compiled = compileDefinition(withIds.definition)
    const modulesDir = await resolveModulesDir()
    if (!modulesDir) throw new ModuleBuilderError('No hay un directorio de módulos configurado en esta instancia.', { code: 'MODULES_DIR_NOT_CONFIGURED', statusCode: 503 })
    if (!wiring.packageSvc) throw new ModuleBuilderError('El servicio de paquetes de módulos no está disponible.', { code: 'MODULE_PACKAGE_PUBLISH_UNAVAILABLE', statusCode: 503 })

    // One update at a time per module (database-enforced) and a durable record of how far it got.
    const reversibility = classifyReversibility(diffDefinitions(project.publishedDefinition ?? { entities: [] }, compiled.definition))
    const run = await lifecycle.startRun({ project, actorId, kind: project.publishedDefinition ? 'UPDATE' : 'PUBLISH', plan: { from: project.publishedDefinition?.version ?? null, to: compiled.definition.version, packageHash: compiled.packageHash, decisions }, planHash: compiled.packageHash })
    ctx.run = run
    ctx.reversibility = reversibility.level
    const buffer = await archiveModule(compiled)
    let publishResult
    try {
      // Every file was generated by compileDefinition above, not supplied by the caller.
      publishResult = await wiring.packageSvc.publishZip({ key: project.moduleKey, fileBuffer: buffer, modulesDir, actorId, decisions, authority: MODULE_CODE_AUTHORITY.BUILDER_COMPILER })
    } catch (error) {
      throw new ModuleBuilderError(error.message ?? 'No se pudo publicar el módulo.', {
        code: error.code ?? 'MODULE_PACKAGE_PUBLISH_FAILED',
        statusCode: error.statusCode ?? 500,
        details: error.details ?? null,
      })
    }

    await lifecycle.checkpoint(run, 'MIGRATED', { outcome: publishResult.outcome, schemaMigration: publishResult.schemaMigration?.applied ?? null })
    let installResult = null
    {
      // An unchanged definition still reinstalls a module that was uninstalled since (publishing is how it comes back).
      const moduleRow = await prisma.runlyModule.findUnique({ where: { key: project.moduleKey } })
      if (moduleRow && moduleRow.status !== 'INSTALLED' && (publishResult.outcome !== 'NO_CHANGES' || moduleRow.status === 'UNINSTALLED')) {
        const manifestValidation = validateManifest(moduleRow.manifest)
        if (!manifestValidation.valid) {
          throw new ModuleBuilderError('El manifiesto generado no es instalable.', { code: 'INVALID_GENERATED_MANIFEST', statusCode: 500, details: manifestValidation.errors })
        }
        installResult = await wiring.lifecycleSvc.installModule({ manifest: moduleRow.manifest, actorId, requestId: randomUUID(), companyId })
        if (routeLoader) await routeLoader.reloadModule(project.moduleKey).catch(() => null)
        if (bundlerSvc) await bundlerSvc.buildModuleBundle(project.moduleKey).catch(() => null)
        // publishZip() already busted the module caches, but BEFORE this
        // install flipped the module to INSTALLED — any /blueprints or
        // /runtime/modules request in between re-cached the pre-install
        // state for the cache TTL, so the new module/menu stayed hidden
        // until a later reload. Bust again now that install is done.
        await invalidateModuleCaches(cacheDel).catch(() => null)
      }
    }

    await lifecycle.checkpoint(run, 'INSTALLED')
    const previousRevision = await prisma.moduleBuilderRevision.findFirst({
      where: { projectId: project.id },
      orderBy: { revisionNumber: 'desc' },
      select: { id: true, revisionNumber: true },
    })
    const published = await prisma.moduleBuilderRevision.create({
      data: {
        projectId: project.id,
        revisionNumber: (previousRevision?.revisionNumber ?? 0) + 1,
        definition: compiled.definition,
        definitionHash: definitionHash(compiled.definition),
        published: true,
        packageHash: compiled.packageHash,
        kind: 'PUBLISH',
        name: `Publicada ${compiled.definition.version}`,
        sourceRevisionId: previousRevision?.id ?? null,
        contractVersion: 1,
        requiredFeatures: featuresOf(compiled.definition),
        draftVersion: project.draftVersion,
        createdById: actorId,
      },
    })
    const updated = await prisma.moduleBuilderProject.update({
      where: { id: project.id },
      data: {
        status: 'PUBLISHED',
        publishedDefinition: compiled.definition,
        publishedPackageHash: compiled.packageHash,
        publishedVersion: compiled.definition.version,
        publishedAt: new Date(),
        updatedById: actorId,
      },
    })
    // The installed bytes become an immutable artifact tied to this revision; nothing counts as active before it verifies.
    let artifact = null, rolled = null
    if (publishResult.outcome !== 'NO_CHANGES' || !(await prisma.moduleBuilderArtifact.findFirst({ where: { moduleKey: project.moduleKey, status: 'ACTIVE' }, select: { id: true } }))) {
      const artifacts = createModuleArtifactService({ prisma, modulesDir, installedDir: await resolveActiveModulesDir() })
      const previous = await prisma.moduleBuilderArtifact.findFirst({ where: { moduleKey: project.moduleKey, status: 'ACTIVE' } })
      try {
        artifact = await artifacts.createCandidate({ project, revision: published, actorId })
        await lifecycle.checkpoint(run, 'ARTIFACT', { artifactId: artifact.id, contentHash: artifact.contentHash })
        artifact = await artifacts.activate(artifact)
        rolled = await artifacts.rollout({ artifact, stages: Array.isArray(rollout?.stages) ? rollout.stages : null })
        await lifecycle.checkpoint(run, rolled.halted ? 'ROLLOUT_HALTED' : 'ROLLED_OUT', { companies: rolled.companies.length })
      } catch (error) {
        // Failed verification: put the previous verified code back instead of leaving unverified code installed.
        if (previous && previous.id !== artifact?.id) await artifacts.restoreCode({ artifact: previous, actorId }).catch(() => {})
        throw error
      }
    }
    const grants = await syncAutomationGrants({ moduleKey: project.moduleKey, definition: compiled.definition, actorId, canGrant })
    await lifecycle.finishRun(run, { ok: true, toRevisionId: published.id, reversibility: reversibility.level })
    return {
      project: serializeProject(updated),
      outcome: publishResult.outcome,
      services: grants.services,
      pendingGrants: grants.pendingGrants,
      publicationPlan: publishResult.publicationPlan,
      schemaMigration: publishResult.schemaMigration,
      installed: Boolean(installResult),
      artifact: artifact ? { id: artifact.id, contentHash: artifact.contentHash, status: artifact.status } : null,
      rollout: rolled,
    }
  }

  async function listRevisions({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    return prisma.moduleBuilderRevision.findMany({
      where: { projectId: project.id },
      orderBy: { revisionNumber: 'desc' },
      select: { id: true, revisionNumber: true, definitionHash: true, published: true, packageHash: true, createdAt: true, createdById: true },
    })
  }

  async function detachProject({ companyId, actorId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    // Any project can switch to developer mode, published or not: the code
    // is then installed through Módulos > Subir módulo (which also detaches
    // automatically, see module-builder-package-sync.js).
    if (project.detachedAt) return serializeProject(project)
    // Developer mode starts from the downloadable ZIP, which only exists for a
    // valid definition (e.g. at least one entity); refuse before freezing.
    const { valid, errors, warnings } = normalizeAndValidate(project.definition)
    if (!valid) throw new ModuleBuilderError('ModuleDefinition inválida.', { code: 'INVALID_MODULE_DEFINITION', statusCode: 422, details: { errors, warnings } })
    const updated = await prisma.moduleBuilderProject.update({
      where: { id: project.id },
      data: { detachedAt: new Date(), updatedById: actorId },
    })
    return serializeProject(updated)
  }

  // "Volver al modo visual": keeps the installed React screens the Builder can
  // carry (extensions) and, without confirm, refuses when anything else
  // would be lost on the next publish (409 + lost[]).
  async function reattachProject({ companyId, actorId, projectId, confirm = false }) {
    const project = await requireProject({ companyId, projectId })
    if (!project.detachedAt) return { reattached: true, lost: [], project: serializeProject(project) }
    const result = await packageSync.reattach({ project, modulesDir: await resolveModulesDir(), confirm, actorId })
    if (!result.reattached) {
      throw new ModuleBuilderError('Volver al modo visual descartaría cambios de código que el Constructor no puede conservar.', {
        code: 'BUILDER_REATTACH_LOSES_CODE', statusCode: 409, details: { lost: result.lost, kept: result.kept },
      })
    }
    return { reattached: true, lost: result.lost ?? [], kept: result.kept ?? null, project: serializeProject(result.project) }
  }

  async function installedPackage({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    const modulesDir = await resolveModulesDir()
    const buffer = modulesDir ? await packageSync.installedPackageZip({ moduleKey: project.moduleKey, modulesDir }) : null
    if (!buffer) throw new ModuleBuilderError('El módulo no tiene un paquete instalado.', { code: 'BUILDER_NO_INSTALLED_PACKAGE', statusCode: 404 })
    return { buffer, filename: `${project.moduleKey}-instalado.zip` }
  }

  async function deleteDraft({ companyId, projectId }) {
    const project = await requireProject({ companyId, projectId })
    if (wasPublished(project)) {
      throw new ModuleBuilderError('Un proyecto publicado no puede eliminarse; desinstala el módulo primero desde el catálogo.', { code: 'BUILDER_PROJECT_PUBLISHED', statusCode: 409 })
    }
    await prisma.moduleBuilderProject.delete({ where: { id: project.id } })
    return { deleted: true }
  }

  return {
    listProjects,
    getProject,
    createProject,
    updateDefinition,
    validateProject,
    compileProject,
    previewProject,
    exportPackage,
    getPublishImpact,
    getUpdatePlan,
    publishProject,
    artifacts: () => createModuleArtifactService({ prisma, modulesDir: null }),
    artifactService: async () => createModuleArtifactService({ prisma, modulesDir: await resolveModulesDir(), installedDir: await resolveActiveModulesDir() }),
    listRevisions,
    lifecycle,
    detachProject,
    reattachProject,
    installedPackage,
    deleteDraft,
    templates: BUILDER_TEMPLATE_CATALOG,
  }
}
