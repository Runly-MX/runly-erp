// The instance AI runtime (MirAI 2.0 Block D): settings, catalog snapshot, gateway credentials and budget, shared by
// every router in the API process. Set once at boot (setAiRuntime); without it (tests, scripts) routers keep the
// behaviour from before Block D. Settings are cached and refreshed every 30 s for screens and availability checks;
// every provider call first runs ensureFresh(), so a change made in another API process applies to the next call.
// Opening Runly never calls a gateway.
import { AsyncLocalStorage } from "node:async_hooks";
import { createAiBudget } from "./budget.js";
import { resolveCompanyConfig } from "./ai-effective.js";
import { createAiCredentials } from "./ai-credentials.js";
import { planRoute } from "./ai-route-plan.js";
import { readSettings, SETTINGS_KEY, SNAPSHOT_KEY } from "./ai-settings.js";
import { resolveProviders } from "./ai-providers.js";
import { CONTEXT_PROFILES } from "./context-builder.js";
import { usdToMicro } from "./gateway/money.js";
import { settingsRevision } from './ai-admin-diagnostics.js';

let current = null;
export const setAiRuntime = (rt) => { current = rt; };
export const currentAiRuntime = () => current;

const REFRESH_MS = 30_000;

// D-MT: the company of the current request. Set by the API (from the validated membership, never from a client
// value); background jobs and anything outside a request pass `companyId` explicitly. The getter is read lazily, so
// it sees the company the tenant middleware resolves after this scope was opened.
const requestScope = new AsyncLocalStorage();
export const runWithCompanyScope = (companyIdOf, fn) => requestScope.run({ companyIdOf }, fn);
export const currentCompanyId = () => requestScope.getStore()?.companyIdOf?.() ?? null;

