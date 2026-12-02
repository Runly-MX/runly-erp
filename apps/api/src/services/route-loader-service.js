import fs from 'node:fs/promises'
import path from 'node:path'
import { Hono } from 'hono'
import { importModuleFile } from '../lib/module-import-revision.js'
import { resolveModuleRoots } from './module-root-resolver.js'
import { publishNotificationFromContext } from './notification-publisher.js'
import { registerModuleHandler, getModuleHandler } from './module-cleanup-registry.js'
import { createAutomationRunsService } from './automation-runs-service.js'
import { createAutomationJobsService } from './automation-jobs-service.js'
import { createAutomationApprovalsService } from './automation-approvals-service.js'
import { createAutomationHttpService } from './automation-http-service.js'
import { createNotificationService } from './notification-service.js'

function isWithinPath(parentPath, childPath) {
  const rel = path.relative(parentPath, childPath)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath)
    return true
  } catch {
    return false
  }
}

function toPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value
}

const ROUTE_METHOD_SET = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])

function normalizeRouteMethod(value) {
  const method = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return method
}

function normalizeRoutePath(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed === '/') return '/'
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  return withSlash.replace(/\/+$/, '')
}

function toRouteSignature(method, routePath) {
  return `${method} ${routePath}`
}

export function collectRouteSignatures(moduleRouter) {
  if (!moduleRouter || !Array.isArray(moduleRouter.routes)) return []
  const signatures = []
  for (const route of moduleRouter.routes) {
    const method = normalizeRouteMethod(route?.method)
    if (!ROUTE_METHOD_SET.has(method)) continue
    const routePath = normalizeRoutePath(route?.path)
    if (!routePath) continue
    signatures.push({
      method,
      path: routePath,
      signature: toRouteSignature(method, routePath),
    })
  }
  return signatures
}

function createRouteMatcher(routeSignatures) {
  const matcher = new Hono()
  for (const routeInfo of routeSignatures) {
    matcher.on(routeInfo.method, routeInfo.path, () => new Response(null, { status: 204 }))
  }
  return matcher
}

class RouteCollisionError extends Error {
  constructor({ moduleKey, method, path: routePath, conflictingModuleKey }) {
    super(
      `Conflicto de ruta detectado (${method} ${routePath}) entre modulos ${conflictingModuleKey} y ${moduleKey}.`
    )
    this.name = 'RouteCollisionError'
    this.code = 'ROUTE_COLLISION'
    this.moduleKey = moduleKey
    this.method = method
    this.path = routePath
    this.conflictingModuleKey = conflictingModuleKey
  }
}

