import { createWebsitePublicationContext } from './services/website-publication-context.js';
import { runlyWebsiteManifest } from './manifests/official/feature-modules.js';
import { runlyPosManifest, filesMap } from './manifests/official/core-modules.js';
import { createWebsitePreviewHandler } from './routes/website/preview-routes.js';
import { createWebsiteOriginGuard } from './services/website-origin-guard.js';
import { createRealtimeAccessService } from './services/realtime-access-service.js';
import { membershipAuthorizationRevision } from './services/membership-authorization-revision.js';
import { createCollaborationInvitationsService } from './services/collaboration-invitations-service.js';
import { createOfficeService } from "./services/office/service.js";
import { createOfficeRouter } from "./routes/office.js";
import { createFilesRouter } from "./routes/files.js";
import { createFilesPublicRouter } from "./routes/files-public.js";
import { createIdentitySessionsRouter } from "./routes/identity/identity-sessions-routes.js";
import { createProfileSignatureRouter } from "./routes/profile-signature-routes.js";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { privateJsonTransport } from "./lib/private-json-transport.js";
import { applyBlueprintQuery } from "./lib/blueprint-query.js";
import { isSlimRuntimeQuery, slimRuntimeModules } from "./lib/runtime-modules-slim.js";
import { createHealthRoutes } from './routes/health-routes.js';
import { createReadinessService, createPoolReadinessProbe, isModuleRuntimeReady } from './services/readiness-service.js';
import { config as loadEnv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { withAccentInsensitiveSearch } from "./lib/prisma-accent-search.js";
import pg from "pg";
const { PrismaClient } = pkg;
import { createClient } from "@supabase/supabase-js";
import {
  loginSchema,
  moduleInstallSchema,
  setupInitializeSchema,
} from "@runly/validators";
import { toSlug, ensureSetupAdminRole } from "./lib/tenant-provisioning.js";
import {
  formatLogTimestamp,
  getConfiguredTimeZone,
} from "@runly/core";
import { getPermissionPresentation } from "./permission-catalog.js";
import {
  resolveActiveMembership,
  computeScopedPermissions,
  isSystemAdminMembership,
  createPermissionKeysCache,
  COMPANY_ADMIN_ROLE_KEYS,
} from "./lib/tenant-context.js";
import {
  createFilesService,
} from "./services/files-service.js";
import { createCompanyModuleService } from "./services/company-module-service.js";
import { createAuthMiddleware } from "./services/auth-middleware.js";
import { createMcpRouter } from "./mcp/router.js";
import { createCompanyRouter } from "./routes/company-routes.js";
import { createCompanyDeletionService } from './services/company-deletion-service.js';
import { createCompanyDeletionNotifier } from './services/company-deletion-notice.js';
import { createCompanyAccessPolicy } from './services/company-access-policy.js';
import { createCompanyDeletionRouter } from './routes/company-deletion-routes.js';
import { createPublicCompanyFence } from './services/company-public-fence.js';
import { createContactsRouter } from "./routes/contacts-routes.js";
import { createHrRouter } from "./routes/hr-routes.js";
import { createHelpRouter } from "./routes/help/help-routes.js";
import { createIdentityRouter } from "./routes/identity/index.js";
import { createInventoryService, InventoryServiceError } from "./services/inventory-service.js";
import { createInventoryNotificationService } from "./services/inventory-notification-service.js";
import { createCommentsService, CommentsServiceError } from "./services/comments-service.js";
import { createInventoryRouter } from "./routes/inventory/index.js";
import { createInventoryCustodyPublicRouter } from "./routes/inventory/custody-public-routes.js";
import { createInventoryItemPublicRouter } from "./routes/inventory/item-public-routes.js";
import { createInventoryGuestRouter } from "./routes/inventory/guest/guest-routes.js";
import { createInventoryProposalService } from "./services/inventory-proposal-service.js";
import { createInventoryGuestPublicRouter } from "./routes/inventory/guest/guest-public-routes.js";
import { createInventoryGuestService } from "./services/inventory-guest-service.js";
import { createInventoryGuestItems } from "./services/inventory-guest-items.js";
import { createInventoryGuestImport } from "./services/inventory-guest-import.js";
import { createInventoryScope } from "./services/inventory-scope.js";
import { createPurchasesRouter } from "./routes/purchases/index.js";
import { isPurchasesNavVisible, purchaseHistoryFlags } from "./services/purchases-service.js";
import { createModulesRouter } from "./routes/modules.js";
import { createModuleRuntimeRoutes } from "./routes/module-runtime-routes.js";
import { createModulePublicLinksRoutes } from "./routes/module-public-links-routes.js";
import { createModulePublicGateway } from "./routes/module-public-gateway.js";
import { createModulePublicLinksService } from "./services/module-public-links-service.js";
import { createBuilderRouter } from "./routes/builder-routes.js";
import { createAutomationApprovalsRouter } from "./routes/automation-approvals-routes.js";
import { createAutomationsRouter } from "./routes/automations-routes.js";
import { createResourceCatalogService } from "./services/catalog/resource-catalog-service.js";
import { resourceTrustFromEnv } from "./services/catalog/catalog-resource-staging-trust.js";
import { createMarketplaceImportGate } from "./services/marketplace/marketplace-import-gate.js";
import { createMarketplaceInstallClientFromEnvSafe } from "./services/marketplace/marketplace-install-client.js";
import { createMarketplaceInstallationRouter } from "./routes/marketplace-installation-routes.js";
import { createHomeWidgetsRouter } from "./routes/home-widgets-routes.js";
import { createDetailViewsRouter } from "./routes/detail-views-routes.js";
import { createWorkRouter } from "./routes/work-routes.js";
import { createStatusRouter } from "./routes/status-routes.js";
import { createAutomationWebhookPublicRouter } from "./routes/automation-webhook-public.js";
import {
  createPublicWebsiteRouter,
  createPublicCatalogRouter,
} from "./routes/public-website.js";
import { createPublicFormsRouter } from "./routes/website/forms-public-routes.js";
import { createPublicBookingsRouter } from "./routes/website/bookings-routes.js";
import { createPublicCheckoutRouter } from "./routes/website/checkout-routes.js";
import { createPublicCustomerRouter } from "./routes/website/customer-routes.js";
import { createPublicWebsiteServicesRouter, createWebsiteCustomerBookings } from "./routes/website/services-routes.js";
import { createBookingsPortalService } from "./routes/bookings/bookings-portal-service.js";
import { createPublicOrdersRouter, createWebsiteOrdersAdminRouter } from "./routes/website/orders-routes.js";
import { createWebsiteOrdersService } from "./services/website-orders-service.js";
import { createWebsiteAccountsPublicRouter, createWebsiteIdentity } from "./routes/website/accounts-routes.js";
import { createExternalFiles, supabaseExternalStorage } from "./services/external-identity/index.js";
import { createStorefrontRouter } from "./routes/storefront/storefront-router.js";
import { createWebsiteRouter } from "./routes/website/index.js";
import { createLedgerRouter } from "./routes/ledger/index.js";
import { createPfmRouter } from "./routes/pfm/index.js";
import { createUsersRouter } from './routes/users-routes.js'
import { createSearchRouter } from "./routes/search-routes.js";
import { createHomeQueryRouter } from "./routes/home-query-routes.js";
import { createHomeConversationsRouter } from "./routes/home-conversations-routes.js";
import { createAiAdminRouter } from "./routes/ai-admin-routes.js";
import { createAiCompanyRouter } from "./routes/ai-company-routes.js";
import { createAiRuntime, runWithCompanyScope, setAiRuntime } from "./services/ai/ai-runtime.js";
import { createHomeQueryCatalog, createHomeSources, sourceCapabilities } from "./services/home-query/sources/index.js";
import { createHomeQueryService } from "./services/home-query/index.js";
import { createMiraiCapabilityRegistry } from "./routes/chat/mirai-capability-registry.js";
import { createScopedErpContextResolver } from "./routes/chat/mirai-scoped-context.js";
import { createFleetRouter } from "./routes/fleet/index.js";
import { createCatalogRouter } from "./routes/catalog/index.js";
import { createPosRouter } from "./routes/pos/index.js";
import { offlinePosCompatFor } from "./lib/pos-offline-compat.js";
import { createPosDeviceService } from "./routes/pos/pos-device-service.js";
import { createPosDevicePublicRouter } from "./routes/pos/pos-device-routes.js";
import { createPosHostPublicRoutes } from "./routes/pos/pos-app-domain-routes.js";
import { createPosHostGuard } from "./services/pos-host-guard.js";
import { createCalendarRouter } from "./routes/calendar/index.js";
import { createProjectsRouter } from "./routes/projects/index.js";
import { createCanvasRouter, createCanvasPublicRouter } from "./routes/canvas/index.js";
import { createStudioRouter } from './routes/studio/index.js';
import { createAttendanceRouter, createAttendancePublicRouter } from "./routes/attendance/index.js";
import { createAttendanceEvents } from "./routes/attendance/attendance-events.js";
import { createLmsRouter, createLmsPublicRouter } from "./routes/lms/index.js";
import { createBookingsRouter, createBookingsCommandService, createBookingsPortalRouter, createBookingsCalendarProjection, createBookingsRoomsRouter, createBookingsMeetings } from "./routes/bookings/index.js";
import { createTicketingRouter, createTicketingPublicRouter, createTicketingCalendarProjection } from "./routes/ticketing/index.js";
import { createCertTemplateOfficeRescan } from "./routes/lms/lms-cert-templates.js";
import { createCanvasDataSources } from "./routes/canvas/canvas-data-sources.js";
import { createCanvasFileRemover } from "./routes/canvas/canvas-files.js";
import { createSettingsRouter } from "./routes/settings-routes.js";
import { createActivityRouter } from "./routes/activity.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createGrowthPublicRouter, createGrowthRouter } from "./routes/growth/growth-router.js";
import { createDocumentsRouter } from "./routes/documents/documents-router.js";
import { createDocumentsHub } from "./routes/documents/documents-hub.js";
import { createSyncRouter } from "./routes/sync.js";
import { createOfflineDevicesRouter, createOfflineDeviceSyncRouter } from "./routes/offline-devices.js";
import { createEdgeCentral, createEdgeCentralAdminRouter, createEdgeCentralSyncRouter } from "./edge-central/edge-central-routes.js";
import { createPwaRouter } from "./routes/pwa.js";
import { createChatRouter } from "./routes/chat/index.js";
import { createCallsRouter } from "./routes/calls/index.js";
import { createNotesRouter } from "./routes/notes/index.js";
import { createSupportRouter } from "./routes/support-routes.js";
import { createSharesService as createNotesSharesService } from "./routes/notes/shares-service.js";
import { createCanvasService as createNotesCanvasService } from "./routes/notes/canvas-service.js";
import { createYDocService as createNotesYDocService } from "./routes/notes/ydoc-service.js";
import {
  publishActivityFromContext,
  getActivityContext,
} from "./services/activity-publisher.js";
import { createModuleBundlerService } from "./services/module-bundler-service.js";
import { createModuleLifecycleService } from "./services/module-lifecycle-service.js";
import { coreModules } from "./manifests/official/core-modules.js";
import { createRouteLoaderService } from "./services/route-loader-service.js";
import { configureModuleTrust, isQuarantinedCustomModule } from "./lib/module-trust.js";
import { flagQuarantinedModules } from "./lib/quarantine-flags.js";
import { createSecureRuntimeIntegration } from "./secure-runtime/integration.js";
import { createSupervisorClient } from "./secure-runtime/supervisor-client.js";
import { startGatewayServer } from "./secure-runtime/gateway/server.js";
import { resolveActiveModulesDir as resolveCustomModulesDir } from "./services/module-upload-service.js";
import { codeIsolationEnabled, seedWorkFromActive } from "./lib/module-code-isolation.js";
import { createModuleServices } from "./services/module-services/module-services.js";
import { createModuleFilesCapability } from "./services/module-files-service.js";
import { createModuleAiCapability } from "./services/ai/module-ai-capability.js";
import { createMiraiService } from "./routes/chat/mirai-service.js";
import { createRelationTargetsService } from "./services/relation-targets-service.js";
import { createActivityService } from "./services/activity-service.js";
import { createRelationTargetsRouter } from "./routes/relation-targets-routes.js";
import { createConnectionsRouter } from "./routes/connections-routes.js";
import { createTrashRouter } from "./routes/trash-routes.js";
import { createCatalogRouter as createModuleCatalogRouter } from "./routes/catalog-routes.js";
import { createDistServeService } from "./services/dist-serve-service.js";
import { createNotificationDeliveryWorker } from "./services/notification-delivery-worker.js";
import { createNotificationService } from "./services/notification-service.js";
import { createRealtimeBroadcaster } from "./services/realtime-broadcaster.js";
import { createCompanyMailer, createSmtpService } from "./services/smtp-service.js";
import { buildAttendancePhoneInviteEmail, buildInventoryGuestInviteEmail, buildLmsCourseInviteEmail, resolveAppBaseUrl } from "./services/email-templates.js";
import { sendPasswordResetEmail } from "./lib/send-password-reset-email.js";
import { uploadIdentityAvatar } from "./lib/upload-identity-avatar.js";
import { getSignedUrlByFileId } from "./lib/signed-url-by-file-id.js";
import { isForgotPasswordRateLimited } from "./lib/forgot-password-rate-limit.js";
import {
  createAuthLoginService,
  LOGIN_ERROR_RESPONSES,
  parseUsernameInput,
  USERNAME_TAKEN_ERROR,
  isUniqueViolation,
} from "./services/auth-login-service.js";
import { createCompanyBrandService } from "./services/company-brand-service.js";
import {
  get as cacheGet,
  set as cacheSet,
  del as cacheDel,
  delByPrefix as cacheDelByPrefix,
  TTL,
} from "./lib/cache.js";
import { loadInstallerLiveKitDevEnv } from "./lib/livekit-dev-env.js";
import { getCachedSignedUrls } from "./lib/signed-url-cache.js";
import { wrapStorageForPublicUrls } from "./lib/supabase-public-url.js";
import { buildAvatarUrlMapByFileIds } from "./lib/avatar-url-map.js";
import { PLATFORM_OWNER_KEY, createRequireInstanceAdmin } from "./lib/platform-owner.js";
import { createContentIntelligenceRouter } from './routes/content-intelligence.js';
import { createPlatformOwnerRouter } from "./routes/platform-owner-routes.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
loadEnv({
  path: [
    path.resolve(currentDir, "../.env.local"),
    path.resolve(currentDir, "../.env"),
    path.resolve(currentDir, "../../../.env.local"),
    path.resolve(currentDir, "../../../.env"),
  ],
});
if (loadInstallerLiveKitDevEnv({ currentDir })) {
  console.log("[env] LiveKit development config loaded from infra/installer/.env.local");
}

const prismaConnectionString =
  process.env.DATABASE_URL ?? process.env.DIRECT_URL;
// Use an explicit pg Pool with keepAlive so firewalls/VPS idle timeouts don't
// silently drop connections and cause "Connection terminated unexpectedly" crashes.
const pgPool = new pg.Pool({
  connectionString: prismaConnectionString,
  max: 20,
  min: 0,                         // don't hold idle connections — NAT/firewall kills them silently
  idleTimeoutMillis: 20000,       // release connections after 20s idle
  connectionTimeoutMillis: 30000, // remote VPS can be slow on cold start — give 30s
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

// Log and recover from pool-level errors (e.g. VPS firewall dropping idle conns)
pgPool.on("error", (err) => {
  console.error("[pg-pool] client error (pool will recover):", err?.message ?? err);
});
const prismaAdapter = new PrismaPg(pgPool);
// Every `contains` + mode insensitive also ignores accents ("telefono" finds "Teléfono").
const prisma = withAccentInsensitiveSearch(new PrismaClient({ adapter: prismaAdapter }));
// MirAI 2.0 Block D: one AI runtime (settings, Gateway credentials, budget) for every AI router of this process.
const aiRuntime = createAiRuntime({ prisma });
setAiRuntime(aiRuntime);
aiRuntime.reload().catch((err) => console.warn("[ai-runtime] configuracion no cargada:", err?.message));
// Before any custom module is discovered or loaded: untrusted code stays quarantined (F1B.1).
configureModuleTrust({ prisma, modulesDir: await resolveCustomModulesDir() });
if (codeIsolationEnabled()) {
  const seeded = await seedWorkFromActive({ activeDir: await resolveCustomModulesDir() });
  console.log(`[module-code] isolated install: active tree read-only, work tree seeded with ${seeded.length} module(s)`);
}

const getAllActivePermissionKeys = createPermissionKeysCache({
  prisma,
  cacheGet,
  cacheSet,
  ttlSeconds: TTL.PERMISSIONS,
});
// Exported so opt-in integration tests (see
// apps/api/src/__tests__/cross-tenant/) can call app.request(...) in-process
// against the real Hono app + real Prisma client, without needing to bind an
// actual TCP port. This export has no effect on normal `node src/index.js`
// execution — the server still boots exactly as before, below.
export const app = new Hono();
const port = Number(process.env.RUNLY_API_PORT ?? 4010);

// Wrapped so every signed/public Storage URL this instance mints (and every
// service/route below that receives it) is rewritten to RUNLY_SUPABASE_PUBLIC_URL
// before it reaches the browser — see lib/supabase-public-url.js. Uploads,
// downloads and signing requests still go straight to SUPABASE_URL internally.
const supabaseAdmin = wrapStorageForPublicUrls(
  createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY),
  process.env,
);
const supabaseAnon = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY,
);
// Stateless client for /auth/login: the session belongs to the browser, so the
// server must never keep or auto-refresh it (that would rotate the user's
// refresh token out from under them).
const authLoginService = createAuthLoginService({
  prisma,
  supabaseAnon: createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }),
});
const broadcaster = createRealtimeBroadcaster({
  prisma,
  supabaseUrl: process.env.SUPABASE_URL,
  serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
});
const STORAGE_BUCKET_NAME = "runly-files";
const STOREFRONT_BUCKET_NAME = "runly-storefront";
const WEBSITE_BUCKET_NAME = "runly-website";
const filesService = createFilesService({ prisma, supabaseAdmin });
const rescanCertTemplate = createCertTemplateOfficeRescan({ prisma });
const officeService = createOfficeService({
  prisma, supabaseAdmin, broadcaster,
  onFileAssetSaved: async (saved) => {
    await rescanCertTemplate(saved);
    if (saved.file?.moduleKey === "runly.documents" && saved.file.entityType === "DocumentTemplate") {
      await documentsHub.fileTemplates.rescanByFile({ companyId: saved.companyId, fileAssetId: saved.file.id });
    }
  },
});
const bundlerService = createModuleBundlerService({ prisma, supabaseAdmin });
const companyModuleService = createCompanyModuleService({ prisma });
const notificationDeliveryWorker = createNotificationDeliveryWorker({ prisma, supabaseAdmin });
const notificationService = createNotificationService({ prisma, broadcaster });
const websitePublication = createWebsitePublicationContext({ prisma, supabaseAdmin });
// Mirror registry state (suspensions, revocations, namespace readiness) into the local hostnames. Failures are
// deferred, never fatal: published sites keep serving from local state while the registry is unreachable.
if (websitePublication.registry) {
  const syncHostnames = () => websitePublication.hostnames.sync().catch((error) => console.warn('[website-registry] sync deferred:', error.reason ?? error.code ?? error.name));
  setTimeout(syncHostnames, 15_000).unref();
  // Default 60 s: a suspension or revocation reaches the gateway within about a minute while the registry is reachable;
  // while it is not, registry-managed names stop resolving after RUNLY_REGISTRY_MAX_STALE_MS (24 h by default).
  setInterval(syncHostnames, Number(process.env.RUNLY_REGISTRY_SYNC_MS) || 60_000).unref();
}
app.use('*', createWebsitePreviewHandler({ ...websitePublication, prisma }));
app.use('*', createPosHostGuard({ domains: websitePublication.posDomains, gateway: websitePublication.gateway }));
app.use('*', createWebsiteOriginGuard({ prisma, gateway: websitePublication.gateway,
  adminHosts: [process.env.RUNLY_APP_URL,process.env.RUNLY_API_URL??process.env.ATLAS_API_URL].filter(Boolean).map(url=>new URL(url).hostname) }));
