import { createWebsiteDomain } from "./domains/website.js";
import { createPosRecoveryDomain } from './domains/pos-recovery.js';
import { createCatalogCommerceDomain } from './domains/catalog-commerce.js';
import { createPosCustomersDomain } from './domains/pos-customers.js';
import { createPosCardsDomain } from './domains/pos-cards.js';
import { createPosStaffDomain } from './domains/pos-staff.js';
import { createPosAppDomainsDomain } from './domains/pos-app-domains.js';
import { createPosAnalyticsDomain } from './domains/pos-analytics.js';
import { createGrowthDomain } from "./domains/growth.js";
import { createDocumentsDomain } from "./domains/documents.js";
import { createChatDomain } from "./domains/chat.js";
import { createCallsDomain } from "./domains/calls.js";
import { createSettingsDomain } from "./domains/settings.js";
import { createBuilderDomain } from "./domains/builder.js";
import { createModuleActionsDomain } from "./domains/module-actions.js";
import { createCanvasDomain } from "./domains/canvas.js";
import { createStudioDomain } from "./domains/studio.js";
import { createAttendanceDomain } from "./domains/attendance.js";
import { createLmsDomain } from "./domains/lms.js";
import { createBookingsDomain } from "./domains/bookings.js";
import { createTicketingDomain } from "./domains/ticketing.js";
import { createConnectionsDomain } from "./domains/connections.js";
import { createTrashDomain } from "./domains/trash.js";
import { createOfflineDevicesDomain } from "./domains/offline-devices.js";
import { createEdgeCentralDomain } from "./domains/edge-central.js";
import { createPosCommercialDomain } from "./domains/pos-commercial.js";
import { createHomeDomain } from "./domains/home.js";
import { createAiAdminDomain } from "./domains/ai-admin.js";
import { createInventoryCustodyDomain } from "./domains/inventory-custody.js";
import { createInventoryLabelsDomain } from "./domains/inventory-labels.js";
import { createInventoryAreasDomain } from "./domains/inventory-areas.js";
import { createModuleCatalogDomain } from "./domains/module-catalog.js";
export { createCompanyFetch } from "./company-fetch.js";
export { createRunlyDeviceClient, bluetoothErrorCode } from './native-device.js';
export { ENVIRONMENTS, detectEnvironment, createLocalClient, createNativeAdapter, createRemoteAdapter, LocalSdkError, toSdkError, COMMANDS as LOCAL_COMMANDS } from './local-runtime.js';