export function createRouteLoaderService({ prisma, authMiddleware, requirePermission, cache = null, filesCapability = null, relationsCapability = null, aiCapability = null, moduleServices = null, onModulesChanged = null }) {
  const automationRuns = createAutomationRunsService({ prisma })
  const automationJobs = createAutomationJobsService({ prisma })
  const automationApprovals = createAutomationApprovalsService({ prisma, notifications: createNotificationService({ prisma }) })
  const automationHttp = createAutomationHttpService({ prisma })
  let moduleRoots = null
  const routerMap = new Map()
  // Optional api/public.js routers, served only through the module public-link
  // gateway (routes/module-public-gateway.js), never by the delegation middleware.
  const publicRouterMap = new Map()
  const routeOwnerMap = new Map()
  const routeSignaturesByModule = new Map()
  const routeStatusMap = new Map()
  const componentRegistryStore = new Map()
  const activeModuleKeySet = new Set()
  let middlewareRegistered = false
  // Tells the platform (e.g. the documents hub) that the set of active modules
  // changed. Coalesced: syncInstalledModules reloads many modules in a row.
  let changeTimer = null
  function notifyModulesChanged() {
    if (!onModulesChanged || changeTimer) return
    changeTimer = setTimeout(() => {
      changeTimer = null
      Promise.resolve(onModulesChanged()).catch((error) => console.error('[route-loader] onModulesChanged:', error?.message))
    }, 50)
    changeTimer.unref?.()
  }

  const ComponentRegistry = {
    __activeModuleKey: null,
    register(moduleKeyOrName, nameOrComponent, maybeComponent) {
      let moduleKey = null
      let name = null
      let component = null

      if (typeof maybeComponent !== 'undefined') {
        moduleKey = moduleKeyOrName
        name = nameOrComponent
        component = maybeComponent
      } else {
        moduleKey = this.__activeModuleKey
        name = moduleKeyOrName
        component = nameOrComponent
      }

      if (typeof moduleKey !== 'string' || !moduleKey.trim()) {
        throw new Error('ComponentRegistry.register requires moduleKey (or active module context).')
      }
      if (typeof name !== 'string' || !name.trim()) {
        throw new Error('ComponentRegistry.register requires a component name.')
      }

      const safeModuleKey = moduleKey.trim()
      const safeName = name.trim()
      const byModule = componentRegistryStore.get(safeModuleKey) ?? new Map()
      byModule.set(safeName, component)
      componentRegistryStore.set(safeModuleKey, byModule)
    },
    has(moduleKey, name) {
      return componentRegistryStore.get(moduleKey)?.has(name) ?? false
    },
    get(moduleKey, name) {
      return componentRegistryStore.get(moduleKey)?.get(name) ?? null
    },
    getModuleComponents(moduleKey) {
      const byModule = componentRegistryStore.get(moduleKey)
      if (!byModule) return {}
      return Object.fromEntries(byModule.entries())
    },
  }

  function setModuleRouteStatus(moduleKey, status, details = {}) {
    routeStatusMap.set(moduleKey, {
      moduleKey,
      status,
      updatedAt: new Date().toISOString(),
      ...details,
    })
  }

  function normalizeModuleKey(value) {
    if (typeof value !== 'string' || !value.trim()) return null
    return value.trim()
  }

  function unloadModuleComponents(moduleKey) {
    const key = normalizeModuleKey(moduleKey)
    if (!key) return false
    activeModuleKeySet.delete(key)
    return componentRegistryStore.delete(key)
  }

  function unloadModuleRoutes(moduleKey) {
    const key = normalizeModuleKey(moduleKey)
    if (!key) return
    const signatures = routeSignaturesByModule.get(key) ?? []
    for (const signature of signatures) {
      const owner = routeOwnerMap.get(signature)
      if (owner?.moduleKey === key) {
        routeOwnerMap.delete(signature)
      }
    }
    routeSignaturesByModule.delete(key)
  }

  function ensurePathInsideAllowedRoots(resolvedPath, label) {
    if (!moduleRoots) throw new Error('Route loader module roots are not initialized.')
    const absolutePath = path.resolve(resolvedPath)
    const allowedRoots = [
      moduleRoots.officialModulesDir,
      moduleRoots.customModulesDir,
      path.join(moduleRoots.projectRoot, 'modules'),
      moduleRoots.projectRoot,
    ]
    if (!allowedRoots.some((root) => isWithinPath(root, absolutePath))) {
      throw new Error(`${label} resolves outside module roots: ${absolutePath}`)
    }
    return absolutePath
  }

  async function resolveModuleDir(moduleRow) {
    if (!moduleRoots) moduleRoots = await resolveModuleRoots()
    const lifecycleConfig = toPlainObject(moduleRow.lifecycleConfig)
    const discovery = toPlainObject(lifecycleConfig.discovery)
    const localPath =
      typeof discovery.localPath === 'string' && discovery.localPath.trim()
        ? discovery.localPath.trim()
        : null
    const projectRoot = moduleRoots.projectRoot
    const isCustomModule =
      typeof moduleRow.key === 'string' &&
      (moduleRow.key.startsWith('custom.') || moduleRow.key.startsWith('community.'))

    if (localPath) {
      const candidates = [
        path.resolve(projectRoot, localPath),
        path.resolve(moduleRoots.customModulesDir, localPath),
      ]
      for (const candidate of candidates) {
        const safeCandidate = ensurePathInsideAllowedRoots(
          candidate,
          `module directory for ${moduleRow.key}`
        )
        if (await pathExists(safeCandidate)) {
          return safeCandidate
        }
      }
    }

    const defaultModuleDir = ensurePathInsideAllowedRoots(
      path.resolve(
        isCustomModule ? moduleRoots.customModulesDir : moduleRoots.officialModulesDir,
        moduleRow.key
      ),
      `module directory for ${moduleRow.key}`
    )
    return defaultModuleDir
  }

  async function resolveModuleApiPath(moduleRow) {
    const moduleDir = await resolveModuleDir(moduleRow)
    return ensurePathInsideAllowedRoots(
      path.resolve(moduleDir, 'api', 'index.js'),
      `api/index.js for ${moduleRow.key}`
    )
  }

  async function resolveModulePublicApiPath(moduleRow) {
    const moduleDir = await resolveModuleDir(moduleRow)
    return ensurePathInsideAllowedRoots(
      path.resolve(moduleDir, 'api', 'public.js'),
      `api/public.js for ${moduleRow.key}`
    )
  }

  // The gateway sets c.env.publicLink / c.env.publicBody; the wrapper exposes
  // them as c.get('publicLink') / c.get('publicBody') inside the module router.
  function wrapPublicRouter(moduleRouter) {
    const wrapped = new Hono()
    wrapped.use('*', async (c, next) => {
      c.set('publicLink', c.env?.publicLink ?? null)
      c.set('publicBody', c.env?.publicBody ?? null)
      await next()
    })
    wrapped.route('/', moduleRouter)
    return wrapped
  }

  async function loadModulePublicRouter(moduleRow) {
    const moduleKey = moduleRow.key
    publicRouterMap.delete(moduleKey)
    const publicPath = await resolveModulePublicApiPath(moduleRow)
    if (!(await pathExists(publicPath))) return false
    const moduleNamespace = await importModuleFile(publicPath, path.dirname(path.dirname(publicPath)))
    const factory =
      typeof moduleNamespace.default === 'function'
        ? moduleNamespace.default
        : typeof moduleNamespace.createPublicRouter === 'function'
          ? moduleNamespace.createPublicRouter
          : null
    if (!factory) throw new Error(`api/public.js does not export a router factory function for ${moduleKey}.`)
    const moduleRouter = await factory({
      prisma,
      cache,
      moduleContext: {
        moduleKey,
        manifest: moduleRow.manifest ?? null,
        relations: relationsCapability,
      },
    })
    if (!moduleRouter || typeof moduleRouter.fetch !== 'function') {
      throw new Error(`Public router factory for ${moduleKey} did not return a valid Hono app.`)
    }
    publicRouterMap.set(moduleKey, { moduleKey, router: wrapPublicRouter(moduleRouter) })
    return true
  }

  async function resolveModuleComponentsPath(moduleRow) {
    const moduleDir = await resolveModuleDir(moduleRow)
    return ensurePathInsideAllowedRoots(
      path.resolve(moduleDir, 'components', 'index.js'),
      `components/index.js for ${moduleRow.key}`
    )
  }

  async function markModuleRouteError(moduleKey, errorMessage, details = null) {
    const mod = await prisma.runlyModule.findUnique({
      where: { key: moduleKey },
      select: { lifecycleConfig: true },
    })
    if (!mod) return
    const lifecycleConfig = toPlainObject(mod.lifecycleConfig)
    const routeLoader = {
      status: 'ERROR',
      error: typeof errorMessage === 'string' ? errorMessage : 'Unknown route loader error',
      updatedAt: new Date().toISOString(),
      ...(details && typeof details === 'object' ? details : {}),
    }
    await prisma.runlyModule.update({
      where: { key: moduleKey },
      data: {
        lifecycleConfig: {
          ...lifecycleConfig,
          routeLoader,
        },
      },
    })
  }

  async function markModuleRouteLoaded(moduleKey, apiPath) {
    const mod = await prisma.runlyModule.findUnique({
      where: { key: moduleKey },
      select: { lifecycleConfig: true },
    })
    if (!mod) return
    const lifecycleConfig = toPlainObject(mod.lifecycleConfig)
    const existing = toPlainObject(lifecycleConfig.routeLoader)
    if (existing.status === 'LOADED') return
    await prisma.runlyModule.update({
      where: { key: moduleKey },
      data: {
        lifecycleConfig: {
          ...lifecycleConfig,
          routeLoader: {
            status: 'LOADED',
            apiPath,
            loadedAt: new Date().toISOString(),
          },
        },
      },
    })
  }

  function wrapWithAuth(moduleRouter, moduleKey = null) {
    const securedRouter = new Hono()
    securedRouter.use('*', authMiddleware)
    // Staged rollout (phase 6): a company whose activation of this module is pending, held or failed does not run it.
    if (moduleKey && /^custom\./.test(moduleKey) && prisma.moduleCompanyActivation) {
      securedRouter.use('*', async (c, next) => {
        // authMiddleware authenticates; the tenant is resolved later by requirePermission, so derive it here from the header and the person's memberships.
        const header = c.req.header('X-Runly-Company-Id')
        const memberships = c.get('userContext')?.memberships ?? []
        const companyId = c.get('companyId') ?? (header && memberships.some((m) => m.companyId === header) ? header : null)
        if (companyId) {
          const row = await prisma.moduleCompanyActivation.findUnique({ where: { companyId_moduleKey: { companyId, moduleKey } }, select: { status: true, error: true } }).catch(() => null)
          if (row && row.status !== 'ACTIVE') return c.json({ error: 'MODULE_ACTIVATION_HELD', message: 'La actualización de este módulo todavía no está activa para tu empresa.', reason: row.error ?? null }, 423)
        }
        await next()
      })
    }
    securedRouter.route('/', moduleRouter)
    return securedRouter
  }

  async function loadModuleRouter(moduleRow) {
    const moduleKey = moduleRow.key
    const apiPath = await resolveModuleApiPath(moduleRow)

    if (!(await pathExists(apiPath))) {
      setModuleRouteStatus(moduleKey, 'MISSING_API', { apiPath })
      // Official modules mount their routes from apps/api directly, so a
      // missing api/index.js is only worth reporting for installed modules.
      if (/^(custom|community)\./.test(moduleKey)) {
        console.warn(`[route-loader] ${moduleKey}: no api/index.js at ${apiPath}, routes not mounted`)
      }
      return { loaded: false, reason: 'missing_api' }
    }

    // Revisioned import: a plain import() of the same path would return the
    // cached code from before an upload replaced the module.
    const moduleNamespace = await importModuleFile(apiPath, path.dirname(path.dirname(apiPath)))
    const factory =
      typeof moduleNamespace.default === 'function'
        ? moduleNamespace.default
        : typeof moduleNamespace.createRouter === 'function'
          ? moduleNamespace.createRouter
          : null

    if (!factory) {
      throw new Error(`api/index.js does not export a router factory function for ${moduleKey}.`)
    }

    const moduleRouter = await factory({
      prisma,
      requirePermission,
      cache,
      moduleContext: {
        moduleKey,
        manifest: moduleRow.manifest ?? null,
        notifications: {
          publishFromContext: (c, payload, options) =>
            publishNotificationFromContext(prisma, c, payload, options),
        },
        // Module-bound file storage (upload/list/link/remove/signedUrl), see
        // module-files-service.js. Null when the host did not provide one.
        files: filesCapability ? filesCapability(moduleKey) : null,
        // Relations to system entities (relation-targets-service.js).
        relations: relationsCapability,
        // Services of other modules, gated by admin grants + user permissions
        // (module-services/module-services.js).
        services: moduleServices ? { forRequest: (c) => moduleServices.forRequest(c, moduleKey) } : null,
        // Run log of the module's Builder automations (automation-runs-service.js);
        // bound to this module's key and the request's company.
        automations: {
          log: (c, entry) => automationRuns.log({ companyId: c.get('companyId'), moduleKey, entry }),
          enqueue: (c, job) => automationJobs.enqueue({ companyId: c.get('companyId'), moduleKey, job }),
          approve: (c, request) => automationApprovals.create({ companyId: c.get('companyId'), moduleKey, request }),
          http: (c, request) => automationHttp.send({ companyId: c.get('companyId'), moduleKey, request }),
        },
        // MirAI tool loop + internet lookup limited to the manifest's
        // `ai.publicLookup` fields (services/ai/module-ai-capability.js).
        ai: aiCapability ? aiCapability(moduleKey, moduleRow.manifest ?? null) : null,
        cleanup: {
          // Bound to this module's own key so a handler can never be registered
          // under the wrong moduleKey. Docs show a bare `registerModuleHandler`
          // import from `@runly/api/services/module-cleanup-registry`, but that
          // subpath isn't actually resolvable from an externally-distributed
          // module (apps/api is never symlinked as a dependency for any other
          // workspace package) — moduleContext is the real, working injection
          // point, the same pattern already used for `notifications` above.
          registerHandler: (handler) => registerModuleHandler(moduleKey, handler),
          getHandler: () => getModuleHandler(moduleKey),
        },
      },
    })

    if (!moduleRouter || typeof moduleRouter.fetch !== 'function' || !moduleRouter.router?.match) {
      throw new Error(`Router factory for ${moduleKey} did not return a valid Hono app.`)
    }

    const routeSignatures = collectRouteSignatures(moduleRouter)
    const collision = routeSignatures.find((routeInfo) => {
      const owner = routeOwnerMap.get(routeInfo.signature)
      return owner && owner.moduleKey !== moduleKey
    })
    if (collision) {
      const owner = routeOwnerMap.get(collision.signature)
      throw new RouteCollisionError({
        moduleKey,
        method: collision.method,
        path: collision.path,
        conflictingModuleKey: owner?.moduleKey ?? 'unknown',
      })
    }

    routeSignaturesByModule.set(moduleKey, routeSignatures.map((routeInfo) => routeInfo.signature))
    for (const routeInfo of routeSignatures) {
      routeOwnerMap.set(routeInfo.signature, {
        moduleKey,
        method: routeInfo.method,
        path: routeInfo.path,
      })
    }

    const securedRouter = wrapWithAuth(moduleRouter, moduleKey)
    const routeMatcher = createRouteMatcher(routeSignatures)
    routerMap.set(moduleKey, {
      moduleKey,
      apiPath,
      router: moduleRouter,
      securedRouter,
      routeMatcher,
      routeSignatures,
      loadedAt: new Date().toISOString(),
    })
    activeModuleKeySet.add(moduleKey)

    setModuleRouteStatus(moduleKey, 'LOADED', { apiPath })
    markModuleRouteLoaded(moduleKey, apiPath).catch((err) => {
      console.error(`[route-loader] failed to persist LOADED status for ${moduleKey}:`, err.message)
    })
    return { loaded: true, reason: 'ok' }
  }

  async function loadModuleComponents(moduleRow) {
    const moduleKey = moduleRow.key
    unloadModuleComponents(moduleKey)
    const componentsPath = await resolveModuleComponentsPath(moduleRow)

    if (!(await pathExists(componentsPath))) {
      return { loaded: false, reason: 'missing_components' }
    }

    const moduleNamespace = await importModuleFile(componentsPath, path.dirname(path.dirname(componentsPath)))
    const registerFn =
      typeof moduleNamespace.register === 'function'
        ? moduleNamespace.register
        : typeof moduleNamespace.default?.register === 'function'
          ? moduleNamespace.default.register
          : null

    if (!registerFn) {
      return { loaded: false, reason: 'no_register_export' }
    }

    const previousActive = ComponentRegistry.__activeModuleKey
    ComponentRegistry.__activeModuleKey = moduleKey
    try {
      await registerFn(ComponentRegistry)
    } finally {
      ComponentRegistry.__activeModuleKey = previousActive
    }

    return { loaded: true, reason: 'ok' }
  }

  function buildDelegationMiddleware() {
    return async (c, next) => {
      const method = c.req.method.toUpperCase()
      const requestPath = c.req.path

      for (const entry of routerMap.values()) {
        // Match only concrete HTTP endpoints declared by the module. A module
        // router commonly contains `app.use('*', ...)` middleware; matching
        // against the original router made that middleware claim every core
        // Atlas URL (including public bundle.js assets) and route it through
        // the module auth wrapper before core routes had a chance to respond.
        const matches = entry.routeMatcher.router.match(method, requestPath)
        const hasMatch = Array.isArray(matches?.[0]) && matches[0].length > 0
        if (!hasMatch) continue

        let executionCtx
        try {
          executionCtx = c.executionCtx
        } catch {
          executionCtx = undefined
        }

        if (typeof executionCtx === 'undefined') {
          return entry.securedRouter.fetch(c.req.raw, c.env)
        }

        return entry.securedRouter.fetch(c.req.raw, c.env, executionCtx)
      }

      await next()
    }
  }

  async function initialize(app) {
    if (!moduleRoots) moduleRoots = await resolveModuleRoots()

    await syncInstalledModules()

    if (!middlewareRegistered) {
      app.use('*', buildDelegationMiddleware())
      middlewareRegistered = true
    }
  }

  async function reloadModule(moduleKey) {
    const key = typeof moduleKey === 'string' ? moduleKey.trim() : ''
    if (!key) return { loaded: false, reason: 'invalid_module_key' }

    notifyModulesChanged()
    routerMap.delete(key)
    publicRouterMap.delete(key)
    unloadModuleRoutes(key)
    unloadModuleComponents(key)
    const moduleRow = await prisma.runlyModule.findUnique({
      where: { key },
      select: { key: true, status: true, enabled: true, manifest: true, lifecycleConfig: true },
    })
    if (!moduleRow || moduleRow.status !== 'INSTALLED' || !moduleRow.enabled) {
      setModuleRouteStatus(key, 'UNLOADED', { reason: 'module_not_active' })
      console.warn(
        `[route-loader] ${key}: not mounted (status=${moduleRow?.status ?? 'missing'}, enabled=${moduleRow?.enabled ?? false})`
      )
      return { loaded: false, reason: 'module_not_active' }
    }

    try {
      const result = await loadModuleRouter(moduleRow)
      try {
        await loadModuleComponents(moduleRow)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[route-loader] components ${key}: ${message}`)
      }
      try {
        await loadModulePublicRouter(moduleRow)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[route-loader] public routes ${key}: ${message}`)
      }
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err?.code === 'MODULE_QUARANTINED') {
        // Not a load error to persist: the code is held back until trusted (module-trust.js).
        console.warn(`[route-loader] ${key}: quarantined (${err.reason})`)
        setModuleRouteStatus(key, 'QUARANTINED', { reason: err.reason })
        return { loaded: false, reason: 'quarantined', error: message }
      }
      console.error(`[route-loader] ${key}: ${message}`)
      if (err instanceof RouteCollisionError) {
        const collision = {
          code: err.code,
          moduleKey: key,
          conflictingModuleKey: err.conflictingModuleKey,
          method: err.method,
          path: err.path,
          signature: toRouteSignature(err.method, err.path),
        }
        setModuleRouteStatus(key, 'ERROR', { error: message, collision })
        await markModuleRouteError(key, message, { collision })
        return { loaded: false, reason: 'route_collision', error: message, collision }
      }
      setModuleRouteStatus(key, 'ERROR', { error: message })
      await markModuleRouteError(key, message)
      return { loaded: false, reason: 'error', error: message }
    }
  }

  function unloadModule(moduleKey) {
    const key = typeof moduleKey === 'string' ? moduleKey.trim() : ''
    if (!key) return false
    notifyModulesChanged()
    const removed = routerMap.delete(key)
    publicRouterMap.delete(key)
    unloadModuleRoutes(key)
    unloadModuleComponents(key)
    setModuleRouteStatus(key, 'UNLOADED', { reason: 'manual_unload' })
    return removed
  }

  async function syncInstalledModules({ limitToModuleKeys = null } = {}) {
    const normalizedFilter = Array.isArray(limitToModuleKeys)
      ? [...new Set(limitToModuleKeys.map((key) => normalizeModuleKey(key)).filter(Boolean))]
      : null

    const whereClause = {
      status: 'INSTALLED',
      enabled: true,
      ...(normalizedFilter ? { key: { in: normalizedFilter } } : {}),
    }
    const installedModules = await prisma.runlyModule.findMany({
      where: whereClause,
      orderBy: [{ core: 'desc' }, { key: 'asc' }],
      select: {
        key: true,
        manifest: true,
        lifecycleConfig: true,
      },
    })

    const installedKeySet = new Set(installedModules.map((row) => row.key))
    const unloadCandidates = []
    for (const loadedKey of routerMap.keys()) {
      const inScope = !normalizedFilter || normalizedFilter.includes(loadedKey)
      if (inScope && !installedKeySet.has(loadedKey)) {
        unloadCandidates.push(loadedKey)
      }
    }
    for (const moduleKey of unloadCandidates) {
      unloadModule(moduleKey)
    }

    const reloaded = []
    for (const moduleRow of installedModules) {
      const status = await reloadModule(moduleRow.key)
      reloaded.push({ moduleKey: moduleRow.key, ...status })
    }

    return {
      loaded: getLoadedModules(),
      reloaded,
      unloaded: unloadCandidates,
      activeComponents: [...activeModuleKeySet.values()],
    }
  }

  function getLoadedModules() {
    return [...routerMap.values()].map((entry) => ({
      moduleKey: entry.moduleKey,
      apiPath: entry.apiPath,
      routes: Array.isArray(entry.routeSignatures)
        ? entry.routeSignatures.map((routeInfo) => ({
            method: routeInfo.method,
            path: routeInfo.path,
          }))
        : [],
      loadedAt: entry.loadedAt,
    }))
  }

  function getModuleRouteStatus(moduleKey) {
    if (typeof moduleKey === 'string' && moduleKey.trim()) {
      return routeStatusMap.get(moduleKey.trim()) ?? null
    }
    return Object.fromEntries(routeStatusMap.entries())
  }

  function getModuleComponents(moduleKey) {
    const key = normalizeModuleKey(moduleKey)
    if (!key) return {}
    return ComponentRegistry.getModuleComponents(key)
  }

  // Runs a request through the module's own router (same handlers, same permission guards) for a caller that
  // was already authenticated by another door, e.g. an approved MCP proposal. `vars` are the context keys the
  // auth middleware would have set (companyId, tenantContext, userContext, userId). Nothing else is bypassed.
  const invokers = new Map()
  async function invokeModule(moduleKey, { method = 'GET', path, body, headers = {}, vars = {} }) {
    const entry = routerMap.get(normalizeModuleKey(moduleKey))
    if (!entry) return { status: 404, body: { error: 'Módulo no disponible.' } }
    let wrapper = invokers.get(entry)
    if (!wrapper) {
      wrapper = new Hono()
      wrapper.use('*', async (c, next) => { for (const [key, value] of Object.entries(c.env?.vars ?? {})) c.set(key, value); await next() })
      wrapper.route('/', entry.router)
      invokers.set(entry, wrapper)
    }
    const request = new Request(`http://internal${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const response = await wrapper.fetch(request, { vars })
    return { status: response.status, body: await response.json().catch(() => null) }
  }

  function getPublicRouter(moduleKey) {
    return publicRouterMap.get(normalizeModuleKey(moduleKey))?.router ?? null
  }

  return {
    initialize,
    reloadModule,
    getPublicRouter,
    invokeModule,
    unloadModule,
    syncInstalledModules,
    getLoadedModules,
    getModuleRouteStatus,
    getModuleComponents,
  }
}