const distServeService = createDistServeService({ prisma, supabaseAdmin, publicationContext: websitePublication });
const inventoryService = createInventoryService({ prisma });
const inventoryNotifSvc = createInventoryNotificationService({ prisma, notificationService });
const commentsService = createCommentsService({ prisma });

function translateSupabaseCreateUserError(error) {
  const msg = error?.message?.toLowerCase?.() ?? "";
  if (
    msg.includes("already") ||
    msg.includes("registered") ||
    msg.includes("duplicate")
  ) {
    return "Ya existe un usuario con ese correo electrónico.";
  }
  if (msg.includes("password")) {
    return "La contraseña no cumple los requisitos de seguridad.";
  }
  return (
    error?.message ||
    "No se pudo crear el usuario administrador en Supabase Auth."
  );
}

function mapSetupError(err) {
  if (err?.message === "Logo upload failed") {
    return {
      status: 500,
      error: "No se pudo subir el logotipo.",
    };
  }
  if (err?.code === "P2022") {
    return {
      status: 500,
      error:
        "La base de datos está desactualizada. Ejecuta: pnpm db:migrate && pnpm db:seed",
    };
  }
  if (err?.code === "P2002") {
    return {
      status: 409,
      error:
        "Ya existe un registro con datos únicos duplicados (correo, slug o RFC).",
    };
  }
  if (err?.code === "P1001" || err?.code === "P1002") {
    return {
      status: 503,
      error:
        "No se pudo conectar a PostgreSQL. Verifica la conexión de base de datos y vuelve a intentar.",
    };
  }
  return { status: 500, error: "Error interno al inicializar la instancia." };
}

// One instance: link resets/revocations clear the same cache the middleware reads.
const posDeviceService = createPosDeviceService({ prisma, resolveLogoUrl: (fileId) => getSignedUrlByFileId(fileId, "card", { prisma, supabaseAdmin }).catch(() => null) });

const authMiddleware = createAuthMiddleware({
  supabaseAdmin,
  cacheGet,
  cacheSet,
  userContextTtlSeconds: TTL.USER_CONTEXT,
  authorizeIdentity: createCompanyAccessPolicy({ prisma, loadContext: (authUserId) => getUserContextByAuthId(authUserId) }),
  resolveOperatorToken: (token, c) => posDeviceService.verifyOperatorToken(token, { path: c.req.path, companyHeader: c.req.header("X-Runly-Company-Id") || null }),
});

const ADMIN_ROLE_KEYS = new Set(["runly.admin", "system.admin"]);
const BASE_PERMISSION_KEYS = new Set(["profile.self.read", "runly.help.read"]);

const _userContextInFlight = new Map();

async function getUserContextByAuthId(authUserId) {
  const cacheKey = `user_ctx:${authUserId}`;
  // Authorization is loaded for every request. A cached membership must not
  // survive revocation, including writes made by a different API process.

  // Deduplicate concurrent requests for the same user — only one DB round-trip
  if (_userContextInFlight.has(authUserId)) {
    return _userContextInFlight.get(authUserId);
  }

  const promise = _loadUserContext(authUserId, cacheKey).finally(() => {
    _userContextInFlight.delete(authUserId);
  });
  _userContextInFlight.set(authUserId, promise);
  return promise;
}

async function _loadUserContext(authUserId, cacheKey) {

  const profile = await prisma.userProfile.findUnique({
    where: { authUserId },
  });
  if (!profile?.enabled) return null;
  const memberships = await prisma.membership.findMany({
    where: { userId: profile.id, enabled: true },
    include: {
      company: { select: { id: true, name: true, slug: true, enabled: true } },
      role: true,
    },
  });

  // Role permissions, per-user grants and (for admins) every active key load
  // in ONE parallel round trip with plain joins: this runs on every request,
  // and Prisma's nested includes would cost one sequential query per level.
  // role.permissions keeps the include's shape: [{ permission: { key } }].
  const roleIds = [...new Set(memberships.map((m) => m.roleId).filter(Boolean))];
  const companyIds = [...new Set(memberships.map((m) => m.companyId).filter(Boolean))];
  const mayBeAdmin = memberships.some((m) => ADMIN_ROLE_KEYS.has(m.role?.key));
  const [rolePermissionRows, grantRows, adminRows, ownerRow] = await Promise.all([
    roleIds.length
      ? prisma.$queryRaw`SELECT rp.role_id AS "roleId", p.key FROM role_permission rp JOIN permission p ON p.id = rp.permission_id WHERE p.active = true AND rp.role_id = ANY(${roleIds}::uuid[])`
      : [],
    companyIds.length
      ? prisma.$queryRaw`SELECT g.company_id AS "companyId", p.key FROM user_permission_grant g JOIN permission p ON p.id = g.permission_id WHERE p.active = true AND g.user_id = ${profile.id}::uuid AND g.company_id = ANY(${companyIds}::uuid[])`
      : [],
    mayBeAdmin ? prisma.permission.findMany({ where: { active: true }, select: { key: true }, take: 1000 }) : [],
    prisma.instanceConfig.findUnique({ where: { key: PLATFORM_OWNER_KEY }, select: { value: true } }),
  ]);
  const platformOwnerProfileId = ownerRow?.value || null;
  const keysByRole = new Map();
  for (const row of rolePermissionRows) {
    if (!keysByRole.has(row.roleId)) keysByRole.set(row.roleId, []);
    keysByRole.get(row.roleId).push({ permission: { key: row.key } });
  }
  for (const membership of memberships) {
    if (membership.role) membership.role.permissions = keysByRole.get(membership.role.id) ?? [];
  }

  const activeMemberships = memberships.filter((membership) =>
    Boolean(membership?.role?.enabled !== false && membership?.company?.enabled
      && (!membership.role?.companyId || membership.role.companyId === membership.companyId)),
  );
  const adminMembership = activeMemberships.find((membership) =>
    ADMIN_ROLE_KEYS.has(membership?.role?.key),
  );
  const roleKey =
    adminMembership?.role?.key ?? activeMemberships[0]?.role?.key ?? null;
  const isAdmin = ADMIN_ROLE_KEYS.has(roleKey);
  const permissionSet = new Set(BASE_PERMISSION_KEYS);
  const roleKeySet = new Set();
  for (const membership of activeMemberships) {
    for (const rolePermission of membership.role?.permissions ?? []) {
      const key = rolePermission?.permission?.key;
      if (key) { permissionSet.add(key); roleKeySet.add(key); }
    }
  }

  // Additive per-user grants (ALLOW-only). Union with the role's permissions;
  // never subtracts. Scoped to the companies of the active memberships, active
  // permissions only. See
  // docs/superpowers/specs/2026-09-08-per-user-permission-grants.md
  //
  // grantsByCompany additionally keeps the SAME rows broken out per company
  // (not merged), so a per-request tenant resolution (see resolveTenantContext,
  // apps/api/src/lib/tenant-context.js) can apply only the active company's
  // grants instead of this file's own legacy cross-company union below.
  // See docs/superpowers/specs/2026-09-10-multi-tenant-architecture-design.md
  const grantKeySet = new Set();
  const grantsByCompany = new Map();
  const grantCompanyIds = new Set(activeMemberships.map((m) => m.companyId).filter(Boolean));
  for (const g of grantRows) {
    const key = g.key;
    if (!key || !grantCompanyIds.has(g.companyId)) continue;
    permissionSet.add(key);
    grantKeySet.add(key);
    if (!grantsByCompany.has(g.companyId)) grantsByCompany.set(g.companyId, new Set());
    grantsByCompany.get(g.companyId).add(key);
  }

  if (isAdmin) {
    for (const permission of adminRows) {
      permissionSet.add(permission.key);
    }
  }

  const context = {
    profile,
    memberships: activeMemberships,
    grantsByCompany,
    roleKey,
    isAdmin,
    permissions: [...permissionSet].sort(),
    permissionSet,
    roleKeys: [...roleKeySet].sort(),
    grantKeys: [...grantKeySet].sort(),
    platformOwnerProfileId,
    isPlatformOwner: platformOwnerProfileId === profile.id,
  };
  cacheSet(cacheKey, context, TTL.USER_CONTEXT);
  return context;
}

async function getOrLoadUserContext(c) {
  const current = c.get("userContext");
  if (current) return current;
  const authUserId = c.get("authUserId");
  if (!authUserId) return null;
  try {
    const context = await getUserContextByAuthId(authUserId);
    if (!context) return null;
    c.set("userContext", context);
    return context;
  } catch (err) {
    console.error("[getOrLoadUserContext] DB error:", err?.message ?? err);
    if (err?.stack) console.error(err.stack);
    return null;
  }
}

// Resolves the single active company for THIS request from the
// X-Runly-Company-Id header, validated against the caller's own
// memberships, and computes permissions scoped to only that company. See
// docs/superpowers/specs/2026-09-10-multi-tenant-architecture-design.md §5.
//
// strict=true (default): ambiguous multi-company requests with no header are
// a 400 — used by requirePermission/requireAnyPermission, the gate in front
// of actual tenant-scoped business data.
// strict=false: ambiguous resolves to "no active company" instead of erroring
// — used by bootstrap-time endpoints (requireModuleAccess, /runtime/modules,
// /blueprints, /user/me) that must stay reachable before the frontend has
// necessarily chosen a company yet.
export async function resolveTenantContext(c, context, { strict = true } = {}) {
  const requestedCompanyId = c.req.header("X-Runly-Company-Id") || null;
  const result = resolveActiveMembership({
    memberships: context.memberships,
    requestedCompanyId,
    strict,
  });
  if (!result.ok) {
    return {
      ok: false,
      response: c.json({ error: result.code, message: result.message }, result.status),
    };
  }

  const activeMembership = result.membership;
  const isSystemAdmin = isSystemAdminMembership(context.memberships);
  const roleKey = activeMembership?.role?.key ?? null;
  const isCompanyAdminRole = Boolean(roleKey && COMPANY_ADMIN_ROLE_KEYS.has(roleKey));

  let grantKeysForCompany = [];
  if (activeMembership) {
    const set = context.grantsByCompany?.get(activeMembership.companyId);
    if (set) grantKeysForCompany = [...set];
  }

  const allPermissionKeys =
    isSystemAdmin || isCompanyAdminRole ? await getAllActivePermissionKeys() : [];

  const { permissionSet, isCompanyAdmin } = computeScopedPermissions({
    activeMembership,
    grantKeysForCompany,
    allPermissionKeys,
    basePermissionKeys: [...BASE_PERMISSION_KEYS],
    isSystemAdmin,
  });

  return {
    ok: true,
    tenant: {
      companyId: activeMembership?.companyId ?? null,
      membership: activeMembership,
      role: activeMembership?.role ?? null,
      permissionSet,
      isCompanyAdmin,
      isSystemAdmin,
      isPlatformOwner: Boolean(context.isPlatformOwner),
      // Deprecated alias kept for the Plan 1/2 migration window — every
      // function that still reads context.isAdmin for an authorization
      // decision (userCanAccessModule, filterModuleNavigation) accepts this
      // same shape. See spec §5.2.
      isAdmin: isCompanyAdmin || isSystemAdmin,
    },
  };
}

function forbiddenMessage(permissionKey) {
  if (!permissionKey) return "No tienes permisos para realizar esta accion.";
  const label = getPermissionPresentation(permissionKey).name.toLowerCase();
  return `No tienes permisos para ${label}.`;
}

// Builder-generated module routes (and hand-written ones copied from them)
// read the company as userContext.memberships[0]. With several companies that
// was an arbitrary one, so module records were written to and read from the
// wrong company: keep the request's active company first.
function activeMembershipFirst(memberships, companyId) {
  if (!Array.isArray(memberships) || !companyId) return memberships;
  const index = memberships.findIndex((membership) => membership?.companyId === companyId);
  return index > 0 ? [memberships[index], ...memberships.filter((_, i) => i !== index)] : memberships;
}

function requirePermission(permissionKey) {
  return async (c, next) => {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile) {
      return c.json(
        { error: "No autorizado. Perfil de usuario no encontrado." },
        401,
      );
    }
    const resolved = await resolveTenantContext(c, context);
    if (!resolved.ok) return resolved.response;
    const { tenant } = resolved;
    c.set("companyId", tenant.companyId);
    c.set("tenantContext", tenant);
    c.set("userContext", { ...context, memberships: activeMembershipFirst(context.memberships, tenant.companyId), isAdmin: tenant.isAdmin, permissionSet: tenant.permissionSet });
    c.set("userId", context.profile.id);
    if (tenant.isAdmin || tenant.permissionSet.has(permissionKey)) {
      await next();
      return;
    }
    return c.json({ error: forbiddenMessage(permissionKey) }, 403);
  };
}