export function createRunlyClient({ baseUrl, getActiveCompanyId, fetch: fetchImpl = (...args) => globalThis.fetch(...args) } = {}) {
  let _offlineTransport = null;

  function withAuthHeaders(token, headers = {}) {
    const merged = token ? { ...headers, Authorization: `Bearer ${token}` } : { ...headers };
    const companyId = typeof getActiveCompanyId === "function" ? getActiveCompanyId() : null;
    if (companyId) merged["X-Runly-Company-Id"] = companyId;
    return merged;
  }

  function toQueryString(query) {
    if (!query) return "";
    const params = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== null) params.set(k, String(v));
    });
    const s = params.toString();
    return s ? `?${s}` : "";
  }

  function catalogCreate(url, data, token, options = {}) {
    if (!/^[\x21-\x7e]{16,128}$/.test(options.idempotencyKey ?? '')) return Promise.reject(Object.assign(new Error('Idempotency-Key requerida.'), {code:'IDEMPOTENCY_REQUIRED',status:428}));
    return request(url,{method:'POST',headers:withAuthHeaders(token,{'Idempotency-Key':options.idempotencyKey}),body:JSON.stringify(data),onlineOnly:true});
  }
  async function catalogPatch(url, data, token, options = {}, parentUrl = url, variantId) {
    let expectedVersion = data.expectedVersion ?? options.expectedVersion;
    if (expectedVersion == null && Object.keys(data).length) {
      const fresh=(await request(parentUrl,{headers:withAuthHeaders(token),onlineOnly:true})).data;
      expectedVersion=(variantId?fresh.variants?.find((v)=>v.id===variantId):fresh)?.revision;
    }
    if (Object.keys(data).length && (!Number.isInteger(expectedVersion) || expectedVersion < 1)) throw Object.assign(new Error('El servidor debe proporcionar una revisión antes de guardar.'),{code:'PRECONDITION_REQUIRED',status:428});
    return request(url,{method:'PATCH',headers:withAuthHeaders(token),body:JSON.stringify({...data,...(expectedVersion==null?{}:{expectedVersion})}),onlineOnly:true});
  }

  function assertCurrentCompany(headers) {
    const requestedCompany = new Headers(headers).get('X-Runly-Company-Id');
    if (requestedCompany && typeof getActiveCompanyId === 'function' && requestedCompany !== getActiveCompanyId()) {
      throw Object.assign(new Error('La empresa activa cambió. Repite la operación.'), { code: 'company_changed', status: 409 });
    }
  }

  // withMeta: resolve to { blob, headers } (response headers) instead of the Blob.
  // Image editor saves ("replace" the original or save a "copy").
  function postImageEdit(action, id, file, token) {
    const formData = new FormData();
    formData.append("file", file);
    return request(`/files/${encodeURIComponent(id)}/image-${action}`, {
      method: "POST",
      headers: withAuthHeaders(token),
      body: formData,
      onlineOnly: true,
    });
  }

  async function requestBlob(path, options = {}) {
    const { headers, withMeta = false, ...rest } = options;
    const response = await fetchImpl(`${baseUrl}${path}`, {
      headers: headers ?? {},
      ...rest,
    });
    if (!response.ok) {
      const text = await response.text();
      let details = null;
      try { details = text ? JSON.parse(text) : null; } catch {}
      const error = new Error(details?.message || details?.error || text || `Runly API error ${response.status}`);
      error.status = response.status;
      error.details = details;
      throw error;
    }
    const blob = await response.blob();
    assertCurrentCompany(headers);
    return withMeta ? { blob, headers: response.headers } : blob;
  }

  function hasField(body, field) {
    if (typeof body !== "string") return false;
    try { const parsed = JSON.parse(body); return parsed?.[field] != null; } catch { return false; }
  }

  async function request(path, options = {}) {
    const { onlineOnly = false, ...fetchOptions } = options;
    const isFormData = options.body instanceof FormData;
    const method = (options.method ?? "GET").toUpperCase();
    // DELETE is intentionally excluded: Runly ERP uses soft-delete (PATCH enabled=false) for
    // offline-safe deletions. Hard DELETEs are not queued to avoid replay-after-recreate races.
    const MUTATION_METHODS = ["POST", "PUT", "PATCH"];
    // Offline queueing follows the instance's reachability (probe-based), not navigator.onLine: a Wi-Fi
    // without the server queues, a LAN server without internet does not. Only declared offline
    // operations are queued; permission, validation and business errors always reach the caller.
    const transport = _offlineTransport;
    const queueable = Boolean(transport && !onlineOnly && MUTATION_METHODS.includes(method) && !isFormData && transport.canQueue?.(path, method));
    if (queueable && !transport.isReachable()) {
      const queued = await transport.queue(path, options);
      if (queued) return queued;
    }
    // A declared create carries an idempotency key, so a lost answer can be settled later without guessing
    // (F01-C). Bodies with `connections` are excluded: the server cannot apply those under one key.
    const idempotencyKey = queueable && method === "POST" && !transport.canQueueUncertain?.(path, method) && !hasField(options.body, "connections")
      ? globalThis.crypto.randomUUID() : null;
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...fetchOptions,
        headers: isFormData
          ? (options.headers ?? {})
          : { "Content-Type": "application/json", ...(options.headers ?? {}), ...(idempotencyKey ? { "X-Runly-Idempotency-Key": idempotencyKey } : {}) },
      });
    } catch (err) {
      // Other routes keep the platform error untouched (POS and others run their own recovery on it).
      if (!queueable || options.signal?.aborted) throw err;
      // Sent, no answer: the server may have applied it. An update is queued (its version check makes a
      // resend safe); anything else is reported as unknown instead of being repeated blindly.
      if (transport.canQueueUncertain?.(path, method)) {
        const queued = await transport.queue(path, options);
        if (queued) return queued;
      }
      // A create sent with a key: kept on the device and resent through /sync/push with the same key, which
      // either finds it applied or applies it once. Never repeated without the key.
      if (idempotencyKey) {
        const queued = await transport.queue(path, options, { idempotencyKey, unconfirmed: true });
        if (queued) return { ...queued, unconfirmed: true };
      }
      throw Object.assign(new Error("No se pudo confirmar si el servidor guardó el cambio. Revisa antes de repetirlo."), { code: "OUTCOME_UNKNOWN", cause: err });
    }
    // A gateway that could not reach the API did not apply the request.
    if (queueable && (response.status === 502 || response.status === 503)) {
      const queued = await transport.queue(path, options);
      if (queued) return queued;
    }
    if (!response.ok) {
      const text = await response.text();
      let details = null;
      let message = text || `Runly API error ${response.status}`;
      try {
        details = text ? JSON.parse(text) : null;
        if (details?.error) {
          message = typeof details.error === 'string' ? details.error : (details.error.message ?? message);
        }
      } catch {}

      const error = new Error(message);
      error.status = response.status;
      error.responseText = text;
      error.details = details;
      error.code = details?.error?.code ?? details?.code;
      error.requestId = details?.requestId;
      throw error;
    }
    if (!options.allowCompanyChange) assertCurrentCompany(options.headers);
    if (response.status === 204 || response.status === 205) return null;
    const data = await response.json();
    if (!options.allowCompanyChange) assertCurrentCompany(options.headers);
    return data;
  }

  return {
    catalogCommerce: createCatalogCommerceDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    posCustomers: createPosCustomersDomain({ request, withAuthHeaders, toQueryString }),
    posCards: createPosCardsDomain({ request, withAuthHeaders, toQueryString }),
    posStaff: createPosStaffDomain({ request, withAuthHeaders, toQueryString }),
    posAppDomains: createPosAppDomainsDomain({ request, withAuthHeaders }),
    posAnalytics: createPosAnalyticsDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    commerce: createPosRecoveryDomain({ request, withAuthHeaders, toQueryString }),
    studio: createStudioDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    settings: createSettingsDomain({ request, withAuthHeaders }),
    builder: createBuilderDomain({ request, requestBlob, withAuthHeaders }),
    moduleActions: createModuleActionsDomain({ request, withAuthHeaders }),
    support: {
      reportBug: (data, token) =>
        request("/support/report-bug", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
          onlineOnly: true,
        }),
    },
    health: () => request("/health"),
    contentIntelligence: {
      search: (query, token, signal) => request(`/content/search${toQueryString(query)}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      result: (id, token, unit = null, signal) => request(`/content/files/${encodeURIComponent(id)}${unit ? `?unit=${unit}` : ''}`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      process: (id, data, token) => request(`/content/files/${encodeURIComponent(id)}/process`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      generateSearchablePdf: (id, token) => request(`/content/files/${encodeURIComponent(id)}/searchable-pdf`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }),
      searchablePdfLink: (id, token) => request(`/content/files/${encodeURIComponent(id)}/searchable-pdf`, { headers: withAuthHeaders(token), onlineOnly: true }),
      previewLink: (id, token) => request(`/content/files/${encodeURIComponent(id)}/preview`, { headers: withAuthHeaders(token), onlineOnly: true }),
      cancel: (id, token) => request(`/content/files/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }),
      links: (id, token, signal) => request(`/content/files/${encodeURIComponent(id)}/links`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      linkSuggestions: (id, token, signal) => request(`/content/files/${encodeURIComponent(id)}/link-suggestions`, { headers: withAuthHeaders(token), onlineOnly: true, signal }),
      link: (id, data, token) => request(`/content/files/${encodeURIComponent(id)}/links`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      unlink: (id, linkId, token) => request(`/content/files/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }),
      status: (scope, token) => request(`/content/admin/${scope === 'instance' ? 'instance' : 'company'}`, { headers: withAuthHeaders(token), onlineOnly: true }),
      configure: (scope, config, token) => request(`/content/admin/${scope === 'instance' ? 'instance' : 'company'}`, { method: 'PUT', headers: withAuthHeaders(token), body: JSON.stringify(config), onlineOnly: true }),
      backfill: (data, token) => request('/content/admin/backfill', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      retry: (data, token) => request('/content/admin/retry', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      purge: (token) => request('/content/admin/purge', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ confirm: 'PURGAR' }), onlineOnly: true }),
    },
    instance: { status: () => request("/instance/status") },
    setup: {
      initialize: (formData) =>
        request("/setup/initialize", { method: "POST", body: formData }),
    },
    auth: {
      me: (token) =>
        request("/user/me", { headers: withAuthHeaders(token) }),
      // identifier: email or username.
      login: ({ identifier, password }) =>
        request("/auth/login", {
          method: "POST",
          body: JSON.stringify({ identifier, password }),
        }),
      forgotPassword: (identifier) =>
        request("/auth/forgot-password", {
          method: "POST",
          body: JSON.stringify({ identifier }),
        }),
    },
    profile: {
      me: (token) =>
        request("/profile/me", { headers: withAuthHeaders(token) }),
      updateMe: (data, token) =>
        request("/profile/me", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      uploadAvatar: (file, token) => {
        const formData = new FormData();
        formData.append("avatar", file);
        return request("/profile/me/avatar", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        });
      },
      getAvatarSignedUrl: (token, options = {}) =>
        request(`/profile/me/avatar/signed-url${toQueryString({ variant: options.variant })}`, {
          headers: withAuthHeaders(token),
        }),
      changePassword: (data, token) =>
        request("/profile/me/password", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      // Saved signature reusable across modules -> { signature: { url, allowDelegation, updatedAt } | null }
      getSignature: (token) =>
        request("/profile/me/signature", { headers: withAuthHeaders(token) }),
      saveSignature: ({ pngBase64, allowDelegation }, token) =>
        request("/profile/me/signature", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(allowDelegation === undefined ? { pngBase64 } : { pngBase64, allowDelegation }),
          onlineOnly: true,
        }),
      updateSignature: ({ allowDelegation }, token) =>
        request("/profile/me/signature", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ allowDelegation }),
          onlineOnly: true,
        }),
      deleteSignature: (token) =>
        request("/profile/me/signature", {
          method: "DELETE",
          headers: withAuthHeaders(token),
          onlineOnly: true,
        }),
      getPreference: (key, token) =>
        request(`/profile/me/preferences/${encodeURIComponent(key)}`, {
          headers: withAuthHeaders(token),
        }),
      setPreference: (key, value, token) =>
        request(`/profile/me/preferences/${encodeURIComponent(key)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ value }),
        }),
      getTablePreference: (tableKey, token) =>
        request(
          `/profile/me/table-preferences/${encodeURIComponent(tableKey)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      setTablePreference: (tableKey, config, token) =>
        request(
          `/profile/me/table-preferences/${encodeURIComponent(tableKey)}`,
          {
            method: "PUT",
            headers: withAuthHeaders(token),
            body: JSON.stringify(config),
          },
        ),
      deleteTablePreference: (tableKey, token) =>
        request(
          `/profile/me/table-preferences/${encodeURIComponent(tableKey)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
    },
    instanceConfig: {
      get: (token) =>
        request("/instance/config", { headers: withAuthHeaders(token) }),
      update: (data, token) =>
        request("/instance/config", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
    },
    platform: {
      getOwner: (token) => request("/platform/owner", { headers: withAuthHeaders(token) }),
      transferOwner: (profileId, token) =>
        request("/platform/owner/transfer", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ profileId }),
          onlineOnly: true,
        }),
    },
    company: {
      pendingDeletions: (token) => request('/companies/deletions', { headers: withAuthHeaders(token) }),
      requestDeletion: (companyId, data, token) => request(`/companies/${companyId}/deletion`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data) }),
      cancelDeletion: (companyId, token) => request(`/companies/${companyId}/deletion/cancel`, { method: 'POST', headers: withAuthHeaders(token), body: '{}' }),
      // Platform-level: creates a brand-new company/tenant (system-admin
      // only). Distinct from the rest of this group, which always operates
      // on the requester's currently-active company.
      create: (data, token) =>
        request("/companies", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getProfile: (token) =>
        request("/company/profile", { headers: withAuthHeaders(token) }),
      updateProfile: (data, token) =>
        request("/company/profile", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getAddress: (token) =>
        request("/company/address", { headers: withAuthHeaders(token) }),
      updateAddress: (data, token) =>
        request("/company/address", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getBranding: (token) =>
        request("/company/branding", { headers: withAuthHeaders(token) }),
      updateBranding: (data, token) =>
        request("/company/branding", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listMembers: (token) =>
        request("/company/members", { headers: withAuthHeaders(token) }),
      listMemberRoles: (token) =>
        request("/company/members/roles", { headers: withAuthHeaders(token) }),
      searchMemberCandidates: (query, token) =>
        request(`/company/members/candidates?q=${encodeURIComponent(query)}`, {
          headers: withAuthHeaders(token),
        }),
      addMember: (data, token) =>
        request("/company/members", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateMember: (membershipId, patch, token) =>
        request(`/company/members/${membershipId}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(patch),
        }),
    },
    memberships: {
      me: (token) =>
        request("/memberships/me", {
          headers: withAuthHeaders(token),
        }),
    },
    modules: {
      list: (token) => request("/modules", { headers: withAuthHeaders(token) }),
      // Module public links (spec 2026-09-28-module-public-links-design.md).
      publicLinks: {
        list: (key, { resource, recordId } = {}, token) => {
          const qs = new URLSearchParams({ resource: resource ?? "" });
          if (recordId) qs.set("recordId", recordId);
          return request(`/modules/${encodeURIComponent(key)}/public-links?${qs}`, {
            headers: withAuthHeaders(token),
            onlineOnly: true,
          });
        },
        create: (key, payload, token) =>
          request(`/modules/${encodeURIComponent(key)}/public-links`, {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(payload),
            onlineOnly: true,
          }),
        revoke: (key, linkId, token) =>
          request(`/modules/${encodeURIComponent(key)}/public-links/${encodeURIComponent(linkId)}/revoke`, {
            method: "POST",
            headers: withAuthHeaders(token),
            onlineOnly: true,
          }),
      },
      getAvailable: (token) =>
        request("/modules/available", { headers: withAuthHeaders(token) }),
      queryPage: (key, payload, token) =>
        request(`/modules/${encodeURIComponent(key)}/pages/query`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
          onlineOnly: true,
        }),
      queryDashboard: (key, payload, token) =>
        request(`/modules/${encodeURIComponent(key)}/dashboard/query`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
          onlineOnly: true,
        }),
      queryKanban: (key, payload, token) =>
        request(`/modules/${encodeURIComponent(key)}/kanban/query`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
          onlineOnly: true,
        }),
      queryRecordsView: (key, payload, token) =>
        request(`/modules/${encodeURIComponent(key)}/records-view/query`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
          onlineOnly: true,
        }),
      updateKanbanRecord: (apiPath, id, patch, token) => {
        if (!/^\/[a-z][a-z0-9_-]*(?:\/[a-z][a-z0-9_-]*)+$/.test(apiPath) || apiPath.includes('..')) {
          throw new Error('INVALID_MODULE_API_PATH')
        }
        return request(`${apiPath}/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(patch),
          onlineOnly: true,
        })
      },
      install: (manifest, token) =>
        request("/modules/install", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ manifest }),
        }),
      sync: (token, options = null) =>
        request("/modules/sync", {
          method: "POST",
          headers: withAuthHeaders(token),
          ...(options && typeof options === "object"
            ? { body: JSON.stringify(options) }
            : {}),
        }),
      getLifecycle: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/lifecycle`, {
          headers: withAuthHeaders(token),
        }),
      getError: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/error`, {
          headers: withAuthHeaders(token),
        }),
      retryInstall: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/retry-install`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      clearError: (key, mode = "preserve-data", token) =>
        request(`/modules/${encodeURIComponent(key)}/clear-error`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ mode }),
        }),
      cleanupDryRun: (key, mode = "purge-empty-tables", token) =>
        request(`/modules/${encodeURIComponent(key)}/cleanup-dry-run`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ mode }),
        }),
      cleanup: (key, mode = "purge-empty-tables", confirmation, token) =>
        request(`/modules/${encodeURIComponent(key)}/cleanup`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ mode, confirmation }),
        }),
      listMigrations: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/migrations`, {
          headers: withAuthHeaders(token),
        }),
      disable: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/disable`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      enable: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/enable`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      uninstall: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      uninstallDryRun: (key, token, mode = "preserve-data") =>
        request(`/modules/${encodeURIComponent(key)}/uninstall/dry-run`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ mode }),
        }),
      uninstallExplicit: (key, mode, confirmation, token) =>
        request(`/modules/${encodeURIComponent(key)}/uninstall`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ mode, confirmation }),
        }),
      resetDryRun: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/reset/dry-run`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      reset: (key, confirmation, token) =>
        request(`/modules/${encodeURIComponent(key)}/reset`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ confirmation }),
        }),
      seed: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/seed`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      // Review a module ZIP without applying it (validation, structure plan,
      // React preview bundle). Same multipart body as uploadModuleZip.
      checkModuleZip: (key, formData, token) =>
        request(`/modules/${encodeURIComponent(key)}/upload/check`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        }),
      uploadModuleZip: (key, formData, token) =>
        request(`/modules/${encodeURIComponent(key)}/upload`, {
          method: "POST",
          headers: withAuthHeaders(token),
          // Do NOT set Content-Type — fetch sets the multipart boundary automatically
          body: formData,
        }),
      // Pre-update backups of the module's tables (core.modules.manage).
      backups: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/backups`, {
          headers: withAuthHeaders(token),
        }),
      // Run log of the module's Builder automations (core.modules.manage).
      automationRuns: (key, { automation, status, limit } = {}, token) => {
        const params = new URLSearchParams();
        if (automation) params.set("automation", automation);
        if (status) params.set("status", status);
        if (limit) params.set("limit", String(limit));
        const query = params.toString();
        return request(`/modules/${encodeURIComponent(key)}/automation-runs${query ? `?${query}` : ""}`, {
          headers: withAuthHeaders(token),
        });
      },
      // Sandbox run of a draft automation with sample data: { data: { runId, status, passes, conditions, steps, error } }.
      automationTest: (key, body, token) =>
        request(`/modules/${encodeURIComponent(key)}/automation-test`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(body),
        }),
      // Paged + filtered history: { data, page: { total, nextCursor } }.
      automationRunsPage: (key, filters = {}, token) => {
        const params = new URLSearchParams({ paged: "1" });
        for (const [name, value] of Object.entries(filters)) if (value) params.set(name, String(value));
        return request(`/modules/${encodeURIComponent(key)}/automation-runs?${params}`, { headers: withAuthHeaders(token) });
      },
      // The filtered history as a file ("csv" | "xlsx").
      exportAutomationRuns: (key, filters = {}, token) => {
        const params = new URLSearchParams();
        for (const [name, value] of Object.entries(filters)) if (value) params.set(name, String(value));
        return requestBlob(`/modules/${encodeURIComponent(key)}/automation-runs/export?${params}`, { headers: withAuthHeaders(token) });
      },
      // Automations of the company that are not tied to a module (core.modules.manage).
      automationWebhookOrigins: (token) => request("/automations/webhook-origins", { headers: withAuthHeaders(token) }),
      setAutomationWebhookOrigins: (origins, token) =>
        request("/automations/webhook-origins", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify({ origins }) }),
      regenerateAutomationWebhook: (key, token) => request(`/automations/${encodeURIComponent(key)}/webhook/regenerate`, { method: "POST", headers: withAuthHeaders(token) }),
      automationWebhookEvents: (key, token) => request(`/automations/${encodeURIComponent(key)}/webhook/events`, { headers: withAuthHeaders(token) }),
      // Home widgets contributed by Builder modules (manifest homeWidgets).
      workMentions: (token) => request("/work/mentions", { headers: withAuthHeaders(token) }),
      homeWidgets: (token) => request("/home-widgets", { headers: withAuthHeaders(token) }),
      homeWidgetData: (moduleKey, widgetKey, token) => request(`/home-widgets/${encodeURIComponent(moduleKey)}/${encodeURIComponent(widgetKey)}`, { headers: withAuthHeaders(token) }),
      // Company custom detail views (DetailViewDesigner).
      detailView: (viewKey, token) => request(`/detail-views/${encodeURIComponent(viewKey)}`, { headers: withAuthHeaders(token) }),
      saveDetailView: (viewKey, schema, token) => request(`/detail-views/${encodeURIComponent(viewKey)}`, { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify({ schema }) }),
      resetDetailView: (viewKey, token) => request(`/detail-views/${encodeURIComponent(viewKey)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      systemAutomations: (token) => request("/automations", { headers: withAuthHeaders(token) }),
      // Marketplace (E3a): inspect -> prepare -> confirm with consent -> paused automation.
      marketplaceAutomations: (params = {}, token) => request(`/automations/marketplace/resources${toQueryString(params)}`, { headers: withAuthHeaders(token) }),
      inspectMarketplaceAutomation: (ref, token) => request("/automations/marketplace/inspect", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(ref), onlineOnly: true }),
      prepareMarketplaceAutomationImport: (ref, token) => request("/automations/marketplace/imports", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(ref), onlineOnly: true }),
      marketplaceAutomationImport: (id, token) => request(`/automations/marketplace/imports/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
      confirmMarketplaceAutomationImport: (id, consent, token) => request(`/automations/marketplace/imports/${encodeURIComponent(id)}/confirm`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(consent), onlineOnly: true }),
      cancelMarketplaceAutomationImport: (id, token) => request(`/automations/marketplace/imports/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      createSystemAutomation: (input, token) =>
        request("/automations", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(input) }),
      saveSystemAutomation: (key, input, token) =>
        request(`/automations/${encodeURIComponent(key)}`, { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify(input) }),
      deleteSystemAutomation: (key, token) =>
        request(`/automations/${encodeURIComponent(key)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      retrySystemAutomationRun: (key, runId, token) =>
        request(`/automations/${encodeURIComponent(key)}/runs/${encodeURIComponent(runId)}/retry`, { method: "POST", headers: withAuthHeaders(token), body: "{}" }),
      // Automations: people for approver pickers, HTTP destinations, approvals inbox.
      builderPeople: (token) => request("/module-builder/people", { headers: withAuthHeaders(token) }),
      automationHttpHosts: (token) => request("/module-builder/automation-http-hosts", { headers: withAuthHeaders(token) }),
      // The same list managed from the Automatizaciones module (needs automations.manage, not Core permissions).
      systemAutomationHttpHosts: (token) => request("/automations/http-hosts", { headers: withAuthHeaders(token) }),
      systemAutomationHttpSecret: (token) => request("/automations/http-secret", { headers: withAuthHeaders(token) }),
      regenerateSystemAutomationHttpSecret: (token) => request("/automations/http-secret/regenerate", { method: "POST", headers: withAuthHeaders(token), body: "{}" }),
      setSystemAutomationHttpHosts: (hosts, token) =>
        request("/automations/http-hosts", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify({ hosts }) }),
      setAutomationHttpHosts: (hosts, token) =>
        request("/module-builder/automation-http-hosts", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ hosts }),
        }),
      myAutomationApprovals: (token) => request("/automation-approvals/mine", { headers: withAuthHeaders(token) }),
      decideAutomationApproval: (id, decision, comment, token) =>
        request(`/automation-approvals/${encodeURIComponent(id)}/decide`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ decision, comment }),
        }),
      // Pending waits of the module's automations (core.modules.manage).
      automationJobs: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/automation-jobs`, {
          headers: withAuthHeaders(token),
        }),
      cancelAutomationJob: (key, id, token) =>
        request(`/modules/${encodeURIComponent(key)}/automation-jobs/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      archivedFields: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/archived-fields`, {
          headers: withAuthHeaders(token),
        }),
      purgeArchivedField: (key, { table, field }, token) =>
        request(`/modules/${encodeURIComponent(key)}/archived-fields/purge`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ table, field, confirmation: "ELIMINAR" }),
        }),
      restoreBackup: (key, backupId, token) =>
        request(`/modules/${encodeURIComponent(key)}/backups/${encodeURIComponent(backupId)}/restore`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      purgeModule: (key, token, confirmation = "ACEPTO") =>
        request(`/modules/${encodeURIComponent(key)}/purge`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ confirmation }),
        }),
      // Module code trust / quarantine (F1B). decision: "approve" | "quarantine" (platform owner only).
      getModuleTrust: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/trust`, { headers: withAuthHeaders(token) }),
      decideModuleTrust: (key, decision, token, reason = null) =>
        request(`/modules/${encodeURIComponent(key)}/trust`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ decision, ...(reason ? { reason } : {}) }),
        }),
      purgeModuleDryRun: (key, token) =>
        request(`/modules/${encodeURIComponent(key)}/purge/dry-run`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
    },
    runtime: {
      // { slim: true } drops manifest keys the shell never reads (blueprints, permissions, acl...); see apps/api/src/lib/runtime-modules-slim.js.
      modules: (token, { slim = false } = {}) =>
        request(`/runtime/modules${slim ? "?slim=1" : ""}`, {
          headers: withAuthHeaders(token),
        }),
    },
    search: {
      // sources: optional provider sources to ask (e.g. ["contacts", "users"]); narrows, never widens.
      global: (q, { limit, module, sources, signal } = {}, token) =>
        request(`/search${toQueryString({ q, module, limit, sources: sources?.length ? sources.join(",") : undefined })}`, {
          signal,
          headers: withAuthHeaders(token),
        }),
    },
    blueprints: {
      // params (all optional): { moduleKey, kind, slim, schema } narrow the response; see apps/api/src/lib/blueprint-query.js.
      list: (token, params = {}) => {
        const query = new URLSearchParams();
        for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") query.set(key, Array.isArray(value) ? value.join(",") : String(value));
        const qs = query.toString();
        return request(`/blueprints${qs ? `?${qs}` : ""}`, { headers: withAuthHeaders(token) });
      },
    },
    collaboration: {
      listInvitations: (params, token) => request(`/collaboration/invitations${toQueryString(params)}`, { headers: withAuthHeaders(token) }),
      createInvitation: (data, token) => request('/collaboration/invitations', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data) }),
      acceptInvitation: (invitationToken, token) => request('/collaboration/invitations/accept', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ token: invitationToken }) }),
      revokeInvitation: (id, token) => request(`/collaboration/invitations/${encodeURIComponent(id)}`, { method: 'DELETE', headers: withAuthHeaders(token) }),
    },
    identity: {
      listCandidates: (token, query = null) =>
        request(`/identity/users/candidates${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      listUsers: (token, query = null) =>
        request(`/identity/users${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      getUser: (id, token) =>
        request(`/identity/users/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      getUserSession: (id, token) =>
        request(`/identity/users/${encodeURIComponent(id)}/session`, {
          headers: withAuthHeaders(token),
        }),
      updateMembership: (userId, membershipId, data, token) =>
        request(
          `/identity/users/${encodeURIComponent(userId)}/memberships/${encodeURIComponent(membershipId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      createMembership: (userId, data, token) =>
        request(`/identity/users/${encodeURIComponent(userId)}/memberships`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listCompanyOptions: (token) =>
        request("/identity/companies-options", { headers: withAuthHeaders(token) }),
      listRoleMembers: (roleId, token) =>
        request(`/identity/roles/${encodeURIComponent(roleId)}/members`, {
          headers: withAuthHeaders(token),
        }),
      updateUser: (id, data, token) =>
        request(`/identity/users/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setUserPassword: (id, password, token) =>
        request(`/identity/users/${encodeURIComponent(id)}/password`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ password }),
        }),
      sendUserPasswordReset: (id, token) =>
        request(`/identity/users/${encodeURIComponent(id)}/send-password-reset`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      setUsersEnabled: (ids, enabled, token) =>
        request("/identity/users/bulk/enabled", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids, enabled }),
        }),
      deleteUsersBulk: (ids, token) =>
        request("/identity/users/bulk", {
          method: "DELETE",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
      exportUsersExcel: (ids, token) =>
        requestBlob("/identity/users/export/excel", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
      exportUsersPdf: (ids, token) =>
        requestBlob("/identity/users/export/pdf", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
      uploadUserAvatar: (id, file, token) => {
        const formData = new FormData();
        formData.append("avatar", file);
        return request(`/identity/users/${encodeURIComponent(id)}/avatar`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        });
      },
      getUserAvatarSignedUrl: (id, token, options = {}) =>
        request(`/identity/users/${encodeURIComponent(id)}/avatar/signed-url${toQueryString({ variant: options.variant })}`, {
          headers: withAuthHeaders(token),
        }),
      listRoles: (token, options = {}) =>
        request(`/identity/roles${toQueryString({ scope: options.scope })}`, { headers: withAuthHeaders(token) }),
      createRole: (data, token) =>
        request("/identity/roles", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateRole: (id, data, token) =>
        request(`/identity/roles/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setRoleEnabled: (id, enabled, token) =>
        request(`/identity/roles/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listPermissions: (token) =>
        request("/identity/permissions", { headers: withAuthHeaders(token) }),
      setRolePermissions: (id, permissionKeys, token) =>
        request(`/identity/roles/${encodeURIComponent(id)}/permissions`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ permissionKeys }),
        }),
      // Additive per-user permission grants (ALLOW-only).
      getUserPermissionGrants: (userId, token) =>
        request(`/identity/users/${encodeURIComponent(userId)}/permission-grants`, {
          headers: withAuthHeaders(token),
        }),
      setUserPermissionGrants: (userId, data, token) =>
        request(`/identity/users/${encodeURIComponent(userId)}/permission-grants`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      createUser: (data, token) =>
        request("/identity/users", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteUser: (id, token) =>
        request(`/identity/users/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      deleteRole: (id, token) =>
        request(`/identity/roles/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
    },
    hr: {
      listDepartments: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.enabled !== undefined) {
          params.set("enabled", String(options.enabled));
        }
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/hr/departments?${query}` : "/hr/departments";
        return request(path, { headers: withAuthHeaders(token) });
      },
      createDepartment: (data, token) =>
        request("/hr/departments", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateDepartment: (id, data, token) =>
        request(`/hr/departments/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setDepartmentEnabled: (id, enabled, token) =>
        request(`/hr/departments/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listJobTitles: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.enabled !== undefined) {
          params.set("enabled", String(options.enabled));
        }
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/hr/job-titles?${query}` : "/hr/job-titles";
        return request(path, { headers: withAuthHeaders(token) });
      },
      createJobTitle: (data, token) =>
        request("/hr/job-titles", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateJobTitle: (id, data, token) =>
        request(`/hr/job-titles/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setJobTitleEnabled: (id, enabled, token) =>
        request(`/hr/job-titles/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      getOrgChart: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.rootEmployeeId) {
          params.set("rootEmployeeId", options.rootEmployeeId);
        }
        if (options.enabled !== undefined) {
          params.set("enabled", String(options.enabled));
        }
        const query = params.toString();
        const path = query ? `/hr/org-chart?${query}` : "/hr/org-chart";
        return request(path, { headers: withAuthHeaders(token) });
      },
      listEmployees: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.status) params.set("status", options.status);
        if (options.enabled !== undefined) {
          params.set("enabled", String(options.enabled));
        }
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/hr/employees?${query}` : "/hr/employees";
        return request(path, { headers: withAuthHeaders(token) });
      },
      getEmployee: (id, token) =>
        request(`/hr/employees/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      createEmployee: (data, token) =>
        request("/hr/employees", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateEmployee: (id, data, token) =>
        request(`/hr/employees/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setEmployeeEnabled: (id, enabled, token) =>
        request(`/hr/employees/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      getEmployeeAudit: (id, token, options = {}) => {
        const params = new URLSearchParams();
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query
          ? `/hr/employees/${encodeURIComponent(id)}/audit?${query}`
          : `/hr/employees/${encodeURIComponent(id)}/audit`;
        return request(path, { headers: withAuthHeaders(token) });
      },
      listUserOptions: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/hr/user-options?${query}` : "/hr/user-options";
        return request(path, { headers: withAuthHeaders(token) });
      },
      exportEmployeesExcel: (ids, token) => {
        const query = ids?.length ? `?ids=${ids.join(",")}` : "";
        return requestBlob(`/hr/employees/export${query}`, {
          headers: withAuthHeaders(token),
        });
      },
      exportEmployeesPdf: (ids, token) => {
        const query = ids?.length ? `?ids=${ids.join(",")}` : "";
        return requestBlob(`/hr/employees/export/pdf${query}`, {
          headers: withAuthHeaders(token),
        });
      },
    },
    help: {
      listModules: (token) =>
        request("/help/modules", { headers: withAuthHeaders(token) }),
      getModuleHelp: (moduleKey, token) =>
        request(`/help/modules/${encodeURIComponent(moduleKey)}`, { headers: withAuthHeaders(token) }),
      resolveHelp: (path, token) =>
        request(`/help/resolve?path=${encodeURIComponent(path)}`, { headers: withAuthHeaders(token) }),
      searchHelp: (query, token) =>
        request(`/help/search?q=${encodeURIComponent(query)}`, { headers: withAuthHeaders(token) }),
      getAssistantStatus: (token) =>
        request("/help/assistant/status", { headers: withAuthHeaders(token) }),
      askAssistant: ({ path, question, history }, token) =>
        request("/help/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...withAuthHeaders(token) },
          body: JSON.stringify({ path, question, history }),
        }),
    },
    contacts: {
      list: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/contacts?${query}` : "/contacts";
        return request(path, { headers: withAuthHeaders(token) });
      },
      picker: (token, options = {}) => {
        const params = new URLSearchParams();
        if (options.q) params.set("q", options.q);
        if (options.limit) params.set("limit", String(options.limit));
        const query = params.toString();
        const path = query ? `/contacts/picker?${query}` : "/contacts/picker";
        return request(path, { headers: withAuthHeaders(token) });
      },
      create: (data, token) =>
        request("/contacts", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getById: (id, token) =>
        request(`/contacts/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      getProfile: (id, token) =>
        request(`/contacts/${encodeURIComponent(id)}/profile`, { headers: withAuthHeaders(token) }),
      getActivity: (id, options = {}, token) =>
        request(
          `/contacts/${encodeURIComponent(id)}/activity${toQueryString({ module: options.module, limit: options.limit })}`,
          { headers: withAuthHeaders(token) },
        ),
      findDuplicates: (criteria = {}, token) =>
        request(`/contacts/duplicates${toQueryString(criteria)}`, { headers: withAuthHeaders(token) }),
      listTags: (q, token) =>
        request(`/contacts/tags${toQueryString({ q })}`, { headers: withAuthHeaders(token) }),
      getSummary: (token) =>
        request("/contacts/summary", { headers: withAuthHeaders(token) }),
      uploadAvatar: (id, file, token) => {
        const formData = new FormData();
        formData.append("avatar", file);
        return request(`/contacts/${encodeURIComponent(id)}/avatar`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        });
      },
      removeAvatar: (id, token) =>
        request(`/contacts/${encodeURIComponent(id)}/avatar`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      update: (id, data, token) =>
        request(`/contacts/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setEnabled: (id, enabled, token) =>
        request(`/contacts/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      delete: (id, token) =>
        request(`/contacts/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      setContactsEnabled: (ids, enabled, token) =>
        request("/contacts/bulk/enabled", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids, enabled }),
        }),
      deleteContactsBulk: (ids, token) =>
        request("/contacts/bulk", {
          method: "DELETE",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
      exportContactsExcel: (ids, token) =>
        requestBlob("/contacts/export/excel", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
      exportContactsPdf: (ids, token) =>
        requestBlob("/contacts/export/pdf", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
    },
    files: {
      createDocument: (data, token) => request('/files/documents', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      getAccess: (id, token) => request(`/files/${encodeURIComponent(id)}/access`, { headers: withAuthHeaders(token), onlineOnly: true }),
      updateAccess: (id, data, token) => request(`/files/${encodeURIComponent(id)}/access`, { method: 'PATCH', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      accessMembers: (id, q, token) => request(`/files/${encodeURIComponent(id)}/members${toQueryString({ q })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
      invitations: (page, token) => request(`/files/invitations${toQueryString({ page })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
      respondInvitation: (id, accept, token) => request(`/files/invitations/${encodeURIComponent(id)}/respond`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ accept }), onlineOnly: true }),
      listLinks: (id, token) => request(`/files/${encodeURIComponent(id)}/links`, { headers: withAuthHeaders(token), onlineOnly: true }),
      createLink: (id, data, token) => request(`/files/${encodeURIComponent(id)}/links`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      revokeLink: (id, linkId, token) => request(`/files/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}/revoke`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }),
      getPublic: (linkToken) => request(`/public/files/${encodeURIComponent(linkToken)}`, { onlineOnly: true }),
      getPublicFolder: (linkToken, folderId) => request(`/public/folders/${encodeURIComponent(linkToken)}${toQueryString({ folder: folderId })}`, { onlineOnly: true }),
      folders: {
        tree: (token, signal) => request('/files/folders', { headers: withAuthHeaders(token), onlineOnly: true, signal }),
        records: (moduleKey, token) => request(`/files/folders/records${toQueryString({ moduleKey })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
        members: (id, token) => request(`/files/folders/${encodeURIComponent(id)}/members`, { headers: withAuthHeaders(token), onlineOnly: true }),
        memberCandidates: (id, q, token) => request(`/files/folders/${encodeURIComponent(id)}/candidates${toQueryString({ q })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
        addMembers: (id, userIds, token) => request(`/files/folders/${encodeURIComponent(id)}/members`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ userIds }), onlineOnly: true }),
        removeMember: (id, userId, token) => request(`/files/folders/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }),
        create: (data, token) => request('/files/folders', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        update: (id, data, token) => request(`/files/folders/${encodeURIComponent(id)}`, { method: 'PATCH', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        remove: (id, token) => request(`/files/folders/${encodeURIComponent(id)}`, { method: 'DELETE', headers: withAuthHeaders(token), onlineOnly: true }),
        moveFiles: (data, token) => request('/files/folders/move-files', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        listLinks: (id, token) => request(`/files/folders/${encodeURIComponent(id)}/links`, { headers: withAuthHeaders(token), onlineOnly: true }),
        createLink: (id, data, token) => request(`/files/folders/${encodeURIComponent(id)}/links`, { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        revokeLink: (id, linkId, token) => request(`/files/folders/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}/revoke`, { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }),
      },
      // Papelera: items = { fileIds, folderIds }.
      trash: {
        folders: (token) => request('/files/folders/trash', { headers: withAuthHeaders(token), onlineOnly: true }),
        move: (items, token) => request('/files/trash', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(items), onlineOnly: true }),
        restore: (items, token) => request('/files/trash/restore', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(items), onlineOnly: true }),
        purge: (items, token) => request('/files/trash/purge', { method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify(items), onlineOnly: true }),
        empty: (token) => request('/files/trash/empty', { method: 'POST', headers: withAuthHeaders(token), onlineOnly: true }),
      },
      officeStatus: (token) => request('/files/office/status', { headers: withAuthHeaders(token) }),
      downloadOfficeFile: (id, token) => requestBlob(`/files/${encodeURIComponent(id)}/office/download`, { headers: withAuthHeaders(token) }),
      createOfficeSession: (id, mode = 'auto', token) => request(`/files/${encodeURIComponent(id)}/office/session`, {
        method: 'POST', headers: withAuthHeaders(token), body: JSON.stringify({ mode }), onlineOnly: true,
      }),
      upload: (formData, token, { onProgress, signal } = {}) => {
        if (!onProgress || typeof XMLHttpRequest === "undefined") {
          return request("/files/upload", { method: "POST", headers: withAuthHeaders(token), body: formData });
        }
        // fetch has no upload progress events; XHR does.
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("POST", `${baseUrl}/files/upload`);
          for (const [k, v] of Object.entries(withAuthHeaders(token) ?? {})) xhr.setRequestHeader(k, v);
          const cancelled = () => Object.assign(new Error("Carga cancelada"), { name: "AbortError" });
          if (signal?.aborted) return reject(cancelled());
          signal?.addEventListener("abort", () => xhr.abort(), { once: true });
          xhr.onabort = () => reject(cancelled());
          xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
          xhr.onerror = () => reject(new Error("Error de red al subir el archivo"));
          xhr.onload = () => {
            let body = null;
            try { body = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch {}
            if (xhr.status >= 200 && xhr.status < 300) return resolve(body);
            const err = new Error(body?.error?.message ?? body?.error ?? xhr.responseText ?? `Runly API error ${xhr.status}`);
            err.status = xhr.status;
            err.details = body;
            reject(err);
          };
          xhr.send(formData);
        });
      },
      replaceImage: (id, file, token) => postImageEdit("replace", id, file, token),
      copyImage: (id, file, token) => postImageEdit("copy", id, file, token),
      list: (params = {}, token, { signal } = {}) => {
        const search = new URLSearchParams();
        for (const [key, value] of Object.entries(params)) {
          if (value === undefined || value === null || value === "") continue;
          search.set(key, String(value));
        }
        const query = search.toString();
        return request(query ? `/files?${query}` : "/files", {
          headers: withAuthHeaders(token),
          signal,
        });
      },
      get: (id, token) =>
        request(`/files/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      getSignedUrl: (id, token, options = {}) =>
        request(`/files/${encodeURIComponent(id)}/signed-url${toQueryString({ variant: options.variant })}`, {
          headers: withAuthHeaders(token),
        }),
      // options.variant: resized copy for images ("card", "preview", ...).
      batchSignedUrls: (fileIds, token, options = {}) =>
        request("/files/batch-signed-urls", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ fileIds, ...(options.variant ? { variant: options.variant } : {}) }),
        }),
      rename: (id, data, token) =>
        request(`/files/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      // A ZIP comes back as an API path streamed by the server; expose it as an absolute signedUrl like before.
      bulkDownload: async (payload, token) => {
        const response = await request("/files/bulk-download", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        });
        if (response?.data?.path) response.data.signedUrl = new URL(`${baseUrl}${response.data.path}`, globalThis.location?.href).href;
        return response;
      },
      setEnabled: (id, enabled, token) =>
        request(`/files/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      delete: (id, token) =>
        request(`/files/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      setCover: (id, token) =>
        request(`/files/${encodeURIComponent(id)}/cover`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      reorder: (items, token) =>
        request("/files/reorder", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
    },
    ledger: {
      listAccounts: (token, options = {}) =>
        request(`/ledger/accounts${toQueryString(options)}`, {
          headers: withAuthHeaders(token),
        }),
      createAccount: (data, token) =>
        request("/ledger/accounts", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getAccount: (id, token) =>
        request(`/ledger/accounts/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      updateAccount: (id, data, token) =>
        request(`/ledger/accounts/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setAccountEnabled: (id, enabled, token) =>
        request(`/ledger/accounts/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listAccountTransactions: (id, token, query = {}) =>
        request(
          `/ledger/accounts/${encodeURIComponent(id)}/transactions${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      createTransaction: (id, data, token) =>
        request(`/ledger/accounts/${encodeURIComponent(id)}/transactions`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTransaction: (accountId, txId, data, token) =>
        request(
          `/ledger/accounts/${encodeURIComponent(accountId)}/transactions/${encodeURIComponent(txId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      setTransactionEnabled: (accountId, txId, enabled, token) =>
        request(
          `/ledger/accounts/${encodeURIComponent(accountId)}/transactions/${encodeURIComponent(txId)}/enabled`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify({ enabled }),
          },
        ),
      getAccountSummary: (id, token, query = {}) =>
        request(
          `/ledger/accounts/${encodeURIComponent(id)}/summary${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      listCategories: (token, query = {}) =>
        request(`/ledger/categories${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      createCategory: (data, token) =>
        request("/ledger/categories", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCategory: (id, data, token) =>
        request(`/ledger/categories/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setCategoryEnabled: (id, enabled, token) =>
        request(`/ledger/categories/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listTypes: (token, query = {}) =>
        request(`/ledger/types${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      createType: (data, token) =>
        request("/ledger/types", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateType: (id, data, token) =>
        request(`/ledger/types/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setTypeEnabled: (id, enabled, token) =>
        request(`/ledger/types/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      previewImport: (accountId, payload, token) =>
        request(
          `/ledger/accounts/${encodeURIComponent(accountId)}/import/preview`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(payload ?? {}),
          },
        ),
      commitImport: (accountId, payload, token) =>
        request(
          `/ledger/accounts/${encodeURIComponent(accountId)}/import/commit`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(payload ?? {}),
          },
        ),
      exportAccountXlsx: (id, token, query = {}) =>
        requestBlob(
          `/ledger/accounts/${encodeURIComponent(id)}/export/xlsx${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      exportAccountCsv: (id, token, query = {}) =>
        requestBlob(
          `/ledger/accounts/${encodeURIComponent(id)}/export/csv${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      exportAccountPdf: (id, token, query = {}) =>
        requestBlob(
          `/ledger/accounts/${encodeURIComponent(id)}/export/pdf${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
    },
    pfm: {
      listWallets: (token) =>
        request("/pfm/wallets", { headers: withAuthHeaders(token) }),
      getWallet: (id, token) =>
        request(`/pfm/wallets/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
      createWallet: (data, token) =>
        request("/pfm/wallets", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateWallet: (id, data, token) =>
        request(`/pfm/wallets/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setWalletEnabled: (id, enabled, token) =>
        request(`/pfm/wallets/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listWalletMembers: (id, token) =>
        request(`/pfm/wallets/${encodeURIComponent(id)}/members`, {
          headers: withAuthHeaders(token),
        }),
      upsertWalletMember: (id, data, token) =>
        request(`/pfm/wallets/${encodeURIComponent(id)}/members`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      removeWalletMember: (id, userId, token) =>
        request(
          `/pfm/wallets/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      listCategories: (token, query = {}) =>
        request(`/pfm/categories${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      createCategory: (data, token) =>
        request("/pfm/categories", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCategory: (id, data, token) =>
        request(`/pfm/categories/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setCategoryEnabled: (id, enabled, token) =>
        request(`/pfm/categories/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listWalletMovements: (walletId, token, query = {}) =>
        request(
          `/pfm/wallets/${encodeURIComponent(walletId)}/movements${toQueryString(query)}`,
          {
            headers: withAuthHeaders(token),
          },
        ),
      createWalletMovement: (walletId, data, token) =>
        request(`/pfm/wallets/${encodeURIComponent(walletId)}/movements`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      adjustWalletBalance: (walletId, data, token) =>
        request(`/pfm/wallets/${encodeURIComponent(walletId)}/adjust`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateMovement: (movementId, data, token) =>
        request(`/pfm/movements/${encodeURIComponent(movementId)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setMovementEnabled: (movementId, enabled, token) =>
        request(`/pfm/movements/${encodeURIComponent(movementId)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      confirmMovement: (movementId, amount, token) =>
        request(`/pfm/movements/${encodeURIComponent(movementId)}/confirm`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(amount === undefined ? {} : { amount }),
        }),
      skipMovement: (movementId, token) =>
        request(`/pfm/movements/${encodeURIComponent(movementId)}/skip`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      enrichLedgerMovement: (walletId, ltxId, data, token) =>
        request(
          `/pfm/wallets/${encodeURIComponent(walletId)}/ledger-movements/${encodeURIComponent(ltxId)}/enrichment`,
          {
            method: "PUT",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      getSummary: (token, query = {}) =>
        request(`/pfm/summary${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      listRecurringRules: (token) =>
        request("/pfm/recurring", { headers: withAuthHeaders(token) }),
      createRecurringRule: (data, token) =>
        request("/pfm/recurring", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateRecurringRule: (id, data, token) =>
        request(`/pfm/recurring/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setRecurringRuleEnabled: (id, enabled, token) =>
        request(`/pfm/recurring/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listUpcoming: (token, query = {}) =>
        request(`/pfm/upcoming${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      listReceipts: (token) =>
        request("/pfm/receipts", { headers: withAuthHeaders(token) }),
      getReceipt: (id, token) =>
        request(`/pfm/receipts/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
      uploadReceipt: (formData, token) =>
        request("/pfm/receipts", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        }),
      confirmReceipt: (id, data, token) =>
        request(`/pfm/receipts/${encodeURIComponent(id)}/confirm`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      retryReceipt: (id, token) =>
        request(`/pfm/receipts/${encodeURIComponent(id)}/retry`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      listBudgets: (token, query = {}) =>
        request(`/pfm/budgets${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      createBudget: (data, token) =>
        request("/pfm/budgets", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateBudget: (id, data, token) =>
        request(`/pfm/budgets/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setBudgetEnabled: (id, enabled, token) =>
        request(`/pfm/budgets/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      listGoals: (token) => request("/pfm/goals", { headers: withAuthHeaders(token) }),
      createGoal: (data, token) =>
        request("/pfm/goals", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateGoal: (id, data, token) =>
        request(`/pfm/goals/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      setGoalEnabled: (id, enabled, token) =>
        request(`/pfm/goals/${encodeURIComponent(id)}/enabled`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ enabled }),
        }),
      contributeGoal: (id, amount, token) =>
        request(`/pfm/goals/${encodeURIComponent(id)}/contribute`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ amount }),
        }),
    },
    catalog: {
      // Products
      listProducts: (token, options = {}) =>
        request(`/catalog/products${toQueryString(options)}`, {
          headers: withAuthHeaders(token),
        }),
      getProductStats: (token) =>
        request("/catalog/products/stats", {
          headers: withAuthHeaders(token),
        }),
      getProduct: (id, token) =>
        request(`/catalog/products/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      createProduct: (data, token, options) => catalogCreate('/catalog/products',data,token,options),
      updateProduct: (id, data, token, options) => catalogPatch(`/catalog/products/${encodeURIComponent(id)}`,data,token,options),
      deleteProduct: (id, token) =>
        request(`/catalog/products/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      publishProduct: (id, token) =>
        request(`/catalog/products/${encodeURIComponent(id)}/publish`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      unpublishProduct: (id, token) =>
        request(`/catalog/products/${encodeURIComponent(id)}/unpublish`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      // Options
      listOptions: (productId, token) =>
        request(`/catalog/products/${encodeURIComponent(productId)}/options`, {
          headers: withAuthHeaders(token),
        }),
      createOption: (productId, data, token) =>
        request(`/catalog/products/${encodeURIComponent(productId)}/options`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateOption: (productId, optionId, data, token) =>
        request(
          `/catalog/products/${encodeURIComponent(productId)}/options/${encodeURIComponent(optionId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteOption: (productId, optionId, token) =>
        request(
          `/catalog/products/${encodeURIComponent(productId)}/options/${encodeURIComponent(optionId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      // Variants
      listVariants: (productId, token) =>
        request(`/catalog/products/${encodeURIComponent(productId)}/variants`, {
          headers: withAuthHeaders(token),
        }),
      createVariant: (productId, data, token, options) => catalogCreate(`/catalog/products/${encodeURIComponent(productId)}/variants`,data,token,options),
      updateVariant: (productId, variantId, data, token, options) => catalogPatch(`/catalog/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,data,token,options,`/catalog/products/${encodeURIComponent(productId)}`,variantId),
      deleteVariant: (productId, variantId, token) =>
        request(
          `/catalog/products/${encodeURIComponent(productId)}/variants/${encodeURIComponent(variantId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      // Stock
      recordStockMovement: (productId, data, token) =>
        request(
          `/catalog/products/${encodeURIComponent(productId)}/stock-movements`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      listStockMovements: (productId, token, options = {}) =>
        request(
          `/catalog/products/${encodeURIComponent(productId)}/stock-movements${toQueryString(options)}`,
          { headers: withAuthHeaders(token) },
        ),
      // Categories
      listCategories: (token, options = {}) =>
        request(`/catalog/categories${toQueryString(options)}`, {
          headers: withAuthHeaders(token),
        }),
      createCategory: (data, token) =>
        request("/catalog/categories", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCategory: (id, data, token) =>
        request(`/catalog/categories/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteCategory: (id, token) =>
        request(`/catalog/categories/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
    },
    pos: {
      deviceLinks: {
        list: (token) => request("/pos/device-links", { headers: withAuthHeaders(token) }),
        create: (data, token) =>
          request("/pos/device-links", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        approve: (id, code, token) =>
          request(`/pos/device-links/${encodeURIComponent(id)}/approve`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify({ code }) }),
        reset: (id, token) =>
          request(`/pos/device-links/${encodeURIComponent(id)}/reset`, { method: "POST", headers: withAuthHeaders(token) }),
        revoke: (id, token) =>
          request(`/pos/device-links/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      },
      operatorPins: {
        list: (token) => request("/pos/operator-pins", { headers: withAuthHeaders(token) }),
        set: (userId, pin, token) =>
          request(`/pos/operator-pins/${encodeURIComponent(userId)}`, { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify({ pin }) }),
        remove: (userId, token) =>
          request(`/pos/operator-pins/${encodeURIComponent(userId)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      },
      // Public: a register opened from a link (no user session).
      device: {
        info: (link) => request(`/public/pos/devices/${encodeURIComponent(link)}`),
        pair: (link, label) =>
          request(`/public/pos/devices/${encodeURIComponent(link)}/pair`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label }) }),
        pairStatus: (link, secret) =>
          request(`/public/pos/devices/${encodeURIComponent(link)}/pair${toQueryString({ secret })}`),
        operator: (link, deviceToken, pin) =>
          request(`/public/pos/devices/${encodeURIComponent(link)}/operator`, { method: "POST", headers: { "Content-Type": "application/json", "X-Pos-Device-Token": deviceToken }, body: JSON.stringify({ pin }) }),
      },
      appointments: {
        list: (query, token) =>
          request(`/pos/appointments${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
        get: (id, token) =>
          request(`/pos/appointments/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
        create: (data, token) =>
          request("/pos/appointments", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        update: (id, data, token) =>
          request(`/pos/appointments/${encodeURIComponent(id)}`, { method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        setStatus: (id, data, token) =>
          request(`/pos/appointments/${encodeURIComponent(id)}/status`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
      },
      // Outlets on the Booking Engine (runly.bookings phase 5): activation per outlet and kind.
      bookings: {
        links: (outletId, token) => request(`/pos/bookings/links${toQueryString({ outletId })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
        preview: (data, token) => request("/pos/bookings/links/preview", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        activate: (data, token) => request("/pos/bookings/links/activate", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        rollback: (data, token) => request("/pos/bookings/links/rollback", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data), onlineOnly: true }),
        professionals: (outletId, token) => request(`/pos/bookings/professionals${toQueryString({ outletId })}`, { headers: withAuthHeaders(token), onlineOnly: true }),
        tables: (query, token) => request(`/pos/reservations/tables${toQueryString(query)}`, { headers: withAuthHeaders(token), onlineOnly: true }),
      },
      setup: (data, token) =>
        request("/pos/setup", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getSettings: (token) =>
        request("/pos/settings", { headers: withAuthHeaders(token) }),
      updateSettings: (data, token) =>
        request("/pos/settings", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      // Administración: branches ("outlets"), registers ("terminals") and "payment-methods", with what is off or recoverable.
      places: {
        list: (token) => request("/pos/places", { headers: withAuthHeaders(token) }),
        deletion: (kind, id, token) =>
          request(`/pos/places/${kind}/${encodeURIComponent(id)}/deletion`, { headers: withAuthHeaders(token) }),
        remove: (kind, id, data, token) =>
          request(`/pos/places/${kind}/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        restore: (kind, id, token) =>
          request(`/pos/places/${kind}/${encodeURIComponent(id)}/restore`, { method: "POST", headers: withAuthHeaders(token) }),
      },
      listOutlets: (token) =>
        request("/pos/outlets", { headers: withAuthHeaders(token) }),
      createOutlet: (data, token) =>
        request("/pos/outlets", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateOutlet: (id, data, token) =>
        request(`/pos/outlets/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listTerminals: (token) =>
        request("/pos/terminals", { headers: withAuthHeaders(token) }),
      createTerminal: (data, token) =>
        request("/pos/terminals", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTerminal: (id, data, token) =>
        request(`/pos/terminals/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listPaymentMethods: (token) =>
        request("/pos/payment-methods", { headers: withAuthHeaders(token) }),
      createPaymentMethod: (data, token) =>
        request("/pos/payment-methods", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updatePaymentMethod: (id, data, token) =>
        request(`/pos/payment-methods/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      openSession: (data, token) =>
        request("/pos/sessions/open", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getCurrentSession: (query, token) =>
        request(`/pos/sessions/current${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      listSessions: (query, token) =>
        request(`/pos/sessions${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      getSession: (id, token) =>
        request(`/pos/sessions/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      addCashMovement: (id, data, token) =>
        request(`/pos/sessions/${encodeURIComponent(id)}/cash-movements`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getExpectedCashAmount: (id, token) =>
        request(`/pos/sessions/${encodeURIComponent(id)}/expected-cash`, {
          headers: withAuthHeaders(token),
        }),
      closeSession: (id, data, token) =>
        request(`/pos/sessions/${encodeURIComponent(id)}/close`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listWaiterShifts: (query, token) =>
        request(`/pos/waiter-shifts${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      currentWaiterShift: (query, token) =>
        request(`/pos/waiter-shifts/current${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      openWaiterShift: (data, token) =>
        request("/pos/waiter-shifts/open", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      closeWaiterShift: (id, data, token) =>
        request(`/pos/waiter-shifts/${encodeURIComponent(id)}/close`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listOrders: (query, token) =>
        request(`/pos/orders${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      createOrder: (data, token) =>
        request("/pos/orders", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getOrder: (id, token) =>
        request(`/pos/orders/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      updateOrder: (id, data, token) =>
        request(`/pos/orders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      addGuest: (orderId, data, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/guests`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      addOrderLine: (orderId, data, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/lines`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateOrderLine: (orderId, lineId, data, token) =>
        request(
          `/pos/orders/${encodeURIComponent(orderId)}/lines/${encodeURIComponent(lineId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteOrderLine: (orderId, lineId, token) =>
        request(
          `/pos/orders/${encodeURIComponent(orderId)}/lines/${encodeURIComponent(lineId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      addPayment: (orderId, data, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/payments`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      sendToKitchen: (orderId, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/send-to-kitchen`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      cancelOrder: (orderId, data, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/cancel`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data ?? {}),
        }),
      reprintReceipt: (orderId, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/receipts/reprint`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      listFloors: (query, token) =>
        request(`/pos/floors${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      createFloor: (data, token) =>
        request("/pos/floors", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getFloor: (id, query, token) =>
        request(`/pos/floors/${encodeURIComponent(id)}${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      updateFloor: (id, data, token) =>
        request(`/pos/floors/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      publishFloor: (id, token) =>
        request(`/pos/floors/${encodeURIComponent(id)}/publish`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      saveFloorLayout: (id, data, token) =>
        request(`/pos/floors/${encodeURIComponent(id)}/layout`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      createTable: (data, token) =>
        request("/pos/tables", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTable: (tableId, data, token) =>
        request(`/pos/tables/${encodeURIComponent(tableId)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTableStatus: (tableId, data, token) =>
        request(`/pos/tables/${encodeURIComponent(tableId)}/status`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      assignOrderWaiter: (orderId, data, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/waiter`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      claimOrder: (orderId, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/claim`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      getOrderSeatTotals: (orderId, token) =>
        request(`/pos/orders/${encodeURIComponent(orderId)}/seat-totals`, {
          headers: withAuthHeaders(token),
        }),
      assignTableWaiter: (tableId, data, token) =>
        request(`/pos/tables/${encodeURIComponent(tableId)}/waiter`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getActiveMap: (query, token) =>
        request(`/pos/tables/active-map${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      listReservations: (query, token) =>
        request(`/pos/reservations${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      // Never queued offline: the Booking Engine confirms a time only online.
      createReservation: (data, token) =>
        request("/pos/reservations", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
          onlineOnly: true,
        }),
      getReservation: (id, token) =>
        request(`/pos/reservations/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      updateReservation: (id, data, token) =>
        request(`/pos/reservations/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
          onlineOnly: true,
        }),
      seatReservation: (id, data, token) =>
        request(`/pos/reservations/${encodeURIComponent(id)}/seat`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      listStations: (query, token) =>
        request(`/pos/stations${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      createStation: (data, token) =>
        request("/pos/stations", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateStation: (id, data, token) =>
        request(`/pos/stations/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      removeStation: (id, token) =>
        request(`/pos/stations/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      listStationTickets: (stationId, query, token) =>
        request(`/pos/stations/${encodeURIComponent(stationId)}/tickets${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      updateTicketStatus: (ticketId, data, token) =>
        request(`/pos/kitchen/tickets/${encodeURIComponent(ticketId)}/status`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTicketLineStatus: (ticketId, lineId, data, token) =>
        request(
          `/pos/kitchen/tickets/${encodeURIComponent(ticketId)}/lines/${encodeURIComponent(lineId)}/status`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      listProductModifierGroups: (productId, query, token) =>
        request(`/pos/products/${encodeURIComponent(productId)}/modifier-groups${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      listModifierGroups: (query, token) =>
        request(`/pos/modifier-groups${toQueryString(query)}`, { headers: withAuthHeaders(token) }),
      createModifierGroup: (productId, data, token) =>
        request(`/pos/products/${encodeURIComponent(productId)}/modifier-groups`, {
          method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data),
        }),
      updateModifierGroup: (id, data, token) =>
        request(`/pos/modifier-groups/${encodeURIComponent(id)}`, {
          method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify(data),
        }),
      createModifierOption: (groupId, data, token) =>
        request(`/pos/modifier-groups/${encodeURIComponent(groupId)}/options`, {
          method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data),
        }),
      updateModifierOption: (id, data, token) =>
        request(`/pos/modifier-options/${encodeURIComponent(id)}`, {
          method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify(data),
        }),
      removeModifierGroup: (id, token) =>
        request(`/pos/modifier-groups/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      removeModifierOption: (id, token) =>
        request(`/pos/modifier-options/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      listProductConfigs: (token) =>
        request("/pos/product-configs", { headers: withAuthHeaders(token) }),
      updateProductConfig: (productId, data, token) =>
        request(`/pos/products/${encodeURIComponent(productId)}/config`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
    },
    notifications: {
      list: (token, query = {}) =>
        request(`/notifications${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      // Counters only (no rows): the bell's cheap read.
      summary: (token) => request("/notifications/summary", { headers: withAuthHeaders(token) }),
      getMyStatus: (token) => request("/profile/status", { headers: withAuthHeaders(token) }),
      setMyStatus: (token, data) =>
        request("/profile/status", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify(data ?? {}) }),
      getDnd: (token) => request("/notifications/dnd", { headers: withAuthHeaders(token) }),
      setDnd: (token, data) =>
        request("/notifications/dnd", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify(data ?? {}) }),
      statusLookup: (token, userIds) =>
        request(`/chat/status?userIds=${encodeURIComponent((userIds ?? []).join(","))}`, { headers: withAuthHeaders(token) }),
      getDigest: (token) =>
        request("/notifications/digest", { headers: withAuthHeaders(token) }),
      setDigest: (token, data) =>
        request("/notifications/digest", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      testDelivery: (token, channel) =>
        request("/notifications/test", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ channel }),
        }),
      deliveryHealth: (token, days) =>
        request(`/notifications/delivery-health${days ? `?days=${encodeURIComponent(days)}` : ""}`, {
          headers: withAuthHeaders(token),
        }),
      pushDiagnostics: (token) =>
        request("/notifications/push-diagnostics", {
          headers: withAuthHeaders(token),
        }),
      getWebPushPublicKey: (token) =>
        request("/notifications/subscriptions/webpush/public-key", {
          headers: withAuthHeaders(token),
        }),
      markRead: (token, id) =>
        request(`/notifications/${encodeURIComponent(id)}/read`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      markAllRead: (token) =>
        request("/notifications/read-all", {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      markReadBySource: (token, sourceType, sourceId) =>
        request("/notifications/read-by-source", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ sourceType, sourceId }),
        }),
      publish: (token, payload) =>
        request("/notifications/publish", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        }),
      subscribeWebPush: (token, payload) =>
        request("/notifications/subscriptions/webpush", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        }),
      unsubscribeWebPush: (token, id) =>
        request(
          `/notifications/subscriptions/webpush/${encodeURIComponent(id)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      subscribeFcm: (token, payload) =>
        request("/notifications/subscriptions/fcm", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        }),
      unsubscribeFcm: (token, id) =>
        request(
          `/notifications/subscriptions/fcm/${encodeURIComponent(id)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      listEvents: (token) =>
        request("/notifications/events", { headers: withAuthHeaders(token) }),
      listPreferences: (token) =>
        request("/notifications/preferences", {
          headers: withAuthHeaders(token),
        }),
      upsertPreference: (token, payload) =>
        request("/notifications/preferences", {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        }),
    },
    activity: {
      list: (query, token) =>
        request(`/activity${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      actors: (token) =>
        request("/activity/actors", { headers: withAuthHeaders(token) }),
      recent: (token, limit = 20) =>
        request(`/activity/recent${toQueryString({ limit })}`, {
          headers: withAuthHeaders(token),
        }),
      listForEntity: (entityType, entityId, token, limit = 50) =>
        request(
          `/activity/entity/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}${toQueryString({ limit })}`,
          { headers: withAuthHeaders(token) },
        ),
      publish: (payload, token) =>
        request("/activity", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(payload),
        }),
      subscribeToken: (token) =>
        request("/activity/subscribe-token", {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      exportExcel: (queryOrOptions, token) => {
        const body =
          queryOrOptions && Array.isArray(queryOrOptions.ids)
            ? { ids: queryOrOptions.ids, query: queryOrOptions.query ?? {} }
            : { query: queryOrOptions ?? {} };
        return requestBlob("/activity/export/excel", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(body),
        });
      },
      getRealtimeChannel: ({ supabase, companyId, onInsert }) => {
        if (!supabase || typeof supabase.channel !== "function") return null;
        if (!companyId) return null;
        const channel = supabase.channel(`activity:company:${companyId}`);
        channel.on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "activity",
            filter: `company_id=eq.${companyId}`,
          },
          (payload) => {
            if (typeof onInsert === "function") onInsert(payload.new);
          },
        );
        return channel;
      },
    },
    website: createWebsiteDomain({ request, withAuthHeaders }),
    growth: createGrowthDomain({
      request,
      requestBlob,
      withAuthHeaders,
      toQueryString,
    }),
    documents: createDocumentsDomain({
      request,
      requestBlob,
      withAuthHeaders,
      toQueryString,
    }),
    chat: createChatDomain(request, withAuthHeaders, toQueryString, requestBlob),
    calls: createCallsDomain(request, withAuthHeaders),
    calendar: {
      getGoogleStatus: (token) =>
        request("/calendar/google/status", {
          headers: withAuthHeaders(token),
        }),
      startGoogleConnect: (token) =>
        request("/calendar/google/connect/start", {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      finishGoogleConnect: (query, token) =>
        request(`/calendar/google/connect/callback${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      listGoogleCalendars: (token) =>
        request("/calendar/google/calendars", {
          headers: withAuthHeaders(token),
        }),
      listGoogleSources: (token) =>
        request("/calendar/google/sources", {
          headers: withAuthHeaders(token),
        }),
      saveGoogleSources: (data, token) =>
        request("/calendar/google/sources", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      disconnectGoogleCalendar: (token, { deleteEvents = false } = {}) =>
        request("/calendar/google/disconnect", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ deleteEvents }),
        }),
      listCalendars: (token) =>
        request("/calendar/calendars", { headers: withAuthHeaders(token) }),
      createCalendar: (data, token) =>
        request("/calendar/calendars", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCalendar: (id, data, token) =>
        request(`/calendar/calendars/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteCalendar: (id, token) =>
        request(`/calendar/calendars/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      shareCalendar: (calendarId, data, token) =>
        request(`/calendar/calendars/${encodeURIComponent(calendarId)}/share`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateShare: (calendarId, shareId, data, token) =>
        request(
          `/calendar/calendars/${encodeURIComponent(calendarId)}/share/${encodeURIComponent(shareId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteShare: (calendarId, shareId, token) =>
        request(
          `/calendar/calendars/${encodeURIComponent(calendarId)}/share/${encodeURIComponent(shareId)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      listEvents: (token, query = {}) => {
        const params = new URLSearchParams();
        if (query.start) params.set("start", query.start);
        if (query.end) params.set("end", query.end);
        if (query.source_module) params.set("source_module", query.source_module);
        if (query.source_entity_id) params.set("source_entity_id", query.source_entity_id);
        if (Array.isArray(query.calendar_ids)) {
          query.calendar_ids.forEach((id) => params.append("calendar_ids", id));
        }
        const qs = params.toString();
        return request(qs ? `/calendar/events?${qs}` : "/calendar/events", {
          headers: withAuthHeaders(token),
        });
      },
      getEvent: (id, token) =>
        request(`/calendar/events/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      createEvent: (data, token) =>
        request("/calendar/events", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateEvent: (id, data, token) =>
        request(`/calendar/events/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteEvent: (id, token) =>
        request(`/calendar/events/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      createReminder: (eventId, data, token) =>
        request(`/calendar/events/${encodeURIComponent(eventId)}/reminders`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteReminder: (eventId, reminderId, token) =>
        request(
          `/calendar/events/${encodeURIComponent(eventId)}/reminders/${encodeURIComponent(reminderId)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      importIcs: (formData, token) =>
        request("/calendar/ics-import", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: formData,
        }),
      listNotifications: (token, query = {}) =>
        request(`/calendar/notifications${toQueryString(query)}`, {
          headers: withAuthHeaders(token),
        }),
      markNotificationRead: (id, token) =>
        request(`/calendar/notifications/${encodeURIComponent(id)}/read`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      markAllNotificationsRead: (token) =>
        request("/calendar/notifications/read-all", {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
    },
    canvas: createCanvasDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    attendance: createAttendanceDomain({ request, withAuthHeaders, toQueryString }),
    lms: createLmsDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    bookings: createBookingsDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
    ticketing: createTicketingDomain({ request, withAuthHeaders, toQueryString }),
    connections: createConnectionsDomain({ request, withAuthHeaders, toQueryString }),
    trash: createTrashDomain({ request, withAuthHeaders, toQueryString }),
    offlineDevices: createOfflineDevicesDomain({ request, withAuthHeaders }),
    edgeCentral: createEdgeCentralDomain({ request, withAuthHeaders }),
    posCommercial: createPosCommercialDomain({ request, withAuthHeaders }),
    home: createHomeDomain({ request, requestBlob, withAuthHeaders, fetchImpl, baseUrl, assertCurrentCompany }),
    aiAdmin: createAiAdminDomain({ request, withAuthHeaders }),
    moduleCatalog: createModuleCatalogDomain({ request, withAuthHeaders }),
    projects: {
      listProjects: (token) =>
        request("/projects", { headers: withAuthHeaders(token) }),
      createProject: (data, token) =>
        request("/projects", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getProject: (id, token) =>
        request(`/projects/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      updateProject: (id, data, token) =>
        request(`/projects/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      archiveProject: (id, token) =>
        request(`/projects/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      listMembers: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/members`, {
          headers: withAuthHeaders(token),
        }),
      addMember: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/members`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateMember: (projectId, userId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      removeMember: (projectId, userId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      listStatuses: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/statuses`, {
          headers: withAuthHeaders(token),
        }),
      createStatus: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/statuses`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateStatus: (projectId, statusId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/statuses/${encodeURIComponent(statusId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteStatus: (projectId, statusId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/statuses/${encodeURIComponent(statusId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      reorderStatuses: (projectId, order, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/statuses/reorder`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify({ order }),
          },
        ),
      listTasks: (projectId, query, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks${toQueryString(query)}`,
          { headers: withAuthHeaders(token) },
        ),
      createTask: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getTask: (projectId, taskId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
          { headers: withAuthHeaders(token) },
        ),
      updateTask: (projectId, taskId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteTask: (projectId, taskId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      moveTask: (projectId, taskId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/move`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      listTaskAssignees: (projectId, taskId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignees`,
          { headers: withAuthHeaders(token) },
        ),
      addTaskAssignee: (projectId, taskId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignees`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      removeTaskAssignee: (projectId, taskId, userId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/assignees/${encodeURIComponent(userId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      listTaskComments: (projectId, taskId, query, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/comments${toQueryString(query)}`,
          { headers: withAuthHeaders(token) },
        ),
      createTaskComment: (projectId, taskId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/comments`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      updateTaskComment: (projectId, taskId, commentId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/comments/${encodeURIComponent(commentId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteTaskComment: (projectId, taskId, commentId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/comments/${encodeURIComponent(commentId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      toggleTaskCommentReaction: (projectId, taskId, commentId, emoji, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/comments/${encodeURIComponent(commentId)}/reactions`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify({ emoji }),
          },
        ),
      listTaskAttachments: (projectId, taskId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/attachments`,
          { headers: withAuthHeaders(token) },
        ),
      addTaskAttachment: (projectId, taskId, data, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/attachments`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteTaskAttachment: (projectId, taskId, fileAssetId, token) =>
        request(
          `/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/attachments/${encodeURIComponent(fileAssetId)}`,
          { method: "DELETE", headers: withAuthHeaders(token) },
        ),
      bulkUpdateTasks: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/bulk`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      bulkDeleteTasks: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/bulk`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      // Gantt: tasks with dates + every dependency in one call; reschedule moves the dates
      // (and, with pushDependentsBy days, the tasks that depend on it).
      getWorkload: (projectId, params, token) => {
        const query = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v)).toString()
        return request(`/projects/${encodeURIComponent(projectId)}/workload${query ? `?${query}` : ""}`, { headers: withAuthHeaders(token) })
      },
      setMemberCapacity: (projectId, userId, weeklyCapacityMinutes, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}/capacity`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ weeklyCapacityMinutes }),
        }),
      getOverview: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/overview`, { headers: withAuthHeaders(token) }),
      getTaskProject: (taskId, token) =>
        request(`/projects/tasks/${encodeURIComponent(taskId)}/project`, { headers: withAuthHeaders(token) }),
      getGantt: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/gantt`, { headers: withAuthHeaders(token) }),
      rescheduleTask: (projectId, taskId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/reschedule`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      // time tracking
      listTaskTime: (projectId, taskId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/time`, { headers: withAuthHeaders(token) }),
      addTaskTime: (projectId, taskId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/time`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
      startTaskTimer: (projectId, taskId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/time/start`, { method: "POST", headers: withAuthHeaders(token) }),
      deleteTaskTime: (projectId, taskId, entryId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/time/${encodeURIComponent(entryId)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
      getRunningTimer: (token) => request("/projects/time/running", { headers: withAuthHeaders(token) }),
      stopRunningTimer: (token) => request("/projects/time/stop", { method: "POST", headers: withAuthHeaders(token) }),
      getTimeSummary: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/time-summary`, { headers: withAuthHeaders(token) }),
      // dependencies
      listTaskDependencies: (projectId, taskId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/dependencies`, {
          headers: withAuthHeaders(token),
        }),
      addTaskDependency: (projectId, taskId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/dependencies`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      removeTaskDependency: (projectId, taskId, depId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/dependencies/${encodeURIComponent(depId)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // links to records of other modules
      listTaskLinks: (projectId, taskId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/links`, {
          headers: withAuthHeaders(token),
        }),
      addTaskLink: (projectId, taskId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/links`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      removeTaskLink: (projectId, taskId, linkId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/links/${encodeURIComponent(linkId)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      listTasksByTarget: (type, id, token) =>
        request(`/projects/tasks-by-target${toQueryString({ type, id })}`, {
          headers: withAuthHeaders(token),
        }),
      listMyTasks: (token) =>
        request("/projects/my-tasks", { headers: withAuthHeaders(token) }),
      getPersonalProject: (token) =>
        request("/projects/personal", { method: "POST", headers: withAuthHeaders(token) }),
      // custom fields
      listProjectFields: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/fields`, {
          headers: withAuthHeaders(token),
        }),
      createProjectField: (projectId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/fields`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateProjectField: (projectId, fieldId, data, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/fields/${encodeURIComponent(fieldId)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteProjectField: (projectId, fieldId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/fields/${encodeURIComponent(fieldId)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // task field values
      getTaskFieldValues: (projectId, taskId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/field-values`, {
          headers: withAuthHeaders(token),
        }),
      upsertTaskFieldValues: (projectId, taskId, entries, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/tasks/${encodeURIComponent(taskId)}/field-values`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(entries),
        }),
      // export
      exportProjectCsv: (projectId, token) =>
        requestBlob(`/projects/${encodeURIComponent(projectId)}/export?format=csv`, {
          headers: withAuthHeaders(token),
        }),
      syncProjectCalendar: (projectId, token) =>
        request(`/projects/${encodeURIComponent(projectId)}/calendar/sync`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
    },
    fleet: {
      listVehicles: (params, token) =>
        request(`/fleet/vehicles${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getVehicle: (id, token) =>
        request(`/fleet/vehicles/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      getDashboard: (params, token) =>
        request(`/fleet/dashboard${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getVehicleDocuments: (vehicleId, token) =>
        request(`/fleet/vehicles/${encodeURIComponent(vehicleId)}/documents`, {
          headers: withAuthHeaders(token),
        }),
      getReport: (id, token) =>
        request(`/fleet/reports/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      log: {
        list: (params, token) =>
          request(`/fleet/log${toQueryString(params)}`, { headers: withAuthHeaders(token) }),
        summary: (params, token) =>
          request(`/fleet/log/summary${toQueryString(params)}`, { headers: withAuthHeaders(token) }),
        options: (token) =>
          request("/fleet/log/options", { headers: withAuthHeaders(token) }),
        get: (id, token) =>
          request(`/fleet/log/${encodeURIComponent(id)}`, { headers: withAuthHeaders(token) }),
        create: (data, token) =>
          request("/fleet/log", { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        update: (id, data, token) =>
          request(`/fleet/log/${encodeURIComponent(id)}`, { method: "PATCH", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        finish: (id, data, token) =>
          request(`/fleet/log/${encodeURIComponent(id)}/finish`, { method: "POST", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        remove: (id, token) =>
          request(`/fleet/log/${encodeURIComponent(id)}`, { method: "DELETE", headers: withAuthHeaders(token) }),
        export: (params, token) =>
          requestBlob(`/fleet/log/export${toQueryString(params)}`, { headers: withAuthHeaders(token) }),
        ledger: (token) =>
          request("/fleet/log/ledger", { headers: withAuthHeaders(token) }),
        saveLedger: (data, token) =>
          request("/fleet/log/ledger", { method: "PUT", headers: withAuthHeaders(token), body: JSON.stringify(data) }),
        syncLedger: (token) =>
          request("/fleet/log/ledger/sync", { method: "POST", headers: withAuthHeaders(token) }),
      },
    },
    purchases: (() => {
      // kind: cases | requests | quotes | orders | receipts | invoices
      const seg = (value) => encodeURIComponent(value);
      const get = (path, token) => request(path, { headers: withAuthHeaders(token) });
      const send = (method, path, data, token) =>
        request(path, {
          method,
          headers: withAuthHeaders(token),
          ...(data === undefined ? {} : { body: JSON.stringify(data) }),
        });
      const api = {
        dashboard: (token) => get("/purchases/dashboard", token),
        getSettings: (token) => get("/purchases/settings", token),
        getApprovalChannel: (token) => get("/purchases/approval-channel", token),
        setApprovalChannel: (channel, token) => send("PUT", "/purchases/approval-channel", { channel }, token),
        updateSettings: (data, token) => send("PUT", "/purchases/settings", data, token),
        getCapabilities: (token) => get("/purchases/capabilities", token),
        nextNumber: (kind, params, token) => get(`/purchases/numbering/${seg(kind)}/next${toQueryString(params)}`, token),
        list: (kind, params, token) => get(`/purchases/${seg(kind)}${toQueryString(params)}`, token),
        get: (kind, id, token) => get(`/purchases/${seg(kind)}/${seg(id)}`, token),
        create: (kind, data, token) => send("POST", `/purchases/${seg(kind)}`, data, token),
        createReference: (kind, data, token) => send("POST", `/purchases/${seg(kind)}/references`, data, token),
        update: (kind, id, data, token) => send("PATCH", `/purchases/${seg(kind)}/${seg(id)}`, data, token),
        transition: (kind, id, action, payload, token) =>
          send("POST", `/purchases/${seg(kind)}/${seg(id)}/transition`, { ...(payload ?? {}), action }, token),
        listApprovals: (params, token) => get(`/purchases/approvals${toQueryString(params)}`, token),
        decideApproval: (id, data, token) => send("POST", `/purchases/approvals/${seg(id)}/decide`, data, token),
        listRelations: (params, token) => get(`/purchases/relations${toQueryString(params)}`, token),
        createRelation: (data, token) => send("POST", "/purchases/relations", data, token),
        bulkRelate: (data, token) => send("POST", "/purchases/relations/bulk", data, token),
        // options: { dependents: 'keep' | 'remove', reason } (see relationImpact).
        deleteRelation: (id, token, options) =>
          send("DELETE", `/purchases/relations/${seg(id)}${toQueryString(options ?? {})}`, undefined, token),
        relationImpact: (id, token) => get(`/purchases/relations/${seg(id)}/impact`, token),
        relationSuggestions: (token) => get("/purchases/relations/suggestions", token),
        // data: { orderId, invoiceIds } (1 to 50).
        previewInvoiceRelations: (data, token) => send("POST", "/purchases/relations/invoices/preview", data, token),
        relateInvoices: (data, token) => send("POST", "/purchases/relations/invoices", data, token),
        // Individual invoice payments; data: { amount, paidAt, method, reference, idempotencyKey, expectedUpdatedAt }.
        listPayments: (invoiceId, token) => get(`/purchases/invoices/${seg(invoiceId)}/payments`, token),
        invoiceBalance: (invoiceId, token) => get(`/purchases/invoices/${seg(invoiceId)}/balance`, token),
        recordPayment: (invoiceId, data, token) => send("POST", `/purchases/invoices/${seg(invoiceId)}/payments`, data, token),
        getPayment: (id, token) => get(`/purchases/payments/${seg(id)}`, token),
        // data: { reason, effectiveAt, idempotencyKey, expectedUpdatedAt }.
        reversePayment: (id, data, token) => send("POST", `/purchases/payments/${seg(id)}/reverse`, data, token),
        // kind: orders | invoices; data: { changes, reason, expectedVersion }.
        correctDocument: (kind, id, data, token) => send("POST", `/purchases/${seg(kind)}/${seg(id)}/corrections`, data, token),
        listRevisions: (kind, id, token) => get(`/purchases/${seg(kind)}/${seg(id)}/revisions`, token),
        receiptReversalPreview: (id, token) => get(`/purchases/receipts/${seg(id)}/reversal-preview`, token),
        // data: { reason, lines?: [{ receiptLineId, quantity }], reversedAt, idempotencyKey }.
        reverseReceipt: (id, data, token) => send("POST", `/purchases/receipts/${seg(id)}/reverse`, data, token),
        propagationPreview: (params, token) => {
          const query = { ...(params ?? {}) };
          if (Array.isArray(query.orderIds)) query.orderIds = query.orderIds.join(",");
          return get(`/purchases/relations/propagation${toQueryString(query)}`, token);
        },
        inventorySummary: (itemId, token) => get(`/purchases/inventory/${seg(itemId)}/summary`, token),
        inventoryCandidates: (params, token) => get(`/purchases/inventory/candidates${toQueryString(params)}`, token),
        createInventoryFromLine: (lineId, data, token) =>
          send("POST", `/purchases/lines/${seg(lineId)}/inventory`, data, token),
        searchDocuments: (params, token) => get(`/purchases/documents/search${toQueryString(params)}`, token),
        listSuppliers: (params, token) => get(`/purchases/suppliers${toQueryString(params)}`, token),
        getSupplier: (contactId, token) => get(`/purchases/suppliers/${seg(contactId)}`, token),
        updateSupplierProfile: (contactId, data, token) =>
          send("PUT", `/purchases/suppliers/${seg(contactId)}/profile`, data, token),
      };
      // Legacy aliases from the first iteration.
      api.listCases = (params, token) => api.list("cases", params, token);
      api.listOrders = (params, token) => api.list("orders", params, token);
      api.createOrder = (data, token) => api.create("orders", data, token);
      api.listInvoices = (params, token) => api.list("invoices", params, token);
      api.createInvoice = (data, token) => api.create("invoices", data, token);
      return api;
    })(),
    inventory: {
      ...createInventoryCustodyDomain({ request, requestBlob, withAuthHeaders, toQueryString }),
      ...createInventoryLabelsDomain({ request, requestBlob, withAuthHeaders }),
      ...createInventoryAreasDomain({ request, withAuthHeaders }),
      listMedia: (params, token) =>
        request(`/inventory/media${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      // Items
      listItems: (params, token) =>
        request(`/inventory/items${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getItem: (id, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      componentsOfItems: (itemIds, token) =>
        request("/inventory/items/components-of", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ itemIds }),
        }),
      linkItemComponents: (itemIds, parentItemId, token) =>
        request("/inventory/items/link-components", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ itemIds, parentItemId: parentItemId || null }),
        }),
      getItemComponents: (id, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/components`, {
          headers: withAuthHeaders(token),
        }),
      createItem: (data, token) =>
        request("/inventory/items", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateItem: (id, data, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteItem: (id, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      assignItem: (id, data, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/assign`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      returnItem: (id, data, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/return`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getItemAssignments: (id, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/assignments`, {
          headers: withAuthHeaders(token),
        }),
      getItemsByEmployee: (empId, token) =>
        request(`/inventory/items/by-employee/${encodeURIComponent(empId)}`, {
          headers: withAuthHeaders(token),
        }),
      // Comments
      listComments: (itemId, token) =>
        request(`/inventory/items/${encodeURIComponent(itemId)}/comments`, {
          headers: withAuthHeaders(token),
        }),
      createComment: (itemId, data, token) =>
        request(`/inventory/items/${encodeURIComponent(itemId)}/comments`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateComment: (itemId, commentId, data, token) =>
        request(
          `/inventory/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`,
          {
            method: "PATCH",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      deleteComment: (itemId, commentId, token) =>
        request(
          `/inventory/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`,
          {
            method: "DELETE",
            headers: withAuthHeaders(token),
          },
        ),
      toggleReaction: (itemId, commentId, data, token) =>
        request(
          `/inventory/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}/reactions`,
          {
            method: "POST",
            headers: withAuthHeaders(token),
            body: JSON.stringify(data),
          },
        ),
      // Assignments list
      listAssignments: (params, token) =>
        request(`/inventory/assignments${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      // Categories
      listCategories: (token) =>
        request("/inventory/categories", {
          headers: withAuthHeaders(token),
        }),
      createCategory: (data, token) =>
        request("/inventory/categories", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCategory: (id, data, token) =>
        request(`/inventory/categories/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteCategory: (id, token) =>
        request(`/inventory/categories/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // Brands
      listBrands: (token) =>
        request("/inventory/brands", {
          headers: withAuthHeaders(token),
        }),
      createBrand: (data, token) =>
        request("/inventory/brands", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateBrand: (id, data, token) =>
        request(`/inventory/brands/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteBrand: (id, token) =>
        request(`/inventory/brands/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // Locations
      listLocations: (token) =>
        request("/inventory/locations", {
          headers: withAuthHeaders(token),
        }),
      createLocation: (data, token) =>
        request("/inventory/locations", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateLocation: (id, data, token) =>
        request(`/inventory/locations/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteLocation: (id, token) =>
        request(`/inventory/locations/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // Conditions (physical condition catalog)
      listConditions: (token) =>
        request("/inventory/conditions", {
          headers: withAuthHeaders(token),
        }),
      createCondition: (data, token) =>
        request("/inventory/conditions", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCondition: (id, data, token) =>
        request(`/inventory/conditions/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteCondition: (id, token) =>
        request(`/inventory/conditions/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      // Administrative status (alta / baja)
      adminTransition: (id, body, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/admin-transition`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(body),
        }),
      bulkAdminTransition: (body, token) =>
        request("/inventory/items/admin-transition/bulk", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(body),
        }),
      listAdminEvents: (id, token) =>
        request(`/inventory/items/${encodeURIComponent(id)}/admin-events`, {
          headers: withAuthHeaders(token),
        }),
      getExportColumns: (token) =>
        request("/inventory/export/columns", {
          headers: withAuthHeaders(token),
        }),
      // Bitácora de bajas and their actas
      listDeregistrations: (params, token) =>
        request(`/inventory/deregistrations${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getDeregistrationSummary: (token) =>
        request("/inventory/deregistrations/summary", {
          headers: withAuthHeaders(token),
        }),
      getDeregistrationActDocument: (id, token) =>
        request(`/inventory/deregistration-acts/${encodeURIComponent(id)}/document`, {
          headers: withAuthHeaders(token),
        }),
      regenerateDeregistrationAct: (id, token) =>
        request(`/inventory/deregistration-acts/${encodeURIComponent(id)}/regenerate`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      getDashboardTrend: (params, token) =>
        request(`/inventory/dashboard/trend${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getDashboard: (params, token) =>
        request(`/inventory/dashboard${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      getSummary: (token) =>
        request("/inventory/summary", {
          headers: withAuthHeaders(token),
        }),
      // Custom fields
      listCustomFields: (params, token) =>
        request(`/inventory/custom-fields${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      createCustomField: (data, token) =>
        request("/inventory/custom-fields", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateCustomField: (id, data, token) =>
        request(`/inventory/custom-fields/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteCustomField: (id, token) =>
        request(`/inventory/custom-fields/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      listCustomFieldItems: (id, token) =>
        request(`/inventory/custom-fields/${encodeURIComponent(id)}/items`, {
          headers: withAuthHeaders(token),
        }),
      setCustomFieldItems: (id, data, token) =>
        request(`/inventory/custom-fields/${encodeURIComponent(id)}/items`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      reorderCategories: (items, token) =>
        request("/inventory/categories/reorder", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
      reorderBrands: (items, token) =>
        request("/inventory/brands/reorder", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
      reorderLocations: (items, token) =>
        request("/inventory/locations/reorder", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
      reorderCustomFields: (items, token) =>
        request("/inventory/custom-fields/reorder", {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
      setItemFileCover: (itemId, docId, token) =>
        request(`/inventory/items/${encodeURIComponent(itemId)}/files/${encodeURIComponent(docId)}/cover`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
        }),
      reorderItemFiles: (itemId, items, token) =>
        request(`/inventory/items/${encodeURIComponent(itemId)}/files/reorder`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ items }),
        }),
    },
    // Entity pickers/labels shared with Builder relations (per-type permission,
    // company scope and visibility are enforced by the API).
    relationTargets: {
      search: (type, search, token) =>
        request(`/relation-targets/${encodeURIComponent(type)}/search${toQueryString({ search, pageSize: 20 })}`, {
          headers: withAuthHeaders(token),
        }),
      preview: (type, id, token) =>
        request(`/relation-targets/${encodeURIComponent(type)}/${encodeURIComponent(id)}/preview`, {
          headers: withAuthHeaders(token),
        }),
      resolve: (type, ids, token) =>
        request(`/relation-targets/${encodeURIComponent(type)}/resolve`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ ids }),
        }),
    },
    notes: {
      byRecord: ({ entityType, recordId }, token) =>
        request(`/notes/by-record${toQueryString({ entityType, recordId })}`, {
          headers: withAuthHeaders(token),
        }),
      list: (params, token) =>
        request(`/notes${toQueryString(params)}`, {
          headers: withAuthHeaders(token),
        }),
      create: (data, token) =>
        request("/notes", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      get: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}`, {
          headers: withAuthHeaders(token),
        }),
      update: (id, data, token, { keepalive } = {}) =>
        request(`/notes/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
          ...(keepalive ? { keepalive: true, onlineOnly: true } : {}),
        }),
      trash: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      restore: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/restore`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      permanentDelete: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/permanent`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      getYDoc: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/ydoc`, {
          headers: withAuthHeaders(token),
        }),
      // stateBase64 is a full Y.js state or an incremental update — the API
      // merges it. stateVector (base64) asks for the `missing` catch-up diff;
      // keepalive lets the request outlive a page unload.
      saveYDoc: (id, stateBase64, token, { stateVector, keepalive } = {}) =>
        request(`/notes/${encodeURIComponent(id)}/ydoc`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(stateVector ? { state: stateBase64, stateVector } : { state: stateBase64 }),
          ...(keepalive ? { keepalive: true, onlineOnly: true } : {}),
        }),
      leave: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/leave`, {
          method: "POST",
          headers: withAuthHeaders(token),
          onlineOnly: true,
        }),
      getCanvas: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/canvas`, {
          headers: withAuthHeaders(token),
        }),
      saveCanvas: (id, scene, token) =>
        request(`/notes/${encodeURIComponent(id)}/canvas`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify(scene),
        }),
      getPublicCanvas: (slug) =>
        request(`/public/notes/${encodeURIComponent(slug)}/canvas`, {
          method: "GET",
        }),
      listFolders: (token) =>
        request("/notes/folders", {
          headers: withAuthHeaders(token),
        }),
      createFolder: (data, token) =>
        request("/notes/folders", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateFolder: (id, data, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteFolder: (id, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      listFolderShares: (id, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}/shares`, {
          headers: withAuthHeaders(token),
        }),
      shareFolder: (id, data, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}/shares`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateFolderShare: (id, shareId, data, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      revokeFolderShare: (id, shareId, token) =>
        request(`/notes/folders/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      listTags: (token) =>
        request("/notes/tags", {
          headers: withAuthHeaders(token),
        }),
      createTag: (data, token) =>
        request("/notes/tags", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateTag: (id, data, token) =>
        request(`/notes/tags/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      deleteTag: (id, token) =>
        request(`/notes/tags/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      setNoteTags: (id, tagIds, token) =>
        request(`/notes/${encodeURIComponent(id)}/tags`, {
          method: "PUT",
          headers: withAuthHeaders(token),
          body: JSON.stringify({ tagIds }),
        }),
      listShares: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/shares`, {
          headers: withAuthHeaders(token),
        }),
      listShareableUsers: (search, token) =>
        request(`/notes/shareable-users${toQueryString(search ? { search } : null)}`, {
          headers: withAuthHeaders(token),
        }),
      shareNote: (id, data, token) =>
        request(`/notes/${encodeURIComponent(id)}/shares`, {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      updateShare: (id, shareId, data, token) =>
        request(`/notes/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`, {
          method: "PATCH",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      revokeShare: (id, shareId, token) =>
        request(`/notes/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`, {
          method: "DELETE",
          headers: withAuthHeaders(token),
        }),
      publish: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/publish`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      unpublish: (id, token) =>
        request(`/notes/${encodeURIComponent(id)}/unpublish`, {
          method: "POST",
          headers: withAuthHeaders(token),
        }),
      presignImage: (data, token) =>
        request("/notes/presign-image", {
          method: "POST",
          headers: withAuthHeaders(token),
          body: JSON.stringify(data),
        }),
      getPublic: (slug) =>
        request(`/public/notes/${encodeURIComponent(slug)}`, {
          method: "GET",
        }),
      getPublicYDoc: (slug) =>
        request(`/public/notes/${encodeURIComponent(slug)}/ydoc`, {
          method: "GET",
        }),
    },
    setOfflineTransport(transport) {
      _offlineTransport = transport;
    },
  };
}

// Kept for the @atlas/* package-scope compatibility system (vite.config.js):
// a custom RME3 module authored against the old @atlas/sdk import must still
// find this exact export.
export { createRunlyClient as createAtlasClient };
