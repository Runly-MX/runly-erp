// Module Builder API (No-Code Module Builder MVP). Thin Hono router over
// module-builder-service.js — every operation re-validates the
// ModuleDefinition server-side (never trusts the frontend draft) and
// delegates compiling/packaging/installing to @runly/module-compiler +
// the shared ModulePackageService wiring, never a parallel pipeline. See
// docs/superpowers/specs/2026-09-27-rme3-no-code-module-builder-architecture.md
// and CLAUDE.md's UI-first/mountWithAuth conventions (module route files
// follow the same createXxxRouter pattern as company-routes.js).
import { Hono } from 'hono'
import { FIELD_TYPES, KANBAN_GROUP_FIELD_TYPES, KANBAN_MAX_COLUMNS, MODULE_ICON_NAMES, RECORDS_VIEW_DATE_FIELD_TYPES, RECORDS_VIEW_KINDS, RME3_FEATURES } from '@runly/module-engine'
import { createModuleBuilderService, ModuleBuilderError } from '../services/module-builder-service.js'
import { createAutomationHttpService } from '../services/automation-http-service.js'
import { buildStarterPackage, StarterPackageError } from '@runly/module-compiler'
import { publishActivityFromContext, getActivityContext } from '../services/activity-publisher.js'
import { BuilderAiDraftError, createBuilderAiDraftService } from '../services/builder-ai-draft-service.js'
import { buildExternalAiPrompt } from '../services/module-builder-ai-prompt.js'

function handleBuilderError(c, error, fallbackMessage) {
  if (error instanceof ModuleBuilderError || error?.name === 'LifecycleError') {
    return c.json({ error: error.code, message: error.message, details: error.details }, error.statusCode)
  }
  console.error('[builder-routes]', error?.message, error?.stack)
  return c.json({ error: 'MODULE_BUILDER_UNEXPECTED_ERROR', message: fallbackMessage }, 500)
}