// Sets the active company and the user's company-scoped permissions on the
// context. Returns an error response, or null when the request may continue.
async function establishTenant(c) {
  const context = await getOrLoadUserContext(c);
  if (!context?.profile) {
    return c.json(
      { error: "No autorizado. Perfil de usuario no encontrado." },
      401,
    );
  }
  const resolved = await resolveTenantContext(c, context);
  if (!resolved.ok) return resolved.response;
  const { tenant } = resolved;
  c.set("companyId", tenant.companyId);
  c.set("tenantContext", tenant);
  c.set("userContext", { ...context, memberships: activeMembershipFirst(context.memberships, tenant.companyId), isAdmin: tenant.isAdmin, permissionSet: tenant.permissionSet });
  c.set("userId", context.profile.id);
  return null;
}

// Active company + user only: for routes whose permission depends on the
// resource (e.g. /trash providers), checked by the handler itself.
async function requireActiveCompany(c, next) {
  const failed = await establishTenant(c);
  if (failed) return failed;
  await next();
}

function requireAnyPermission(permissionKeys = []) {
  return async (c, next) => {
    const failed = await establishTenant(c);
    if (failed) return failed;
    const tenant = c.get("tenantContext");
    if (tenant.isAdmin) {
      await next();
      return;
    }
    const keys = Array.isArray(permissionKeys) ? permissionKeys : [];
    const allowed = keys.some((key) => tenant.permissionSet.has(key));
    if (!allowed) {
      return c.json({ error: forbiddenMessage(keys.join(" o ")) }, 403);
    }
    await next();
  };
}

function getModuleRequiredPermission(moduleRow) {
  const manifest = moduleRow?.manifest ?? {};
  const aclModule = manifest?.acl?.module;
  if (typeof aclModule === "string" && aclModule.trim().length > 0) {
    return aclModule.trim();
  }
  return null;
}

function filterModuleNavigation(moduleRow, permissionSet, isAdmin) {
  const storedManifest = moduleRow?.manifest ?? {};
  // Old installations receive the current routing policy without a data rewrite.
  const manifest = moduleRow?.key === 'runly.website' ? {
    ...storedManifest,
    routePermissions: runlyWebsiteManifest.routePermissions,
    fullscreenPaths: [...new Set([...(storedManifest.fullscreenPaths ?? []), ...runlyWebsiteManifest.fullscreenPaths])],
  } : moduleRow?.key === 'runly.files' ? {
    // Same for Files: installations synced earlier pick up the full-screen layout.
    ...storedManifest,
    fullscreenPaths: [...new Set([...(storedManifest.fullscreenPaths ?? []), ...filesMap.fullscreenPaths])],
  } : moduleRow?.key === 'runly.pos' ? {
    // The POS identity (color, full-screen operating screens, labels) ships
    // with the code; an installation synced earlier keeps its own nav entries.
    ...storedManifest,
    color: runlyPosManifest.color,
    fullscreenPaths: [...new Set([...(storedManifest.fullscreenPaths ?? []), ...runlyPosManifest.fullscreenPaths])],
    navigation: (storedManifest.navigation ?? []).map((item) => ({ ...item, label: runlyPosManifest.navigation.find((n) => n.path === item.path)?.label ?? item.label })),
  } : storedManifest;
  const navigation = Array.isArray(manifest.navigation)
    ? manifest.navigation
    : [];
  const filteredNavigation = navigation.filter((item) => {
    const navPermission = item?.permissionKey;
    if (isAdmin) return true;
    if (!navPermission) return false;
    return permissionSet.has(navPermission);
  });
  return {
    ...manifest,
    navigation: filteredNavigation,
    ...(Array.isArray(manifest.routePermissions) ? {
      authorizedRoutes: manifest.routePermissions.filter(route => isAdmin || (
        (route.permissions ?? []).every(p => permissionSet.has(p)) &&
        (!route.anyPermissions || route.anyPermissions.some(p => permissionSet.has(p)))
      )).map(route => route.path),
    } : {}),
  };
}

function userCanAccessModule(context, moduleRow) {
  if (!context) return false;
  if (context.isAdmin) return true;
  const modulePermission = getModuleRequiredPermission(moduleRow);
  if (!modulePermission) return false;
  return context.permissionSet.has(modulePermission);
}

function requireModuleAccess(moduleKey) {
  return async (c, next) => {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile) {
      return c.json(
        { error: "No autorizado. Perfil de usuario no encontrado." },
        401,
      );
    }
    const resolved = await resolveTenantContext(c, context, { strict: false });
    if (!resolved.ok) return resolved.response;
    const { tenant } = resolved;
    c.set("companyId", tenant.companyId);
    c.set("tenantContext", tenant);
    c.set("userContext", { ...context, memberships: activeMembershipFirst(context.memberships, tenant.companyId), isAdmin: tenant.isAdmin, permissionSet: tenant.permissionSet });
    const moduleRow = await prisma.runlyModule.findUnique({
      where: { key: moduleKey },
      select: {
        key: true,
        status: true,
        enabled: true,
        manifest: true,
      },
    });
    if (!moduleRow) {
      return c.json({ error: "Modulo no encontrado." }, 404);
    }
    if (!userCanAccessModule(tenant, moduleRow)) {
      return c.json(
        { error: `No tienes permisos para acceder al modulo ${moduleKey}.` },
        403,
      );
    }
    await next();
  };
}

async function syncAdminRolesPermissions(db) {
  const adminRoles = await db.role.findMany({
    where: { key: { in: ["runly.admin", "system.admin"] } },
    select: { id: true },
  });
  if (adminRoles.length === 0) return;

  const permissions = await db.permission.findMany({
    select: { id: true },
  });

  for (const adminRole of adminRoles) {
    await db.rolePermission.deleteMany({
      where: { roleId: adminRole.id },
    });
    if (!permissions.length) continue;
    await db.rolePermission.createMany({
      data: permissions.map((permission) => ({
        roleId: adminRole.id,
        permissionId: permission.id,
      })),
      skipDuplicates: true,
    });
  }
}

const companyBrandService = createCompanyBrandService({ prisma, supabaseAdmin });

async function ensureBuckets() {
  // Self-hosted Supabase Storage has been observed to silently reject
  // createBucket calls that pass `public: true` (and/or a non-null
  // allowedMimeTypes) up front — the request never creates the bucket at
  // all, and since every call site here is wrapped in .catch(() => {}), that
  // failure was previously invisible. createBucket() with only the minimal,
  // always-accepted { public: false } shape is what has actually been
  // proven to work end-to-end; every bucket is created that way first, then
  // its real desired config (public/size/mime types) is applied via a
  // direct SQL UPDATE against storage.buckets — the same workaround this
  // function already needed for WEBSITE_BUCKET_NAME's allowedMimeTypes:null
  // case, now applied uniformly instead of only where it was first noticed.
  async function ensureBucket(name, { public: isPublic, fileSizeLimit = null, allowedMimeTypes = null } = {}) {
    await supabaseAdmin.storage.createBucket(name, { public: false }).catch(() => {});
    await prisma.$executeRaw`
      UPDATE storage.buckets
      SET public = ${isPublic}, allowed_mime_types = ${allowedMimeTypes}::text[], file_size_limit = ${fileSizeLimit}
      WHERE id = ${name}
    `.catch((e) => console.error(`[ensureBuckets] SQL update failed for ${name}:`, e.message));
  }
  await ensureBucket(STORAGE_BUCKET_NAME, { public: false });
  await ensureBucket(STOREFRONT_BUCKET_NAME, {
    public: true,
    fileSizeLimit: 104857600,
    allowedMimeTypes: ['image/*', 'audio/*', 'video/*', 'application/pdf'],
  });
  await ensureBucket(WEBSITE_BUCKET_NAME, { public: true, fileSizeLimit: 104857600, allowedMimeTypes: null });
  // Immutable release bytes; website-release-storage refuses to use it unless it is private.
  await ensureBucket("runly-website-releases", { public: false });
  await ensureBucket("runly-chat", { public: false, fileSizeLimit: 52428800 }); // 50 MB
  // Uploads of external accounts (site customers, future LMS/portal realms); private, served only through the API.
  await ensureBucket("runly-external", { public: false, fileSizeLimit: 10485760, allowedMimeTypes: ["image/webp"] });
  const { prepareNotesPrivateStorage } = await import('./routes/notes/image-storage.js');
  await prepareNotesPrivateStorage({ prisma, supabaseAdmin });
}

function serializeModulesForResponse(modules, context, options = {}) {
  const { filterByPermission = false, filterNavigation = false } = options;

  return modules
    .filter((moduleRow) => {
      if (!filterByPermission) return true;
      return userCanAccessModule(context, moduleRow);
    })
    .map((mod) => {
      const compatibility = mod.dependencies.map((dep) => {
        const active =
          dep.dependency?.status === "INSTALLED" && dep.dependency?.enabled;
        return {
          key: dep.dependency?.key,
          name: dep.dependency?.name,
          required: !dep.optional,
          versionRange: dep.versionRange ?? null,
          active: Boolean(active),
        };
      });
      const blocking = compatibility.filter(
        (dep) => dep.required && !dep.active,
      );
      const manifest =
        filterNavigation && context
          ? filterModuleNavigation(mod, context.permissionSet, context.isAdmin)
          : mod.manifest;
      return {
        ...mod,
        manifest,
        compatibility,
        compatibilityStatus: blocking.length === 0 ? "OK" : "BLOCKED",
        compatibilityBlocking: blocking,
      };
    });
}

// Relations from Builder modules to system entities (Flotilla, Inventario...).
const relationTargets = createRelationTargetsService({ prisma, supabaseAdmin });
const CANVAS_ENTITY_TARGETS = new Map([
  ['runly.contacts:contact', 'contact'],
  ['runly.hr:hr_employee', 'hr_employee'],
  ['runly.fleet:vehicle', 'vehicle'],
  ['runly.inventory:inventory_item', 'inventory_item'],
  ['runly.inventory:inventory.asset', 'inventory_item'],
  ['runly.projects:project', 'project'],
  ['runly.projects:task', 'task'],
  ['runly.calendar:calendar_event', 'calendar_event'],
  ['runly.ledger:ledger_account', 'ledger_account'],
  ['runly.files:file', 'file'],
]);
async function resolveCanvasEntityLink({ authUserId, companyId, moduleKey, entityType, entityId }) {
  const target = CANVAS_ENTITY_TARGETS.get(`${moduleKey}:${entityType}`);
  if (!target) return null;
  const resolved = await relationTargets.resolve({ authUserId, companyId, type: target, ids: [entityId] });
  return resolved.get(String(entityId)) ?? null;
}

// Documents engine (kinds, templates, generate) shared with modules without HTTP.
const documentsHub = createDocumentsHub({ prisma, supabaseAdmin });
const moduleServices = createModuleServices({ prisma, filesService, broadcaster, documentsHub });
const routeLoader = createRouteLoaderService({
  prisma,
  authMiddleware,
  requirePermission,
  filesCapability: createModuleFilesCapability({ prisma, filesService, supabaseAdmin }),
  relationsCapability: relationTargets.capability(),
  moduleServices,
  // Builder modules offer document kinds in their manifest: keep the hub in step with install/enable/disable.
  onModulesChanged: () => documentsHub.syncBuilderKinds(),
  // MirAI tool loop + shared public lookup for RME3 modules (lazy).
  aiCapability: createModuleAiCapability({ prisma, createMirai: () => createMiraiService({ prisma, env: process.env }) }),
  cache: {
    get: cacheGet,
    set: cacheSet,
    del: cacheDel,
    delByPrefix: cacheDelByPrefix,
    TTL,
  },
});

let moduleRuntimeInitialized = false;
const readiness = createReadinessService({
  probeDatabase: createPoolReadinessProbe(pgPool),
  isRuntimeReady: () => isModuleRuntimeReady(moduleRuntimeInitialized, routeLoader.getModuleRouteStatus()),
});

app.route('/', createMcpRouter({ prisma, authMiddleware, supabaseAdmin, broadcaster, invokeModule: (moduleKey, request) => routeLoader.invokeModule(moduleKey, request), signLogo: fileId => getSignedUrlByFileId(fileId, "full", { prisma, supabaseAdmin }) }));

app.use(
  "*",
  cors({
    origin: (origin) => origin || "*",
    credentials: true,
    allowHeaders: ["Content-Type", "Authorization", "X-Runly-Company", "X-Runly-Company-Id", "X-Runly-Studio-Protocol", "X-Runly-Catalog-Request", "X-Runly-Site", "X-Runly-Website-Site", "X-Runly-Property", "X-Runly-Page", "Idempotency-Key", "X-Pair-Secret", "X-Pos-Device-Token", "X-Booking-Token", "X-Ticket-Token", "X-Work-Session"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    exposeHeaders: ["X-Runly-Company", "X-Runly-Company-Id", "X-Runly-Catalog-Request", "X-Label-Count", "X-Label-Overflow", "Content-Disposition", "X-Export-Count"],
  }),
);

for (const path of ["/blueprints", "/runtime/modules"]) app.use(path, ...privateJsonTransport());

// Operational routes precede module delegation and cannot be claimed by a module.
app.use('*', createPublicCompanyFence({ prisma }));
// MirAI D-MT: AI calls made while serving a request use the company the tenant middleware validated for it (read lazily).
app.use('*', (c, next) => runWithCompanyScope(() => c.get('companyId') ?? null, next));
app.route('/', createCompanyDeletionRouter({
  service: createCompanyDeletionService({ prisma, supabaseAdmin, notifier: createCompanyDeletionNotifier({ prisma, companyBrandService }) }), authMiddleware,
  supabaseAnon: createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }),
}));
app.route('/', createHealthRoutes({ readiness, formatLogTimestamp, getConfiguredTimeZone }));
await routeLoader.initialize(app);
await bundlerService.restoreModuleBundlesOnBoot();
moduleRuntimeInitialized = true;
// Recalculations an earlier process left unfinished resume from their checkpoint (module_backfill_job).
import("./services/module-computed-refresh-service.js").then(({ createModuleComputedRefreshService }) => createModuleComputedRefreshService({ prisma }).resumePending()).then((r) => r.length && console.info(`[backfill] resumed ${r.length} job(s)`)).catch((error) => console.error("[backfill] resume failed:", error?.message));
// The dev watcher holds an open fs.watch handle that keeps the process alive
// indefinitely — desired for `node --watch src/index.js`, but it would
// prevent the opt-in cross-tenant test suite (which imports this module,
// see ATLAS_API_TEST_MODE above) from ever exiting after its tests finish.
if (process.env.RUNLY_API_TEST_MODE !== "1") {
  bundlerService.startDevWatcher();
}

await ensureBuckets();

// Instances updated to a new image never re-run POST /modules/sync, so tables
// declared inline in core manifests (e.g. inventory_assistant_thread) are
// provisioned here on boot. Non-blocking and idempotent.
if (process.env.RUNLY_API_TEST_MODE !== "1") {
  createModuleLifecycleService({ prisma })
    .ensureCoreInlineModels({ manifests: coreModules })
    .then((keys) => { if (keys.length) console.log(`[modules] core inline models ensured: ${keys.join(", ")}`); })
    .catch((err) => console.error("[modules] core inline model provisioning failed:", err?.message ?? err));
}

// Public login with email or username. The client receives the Supabase
// session tokens and installs them with supabase.auth.setSession().
app.post("/auth/login", async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "Datos inválidos." }, 400);
  const result = await authLoginService.login(parsed.data);
  if (result.ok) return c.json({ data: result.session });
  const [status, error] = LOGIN_ERROR_RESPONSES[result.code];
  return c.json({ error, code: result.code }, status);
});

// Public, unauthenticated self-service password recovery for the login
// screen. Always answers with the same generic message so this can't be
// used to enumerate which emails have an account.
app.post("/auth/forgot-password", async (c) => {
  const GENERIC_RESPONSE = {
    data: { ok: true, message: "Si la cuenta existe, enviamos un enlace para restablecer la contraseña." },
  };
  try {
    const body = await c.req.json().catch(() => ({}));
    // `identifier` (email or username) is current; `email` is kept for older clients.
    const identifier = String(body?.identifier ?? body?.email ?? "").trim().toLowerCase();
    if (!identifier) return c.json({ error: "Ingresa tu correo o nombre de usuario." }, 400);
    if (identifier.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier)) {
      return c.json({ error: "Ingresa un correo válido." }, 400);
    }
    if (isForgotPasswordRateLimited(identifier)) {
      return c.json(GENERIC_RESPONSE);
    }
    const email = await authLoginService.resolveEmail(identifier);
    if (email) await sendPasswordResetEmail(email, { requestedByAdmin: false, prisma, supabaseAdmin, companyBrandService });
    return c.json(GENERIC_RESPONSE);
  } catch {
    return c.json(GENERIC_RESPONSE);
  }
});