export function createAiRuntime({ prisma, env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  let settings = readSettings(null);
  let snapshot = null;
  let loadedAt = 0;
  let loading = null;
  let companyRows = new Map(); // company_id -> ai_company_config row
  const credentials = createAiCredentials({ prisma, env });
  const budget = createAiBudget({
    prisma, now,
    getBudget: () => (settings.budget.monthlyUsd ? { limitMicro: usdToMicro(settings.budget.monthlyUsd), timeZone: settings.budget.timeZone } : null),
  });
  const circuits = new Map(); // provider (+ company for company keys) -> { streak, openUntil }

  async function reload() {
    const rows = await prisma.$queryRawUnsafe(`SELECT key, value FROM instance_config WHERE key IN ($1, $2)`, SETTINGS_KEY, SNAPSHOT_KEY)
      // A failed read must not replace a loaded configuration (and the verified catalog) with the defaults.
      .catch((err) => { if (loadedAt) throw err; return []; });
    settings = readSettings(rows.find((r) => r.key === SETTINGS_KEY)?.value ?? null);
    const snap = rows.find((r) => r.key === SNAPSHOT_KEY)?.value;
    try { snapshot = snap ? (typeof snap === "string" ? JSON.parse(snap) : snap) : null; } catch { snapshot = null; }
    const configs = await prisma.$queryRawUnsafe(`SELECT company_id, mode, settings, quota_usd, updated_at FROM ai_company_config`).catch(() => null);
    if (configs) companyRows = new Map(configs.map((r) => [r.company_id, r]));
    await credentials.warm().catch(() => {});
    loadedAt = Date.now();
    stamp = await readStamp();
    return settings;
  }
  // Cross-process freshness for critical policies: one cheap read before each provider call; a change made by another
  // API process (switch-off, company mode, privacy) reloads before anything is sent instead of up to 30 s later.
  let stamp = null;
  const readStamp = () => prisma.$queryRawUnsafe(`
    SELECT (SELECT updated_at FROM instance_config WHERE key = $1)::text AS s,
           (SELECT max(updated_at)::text || ':' || count(*) FROM ai_company_config) AS c,
           (SELECT coalesce(max(updated_at)::text, '') || ':' || count(*) FROM ai_credential) AS k`, SETTINGS_KEY)
    .then((r) => `${r[0]?.s}|${r[0]?.c}|${r[0]?.k}`).catch(() => null);
  async function ensureFresh() {
    const now = await readStamp();
    if (now === null) return false;
    if (now !== stamp) await reload().catch(() => null);
    return stamp !== null && now === stamp;
  }
  function refreshSoon() {
    if (Date.now() - loadedAt < REFRESH_MS || loading) return;
    loading = reload().catch(() => null).finally(() => { loading = null; });
  }

  async function saveConfig(key, value) {
    const json = JSON.stringify(value);
    await prisma.$executeRawUnsafe(`
      INSERT INTO instance_config (key, value, updated_at) VALUES ($1, $2, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, key, json);
  }
  async function guardedSave(expected, companyId, write) {
    if (expected === undefined && !prisma.$transaction) return write(prisma); // Legacy unit fixtures only.
    await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe(`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext('runly-ai-settings'))) l`);
      const rows=await tx.$queryRawUnsafe(`SELECT key, value FROM instance_config WHERE key = $1`, SETTINGS_KEY);
      const inst=readSettings(rows[0]?.value ?? null);
      const own=companyId ? (await tx.$queryRawUnsafe(`SELECT company_id, mode, settings, quota_usd, updated_at FROM ai_company_config WHERE company_id = $1::uuid`,companyId))[0] ?? null : null;
      if(expected !== undefined && settingsRevision(inst,own)!==expected) throw Object.assign(new Error('La configuración cambió en otra sesión. Recarga y revisa tus cambios.'),{status:409});
      await write(tx);
    });
  }
  async function saveSettings(next, expectedRevision) {
    await guardedSave(expectedRevision,null,tx=>tx.$executeRawUnsafe(`INSERT INTO instance_config (key,value,updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()`,SETTINGS_KEY,JSON.stringify(next)));
    await reload();
  }
  async function saveSnapshot(next) { await saveConfig(SNAPSHOT_KEY, next); snapshot = next; }

  async function saveCompanyConfig(companyId, { mode, settings: own = null, quotaUsd = null }, actorProfileId = null, expectedRevision) {
    await guardedSave(expectedRevision,companyId,tx=>tx.$executeRawUnsafe(`
      INSERT INTO ai_company_config (company_id, mode, settings, quota_usd, updated_by, updated_at)
      VALUES ($1::uuid, $2, $3::jsonb, $4, $5::uuid, now())
      ON CONFLICT (company_id) DO UPDATE SET mode = EXCLUDED.mode, settings = EXCLUDED.settings, quota_usd = EXCLUDED.quota_usd,
        updated_by = EXCLUDED.updated_by, updated_at = now()`, companyId, mode, own ? JSON.stringify(own) : null, quotaUsd, actorProfileId));
    await reload();
  }

  // The effective configuration of a company for new operations (D-MT). Sync: the rows are loaded by reload().
  // companyId null/unknown -> no generative AI (never the instance's by default).
  function configFor(companyId) {
    refreshSoon();
    if (!companyId) return { mode: null, source: "disabled", reason: "no-company", settings: { ...settings, enabled: false }, quotaUsd: null, companyId: null };
    return { ...resolveCompanyConfig(settings, companyRows.get(companyId)), companyId };
  }
  // The credential scope behind a configuration: a company with its own configuration only ever uses its own keys.
  const credCompany = (cfg) => (cfg.source === "custom" ? cfg.companyId : null);

  function circuitKey(provider, cfg) { return cfg?.source === "custom" ? `${provider}@${cfg.companyId}` : provider; }
  function circuitOpen(provider, cfg = null) {
    const c = circuits.get(circuitKey(provider, cfg));
    return Boolean(c && Date.now() < c.openUntil);
  }
  // Ollama: 3 failures -> 60 s (as before Block D). Gateway: 3 failures -> 120 s.
  function noteResult(provider, ok, cfg = null) {
    const k = circuitKey(provider, cfg);
    const c = circuits.get(k) ?? { streak: 0, openUntil: 0 };
    if (ok) { c.streak = 0; circuits.set(k, c); return; }
    c.streak += 1;
    if (c.streak >= 3) { c.openUntil = Date.now() + (provider === "ollama" ? 60_000 : 120_000); c.streak = 0; }
    circuits.set(k, c);
  }

  // opts.config: a configuration pinned by a running operation. opts.companyId: explicit, else the request's company.
  function plan(task, opts = {}) {
    const { config, companyId, ...rest } = opts;
    const cfg = config ?? configFor(companyId ?? currentCompanyId());
    const cc = credCompany(cfg);
    const groqKey = credentials.keyForSync("groq", cc);
    const result = planRoute({
      task, env, settings: cfg.settings, snapshot, legacy: false, groqKey: cc ? groqKey : (groqKey ?? undefined),
      gatewayKey: (v) => credentials.hasKeySync(v, cc), circuitOpen: (p) => circuitOpen(p, cfg), ...rest,
    });
    return { ...result, config: cfg, reason: result.targets.length ? result.reason : (cfg.reason ?? result.reason) };
  }

  // Whether a feature can use generative AI right now (replaces the GROQ_API_KEY checks).
  const available = (task, companyId) => plan(task, { companyId }).targets.length > 0;
  // CIA01: configured, whatever the temporary circuit state (a rate-limit burst must not read as "not configured").
  const configured = (task, companyId) => plan(task, { companyId, circuitOpen: () => false }).targets.length > 0;

  function status() {
    const p = resolveProviders(env);
    return {
      enabled: settings.enabled,
      groq: { configured: Boolean(p.groq.apiKey || credentials.hasKeySync("groq")), enabled: settings.groq.enabled },
      ollama: { configured: p.ollama.enabled, enabled: settings.ollama.enabled },
      credentialStorage: credentials.storageEnabled, credentialStorageError: credentials.configError ? "AI_CREDENTIAL_KEYS no es válido." : null,
      snapshot: snapshot ? { variant: snapshot.variant, fetchedAt: snapshot.fetchedAt, count: Object.keys(snapshot.models ?? {}).length } : null,
    };
  }

  return {
    env, fetchImpl, reload, ensureFresh, saveSettings, saveSnapshot, saveCompanyConfig, configFor, credCompany, plan, available, configured, status, noteResult, circuitOpen,
    companyRow: (id) => companyRows.get(id) ?? null,
    settings: () => settings, snapshot: () => snapshot, credentials, budget,
  };
}

// The context profile of the active company: the one its configuration pins; else 'standard' when a paid gateway
// answers first (no free-tier window) and the server sets none. null = the server's default. Never throws.
export function contextProfileFor(companyId = null) {
  if (!current) return null;
  try {
    const id = companyId ?? currentCompanyId();
    const pinned = current.configFor(id)?.settings?.advanced?.contextProfile;
    if (pinned) return pinned;
    if (CONTEXT_PROFILES[String(current.env?.MIRAI_CONTEXT_PROFILE ?? "").trim().toLowerCase()]) return null;
    return current.plan("mirai_chat", { companyId: id }).targets[0]?.paid ? "standard" : null;
  } catch { return null; }
}

// Why a task has no route, in words for the person (null when it has one, or for "no provider configured").
export function aiUnavailableText(task, companyId) {
  const reason = current?.plan(task, { companyId }).reason;
  if (reason === "disabled") return "La IA generativa está desactivada en esta instancia.";
  if (reason === "company-disabled") return "La IA generativa está desactivada para esta empresa.";
  if (reason === "no-company") return "No hay una empresa activa para esta operación.";
  if (reason === "privacy") return "La política de privacidad de esta instancia no permite enviar estos datos a ningún proveedor de IA disponible.";
  return null;
}

// For features that only need to know whether AI is usable (legacy rule without a runtime).
export function isAiConfigured(task, env = process.env, companyId = null) {
  return current ? current.configured(task, companyId) : isAiAvailable(task, env, companyId);
}
export function isAiAvailable(task, env = process.env, companyId = null) {
  const rt = current;
  if (rt) return rt.available(task, companyId);
  const p = resolveProviders(env);
  return Boolean(p.groq.apiKey) || p.ollama.enabled;
}