import { createCapabilityRegistryService } from '../services/module-capability-registry-service.js'
import { buildAvatarUrlMapByFileIds } from '../lib/avatar-url-map.js'
export function createBuilderRouter({ prisma, requirePermission, requireAnyPermission = null, supabaseAdmin = null, bundlerSvc = null, routeLoader = null, cacheDel = () => {} }) {
  const app = new Hono()
  const svc = createModuleBuilderService({ prisma, bundlerSvc, routeLoader, cacheDel })
  const aiDraft = createBuilderAiDraftService()

  function actor(c) {
    return c.get('userContext')?.profile?.id ?? null
  }

  // Destinations the HTTP step of automations may call (administrators only).
  const httpSvc = createAutomationHttpService({ prisma })
  app.get('/module-builder/automation-http-hosts', requirePermission('core.modules.builder'), async (c) => {
    return c.json({ data: { hosts: await httpSvc.getHosts(), canManage: Boolean(c.get('userContext')?.isAdmin || c.get('userContext')?.permissionSet?.has?.('core.modules.manage')) } })
  })
  app.put('/module-builder/automation-http-hosts', requirePermission('core.modules.manage'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      return c.json({ data: { hosts: await httpSvc.setHosts(body?.hosts) } })
    } catch (error) {
      if (error?.status) return c.json({ error: error.message }, error.status)
      throw error
    }
  })

  // People of the active company (never the MirAI bot) for pickers such as the
  // approvers of an automation.
  // Also used by Automatizaciones (recipients, approvers), so its managers may read it too.
  const peopleGuard = requireAnyPermission ? requireAnyPermission(['core.modules.builder', 'automations.manage']) : requirePermission('core.modules.builder')
  app.get('/module-builder/people', peopleGuard, async (c) => {
    const companyId = c.get('companyId')
    if (!companyId) return c.json({ data: [] })
    const rows = await prisma.membership.findMany({
      where: { companyId, enabled: true, user: { isBot: false, enabled: true } },
      select: { user: { select: { id: true, displayName: true, email: true, avatarFileId: true } } },
      orderBy: { user: { displayName: 'asc' } },
      take: 500,
    })
    let urls = new Map()
    if (supabaseAdmin) urls = await buildAvatarUrlMapByFileIds(rows.map((row) => row.user.avatarFileId).filter(Boolean), 'thumb', { prisma, supabaseAdmin }).catch(() => new Map())
    return c.json({ data: rows.map((row) => ({ id: row.user.id, name: row.user.displayName || row.user.email, email: row.user.email, avatarUrl: urls.get(row.user.avatarFileId) ?? null })) })
  })

  // What the company's modules offer each other, with its state for this company and caller (the designer only offers 'available').
  const capabilityRegistry = createCapabilityRegistryService({ prisma })
  app.get('/module-builder/capability-registry', requirePermission('core.modules.builder'), async (c) => {
    const data = await capabilityRegistry.list({ companyId: c.get('companyId'), moduleKey: c.req.query('moduleKey') || null, tenant: c.get('tenantContext') })
    return c.json({ data })
  })

  app.get('/module-builder/capabilities', requirePermission('core.modules.builder'), (c) => {
    return c.json({
      data: {
        fieldTypes: Object.values(FIELD_TYPES),
        features: RME3_FEATURES,
        viewKinds: ['TABLE', 'FORM', 'DETAIL', 'DASHBOARD', 'KANBAN', 'COMPOSED', ...RECORDS_VIEW_KINDS],
        recordsViewDateFieldTypes: RECORDS_VIEW_DATE_FIELD_TYPES,
        iconNames: MODULE_ICON_NAMES,
        kanbanGroupFieldTypes: KANBAN_GROUP_FIELD_TYPES,
        kanbanMaxColumns: KANBAN_MAX_COLUMNS,
        templates: svc.templates,
        aiDraft: aiDraft.isConfigured(),
      },
    })
  })

  app.get('/module-builder/projects', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.listProjects({ companyId: c.get('companyId') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudieron cargar los proyectos del Builder.')
    }
  })

  app.post('/module-builder/projects', requirePermission('core.modules.builder'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      const project = await svc.createProject({
        companyId: c.get('companyId'),
        actorId: actor(c),
        name: body.name,
        moduleKey: body.moduleKey,
        description: body.description,
        icon: body.icon,
        color: body.color,
        template: body.template,
        definition: body.definition,
      })
      return c.json({ data: project }, 201)
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo crear el proyecto del Builder.')
    }
  })

  // "Crear con IA": description -> draft definition to review (nothing is created).
  app.post('/module-builder/ai-draft', requirePermission('core.modules.builder'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      return c.json({ data: await aiDraft.draft({ description: body?.description }) })
    } catch (error) {
      if (error instanceof BuilderAiDraftError) return c.json({ error: error.code, message: error.message }, error.status)
      console.error('[builder-routes] ai-draft', error?.message)
      return c.json({ error: 'ai_draft_failed', message: 'La IA no respondió. Intenta de nuevo en un momento.' }, 502)
    }
  })

  // "Preparar para IA externa": ready-to-paste prompt for the project's ZIP.
  app.get('/module-builder/projects/:id/ai-prompt', requirePermission('core.modules.builder'), async (c) => {
    try {
      const project = await svc.getProject({ companyId: c.get('companyId'), projectId: c.req.param('id') })
      return c.json({ data: { prompt: buildExternalAiPrompt(project.definition) } })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo preparar el texto para la IA.')
    }
  })

  app.get('/module-builder/projects/:id', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.getProject({ companyId: c.get('companyId'), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo cargar el proyecto.')
    }
  })

  app.patch('/module-builder/projects/:id', requirePermission('core.modules.builder'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      const project = await svc.updateDefinition({
        companyId: c.get('companyId'),
        actorId: actor(c),
        projectId: c.req.param('id'),
        definition: body.definition,
        name: body.name,
        description: body.description,
        expectedDraftVersion: Number.isInteger(body.expectedDraftVersion) ? body.expectedDraftVersion : null,
      })
      return c.json({ data: project })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo guardar el borrador.')
    }
  })

  app.delete('/module-builder/projects/:id', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.deleteDraft({ companyId: c.get('companyId'), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo eliminar el proyecto.')
    }
  })

  app.post('/module-builder/projects/:id/validate', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.validateProject({ companyId: c.get('companyId'), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo validar el proyecto.')
    }
  })

  app.post('/module-builder/projects/:id/compile', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.compileProject({ companyId: c.get('companyId'), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo compilar el proyecto.')
    }
  })

  app.get('/module-builder/projects/:id/preview', requirePermission('core.modules.builder'), async (c) => {
    try {
      const data = await svc.previewProject({ companyId: c.get('companyId'), projectId: c.req.param('id'), viewKey: c.req.query('view') || null })
      return c.json({ data })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo generar la vista previa.')
    }
  })

  // Paquete base: an installable sample module + guide, AGENTS.md, docs and
  // golden screens, for authors who start in code or with an AI.
  app.get('/module-builder/starter-package', requirePermission('core.modules.upload'), async (c) => {
    try {
      const { buffer, filename } = await buildStarterPackage({ key: c.req.query('key'), name: c.req.query('name') })
      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(buffer.length),
        },
      })
    } catch (error) {
      if (error instanceof StarterPackageError) return c.json({ error: error.message }, error.status)
      return handleBuilderError(c, error, 'No se pudo generar el paquete base.')
    }
  })

  app.get('/module-builder/projects/:id/export', requirePermission('core.modules.builder'), async (c) => {
    try {
      const { buffer, filename } = await svc.exportPackage({ companyId: c.get('companyId'), projectId: c.req.param('id') })
      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(buffer.length),
        },
      })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo exportar el paquete ZIP.')
    }
  })

  app.get('/module-builder/projects/:id/publish-impact', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.getPublishImpact({ companyId: c.get('companyId'), projectId: c.req.param('id'), canGrant: Boolean(c.get('userContext')?.isAdmin || c.get('userContext')?.permissionSet?.has?.('core.modules.manage')) }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo calcular el impacto de publicación.')
    }
  })

  app.post(
    '/module-builder/projects/:id/publish',
    requirePermission('core.modules.builder'),
    requirePermission('core.modules.create'),
    async (c) => {
      try {
        const body = await c.req.json().catch(() => ({}))
        // Schema migration decisions from the publish dialog (schema-diff.js).
        const decisions = body?.decisions && typeof body.decisions === 'object' && !Array.isArray(body.decisions) ? body.decisions : {}
        const user = c.get('userContext')
        const canGrant = Boolean(user?.isAdmin || user?.permissionSet?.has?.('core.modules.manage'))
        const result = await svc.publishProject({ companyId: c.get('companyId'), actorId: actor(c), projectId: c.req.param('id'), decisions, canGrant, rollout: body?.rollout && typeof body.rollout === 'object' ? body.rollout : null })
        const { actorName } = getActivityContext(c)
        await publishActivityFromContext(prisma, c, {
          type: 'core.module.builder.publish',
          severity: 'success',
          entityType: 'RunlyModule',
          entityId: result.project.moduleKey,
          summary: `${actorName} publicó el módulo ${result.project.moduleKey} desde el Module Builder`,
        }).catch(() => {})
        return c.json({ data: result })
      } catch (error) {
        return handleBuilderError(c, error, 'No se pudo publicar el módulo.')
      }
    },
  )

  // ---- lifecycle (phase 5): revisions, restore, semantic diff, update runs ------------------------------
  const lifecycleGuard = (c, fallback, fn) => fn().then((data) => c.json({ data })).catch((error) => handleBuilderError(c, error, fallback))
  const lc = svc.lifecycle
  const intOrNull = (value) => (Number.isInteger(value) ? value : null)
  app.get('/module-builder/projects/:id/revisions/:revisionId', requirePermission('core.modules.builder'), (c) => lifecycleGuard(c, 'No se pudo leer la revisión.', () => lc.getRevision({ companyId: c.get('companyId'), projectId: c.req.param('id'), revisionId: c.req.param('revisionId'), withDefinition: c.req.query('definition') === '1' })))
  app.post('/module-builder/projects/:id/revisions', requirePermission('core.modules.builder'), async (c) => {
    const body = await c.req.json().catch(() => ({}))
    return lifecycleGuard(c, 'No se pudo guardar la revisión.', () => lc.createRevision({ companyId: c.get('companyId'), actorId: actor(c), projectId: c.req.param('id'), name: body.name, description: body.description, expectedDraftVersion: intOrNull(body.expectedDraftVersion) }))
  })
  app.post('/module-builder/projects/:id/revisions/:revisionId/restore', requirePermission('core.modules.builder'), async (c) => {
    const body = await c.req.json().catch(() => ({}))
    return lifecycleGuard(c, 'No se pudo restaurar la revisión como borrador.', () => lc.restoreRevision({ companyId: c.get('companyId'), actorId: actor(c), projectId: c.req.param('id'), revisionId: c.req.param('revisionId'), expectedDraftVersion: intOrNull(body.expectedDraftVersion) }))
  })
  app.get('/module-builder/projects/:id/diff', requirePermission('core.modules.builder'), (c) => lifecycleGuard(c, 'No se pudo comparar.', () => lc.diff({ companyId: c.get('companyId'), projectId: c.req.param('id'), from: c.req.query('from') ?? 'published', to: c.req.query('to') ?? 'draft' })))
  app.post('/module-builder/projects/:id/update-plan', requirePermission('core.modules.builder'), async (c) => {
    const body = await c.req.json().catch(() => ({}))
    return lifecycleGuard(c, 'No se pudo preparar el plan de actualización.', () => svc.getUpdatePlan({ companyId: c.get('companyId'), projectId: c.req.param('id'), decisions: body?.decisions && typeof body.decisions === 'object' ? body.decisions : {} }))
  })
  // ---- artifacts (phase 6): immutable content-addressed code of a published revision ----------------------------
  const artifactRoute = (path, permission, fallback, fn) => app.on(path.method, path.url, requirePermission(permission), async (c) => {
    try { return c.json({ data: await fn(c, await svc.artifactService()) }) } catch (error) {
      if (error?.name === 'ArtifactError') return c.json({ error: error.code, message: error.message, details: error.details }, error.statusCode)
      return handleBuilderError(c, error, fallback)
    }
  })
  const projectOf = async (c) => (await svc.lifecycle.listRevisions({ companyId: c.get('companyId'), projectId: c.req.param('id'), limit: 1 }), c.req.param('id'))
  artifactRoute({ method: 'GET', url: '/module-builder/projects/:id/artifacts' }, 'core.modules.builder', 'No se pudieron leer los artefactos.', async (c, artifacts) => artifacts.listArtifacts({ projectId: await projectOf(c) }))
  artifactRoute({ method: 'POST', url: '/module-builder/projects/:id/artifacts/:artifactId/verify' }, 'core.modules.builder', 'No se pudo verificar el artefacto.', async (c, artifacts) => {
    await projectOf(c)
    const artifact = await prisma.moduleBuilderArtifact.findFirst({ where: { id: c.req.param('artifactId'), projectId: c.req.param('id') } })
    if (!artifact) throw Object.assign(new Error('Artefacto no encontrado.'), { name: 'ArtifactError', code: 'ARTIFACT_NOT_FOUND', statusCode: 404 })
    return { installed: await artifacts.verifyInstalled(artifact), store: await artifacts.verifyStore(artifact) }
  })
  artifactRoute({ method: 'POST', url: '/module-builder/projects/:id/artifacts/:artifactId/revoke' }, 'core.modules.manage', 'No se pudo revocar el artefacto.', async (c, artifacts) => {
    await projectOf(c)
    const body = await c.req.json().catch(() => ({}))
    const artifact = await prisma.moduleBuilderArtifact.findFirst({ where: { id: c.req.param('artifactId'), projectId: c.req.param('id') } })
    if (!artifact) throw Object.assign(new Error('Artefacto no encontrado.'), { name: 'ArtifactError', code: 'ARTIFACT_NOT_FOUND', statusCode: 404 })
    const revoked = await artifacts.revoke({ artifactId: artifact.id, reason: body?.reason })
    if (routeLoader) await routeLoader.reloadModule(artifact.moduleKey).catch(() => null)
    return { id: revoked.id, status: revoked.status }
  })
  artifactRoute({ method: 'POST', url: '/module-builder/projects/:id/artifacts/:artifactId/restore-code' }, 'core.modules.manage', 'No se pudo restaurar el código.', async (c, artifacts) => {
    await projectOf(c)
    const artifact = await prisma.moduleBuilderArtifact.findFirst({ where: { id: c.req.param('artifactId'), projectId: c.req.param('id') } })
    if (!artifact) throw Object.assign(new Error('Artefacto no encontrado.'), { name: 'ArtifactError', code: 'ARTIFACT_NOT_FOUND', statusCode: 404 })
    // Code only. Refused when the schema moved on in a way the older code cannot run against (destructive or incompatible change).
    const project = await prisma.moduleBuilderProject.findUnique({ where: { id: c.req.param('id') } })
    const target = (await prisma.moduleBuilderRevision.findUnique({ where: { id: artifact.revisionId ?? '' } }).catch(() => null))?.definition
    if (target && project?.publishedDefinition) {
      const { diffDefinitions } = await import('@runly/module-compiler')
      const d = diffDefinitions(target, project.publishedDefinition)
      if (d.destructive) throw Object.assign(new Error('El esquema instalado cambió de forma incompatible con ese código; restaurar solo el código lo dejaría roto.'), { name: 'ArtifactError', code: 'SCHEMA_INCOMPATIBLE_WITH_ARTIFACT', statusCode: 409, details: { impact: d.impact } })
    }
    const result = await artifacts.restoreCode({ artifact, actorId: actor(c) })
    if (routeLoader) await routeLoader.reloadModule(artifact.moduleKey).catch(() => null)
    return { restored: result.ok, note: 'Solo se restauró el código; el esquema y los datos no cambian.' }
  })
  // Re-runs the staged activation of the ACTIVE artifact (e.g. after fixing what held a company).
  artifactRoute({ method: 'POST', url: '/module-builder/projects/:id/activations/rollout' }, 'core.modules.manage', 'No se pudo continuar la activación.', async (c, artifacts) => {
    await projectOf(c)
    const body = await c.req.json().catch(() => ({}))
    const project = await prisma.moduleBuilderProject.findFirst({ where: { id: c.req.param('id') }, select: { moduleKey: true } })
    const artifact = await prisma.moduleBuilderArtifact.findFirst({ where: { moduleKey: project.moduleKey, status: 'ACTIVE' } })
    if (!artifact) throw Object.assign(new Error('No hay un artefacto activo.'), { name: 'ArtifactError', code: 'NO_ACTIVE_ARTIFACT', statusCode: 404 })
    return artifacts.rollout({ artifact, stages: Array.isArray(body?.stages) ? body.stages : null })
  })
  app.get('/module-builder/projects/:id/activations', requirePermission('core.modules.builder'), async (c) => {
    try {
      const project = await prisma.moduleBuilderProject.findFirst({ where: { id: c.req.param('id'), companyId: c.get('companyId') }, select: { moduleKey: true } })
      if (!project) return c.json({ error: 'BUILDER_PROJECT_NOT_FOUND' }, 404)
      return c.json({ data: await (await svc.artifactService()).listActivations({ moduleKey: project.moduleKey }) })
    } catch (error) { return handleBuilderError(c, error, 'No se pudieron leer las activaciones.') }
  })

  app.get('/module-builder/projects/:id/backfills', requirePermission('core.modules.builder'), async (c) => {
    try {
      const project = await prisma.moduleBuilderProject.findFirst({ where: { id: c.req.param('id'), companyId: c.get('companyId') }, select: { moduleKey: true } })
      if (!project) return c.json({ error: 'BUILDER_PROJECT_NOT_FOUND' }, 404)
      const { createModuleComputedRefreshService } = await import('../services/module-computed-refresh-service.js')
      return c.json({ data: await createModuleComputedRefreshService({ prisma }).listJobs({ moduleKey: project.moduleKey }) })
    } catch (error) { return handleBuilderError(c, error, 'No se pudieron leer los recálculos.') }
  })
  app.post('/module-builder/projects/:id/backfills/resume', requirePermission('core.modules.manage'), async (c) => {
    try {
      const project = await prisma.moduleBuilderProject.findFirst({ where: { id: c.req.param('id'), companyId: c.get('companyId') }, select: { moduleKey: true } })
      if (!project) return c.json({ error: 'BUILDER_PROJECT_NOT_FOUND' }, 404)
      const { createModuleComputedRefreshService } = await import('../services/module-computed-refresh-service.js')
      return c.json({ data: await createModuleComputedRefreshService({ prisma }).resumePending({ moduleKey: project.moduleKey }) })
    } catch (error) { return handleBuilderError(c, error, 'No se pudo reanudar el recálculo.') }
  })
  app.get('/module-builder/projects/:id/update-runs', requirePermission('core.modules.builder'), (c) => lifecycleGuard(c, 'No se pudo leer el historial de actualizaciones.', () => lc.listRuns({ companyId: c.get('companyId'), projectId: c.req.param('id') })))

  app.get('/module-builder/projects/:id/revisions', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.lifecycle.listRevisions({ companyId: c.get('companyId'), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudieron cargar las revisiones.')
    }
  })

  app.post('/module-builder/projects/:id/reattach', requirePermission('core.modules.builder'), async (c) => {
    try {
      const body = await c.req.json().catch(() => ({}))
      return c.json({ data: await svc.reattachProject({ companyId: c.get('companyId'), actorId: actor(c), projectId: c.req.param('id'), confirm: body?.confirm === true }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo volver al modo visual.')
    }
  })

  app.get('/module-builder/projects/:id/installed-package', requirePermission('core.modules.builder'), async (c) => {
    try {
      const { buffer, filename } = await svc.installedPackage({ companyId: c.get('companyId'), projectId: c.req.param('id') })
      return new Response(buffer, {
        status: 200,
        headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${filename}"`, 'Content-Length': String(buffer.length) },
      })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo descargar el paquete instalado.')
    }
  })

  app.post('/module-builder/projects/:id/detach', requirePermission('core.modules.builder'), async (c) => {
    try {
      return c.json({ data: await svc.detachProject({ companyId: c.get('companyId'), actorId: actor(c), projectId: c.req.param('id') }) })
    } catch (error) {
      return handleBuilderError(c, error, 'No se pudo desconectar el proyecto del Builder.')
    }
  })

  return app
}