// Signed file URLs memoised for ~40 minutes (links last longer) so list screens that
// show many avatars do not hit Storage on every refresh.
function createCachedFileSigner({ prisma, supabaseAdmin }) {
  const cache = new Map();
  return async function signFile(fileId, variant = "card") {
    if (!fileId) return null;
    const key = `${fileId}:${variant}`;
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.url;
    const url = await getSignedUrlByFileId(fileId, variant, { prisma, supabaseAdmin }).catch(() => null);
    if (url) {
      cache.set(key, { url, expires: Date.now() + 40 * 60_000 });
      if (cache.size > 2000) cache.delete(cache.keys().next().value);
    }
    return url;
  };
}

const RUNLY_BRAND_DIR = path.resolve(currentDir, "../../../apps/desktop/public/runly");
// Legacy file names (used by e-mails already sent and cached URLs) map onto the
// current Runly brand assets in apps/desktop/public/runly.
const BRAND_FILES = {
  "runly-email-logo-light.png": "runly-logo-horizontal-light.png",
  "runly-logo-horizontal.png": "runly-logo-horizontal-light.png",
  "runly-logo-primary.png": "runly-logo-light.png",
  "runly-logo-isotype.png": "runly-isotipo-light.png",
  "runly-logo-vertical.png": "runly-logo-vertical-light.png",
  "runly-logo-monochrome-light.png": "runly-isotipo-dark.png",
  "runly-logo-monochrome-dark.png": "runly-isotipo-light.png",
};
app.get("/brand/:filename", async (c) => {
  const target = BRAND_FILES[c.req.param("filename")];
  if (!target) return c.notFound();
  try {
    const { readFile } = await import("node:fs/promises");
    const data = await readFile(path.join(RUNLY_BRAND_DIR, target));
    return new Response(data, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=86400",
      },
    });
  } catch {
    return c.notFound();
  }
});

// Public notes — no auth. Registered early so it's never wrapped by auth middleware.
const _publicNotesShares = createNotesSharesService({ prisma, broadcaster });
const _publicNotesCanvas = createNotesCanvasService({ prisma });
const _publicNotesYDoc = createNotesYDocService({ prisma });
const { createNoteImageService } = await import('./routes/notes/image-service.js');
const _notesImages = createNoteImageService({ prisma, supabaseAdmin });
app.route("", createGrowthPublicRouter({ prisma, notificationService }));
app.get('/public/notes/:slug/media', async c => {
  try {
    const image = await _notesImages.resolve(c.req.query('src'), { slug: c.req.param('slug') });
    return new Response(image.bytes, { headers: { 'Content-Type': image.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return c.json({ error: 'Imagen no disponible.' }, error.status ?? 503); }
});
app.get("/public/notes/:slug", async (c) => {
  try {
    const slug = c.req.param("slug");
    const note = await _publicNotesShares.getPublicNote(slug);
    return c.json({ note });
  } catch (e) {
    return c.json({ error: e.message }, e.status ?? 500);
  }
});

// Public canvas scene — no auth. Sibling of GET /public/notes/:slug above;
// registered here so it is never wrapped by auth middleware.
app.get("/public/notes/:slug/canvas", async (c) => {
  try {
    const slug = c.req.param("slug");
    const scene = await _publicNotesCanvas.getPublicScene(slug);
    return c.json({ scene });
  } catch (e) {
    return c.json({ error: e.message }, e.status ?? 500);
  }
});

// Public Y.js document state — no auth. Lets the public note page join the
// same `note:ydoc:<id>` realtime broadcast topic (anon, receive-only — see
// migration 20260919120000_notes_ydoc_public_realtime) and render edits live
// instead of only refreshing on tab focus.
app.get("/public/notes/:slug/ydoc", async (c) => {
  try {
    const slug = c.req.param("slug");
    const data = await _publicNotesYDoc.getPublicState(slug);
    return c.json({ data });
  } catch (e) {
    return c.json({ error: e.message }, e.status ?? 500);
  }
});

app.get("/instance/status", async (c) => {
  try {
    const record = await prisma.instanceConfig.findUnique({
      where: { key: "initialized" },
    });
    const initialized = record?.value === "true";

    if (!initialized) {
      return c.json({ initialized: false, branding: null });
    }

    const companyIdRecord = await prisma.instanceConfig.findUnique({
      where: { key: "company_id" },
    });
    const company = companyIdRecord?.value
      ? await prisma.company.findUnique({
          where: { id: companyIdRecord.value },
          select: { name: true },
        })
      : null;
    const brandingConfig = companyIdRecord?.value
      ? await prisma.brandingConfig.findFirst({
          where: { companyId: companyIdRecord.value },
        })
      : null;

    let logoUrl = null;
    if (brandingConfig?.logoFileId) {
      const fileAsset = await prisma.fileAsset.findUnique({
        where: { id: brandingConfig.logoFileId },
        // Instance boot only needs the storage pointer, not the document schema.
        select: { bucket: true, objectKey: true },
      });
      if (fileAsset) {
        const { data: signedData } = await supabaseAdmin.storage
          .from(fileAsset.bucket)
          .createSignedUrl(fileAsset.objectKey, 3600);
        logoUrl = signedData?.signedUrl ?? null;
      }
    }

    return c.json({
      initialized: true,
      branding: {
        companyName: company?.name ?? null,
        primaryColor: brandingConfig?.primaryColor ?? "#0A7BFF",
        logoUrl,
      },
    });
  } catch {
    return c.json({ error: "Unable to read instance state" }, 503);
  }
});

app.post("/setup/initialize", async (c) => {
  try {
    const existing = await prisma.instanceConfig.findUnique({
      where: { key: "initialized" },
    });
    if (existing?.value === "true") {
      return c.json({ error: "Already initialized" }, 409);
    }

    const body = await c.req.parseBody();
    const fields = setupInitializeSchema.parse({
      adminFirstName: body.adminFirstName || undefined,
      adminLastName: body.adminLastName || undefined,
      adminEmail: body.adminEmail,
      adminPassword: body.adminPassword,
      companyName: body.companyName,
      primaryColor: body.primaryColor,
      legalName: body.legalName || undefined,
      rfc: body.rfc || undefined,
      companyType: body.companyType || undefined,
      companyTypeName: body.companyTypeName || undefined,
      companyIndustryKey: body.companyIndustryKey || undefined,
      companyIndustryName: body.companyIndustryName || undefined,
      companySize: body.companySize || undefined,
      contactEmail: body.contactEmail || undefined,
      phone: body.phone || undefined,
      website: body.website || undefined,
      country: body.country || undefined,
      state: body.state || undefined,
      city: body.city || undefined,
      colony: body.colony || undefined,
      street: body.street || undefined,
      extNumber: body.extNumber || undefined,
      intNumber: body.intNumber || undefined,
      postalCode: body.postalCode || undefined,
    });

    const { data: authData, error: authError } =
      await supabaseAdmin.auth.admin.createUser({
        email: fields.adminEmail,
        password: fields.adminPassword,
        email_confirm: true,
      });
    if (authError)
      return c.json(
        { error: translateSupabaseCreateUserError(authError) },
        400,
      );
    const authUserId = authData.user.id;

    const logoFile = body.logo;
    if (logoFile && logoFile instanceof File && logoFile.size > 0) {
      if (logoFile.size > 10 * 1024 * 1024) {
        await supabaseAdmin.auth.admin.deleteUser(authUserId);
        return c.json({ error: "Logo must be under 10 MB" }, 400);
      }
    }

    try {
      const slug = toSlug(fields.companyName);
      const now = new Date().toISOString();

      await prisma.$transaction(async (tx) => {
        const adminRole = await ensureSetupAdminRole(tx);
        const company = await tx.company.create({
          data: {
            name: fields.companyName,
            slug,
            legalName: fields.legalName,
            rfc: fields.rfc,
            companyType: fields.companyType,
            companyTypeName: fields.companyTypeName,
            industryKey: fields.companyIndustryKey,
            industryName: fields.companyIndustryName,
            companySize: fields.companySize,
            contactEmail: fields.contactEmail || null,
            phone: fields.phone || null,
            website: fields.website || null,
            country: fields.country,
            state: fields.state,
            city: fields.city,
            colony: fields.colony || null,
            street: fields.street,
            extNumber: fields.extNumber,
            intNumber: fields.intNumber,
            postalCode: fields.postalCode,
          },
        });
        const userProfile = await tx.userProfile.create({
          data: {
            authUserId,
            firstName: fields.adminFirstName,
            lastName: fields.adminLastName,
            displayName:
              `${fields.adminFirstName} ${fields.adminLastName}`.trim(),
            email: fields.adminEmail,
          },
        });
        await tx.membership.create({
          data: {
            companyId: company.id,
            userId: userProfile.id,
            roleId: adminRole.id,
          },
        });
        let logoFileAssetId = null;
        if (logoFile && logoFile instanceof File && logoFile.size > 0) {
          const ext = logoFile.name.split(".").pop() || "png";
          const random = Math.random().toString(36).slice(2, 10);
          const objectKey = `company/branding/${company.id}/logo-${Date.now()}-${random}.${ext}`;
          const arrayBuffer = await logoFile.arrayBuffer();
          const { error: storageError } = await supabaseAdmin.storage
            .from(STORAGE_BUCKET_NAME)
            .upload(objectKey, arrayBuffer, {
              contentType: logoFile.type,
              upsert: false,
            });
          if (storageError) {
            throw new Error("Logo upload failed");
          }

          const fileAsset = await tx.fileAsset.create({
            data: {
              bucket: STORAGE_BUCKET_NAME,
              objectKey,
              originalName: logoFile.name,
              mimeType: logoFile.type,
              sizeBytes: logoFile.size,
              moduleKey: "runly.company",
              entityType: "BrandingConfig",
              entityId: company.id,
            },
          });
          logoFileAssetId = fileAsset.id;
        }
        await tx.brandingConfig.create({
          data: {
            companyId: company.id,
            primaryColor: fields.primaryColor,
            logoFileId: logoFileAssetId,
          },
        });
        await tx.instanceConfig.upsert({
          where: { key: "initialized" },
          update: { value: "true" },
          create: { key: "initialized", value: "true" },
        });
        await tx.instanceConfig.upsert({
          where: { key: "company_id" },
          update: { value: company.id },
          create: { key: "company_id", value: company.id },
        });
        await tx.instanceConfig.upsert({
          where: { key: "primary_company_id" },
          update: {},
          create: { key: "primary_company_id", value: company.id },
        });
        // The installing admin owns the platform (spec 2026-10-18-platform-owner).
        await tx.instanceConfig.upsert({
          where: { key: PLATFORM_OWNER_KEY },
          update: {},
          create: { key: PLATFORM_OWNER_KEY, value: userProfile.id },
        });
        await tx.instanceConfig.upsert({
          where: { key: "completed_at" },
          update: { value: now },
          create: { key: "completed_at", value: now },
        });
        // Seed defaults so these keys always exist after initialization.
        // Users can override them later from Settings → General.
        await tx.instanceConfig.upsert({
          where: { key: "instance_name" },
          update: {},
          create: { key: "instance_name", value: fields.companyName },
        });
        await tx.instanceConfig.upsert({
          where: { key: "instance_time_zone" },
          update: {},
          create: { key: "instance_time_zone", value: "America/Mexico_City" },
        });
        await tx.instanceConfig.upsert({
          where: { key: "instance_currency" },
          update: {},
          create: { key: "instance_currency", value: "MXN" },
        });
      });
      await syncAdminRolesPermissions(prisma);

      return c.json({ ok: true });
    } catch (txError) {
      await supabaseAdmin.auth.admin.deleteUser(authUserId);
      throw txError;
    }
  } catch (err) {
    if (err?.name === "ZodError")
      return c.json(
        {
          error:
            err.errors?.[0]?.message ?? "Error de validación en el formulario.",
        },
        400,
      );
    console.error("[setup/initialize]", err);
    const mapped = mapSetupError(err);
    return c.json({ error: mapped.error }, mapped.status);
  }
});

app.get("/user/me", authMiddleware, async (c) => {
  const authUserId = c.get("authUserId");
  try {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile) return c.json({ error: "Profile not found" }, 404);
    const resolved = await resolveTenantContext(c, context, { strict: false });
    if (!resolved.ok) return resolved.response;
    const { tenant } = resolved;
    const avatarUrl = await getSignedUrlByFileId(
      context.profile.avatarFileId,
      "card",
      { prisma, supabaseAdmin },
    );
    return c.json({
      id: context.profile.id,
      firstName: context.profile.firstName,
      lastName: context.profile.lastName,
      displayName: context.profile.displayName,
      email: context.profile.email,
      username: context.profile.username ?? null,
      avatarUrl,
      // Own data only: MirAI celebrates the person's birthday on the Home.
      birthDate: context.profile.birthDate ?? null,
      role: tenant.role?.key ?? null,
      isAdmin: tenant.isAdmin,
      // Distinct from isAdmin (company admin OR system admin): only a true
      // platform-scope admin can create new companies (see POST /companies)
      // or manage another company's modules — a company-scoped runly.admin
      // must not see those affordances.
      isSystemAdmin: tenant.isSystemAdmin,
      isPlatformOwner: tenant.isPlatformOwner,
      permissions: [...tenant.permissionSet].sort(),
      colony: context.profile.colony,
      companyId: tenant.companyId,
      availableForChat: context.profile.availableForChat ?? false,
    });
  } catch {
    return c.json({ error: "Internal server error" }, 500);
  }
});

app.get(
  "/profile/me",
  authMiddleware,
  requirePermission("profile.self.read"),
  async (c) => {
    const authUserId = c.get("authUserId");
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile)
        return c.json({ error: "Perfil no encontrado." }, 404);
      const avatarUrl = await getSignedUrlByFileId(
        context.profile.avatarFileId,
        "card",
        { prisma, supabaseAdmin },
      );
      return c.json({
        data: {
          id: context.profile.id,
          firstName: context.profile.firstName,
          lastName: context.profile.lastName,
          displayName: context.profile.displayName,
          email: context.profile.email,
          username: context.profile.username ?? null,
          avatarUrl,
          avatarFileId: context.profile.avatarFileId,
          birthDate: context.profile.birthDate,
          gender: context.profile.gender,
          phone: context.profile.phone,
          country: context.profile.country,
          state: context.profile.state,
          city: context.profile.city,
          colony: context.profile.colony,
          street: context.profile.street,
          extNumber: context.profile.extNumber,
          intNumber: context.profile.intNumber,
          postalCode: context.profile.postalCode,
          bio: context.profile.bio,
          role: context.roleKey,
        },
      });
    } catch {
      return c.json({ error: "No se pudo cargar el perfil." }, 500);
    }
  },
);

app.put(
  "/profile/me",
  authMiddleware,
  requirePermission("profile.self.update"),
  async (c) => {
    const authUserId = c.get("authUserId");
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile)
        return c.json({ error: "Perfil no encontrado." }, 404);
      const body = await c.req.json();
      const firstName = String(
        body.firstName ?? context.profile.firstName ?? "",
      ).trim();
      const lastName = String(
        body.lastName ?? context.profile.lastName ?? "",
      ).trim();
      if (!firstName || !lastName) {
        return c.json({ error: "Nombre y apellidos son obligatorios." }, 400);
      }
      const birthDate = body.birthDate ? new Date(body.birthDate) : null;
      if (body.birthDate && Number.isNaN(birthDate?.getTime())) {
        return c.json({ error: "Fecha de nacimiento invalida." }, 400);
      }
      const usernamePatch = {};
      if (body.username !== undefined) {
        const parsedUsername = parseUsernameInput(body.username);
        if (!parsedUsername.ok) return c.json({ error: parsedUsername.error }, 400);
        usernamePatch.username = parsedUsername.value;
      }
      let updated;
      try {
        updated = await prisma.userProfile.update({
        where: { id: context.profile.id },
        data: {
          ...usernamePatch,
          firstName,
          lastName,
          displayName: `${firstName} ${lastName}`.trim(),
          birthDate,
          gender: body.gender ? String(body.gender).trim() : null,
          phone: body.phone ? String(body.phone).trim() : null,
          country: body.country ? String(body.country).trim() : null,
          state: body.state ? String(body.state).trim() : null,
          city: body.city ? String(body.city).trim() : null,
          colony: body.colony ? String(body.colony).trim() : null,
          street: body.street ? String(body.street).trim() : null,
          extNumber: body.extNumber ? String(body.extNumber).trim() : null,
          intNumber: body.intNumber ? String(body.intNumber).trim() : null,
          postalCode: body.postalCode ? String(body.postalCode).trim() : null,
          bio: body.bio ? String(body.bio).trim() : null,
        },
      });
      } catch (err) {
        if (isUniqueViolation(err)) return c.json({ error: USERNAME_TAKEN_ERROR }, 409);
        throw err;
      }
      if ("username" in usernamePatch && usernamePatch.username !== (context.profile.username ?? null)) {
        await publishActivityFromContext(prisma, c, {
          type: "identity.user.username_changed",
          severity: "info",
          entityType: "UserProfile",
          entityId: updated.id,
          summary: `${updated.displayName} cambió su nombre de usuario`,
          payload: { before: { username: context.profile.username ?? null }, after: { username: updated.username } },
        });
      }
      const avatarUrl = await getSignedUrlByFileId(
        updated.avatarFileId,
        "card",
        { prisma, supabaseAdmin },
      );
      cacheDel(`user_ctx:${authUserId}`);
      return c.json({
        data: {
          id: updated.id,
          firstName: updated.firstName,
          lastName: updated.lastName,
          displayName: updated.displayName,
          email: updated.email,
          username: updated.username,
          avatarUrl,
          avatarFileId: updated.avatarFileId,
          birthDate: updated.birthDate,
          gender: updated.gender,
          phone: updated.phone,
          country: updated.country,
          state: updated.state,
          city: updated.city,
          colony: updated.colony,
          street: updated.street,
          extNumber: updated.extNumber,
          intNumber: updated.intNumber,
          postalCode: updated.postalCode,
          bio: updated.bio,
          role: context.roleKey,
        },
      });
    } catch {
      return c.json({ error: "No se pudo actualizar el perfil." }, 500);
    }
  },
);

app.post(
  "/profile/me/avatar",
  authMiddleware,
  requirePermission("profile.avatar.update"),
  async (c) => {
    const authUserId = c.get("authUserId");
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile) {
        return c.json({ error: "Perfil no encontrado." }, 404);
      }
      const body = await c.req.parseBody();
      const file = body.avatar;
      if (!(file instanceof File) || file.size <= 0) {
        return c.json({ error: "Selecciona una imagen valida." }, 400);
      }
      if (file.size > 10 * 1024 * 1024) {
        return c.json({ error: "La imagen no puede superar 10 MB." }, 400);
      }
      if (!file.type.startsWith("image/")) {
        return c.json({ error: "Solo se permiten imagenes." }, 400);
      }

      const asset = await uploadIdentityAvatar({
        profileId: context.profile.id,
        file,
        prisma,
        supabaseAdmin,
        bucket: STORAGE_BUCKET_NAME,
      });
      cacheDel(`user_ctx:${authUserId}`);
      const avatarUrl = await getSignedUrlByFileId(asset.id, "card", { prisma, supabaseAdmin });
      return c.json({ data: { avatarUrl, avatarFileId: asset.id } });
    } catch {
      return c.json({ error: "No se pudo actualizar el avatar." }, 500);
    }
  },
);

app.get(
  "/profile/me/avatar/signed-url",
  authMiddleware,
  requirePermission("profile.self.read"),
  async (c) => {
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile) {
        return c.json({ error: "Perfil no encontrado." }, 404);
      }
      const variant = c.req.query("variant") || "full";
      const signedUrl = await getSignedUrlByFileId(
        context.profile.avatarFileId,
        variant,
        { prisma, supabaseAdmin },
      );
      return c.json({ data: { signedUrl } });
    } catch {
      return c.json({ error: "No se pudo generar el enlace del avatar." }, 500);
    }
  },
);

app.post(
  "/profile/me/password",
  authMiddleware,
  requirePermission("profile.password.update"),
  async (c) => {
    const authUserId = c.get("authUserId");
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile) {
        return c.json({ error: "Perfil no encontrado." }, 404);
      }

      const body = await c.req.json();
      const currentPassword = String(body.currentPassword ?? "");
      const newPassword = String(body.newPassword ?? "");
      const confirmPassword = String(body.confirmPassword ?? "");

      if (!currentPassword || !newPassword || !confirmPassword) {
        return c.json(
          { error: "Debes completar contraseña actual, nueva y confirmación." },
          400,
        );
      }
      if (newPassword.length < 8) {
        return c.json(
          { error: "La nueva contraseña debe tener al menos 8 caracteres." },
          400,
        );
      }
      if (newPassword !== confirmPassword) {
        return c.json({ error: "La confirmación no coincide." }, 400);
      }
      if (currentPassword === newPassword) {
        return c.json(
          { error: "La nueva contraseña debe ser diferente a la actual." },
          400,
        );
      }

      const { error: authCheckError } =
        await supabaseAdmin.auth.signInWithPassword({
          email: context.profile.email,
          password: currentPassword,
        });
      if (authCheckError) {
        return c.json({ error: "La contraseña actual no es correcta." }, 400);
      }

      const { error: updateError } =
        await supabaseAdmin.auth.admin.updateUserById(authUserId, {
          password: newPassword,
        });
      if (updateError) {
        return c.json(
          { error: "No se pudo actualizar la contraseña. Intenta de nuevo." },
          500,
        );
      }

      return c.json({ data: { ok: true } });
    } catch {
      return c.json({ error: "No se pudo actualizar la contraseña." }, 500);
    }
  },
);

app.get("/profile/me/preferences/:key", authMiddleware, async (c) => {
  try {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile)
      return c.json({ error: "Perfil no encontrado." }, 404);
    const key = c.req.param("key");
    const pref = await prisma.userPreference.findUnique({
      where: { userId_key: { userId: context.profile.id, key } },
    });
    return c.json({ value: pref?.value ?? null });
  } catch {
    return c.json({ error: "No se pudo obtener la preferencia." }, 500);
  }
});

app.get(
  "/profile/me/table-preferences/:tableKey",
  authMiddleware,
  async (c) => {
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile)
        return c.json({ error: "Perfil no encontrado." }, 404);
      const tableKey = c.req.param("tableKey");
      const pref = await prisma.userTablePreference.findUnique({
        where: { userId_tableKey: { userId: context.profile.id, tableKey } },
      });
      return c.json({ data: pref?.config ?? null });
    } catch {
      return c.json({ error: "No se pudo obtener la preferencia." }, 500);
    }
  },
);

app.put("/profile/me/preferences/:key", authMiddleware, async (c) => {
  try {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile)
      return c.json({ error: "Perfil no encontrado." }, 404);
    const key = c.req.param("key");
    const body = await c.req.json();
    if (body.value === undefined) {
      return c.json({ error: "Se requiere el campo 'value'." }, 400);
    }
    const { value } = body;
    const pref = await prisma.userPreference.upsert({
      where: { userId_key: { userId: context.profile.id, key } },
      update: { value },
      create: { userId: context.profile.id, key, value },
    });
    return c.json({ value: pref.value });
  } catch {
    return c.json({ error: "No se pudo guardar la preferencia." }, 500);
  }
});

app.put(
  "/profile/me/table-preferences/:tableKey",
  authMiddleware,
  async (c) => {
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile)
        return c.json({ error: "Perfil no encontrado." }, 404);
      const tableKey = c.req.param("tableKey");
      const config = await c.req.json();
      const pref = await prisma.userTablePreference.upsert({
        where: { userId_tableKey: { userId: context.profile.id, tableKey } },
        update: { config },
        create: { userId: context.profile.id, tableKey, config },
      });
      return c.json({ data: pref.config });
    } catch {
      return c.json({ error: "No se pudo guardar la preferencia." }, 500);
    }
  },
);

app.delete(
  "/profile/me/table-preferences/:tableKey",
  authMiddleware,
  async (c) => {
    try {
      const context = await getOrLoadUserContext(c);
      if (!context?.profile)
        return c.json({ error: "Perfil no encontrado." }, 404);
      const tableKey = c.req.param("tableKey");
      await prisma.userTablePreference.deleteMany({
        where: { userId: context.profile.id, tableKey },
      });
      return c.json({ data: { ok: true } });
    } catch {
      return c.json({ error: "No se pudo eliminar la preferencia." }, 500);
    }
  },
);

app.route("/", createProfileSignatureRouter({ prisma, supabaseAdmin, authMiddleware, requirePermission }));

app.get("/memberships/me", authMiddleware, async (c) => {
  const authUserId = c.get("authUserId");
  try {
    const profile = await prisma.userProfile.findUnique({
      where: { authUserId },
    });
    if (!profile?.enabled) return c.json({ error: "Perfil no disponible." }, 401);
    const memberships = await prisma.membership.findMany({
      where: { userId: profile.id, enabled: true, company: { enabled: true }, OR: [{ roleId: null }, { role: { enabled: true } }] },
      include: {
        role: { include: { permissions: { include: { permission: true } } } },
        company: {
          include: { brandingConfig: true },
        },
      },
    });

    const grants = await prisma.userPermissionGrant.findMany({
      where: { userId: profile.id, permission: { active: true } },
      select: { companyId: true, permission: { select: { key: true, active: true } } },
    });
    // Batch-load all logo file assets in a single query, then batch signed URLs per bucket.
    const logoFileIds = memberships
      .map((m) => m.company?.brandingConfig?.logoFileId)
      .filter(Boolean);
    const logoUrlMap = new Map();
    if (logoFileIds.length > 0) {
      const logoAssets = await prisma.fileAsset.findMany({
        where: { id: { in: logoFileIds } },
        select: { id: true, bucket: true, objectKey: true },
      });
      const byBucket = new Map();
      for (const asset of logoAssets) {
        if (!byBucket.has(asset.bucket)) byBucket.set(asset.bucket, []);
        byBucket.get(asset.bucket).push(asset);
      }
      await Promise.all(
        [...byBucket.entries()].map(async ([bucket, assets]) => {
          const paths = assets.map((a) => a.objectKey);
          const signedByPath = await getCachedSignedUrls(supabaseAdmin, bucket, paths, 3600);
          for (const asset of assets) {
            logoUrlMap.set(asset.id, signedByPath.get(asset.objectKey) ?? null);
          }
        }),
      );
    }

    const deletionRows = memberships.length
      ? await prisma.$queryRaw`SELECT company_id::text AS "companyId", state, purge_after AS "purgeAfter" FROM runly_lifecycle.company_deletion
          WHERE company_id = ANY(${memberships.map((m) => m.companyId)}::uuid[]) AND state IN ('PENDING','PURGING','FAILED')`
      : [];
    const deletionByCompany = new Map(deletionRows.map((r) => [r.companyId, r]));
    const data = memberships.filter((m) => !m.role?.companyId || m.role.companyId === m.companyId).map((m) => {
      const logoFileId = m.company?.brandingConfig?.logoFileId;
      return {
        ...m,
        role: m.role ? { ...m.role, permissions: undefined } : null,
        authorizationRevision: membershipAuthorizationRevision(m, grants),
        company: m.company
          ? {
              id: m.company.id,
              name: m.company.name,
              slug: m.company.slug,
              logoUrl: logoFileId ? (logoUrlMap.get(logoFileId) ?? null) : null,
              primaryColor: m.company.brandingConfig?.primaryColor ?? null,
              deletion: deletionByCompany.get(m.companyId) ?? null,
            }
          : null,
      };
    });

    const [scope] = await prisma.$queryRaw`SELECT revision::text FROM realtime_authorization_revision WHERE id`;
    return c.json({ data, authorizationRevision: scope.revision });
  } catch (e) {
    console.error("[GET /memberships/me]", e);
    return c.json({ error: "Internal server error" }, 500);
  }
});

app.get(
  "/instance/config",
  authMiddleware,
  // Instance name / timezone / currency are needed by the app shell for every
  // authenticated user (tab title, date + money formatting) and expose nothing
  // sensitive. Only the PUT below is gated behind core.instance.update.
  requirePermission("profile.self.read"),
  async (c) => {
    try {
      const records = await prisma.instanceConfig.findMany({
        where: {
          key: {
            in: [
              "initialized",
              "company_id",
              "completed_at",
              "instance_name",
              "instance_time_zone",
              "instance_currency",
              "instance_description",
            ],
          },
        },
      });
      const values = Object.fromEntries(records.map((r) => [r.key, r.value]));
      return c.json({
        data: {
          initialized: values.initialized === "true",
          companyId: values.company_id ?? null,
          completedAt: values.completed_at ?? null,
          instanceName: values.instance_name ?? "Runly ERP",
          timeZone: values.instance_time_zone ?? "America/Mexico_City",
          currency: values.instance_currency ?? "MXN",
          description: values.instance_description ?? "",
        },
      });
    } catch {
      return c.json({ error: "No se pudo cargar la configuracion." }, 500);
    }
  },
);

app.route("/", createAiAdminRouter({ prisma, authMiddleware, requirePermission, requireInstanceAdmin: createRequireInstanceAdmin({ prisma }), runtime: aiRuntime }));
app.route("/", createAiCompanyRouter({ prisma, authMiddleware, requirePermission, runtime: aiRuntime }));

app.put(
  "/instance/config",
  authMiddleware,
  requirePermission("core.instance.update"),
  createRequireInstanceAdmin({ prisma }),
  async (c) => {
    try {
      const body = await c.req.json();
      const instanceName = String(body.instanceName ?? "").trim();
      const timeZone = String(body.timeZone ?? "").trim();
      const currency = String(body.currency ?? "")
        .trim()
        .toUpperCase();
      const description = String(body.description ?? "").trim();
      if (!instanceName || !timeZone || !currency) {
        return c.json(
          { error: "instanceName, timeZone y currency son obligatorios." },
          400,
        );
      }
      if (description.length > 500) {
        return c.json(
          { error: "La descripcion no puede exceder 500 caracteres." },
          400,
        );
      }
      const pairs = [
        ["instance_name", instanceName],
        ["instance_time_zone", timeZone],
        ["instance_currency", currency],
        ["instance_description", description],
      ];
      await prisma.$transaction(
        pairs.map(([key, value]) =>
          prisma.instanceConfig.upsert({
            where: { key },
            update: { value },
            create: { key, value },
          }),
        ),
      );
      return c.json({
        data: { instanceName, timeZone, currency, description },
      });
    } catch {
      return c.json({ error: "No se pudo guardar la configuracion." }, 500);
    }
  },
);

// Office access is decided per file (office/access.js): runly.files permissions
// for files, LMS permissions for course submissions and certificate templates.
app.route("/", createOfficeRouter({ officeService, authMiddleware, requirePermission, requireOfficeAccess: requireAnyPermission(["files.assets.read", "lms.access", "lms.grade", "lms.course.manage", "inventory.template.manage", "documents.templates.update"]) }));
app.route("/", createFilesRouter({ prisma, supabaseAdmin, filesService, authMiddleware, requirePermission, broadcaster }));
app.route('/', createContentIntelligenceRouter({ prisma, filesService, supabaseAdmin, authMiddleware, requirePermission }));
app.route("/", createIdentitySessionsRouter({ prisma, supabaseAdmin, authMiddleware, requirePermission }));


const realtimeAccess = createRealtimeAccessService({ prisma, broadcaster });
app.get('/realtime/revision', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ revision: await realtimeAccess.revision(), identityProtocol: 1 });
});
app.post('/realtime/broadcast', authMiddleware, async (c) => {
  const context = await getOrLoadUserContext(c);
  if (!context?.profile?.enabled) return c.json({ error: 'Recurso no disponible.' }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'Cuerpo inválido.' }, 400);
  const ok = await realtimeAccess.relay({ topic: body.topic, event: body.event, payload: body.payload, actorId: context.profile.id });
  return c.json({ ok }, ok ? 200 : 404);
});
app.post('/realtime/presence', authMiddleware, async (c) => {
  const context = await getOrLoadUserContext(c);
  if (!context?.profile?.enabled) return c.json({ error: 'Recurso no disponible.' }, 404);
  const body = await c.req.json().catch(() => null);
  if (!body) return c.json({ error: 'Cuerpo inválido.' }, 400);
  const result = await realtimeAccess.presence({ topic: body.topic, actorId: context.profile.id, leave: body.leave === true, withRevision: body.revision === true });
  if (!result) return c.json({ error: 'Recurso no disponible.' }, 404);
  c.header('Cache-Control', 'no-store');
  return c.json(result.revision ? { data: result.data, revision: result.revision, identityProtocol: 1 } : { data: result.data });
});

const collaborationInvitations = createCollaborationInvitationsService({ prisma });
app.get('/collaboration/invitations', authMiddleware, requirePermission('profile.self.read'), async (c) => {
  try {
    return c.json({ data: await collaborationInvitations.list({ resourceType: c.req.query('resourceType'), resourceId: c.req.query('resourceId'), companyId: c.get('companyId'), actorId: c.get('userId') }) });
  } catch (err) { return c.json({ error: 'Recurso no encontrado o no disponible.' }, err.status ?? 400); }
});
app.post('/collaboration/invitations', authMiddleware, requirePermission('profile.self.read'), async (c) => {
  try {
    const body = await c.req.json();
    return c.json({ data: await collaborationInvitations.create({ resourceType: body.resourceType, resourceId: body.resourceId, permission: body.permission, email: body.email, roleId: body.roleId, companyId: c.get('companyId'), actorId: c.get('userId') }) }, 201);
  } catch (err) { return c.json({ error: 'Recurso no encontrado o no disponible.' }, err.status ?? 400); }
});
app.post('/collaboration/invitations/accept', authMiddleware, async (c) => {
  try {
    const context = await getOrLoadUserContext(c);
    if (!context?.profile?.enabled) return c.json({ error: 'Recurso no encontrado o no disponible.' }, 404);
    const body = await c.req.json();
    return c.json({ data: await collaborationInvitations.accept({ token: body.token, actorId: context.profile.id }) });
  } catch (err) { return c.json({ error: 'Recurso no encontrado o no disponible.' }, err.status ?? 400); }
});
app.delete('/collaboration/invitations/:id', authMiddleware, requirePermission('profile.self.read'), async (c) => {
  try {
    return c.json(await collaborationInvitations.revoke({ invitationId: c.req.param('id'), actorId: c.get('userId'), companyId: c.get('companyId') }));
  } catch (err) { return c.json({ error: 'Recurso no encontrado o no disponible.' }, err.status ?? 400); }
});


app.get("/runtime/modules", authMiddleware, async (c) => {
  const context = await getOrLoadUserContext(c);
  if (!context?.profile) {
    return c.json(
      { error: "No autorizado. Perfil de usuario no encontrado." },
      401,
    );
  }
  const resolved = await resolveTenantContext(c, context, { strict: false });
  if (!resolved.ok) return resolved.response;
  const { tenant } = resolved;

  // Cache raw DB data — the per-user access filter is applied below on each request.
  // Invalidated by module lifecycle events (same points as blueprints:raw).
  let modulesRaw = cacheGet("runtime:modules:raw");
  if (!modulesRaw) {
    modulesRaw = await prisma.runlyModule.findMany({
      orderBy: [{ core: "desc" }, { name: "asc" }],
      include: {
        dependencies: {
          include: {
            dependency: {
              select: {
                id: true,
                key: true,
                name: true,
                status: true,
                enabled: true,
                version: true,
              },
            },
          },
        },
      },
    });
    cacheSet("runtime:modules:raw", modulesRaw, TTL.BLUEPRINTS);
  }

  let visibleModules = modulesRaw;
  if (tenant.companyId) {
    const disabledIds = await companyModuleService.listDisabledModuleIds(tenant.companyId);
    visibleModules = modulesRaw.filter((m) => m.core || !disabledIds.has(m.id));
    const purchasesWorkflow = await prisma.purchaseWorkflow.findFirst({
      where: { companyId: tenant.companyId, enabled: true, isDefault: true },
      select: { capabilities: true },
    }).catch(() => null);
    if (purchasesWorkflow?.capabilities) {
      const capabilities = purchasesWorkflow.capabilities;
      // Sections whose capability is off stay listed while they hold documents (read-only history).
      const history = await purchaseHistoryFlags(prisma, tenant.companyId);
      visibleModules = visibleModules.map((moduleRow) => {
        if (moduleRow.key !== "runly.purchases") return moduleRow;
        const navigation = (moduleRow.manifest?.navigation ?? []).filter((item) =>
          isPurchasesNavVisible(item.path, capabilities, history),
        );
        return { ...moduleRow, manifest: { ...moduleRow.manifest, navigation } };
      });
    }
  }

  const serialized = serializeModulesForResponse(visibleModules, tenant, {
    filterByPermission: true,
    filterNavigation: true,
  });
  return c.json({ data: isSlimRuntimeQuery(c.req.query()) ? slimRuntimeModules(serialized) : serialized });
});

app.get("/blueprints", authMiddleware, async (c) => {
  const context = await getOrLoadUserContext(c);
  if (!context?.profile) {
    return c.json(
      { error: "No autorizado. Perfil de usuario no encontrado." },
      401,
    );
  }
  const resolved = await resolveTenantContext(c, context, { strict: false });
  if (!resolved.ok) return resolved.response;
  const { tenant } = resolved;

  // Cache raw DB data — the per-user access filter is applied below on each request.
  // Invalidated by module lifecycle events (install/enable/disable/uninstall/sync/reset).
  let blueprintRaw = cacheGet("blueprints:raw");
  if (!blueprintRaw) {
    const [blueprints, installedModuleRows] = await Promise.all([
      prisma.blueprint.findMany({
        where: { enabled: true },
        include: { module: true },
      }),
      prisma.runlyModule.findMany({
        where: { status: "INSTALLED", enabled: true },
        select: {
          id: true,
          key: true,
          name: true,
          status: true,
          enabled: true,
          version: true,
          manifest: true,
          hasBundle: true,
          bundleHash: true,
          core: true,
        },
      }),
    ]);
    const runlyViews = await prisma.runlyView.findMany({
      where: {
        enabled: true,
        moduleKey: { in: installedModuleRows.map((row) => row.key) },
      },
    });
    blueprintRaw = { blueprints, installedModuleRows, runlyViews };
    cacheSet("blueprints:raw", blueprintRaw, TTL.BLUEPRINTS);
  }

  const { blueprints, installedModuleRows, runlyViews } = blueprintRaw;
  const moduleRowsByKey = new Map(
    installedModuleRows.map((row) => [row.key, row]),
  );
  const disabledModuleIds = tenant.companyId
    ? await companyModuleService.listDisabledModuleIds(tenant.companyId)
    : new Set();
  const mergedByKey = new Map();

  for (const blueprint of blueprints) {
    if (!userCanAccessModule(tenant, blueprint.module)) continue;
    if (blueprint.module && !blueprint.module.core && disabledModuleIds.has(blueprint.module.id)) continue;
    mergedByKey.set(blueprint.key, {
      ...blueprint,
      source: "blueprint",
      module: blueprint.module
        ? {
            ...blueprint.module,
            has_bundle: blueprint.module.hasBundle ?? false,
          }
        : blueprint.module,
    });
  }

  for (const view of runlyViews) {
    const moduleRow = moduleRowsByKey.get(view.moduleKey);
    if (!moduleRow) continue;
    if (!userCanAccessModule(tenant, moduleRow)) continue;
    if (!moduleRow.core && disabledModuleIds.has(moduleRow.id)) continue;

    mergedByKey.set(view.key, {
      id: view.id,
      key: view.key,
      moduleKey: view.moduleKey,
      kind: view.type,
      version: moduleRow.version ?? "0.1.0",
      schema: view.schema,
      enabled: view.enabled,
      source: "runly-view",
      module: {
        key: moduleRow.key,
        name: moduleRow.name,
        status: moduleRow.status,
        enabled: moduleRow.enabled,
        has_bundle: moduleRow.hasBundle ?? false,
        bundle_hash: moduleRow.bundleHash ?? null,
        version: moduleRow.version ?? null,
      },
    });
  }

  // Short-lived per-module answer: the trust check stats the module directory.
  const flagged = await flagQuarantinedModules([...mergedByKey.values()], async (key) => {
    const hit = cacheGet(`quarantined:${key}`);
    if (hit !== undefined) return hit;
    const value = await isQuarantinedCustomModule(key);
    cacheSet(`quarantined:${key}`, value, 5);
    return value;
  });
  return c.json({ data: applyBlueprintQuery(flagged, c.req.query()) });
});

app.get(
  "/companies/:companyId/modules",
  authMiddleware,
  requireAnyPermission(["core.modules.read"]),
  async (c) => {
    const tenant = c.get("tenantContext");
    const companyId = c.req.param("companyId");
    if (!tenant.isSystemAdmin && companyId !== tenant.companyId) {
      return c.json({ error: "No autorizado." }, 403);
    }
    const [modules, companyModules] = await Promise.all([
      prisma.runlyModule.findMany({
        where: { status: "INSTALLED" },
        select: { id: true, key: true, name: true, core: true },
      }),
      companyModuleService.listDisabledModuleIds(companyId),
    ]);
    return c.json({
      data: modules.map((m) => ({
        moduleId: m.id,
        key: m.key,
        name: m.name,
        core: m.core,
        enabled: m.core ? true : !companyModules.has(m.id),
      })),
    });
  },
);

app.patch(
  "/companies/:companyId/modules/:moduleId",
  authMiddleware,
  requirePermission("core.modules.update"),
  async (c) => {
    const tenant = c.get("tenantContext");
    if (!tenant.isSystemAdmin) {
      return c.json(
        { error: "Solo un administrador de plataforma puede cambiar los modulos de una empresa." },
        403,
      );
    }
    const companyId = c.req.param("companyId");
    const moduleId = c.req.param("moduleId");
    const body = await c.req.json().catch(() => ({}));
    if (typeof body.enabled !== "boolean") {
      return c.json({ error: "El campo enabled es obligatorio." }, 422);
    }
    const moduleRow = await prisma.runlyModule.findUnique({
      where: { id: moduleId },
      select: { core: true },
    });
    if (!moduleRow) return c.json({ error: "Modulo no encontrado." }, 404);
    if (moduleRow.core && !body.enabled) {
      return c.json({ error: "Los modulos core no se pueden deshabilitar por empresa." }, 400);
    }
    // No cache to bust here: runtime:modules:raw / blueprints:raw cache the
    // instance-wide RunlyModule/Blueprint rows, which this toggle never
    // changes — per-company enablement is read fresh from CompanyModule on
    // every request (see companyModuleService.listDisabledModuleIds above).
    const result = await companyModuleService.setEnabled({
      companyId,
      moduleId,
      enabled: body.enabled,
    });
    return c.json({ data: result });
  },
);

const publicWebsiteRouter = createPublicWebsiteRouter({
  prisma,
  supabaseAdmin,
});
app.route("/public/website", publicWebsiteRouter);

const publicCatalogRouter = createPublicCatalogRouter({ prisma, supabaseAdmin });
app.route("/public/catalog", publicCatalogRouter);
app.route("/public/hooks", createAutomationWebhookPublicRouter({ prisma }));
app.route("/public/inventory/custody", createInventoryCustodyPublicRouter({ prisma, supabaseAdmin, documentsHub }));
app.route("/public/inventory/items", createInventoryItemPublicRouter({ prisma, supabaseAdmin }));
// Supplier portal (inventory guests): own `Authorization: Guest` auth, mounted before every mountWithAuth()
// so no user-auth middleware ever sees these paths, and user tokens are rejected by the guest router.
const inventoryGuestSigner = createCachedFileSigner({ prisma, supabaseAdmin });
const inventoryGuestService = createInventoryGuestService({
  prisma,
  signFile: inventoryGuestSigner,
  sendMail: (mail) => createCompanyMailer({ prisma }).sendEmail(mail),
  isMailConfigured: (companyId) => createCompanyMailer({ prisma }).isConfigured(companyId),
  buildMail: buildInventoryGuestInviteEmail,
  getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId),
  appBaseUrl: () => resolveAppBaseUrl(process.env),
});
app.route("/public/inventory/guest", createInventoryGuestPublicRouter({ guestService: inventoryGuestService }));
const inventoryGuestItems = createInventoryGuestItems({ prisma, inventoryScope: createInventoryScope({ prisma }), supabaseAdmin, signFile: inventoryGuestSigner, notifier: inventoryNotifSvc });
app.route("/inventory/guest", createInventoryGuestRouter({
  guestService: inventoryGuestService,
  items: inventoryGuestItems,
  imports: createInventoryGuestImport({ prisma, items: inventoryGuestItems }),
  proposals: createInventoryProposalService({ prisma }),
}));

const publicFormsRouter = createPublicFormsRouter({ prisma });
app.route("/public/website", publicFormsRouter);

const publicBookingsRouter = createPublicBookingsRouter({ prisma });
app.route("/public/website", publicBookingsRouter);

const websiteOrders = createWebsiteOrdersService({ prisma });
const websiteOrdersIdentity = createWebsiteIdentity({ prisma, supabaseAdmin });
const publicCheckoutRouter = createPublicCheckoutRouter({ prisma, checkout: websiteOrders.checkout, identity: websiteOrdersIdentity });
app.route("/public/website", publicCheckoutRouter);
app.route("/public/website", createPublicOrdersRouter({ orders: websiteOrders, identity: websiteOrdersIdentity }));
app.route("/public/website/customer", createPublicCustomerRouter({ prisma, identity: websiteOrdersIdentity, bookings: createWebsiteCustomerBookings({ prisma }) }));

// Customer accounts of published sites (External Identity realm per site); never Runly users.
app.route("/public/website/account", createWebsiteAccountsPublicRouter({ prisma, gateway: websitePublication.gateway, identity: createWebsiteIdentity({ prisma, supabaseAdmin }), files: supabaseAdmin ? createExternalFiles({ prisma, storage: supabaseExternalStorage(supabaseAdmin) }) : null }));

const storefrontRouter = createStorefrontRouter({ prisma, supabaseAdmin, supabaseAnon });
app.route("/public/storefront", storefrontRouter);

// Module public links (spec 2026-09-28-module-public-links-design.md): path-scoped
// gateway to each module's api/public.js; admin endpoints live under /modules.
const modulePublicLinksService = createModulePublicLinksService({ prisma });
app.route("/", createModulePublicGateway({
  linksService: modulePublicLinksService,
  getPublicRouter: (moduleKey) => routeLoader.getPublicRouter(moduleKey),
  resolveLogoUrl: (fileId) => getSignedUrlByFileId(fileId, "card", { prisma, supabaseAdmin }).catch(() => null),
}));

// Canvas read-only public links: /public/canvas/:token/* (path-scoped, no auth).
app.route("/", createCanvasPublicRouter({
  prisma,
  signFile: (fileId) => getSignedUrlByFileId(fileId, "full", { prisma, supabaseAdmin }),
  resolveLogoUrl: (fileId) => getSignedUrlByFileId(fileId, "card", { prisma, supabaseAdmin }),
}));

// Attendance kiosks: /public/attendance/* (device-token gated, no user auth).
const attendanceEvents = createAttendanceEvents({ prisma, broadcaster, notificationService });
app.route("/", createAttendancePublicRouter({ prisma, supabaseAdmin, bucket: STORAGE_BUCKET_NAME, events: attendanceEvents }));

// POS registers opened from a link: /public/pos/devices/* (link + device token, no user auth).
app.route("/", createPosDevicePublicRouter({ deviceService: posDeviceService }));
app.route("/", createPosHostPublicRoutes({ prisma }));

// Reservaciones: public Booking Portal, /public/bookings/* (no user auth; rate limited, own origins only).
// Reservaciones mirror onto Calendario after each committed change (the worker re-projects what this misses).
const bookingsCalendar = createBookingsCalendarProjection({ prisma });
// Online appointments (v1.2 R2): each confirmed booking of a Runly Chat service gets its meeting room and guest link.
const bookingsMeetings = createBookingsMeetings({ prisma });
const bookingsProjections = (id) => Promise.all([bookingsCalendar.projectQuietly(id), bookingsMeetings.projectQuietly(id)]);
app.route("/", createBookingsPortalRouter({ prisma, getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId), onChanged: bookingsProjections, meetings: bookingsMeetings }));
// Website W6: a published site shows the booking pages it lists, through the same portal service (no booking logic of its own).
app.route("/public/website", createPublicWebsiteServicesRouter({ prisma, portal: createBookingsPortalService({ prisma, commands: createBookingsCommandService({ prisma, onChanged: bookingsProjections }), getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId), meetings: bookingsMeetings }) }));
// Boletos (F6E): public event portal, free tickets without an account, the buyer's link and resend, /public/ticketing/*.
// Functions mirror onto Calendario after each change (the worker re-projects what this misses).
const ticketingCalendar = createTicketingCalendarProjection({ prisma });
app.route("/", createTicketingPublicRouter({ prisma, signFile: createCachedFileSigner({ prisma, supabaseAdmin }), getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId) }));

// Learning: certificate verification and course share links for guests, /public/lms/* (token in the path, no user auth).
app.route("/", createLmsPublicRouter({ prisma, documentsHub, signFile: createCachedFileSigner({ prisma, supabaseAdmin }), supabaseAdmin, bucket: STORAGE_BUCKET_NAME, notificationService, sendMail: (mail) => createCompanyMailer({ prisma }).sendEmail(mail), isMailConfigured: (companyId) => createCompanyMailer({ prisma }).isConfigured(companyId), buildMail: buildLmsCourseInviteEmail, getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId), appBaseUrl: () => resolveAppBaseUrl(process.env) }));

// File view/download public links: /public/files/:token (path-scoped, no auth).
app.route("/", createFilesPublicRouter({
  prisma,
  supabaseAdmin,
  filesService,
  resolveLogoUrl: (fileId) => getSignedUrlByFileId(fileId, "card", { prisma, supabaseAdmin }),
}));

const pwaRouter = createPwaRouter({ prisma });
app.route("/pwa", pwaRouter);

// Chat and notes routers manage their own auth internally (internal.use("*", authMiddleware)).
// They MUST be registered before mountWithAuth() calls — the secured sub-apps created by
// mountWithAuth intercept every request via secured.use("*", authMiddleware), which returns
// 401 before the chat/notes public routes (e.g. POST /public/chat/session) can be reached.
//
// ⚠️ LOAD-BEARING — DO NOT CHANGE THIS ORDERING OR THE AUTH SCOPING BELOW WITHOUT
//    ASKING THE REPO OWNER (Raul) DIRECTLY FIRST.
//    These routers are mounted at "/" and are registered BEFORE the public website
//    handlers (`/public/site/*`, `/public/blueprints`, `/public/modules`, the
//    runly-sdk, the ERP badge) and BEFORE the dist-serve SPA-fallback middleware.
//    Any `use("*", authMiddleware)` installed at the ROOT of one of these sub-apps
//    (i.e. `sub.use("*", authMiddleware)` + `app.route("", sub)`) will therefore
//    swallow EVERY unmatched anonymous request with a 401 and take down the public
//    marketing website (nginx proxies `/` -> `/public/site/` and needs a 404 to
//    fall back to the SPA). Every auth guard in these routers MUST be scoped to a
//    concrete path prefix — `internal.use("*", ...)` + `app.route("/chat", internal)`,
//    `mirai.use("/chat/mirai/*", ...)`, etc. Regression on 2026-09-08 (MirAI
//    guard mounted at root, commit 59a439a6); see mirai-mount-scope.test.js.
const homeQueryScope = createScopedErpContextResolver({ prisma, resolveUserContext: getUserContextByAuthId });
const homeQueryCatalog = createHomeQueryCatalog({
  prisma,
  base: createHomeSources({ prisma }),
  build: (sources) => createHomeQueryService({
    prisma, sources,
    registry: createMiraiCapabilityRegistry({ prisma, resolveScopedErpContext: homeQueryScope, capabilities: sourceCapabilities(sources) }),
  }),
});
// Home 3 Block C: the MirAI service built by the chat router also answers explicit MirAI turns of Home conversations.
const miraiHolder = { service: null };
app.route("/", createChatRouter({ prisma, supabaseAdmin, authMiddleware, requirePermission, notificationService, broadcaster, resolveUserContext: getUserContextByAuthId, officeService, homeQuery: homeQueryCatalog, onMirai: (service) => { miraiHolder.service = service; } }));
const callsSmtpService = createSmtpService({ prisma });
app.route("/", createCallsRouter({ prisma, supabaseAdmin, authMiddleware, requirePermission, notificationService, broadcaster, deliveryWorker: notificationDeliveryWorker, smtpService: callsSmtpService }));
app.route("/", createNotesRouter({ prisma, supabaseAdmin, authMiddleware, requirePermission, broadcaster, notificationService }));
app.route("/", createSupportRouter({ prisma, authMiddleware }));

app.get("/public", (c) => {
  return c.json({
    api: "Runly ERP Public API",
    version: "1.0",
    docs: "https://github.com/Runly-MX/runly-erp",
    endpoints: [
      // Discovery
      { method: "GET",  path: "/public",                                auth: "none",       description: "This index — lists all public endpoints" },
      { method: "GET",  path: "/public/modules",                        auth: "none",       description: "Installed and enabled modules (key, name, version, navigation)" },
      { method: "GET",  path: "/public/blueprints",                     auth: "none",       description: "Public custom views declared by modules (schema, component path)" },
      { method: "ALL",  path: "/public/m/:moduleKey/:token/*",          auth: "link token", description: "Module public links: _context plus the module api/public.js routes" },
      { method: "GET",  path: "/public/bookings/pages/:slug",            auth: "none",       description: "Published booking page: services and policies" },
      { method: "GET",  path: "/public/bookings/pages/:slug/availability", auth: "none",     description: "Free times or session seats of a published service" },
      { method: "POST", path: "/public/bookings/pages/:slug/reservations", auth: "none + Idempotency-Key", description: "Self-scheduled booking (rate limited)" },
      { method: "GET",  path: "/public/bookings/manage",                 auth: "X-Booking-Token", description: "Customer view of one booking (also /availability, POST /cancel, /reschedule)" },
      { method: "GET",  path: "/public/bookings/frame-policy",           auth: "none (nginx gate)", description: "CSP frame-ancestors for a portal URL; 403 on non-ERP hosts" },
      { method: "GET",  path: "/bookings/pages/published",              auth: "website.pages.update or bookings.access", description: "Live booking pages for the Website Reservaciones block" },
      { method: "GET",  path: "/public/ticketing/events/:slug",          auth: "none",       description: "Published event: functions, ticket types, availability, policies" },
      { method: "POST", path: "/public/ticketing/events/:slug/orders",   auth: "none + Idempotency-Key", description: "Free tickets of a published event (rate limited); QR texts returned once" },
      { method: "GET",  path: "/public/ticketing/orders",                auth: "X-Ticket-Token", description: "Buyer view of one order (no codes or QR); POST /resend sends the same QR again" },
      { method: "GET",  path: "/public/ticketing/frame-policy",          auth: "none (nginx gate)", description: "CSP frame-ancestors for an event portal URL; 403 on non-ERP hosts" },
      { method: "GET",  path: "/ticketing/events-published",            auth: "signed in", description: "Published events of the company for the Website block" },
      { method: "GET",  path: "/public/lms/certificates/:token",        auth: "link token", description: "Learning certificate verification (valid or revoked)" },
      { method: "GET",  path: "/public/lms/certificates/:token/pdf",    auth: "link token", description: "Learning certificate PDF (revoked ones are stamped)" },
      { method: "GET",  path: "/public/lms/share/:token",               auth: "link token", description: "Shared course summary and outline for external guests" },
      { method: "POST", path: "/public/lms/share/:token/join",          auth: "link token", description: "Guest joins a shared course (returns the guest token once)" },
      { method: "POST", path: "/public/lms/share/:token/access",        auth: "link token + access code", description: "Invited guest enters with the emailed access code (invite-only courses)" },
      { method: "GET",  path: "/public/lms/share/:token/me",            auth: "Guest token", description: "Guest player: enrollment and progress outline (also lessons/:id, progress, quiz attempts, assignment submissions and uploads)" },
      { method: "POST", path: "/public/inventory/guest/session",       auth: "link token (+ code)", description: "Inventory supplier portal: trades the emailed link for a guest session token" },
      { method: "GET",  path: "/inventory/guest/*",                    auth: "Guest token", description: "Inventory supplier portal API (me, items, files, history, catalogs), scoped to the guest areas" },
      // Storefront auth
      { method: "POST", path: "/public/storefront/auth/register",       auth: "none",       description: "Register a storefront user account" },
      { method: "POST", path: "/public/storefront/auth/login",          auth: "none",       description: "Login and obtain access + refresh tokens" },
      { method: "POST", path: "/public/storefront/auth/refresh",        auth: "none",       description: "Refresh an expired access token" },
      { method: "GET",  path: "/public/storefront/auth/me",             auth: "storefront", description: "Get the authenticated storefront user profile" },
      { method: "POST", path: "/public/storefront/auth/logout",         auth: "storefront", description: "Invalidate the current session" },
      // Storefront config & realtime
      { method: "GET",  path: "/public/storefront/config",              auth: "none",       description: "Public instance configuration (company name, branding, features)" },
      { method: "GET",  path: "/public/storefront/realtime-config",     auth: "none",       description: "Supabase realtime connection credentials for live updates" },
      { method: "GET",  path: "/public/storefront/v1/config",           auth: "none",       description: "Storefront capture policy and capabilities" },
      { method: "POST", path: "/public/storefront/v1/events/batch",     auth: "optional",   description: "Submit a bounded analytics event batch" },
      { method: "GET",  path: "/public/storefront/v1/forms/:formId",    auth: "none",       description: "Get an enabled public form definition" },
      { method: "POST", path: "/public/storefront/v1/forms/:formId/submissions", auth: "optional", description: "Submit a public form with idempotency" },
      // Storefront files
      { method: "POST", path: "/public/storefront/files/upload",        auth: "storefront", description: "Upload a file as an authenticated storefront user" },
      { method: "GET",  path: "/public/storefront/files/:id/url",       auth: "none",       description: "Get a signed download URL for a public file" },
      { method: "DELETE", path: "/public/storefront/files/:id",         auth: "storefront", description: "Delete an owned file" },
      // Catalog
      { method: "GET",  path: "/public/catalog/categories",             auth: "none",       description: "Published product categories" },
      { method: "GET",  path: "/public/catalog/products",               auth: "none",       description: "Published products list (?search, ?categorySlug, ?brand, ?inStock=true, ?sort=newest|price-asc|price-desc|name, ?limit, ?offset)" },
      { method: "GET",  path: "/public/catalog/brands",                 auth: "none",       description: "Brands of the published products with counts" },
      { method: "GET",  path: "/public/catalog/products/:slug/related", auth: "none",       description: "Products of the same category (?limit, max 12)" },
      { method: "GET",  path: "/public/catalog/products/:slug",         auth: "none",       description: "Single product detail, by slug or by id" },
      // Website / CMS
      { method: "GET",  path: "/public/website/resolve",                auth: "none",       description: "Resolve a website by domain or slug" },
      { method: "GET",  path: "/public/website/blog",                   auth: "none",       description: "Published blog posts of the active release (?category, ?limit, ?offset; card data and categories)" },
      { method: "GET",  path: "/public/website/blog/:slug",             auth: "none",       description: "One published article: card data and its sealed document" },
      { method: "POST", path: "/public/website/forms/:formId/submit",   auth: "none",       description: "Submit a website form" },
      { method: "POST", path: "/public/website/bookings",               auth: "none",       description: "Create a booking" },
      { method: "POST", path: "/public/website/cart/quote", auth: "none", description: "Server quote of a cart: prices, rules, coupon, shipping, stock issues (W6)" },
      { method: "POST", path: "/public/website/checkout", auth: "none", description: "Idempotent checkout (Idempotency-Key): revalidates, reserves Catalog stock, opens a Stripe session" },
      { method: "POST", path: "/public/website/payments/stripe/:siteId", auth: "stripe-signature", description: "Signed Stripe webhook of a site; replays and out-of-order events converge" },
      { method: "GET", path: "/public/website/checkout/confirm", auth: "none", description: "Return page check of a Stripe session (the webhook remains the authority)" },
      { method: "GET", path: "/public/website/orders/receipt", auth: "order token", description: "Receipt of one order by number and access token" },
      { method: "GET", path: "/public/website/orders/mine", auth: "site account", description: "Orders of the signed-in customer" },
      { method: "GET", path: "/public/website/customer/*", auth: "site account", description: "Saved cart, addresses, favorites, requests, bookings of the signed-in customer" },
      { method: "GET", path: "/public/website/services", auth: "none", description: "Booking pages the site lists; availability, reservations and manage-token actions under /services/*" },
      { method: "GET", path: "/website/sites/:siteId/commerce/*", auth: "website.orders.read", description: "Store settings, coupons, shipping methods (writes need website.commerce.manage)" },
      { method: "GET", path: "/website/sites/:siteId/requests", auth: "website.orders.read", description: "Customer requests inbox (returns, cancellations, support)" },
      { method: "POST", path: "/public/website/account/*",              auth: "site cookie", description: "Site customer accounts (External Identity)" },
      // Static site
      { method: "GET",  path: "/public/site/erp-badge-check",           auth: "optional",   description: "Check if the current session has ERP access (used by the injected beacon)" },
      { method: "GET",  path: "/public/site/*",                         auth: "none",       description: "Serve the compiled static website" },
    ],
    auth: {
      storefront: "Bearer <token> obtained from /public/storefront/auth/login, plus header X-Runly-Company: <company-slug>",
    },
  });
});

// Runly client SDK — served at /runly-sdk.js via nginx rewrite (/ → /public/site$uri).
// /public/site/atlas-sdk.js is kept serving the same file so pages generated
// before this rename (their static HTML hardcodes that script src) keep working.
// Concatenated from three source files — runly-sdk.js (auth/login +
// analytics/forms), runly-sdk-chat.js (guest-chat session/REST/realtime) and
// runly-sdk-chat-widget.js (the chat DOM widget, which reads the previous
// file's private window.__runlyChatApi bridge) — kept as separate files on
// disk so each stays under the project's file-size limit (CLAUDE.md "Atomic
// file size limit"), but served as the single script the README's embed
// snippet expects. Order matters: runly-sdk-chat.js must run before
// runly-sdk-chat-widget.js.
const RUNLY_SDK_PARTS = ['runly-sdk.js', 'runly-sdk-chat.js', 'runly-sdk-chat-widget.js']
async function serveRunlySdk(c) {
  const { readFile } = await import('node:fs/promises')
  const { fileURLToPath } = await import('node:url')
  const { dirname, join } = await import('node:path')
  const __dir = dirname(fileURLToPath(import.meta.url))
  try {
    const parts = await Promise.all(
      RUNLY_SDK_PARTS.map((name) => readFile(join(__dir, 'public', name), 'utf8')),
    )
    c.header('Content-Type', 'application/javascript; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.text(parts.join('\n'))
  } catch {
    return c.text('/* runly-sdk not found */', 404)
  }
}
app.get("/public/site/runly-sdk.js", serveRunlySdk)
app.get("/public/site/atlas-sdk.js", serveRunlySdk)

// ERP beacon check — called client-side by the injected badge script.
// Returns { show: true } only when the request carries a valid Atlas session
// with platform.erp.access. No auth middleware: missing/invalid tokens return false.
app.get("/public/site/erp-badge-check", async (c) => {
  c.header("Cache-Control", "no-store")
  const authHeader = c.req.header("Authorization")
  const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null
  if (!token) return c.json({ show: false })
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data.user) return c.json({ show: false })
  try {
    const context = await getUserContextByAuthId(data.user.id)
    return c.json({ show: Boolean(context?.permissionSet.has("platform.erp.access")) })
  } catch {
    return c.json({ show: false })
  }
})

// Public site catch-all — must be registered last among public routes
app.get("/public/site/*", async (c) => {
  const fullPath = c.req.path.replace(/^\/public\/site/, '') || '/'
  const result = await distServeService.serve(c, fullPath)
  if (result === null) {
    // Builder mode: return 404 so nginx falls back to the React SPA,
    // which loads PublicWebsiteEntry and renders the builder client-side.
    return c.notFound()
  }
  return result
})

app.get("/public/blueprints", async (c) => {
  try {
    const cacheKey = "public:blueprints:raw";
    let publicViews = cacheGet(cacheKey);
    if (!publicViews) {
      publicViews = await prisma.runlyView.findMany({
        where: {
          type: "CUSTOM",
          enabled: true,
          schema: { path: ["public"], equals: true },
        },
      });
      cacheSet(cacheKey, publicViews, TTL.BLUEPRINTS);
    }
    return c.json({
      data: publicViews.map((v) => ({
        key: v.key,
        kind: v.type,
        moduleKey: v.moduleKey,
        schema: {
          component: v.schema?.component,
          path: v.schema?.path,
          title: v.schema?.title,
          public: v.schema?.public,
          // Builder public-link page config (allowlisted field metadata only).
          ...(v.schema?.publicPage ? { publicPage: v.schema.publicPage } : {}),
        },
        source: "runly-view",
      })),
    });
  } catch (err) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[public/blueprints]", err?.message);
    }
    return c.json({ error: "No se pudieron cargar las vistas públicas." }, 500);
  }
});

app.get("/public/modules", async (c) => {
  try {
    const cacheKey = "public:modules:raw";
    let modulesRaw = cacheGet(cacheKey);
    if (!modulesRaw) {
      modulesRaw = await prisma.runlyModule.findMany({
        where: { status: "INSTALLED", enabled: true },
        orderBy: [{ core: "desc" }, { name: "asc" }],
        select: {
          key: true,
          name: true,
          version: true,
          kind: true,
          enabled: true,
          manifest: true,
        },
      });
      cacheSet(cacheKey, modulesRaw, TTL.BLUEPRINTS);
    }
    return c.json({
      data: modulesRaw.map((m) => ({
        key: m.key,
        name: m.name,
        version: m.version,
        kind: m.kind,
        enabled: m.enabled,
        navigation: m.manifest?.navigation ?? [],
        exposes: m.manifest?.exposes ?? [],
      })),
    });
  } catch (err) {
    if (process.env.NODE_ENV !== "production") {
      console.error("[public/modules]", err?.message);
    }
    return c.json({ error: "No se pudieron cargar los modulos." }, 500);
  }
});


const modulesRouter = createModulesRouter({
  prisma,
  authMiddleware,
  requirePermission,
  routeLoader,
  bundlerSvc: bundlerService,
});
app.route("/modules", createModulePublicLinksRoutes({ prisma, authMiddleware, requirePermission, linksService: modulePublicLinksService }));
app.route("/modules", createModuleRuntimeRoutes({ prisma, authMiddleware, requirePermission, moduleServices }));
app.route("/modules", modulesRouter);

// Dist-serve middleware — must be registered BEFORE mountWithAuth() calls.
// In Hono v4, secured.use("*", authMiddleware) inside a sub-app mounted at "/"
// intercepts every unmatched path before the wildcard route at the bottom can fire.
// Moving this up as a use() middleware means it runs first for browser GETs to
// non-API paths and calls next() for everything else (API AJAX calls, etc.).
const API_PREFIX_RE = /^\/(modules|blueprints|files|wopi|contacts|company|identity|finance|hr|website|ledger|pfm|calendar|projects|attendance|lms|bookings|catalog|pos|storefront|activity|notifications|inventory|chat|calls|public|auth|health|p|app|user|users|memberships|profile|settings|sync)\b/i
// Static dist files that aren't HTML pages but live in the dist root (robots.txt, sitemap, webmanifest).
const DIST_STATIC_RE = /\.(txt|xml|webmanifest|ico|rss|atom)$/i
app.use('*', async (c, next) => {
  if (c.req.method !== 'GET') return next()
  const path = c.req.path
  if (API_PREFIX_RE.test(path)) return next()
  const accept = c.req.header('Accept') ?? ''
  const isPageNav = accept.includes('text/html')
  const isStaticDistFile = DIST_STATIC_RE.test(path)
  if (!isPageNav && !isStaticDistFile) return next()
  const result = await distServeService.serve(c, path)
  if (result === null) return next()
  return result
})

function mountWithAuth(baseApp, router) {
  const secured = new Hono();
  secured.use("*", authMiddleware);
  secured.route("/", router);
  baseApp.route("/", secured);
}

// Experimental Secure Runtime (F1B Stage 3): nothing is mounted unless
// RUNLY_SECURE_RUNTIME=experimental. The frame route is public (iframes load
// without credentials) so it is registered before the first mountWithAuth;
// the API itself has no Docker access, only a signed supervisor client.
const secureRuntime = createSecureRuntimeIntegration({ prisma, pool: pgPool, filesService, relationTargets, activityService: createActivityService({ prisma }),
  supervisor: createSupervisorClient({ url: process.env.RUNLY_SUPERVISOR_URL, secret: process.env.RUNLY_SUPERVISOR_SECRET }) });
if (secureRuntime.enabled) {
  app.route("/", secureRuntime.createPublicRouter());
  if (process.env.RUNLY_GATEWAY_BIND) {
    const [gatewayHost, gatewayPort] = process.env.RUNLY_GATEWAY_BIND.split(":");
    await startGatewayServer({ gateway: secureRuntime.gateway, host: gatewayHost, port: Number(gatewayPort) });
  }
}
// Device- and Edge-authenticated routers (proof headers, no user session) go BEFORE the first mountWithAuth: every
// mountWithAuth adds a root "*" session guard that answers 401 to anything registered after it (F03-D found the
// offline-device sync and the Edge enrollment/sync swallowed that way on the full API). Their schema guard goes first.
// F02-F: POS and offline-device routes answer 503 SCHEMA_INCOMPATIBLE with the missing migrations (instead of 500)
// while the database lacks the offline POS migrations; other modules are unaffected.
const posCompat = offlinePosCompatFor(prisma);
app.use("/pos/*", posCompat.guard);
app.use("/offline-devices", posCompat.guard);
app.use("/offline-devices/*", posCompat.guard);
app.use("/edge-central/*", posCompat.guard);
app.route("/", createOfflineDeviceSyncRouter({ prisma, supabaseAdmin }));
// F03-C: establishment Edges linked to this instance. Edge calls are signed by the Edge key; administration needs a session.
const edgeCentral = createEdgeCentral({ prisma });
app.route("/", createEdgeCentralSyncRouter({ prisma, central: edgeCentral }));
mountWithAuth(app, createCompanyRouter({ prisma, supabaseAdmin, requirePermission, cacheDel }));
if (secureRuntime.enabled) mountWithAuth(app, secureRuntime.createRouter({ requireActiveCompany }));
mountWithAuth(app, createAutomationApprovalsRouter({ prisma, requirePermission }));
mountWithAuth(app, createHomeWidgetsRouter({ prisma, requireActiveCompany }));
mountWithAuth(app, createDetailViewsRouter({ prisma, requireActiveCompany }));
mountWithAuth(app, createWorkRouter({ prisma, requireActiveCompany }));
mountWithAuth(app, createStatusRouter({ prisma, requireActiveCompany, broadcaster }));
// Marketplace imports (E3a): one verified resource feed consumer (E2) shared by Studio and Automations.
// Default trust only: no resource keys are pinned in this build, so nothing imports until one is.
// Trust: release pins only; an explicitly non-production staging may add a mounted resource key file (never in production).
const marketplaceGate = createMarketplaceImportGate({ catalog: createResourceCatalogService({ prisma, trust: resourceTrustFromEnv(process.env) }) });
mountWithAuth(app, createAutomationsRouter({ prisma, requirePermission, moduleServices, marketplace: marketplaceGate }));
// Optional signed installations channel (E4): null without configuration; the public Marketplace never uses it.
mountWithAuth(app, createMarketplaceInstallationRouter({ prisma, requirePermission, client: createMarketplaceInstallClientFromEnvSafe(process.env) }));
mountWithAuth(app, createBuilderRouter({ prisma, requirePermission, requireAnyPermission, supabaseAdmin, bundlerSvc: bundlerService, routeLoader, cacheDel }));
mountWithAuth(app, createModuleCatalogRouter({ prisma, requirePermission, bundlerSvc: bundlerService, routeLoader, cacheDel, marketplace: marketplaceGate }));
mountWithAuth(app, createContactsRouter({ prisma, requirePermission, supabaseAdmin, storageBucket: STORAGE_BUCKET_NAME }));
mountWithAuth(app, createHrRouter({ prisma, supabaseAdmin, requirePermission }));
mountWithAuth(app, createHelpRouter({ prisma, requirePermission }));
mountWithAuth(app, createRelationTargetsRouter({ relationTargets, requirePermission, requireAnyPermission }));
mountWithAuth(app, createConnectionsRouter({ prisma, requirePermission, requireAnyPermission }));
mountWithAuth(app, createTrashRouter({ prisma, requireActiveCompany, filesService, supabaseAdmin }));
mountWithAuth(app, createIdentityRouter({
  prisma,
  supabaseAdmin,
  requirePermission,
  getUserContext: getOrLoadUserContext,
  resolveTenantContext,
  cacheDel,
  cacheDelByPrefix,
  storageBucketName: STORAGE_BUCKET_NAME,
}));
mountWithAuth(app, createSettingsRouter({ prisma, requirePermission, supabaseAdmin }));
mountWithAuth(app, createPlatformOwnerRouter({ prisma, requirePermission, cacheDelByPrefix }));
mountWithAuth(app, createWebsiteRouter({ prisma, requirePermission, supabaseAdmin, marketplace: marketplaceGate, filesService }));
mountWithAuth(app, createLedgerRouter({ prisma, requirePermission, requireAnyPermission }));
mountWithAuth(app, createPfmRouter({ prisma, requirePermission, requireAnyPermission, supabaseAdmin, filesService, notificationService }));
mountWithAuth(app, createUsersRouter({ prisma, requirePermission, requireAnyPermission, supabaseAdmin }));
mountWithAuth(app, createSearchRouter({ prisma, getUserContext: getOrLoadUserContext, resolveTenantContext }));
// Home 2.1: deterministic queries over declared sources, availability decided by the same capability registry MirAI uses (no model, no internet).
// Builder modules join through manifest.homeQueries (the catalog follows installs without a restart).
mountWithAuth(app, createHomeQueryRouter({ prisma, requireActiveCompany, supabaseAdmin, service: homeQueryCatalog }));
// Home 3: the Home's persistent conversations (chat_conversations surface 'home'); a query turn runs the same engine.
mountWithAuth(app, createHomeConversationsRouter({ prisma, requireActiveCompany, getQueryService: homeQueryCatalog, getMirai: () => miraiHolder.service, resolveUserContext: getUserContextByAuthId }));
mountWithAuth(app, createFleetRouter({ prisma, requirePermission, broadcaster, enrichFilesWithSignedUrls: filesService.enrichFilesWithSignedUrls.bind(filesService) }));
mountWithAuth(app, createCatalogRouter({ prisma, requirePermission, requireAnyPermission, supabaseAdmin }));
// The diagnostic endpoint is outside /pos/*, so the schema guard it reports on never blocks it.
app.get("/pos-compat", authMiddleware, async (c) => c.json({ data: await posCompat.check() }));
mountWithAuth(app, createPosRouter({ prisma, requirePermission, requireAnyPermission, broadcaster, deviceService: posDeviceService, appDomains: websitePublication.posDomains }));
mountWithAuth(app, createCalendarRouter({ prisma, requirePermission, broadcaster, supabaseAdmin }));
mountWithAuth(app, createProjectsRouter({ prisma, requirePermission, notificationService, enrichFileAssets: filesService.enrichFileAssets.bind(filesService), broadcaster, relationTargets }));
mountWithAuth(app, createCanvasRouter({ prisma, requirePermission, broadcaster, entityResolver: resolveCanvasEntityLink, dataSources: createCanvasDataSources({ prisma, relationTargets }), removeFiles: createCanvasFileRemover({ prisma, supabaseAdmin }) }));
mountWithAuth(app, createStudioRouter({ prisma, requirePermission, filesService, broadcaster, supabaseAdmin, marketplace: marketplaceGate }));
mountWithAuth(app, createAttendanceRouter({ prisma, sendMail: (mail) => createSmtpService({ prisma }).sendEmail(mail), buildInviteMail: buildAttendancePhoneInviteEmail, getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId), appBaseUrl: () => resolveAppBaseUrl(process.env), requirePermission, requireAnyPermission, broadcaster, events: attendanceEvents, signFile: createCachedFileSigner({ prisma, supabaseAdmin }) }));
// Booking engine (runly.bookings phase 1): internal API only, /bookings/*.
mountWithAuth(app, createBookingsRouter({ prisma, requirePermission, cacheDel, onChanged: bookingsProjections, meetings: bookingsMeetings }));
// Rooms and equipment reserved by employees (v1.2 R1): bookings.reserve or bookings.access.
mountWithAuth(app, createBookingsRoomsRouter({ prisma, requireAnyPermission, onChanged: bookingsCalendar.projectQuietly }));
// Boletos (runly.ticketing, F6B): events, functions on the Booking Engine, free issuance, credentials.
mountWithAuth(app, createTicketingRouter({ prisma, requirePermission, requireAnyPermission, onSessionsChanged: ticketingCalendar.projectEvent }));
mountWithAuth(app, createLmsRouter({ prisma, requirePermission, requireAnyPermission, documentsHub, supabaseAdmin, bucket: STORAGE_BUCKET_NAME, notificationService, signFile: createCachedFileSigner({ prisma, supabaseAdmin }), sendMail: (mail) => createCompanyMailer({ prisma }).sendEmail(mail), isMailConfigured: (companyId) => createCompanyMailer({ prisma }).isConfigured(companyId), buildMail: buildLmsCourseInviteEmail, getBrand: (companyId) => companyBrandService.getBrandForCompany(companyId), appBaseUrl: () => resolveAppBaseUrl(process.env) }));
mountWithAuth(app, createActivityRouter({ prisma, requirePermission, supabaseAdmin }));
mountWithAuth(app, createNotificationsRouter({ prisma, requirePermission, supabaseAdmin }));
mountWithAuth(app, createGrowthRouter({ prisma, requirePermission, notificationService, enrichFileAssets: filesService.enrichFileAssets.bind(filesService) }));
mountWithAuth(
  app,
  createDocumentsRouter({ prisma, supabaseAdmin, requirePermission, requireActiveCompany, hub: documentsHub }),
);
mountWithAuth(app, createSyncRouter({ prisma, getUserContext: getOrLoadUserContext, resolveTenantContext }));
mountWithAuth(app, createOfflineDevicesRouter({ prisma, getUserContext: getOrLoadUserContext, resolveTenantContext }));
mountWithAuth(app, createEdgeCentralAdminRouter({ prisma, getUserContext: getOrLoadUserContext, resolveTenantContext, central: edgeCentral }));
mountWithAuth(
  app,
  createInventoryRouter({
    prisma,
    requirePermission,
    inventoryService,
    InventoryServiceError,
    inventoryNotifSvc,
    guestService: inventoryGuestService,
    commentsService,
    CommentsServiceError,
    filesService,
    enrichFilesWithSignedUrls: filesService.enrichFilesWithSignedUrls.bind(filesService),
    supabaseAdmin,
    documentsHub,
  }),
);
mountWithAuth(app, createPurchasesRouter({ prisma, requirePermission, requireAnyPermission, broadcaster, inventoryService, supabaseAdmin }));



app.post("/internal/notifications/process-deliveries", async (c) => {
  const secret = c.req.header("x-internal-secret");
  if (
    process.env.NODE_ENV === "production" &&
    secret !== process.env.RUNLY_INTERNAL_SECRET
  ) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  try {
    const body = await c.req.json().catch(() => ({}));
    const limit = Number(body?.limit ?? c.req.query("limit") ?? 50);
    const channel = String(body?.channel ?? c.req.query("channel") ?? "email");
    if (channel === "all") {
      const [email, webPush] = await Promise.all([
        notificationDeliveryWorker.processPendingNotificationDeliveries({
          channel: "email",
          limit,
        }),
        notificationDeliveryWorker.processPendingNotificationDeliveries({
          channel: "web_push",
          limit,
        }),
      ]);
      return c.json({ data: { email, webPush } });
    }
    const result =
      await notificationDeliveryWorker.processPendingNotificationDeliveries({
        channel,
        limit,
      });
    return c.json({ data: result });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : "Error interno." },
      500,
    );
  }
});

// ATLAS_API_TEST_MODE=1 is set only by the opt-in cross-tenant integration
// suite (apps/api/src/__tests__/cross-tenant/run.mjs), which imports this
// module for app.request(...) and must never also bind the real port —
// nothing else in the codebase sets this variable, and it defaults to
// starting the server exactly as before.
if (process.env.RUNLY_API_TEST_MODE !== "1") {
  const server = serve({ fetch: app.fetch, port });
  console.log(`Runly API running on http://localhost:${port}`);

  process.on("SIGTERM", () => { moduleRuntimeInitialized = false; server.close(() => process.exit(0)); });
  process.on("SIGINT", () => { moduleRuntimeInitialized = false; server.close(() => process.exit(0)); });
}

// Prevent stale-connection errors from the Prisma pg pool from crashing the
// API process. These are transient and Prisma will reconnect on the next query.
process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason ?? "");
  console.error("[api] unhandledRejection (non-fatal):", msg);
});
process.on("uncaughtException", (err) => {
  const msg = err?.message ?? String(err);
  // Re-throw anything that isn't a transient DB connection error — those should
  // still crash the process so we don't silently swallow real bugs.
  const isConnectionError =
    msg.includes("Connection terminated") ||
    msg.includes("Connection reset") ||
    msg.includes("Server has closed the connection") ||
    msg.includes("EPIPE") ||
    msg.includes("timeout exceeded when trying to connect") ||
    msg.includes("connection timeout") ||
    err?.code === "P1001" ||
    err?.code === "P1017";
  if (isConnectionError) {
    console.error("[api] uncaughtException (transient DB error, continuing):", msg);
    return;
  }
  console.error("[api] uncaughtException (fatal):", err);
  process.exit(1);
});
