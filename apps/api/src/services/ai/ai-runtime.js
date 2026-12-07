// The instance AI runtime (MirAI 2.0 Block D): settings, catalog snapshot, gateway credentials and budget, shared by
// every router in the API process. Set once at boot (setAiRuntime); without it (tests, scripts) routers keep the
// behaviour from before Block D. Settings are cached and refreshed every 30 s, so a change made in another API
// process applies within that time; opening Runly never calls a gateway.
import { createAiBudget } from "./budget.js";
import { createAiCredentials } from "./ai-credentials.js";
import { planRoute } from "./ai-route-plan.js";
import { readSettings, SETTINGS_KEY, SNAPSHOT_KEY } from "./ai-settings.js";
import { resolveProviders } from "./ai-providers.js";
import { usdToMicro } from "./gateway/money.js";

let current = null;
export const setAiRuntime = (rt) => { current = rt; };
export const currentAiRuntime = () => current;

const REFRESH_MS = 30_000;

export function createAiRuntime({ prisma, env = process.env, fetchImpl = globalThis.fetch, now = () => new Date() }) {
  let settings = readSettings(null);
  let snapshot = null;
  let loadedAt = 0;
  let loading = null;
  const credentials = createAiCredentials({ prisma, env });
  const budget = createAiBudget({
    prisma, now,
    getBudget: () => (settings.budget.monthlyUsd ? { limitMicro: usdToMicro(settings.budget.monthlyUsd), timeZone: settings.budget.timeZone } : null),
  });
  const circuits = new Map(); // provider -> { streak, openUntil }

  async function reload() {
    const rows = await prisma.$queryRawUnsafe(`SELECT key, value FROM instance_config WHERE key IN ($1, $2)`, SETTINGS_KEY, SNAPSHOT_KEY).catch(() => []);
    settings = readSettings(rows.find((r) => r.key === SETTINGS_KEY)?.value ?? null);
    const snap = rows.find((r) => r.key === SNAPSHOT_KEY)?.value;
    try { snapshot = snap ? (typeof snap === "string" ? JSON.parse(snap) : snap) : null; } catch { snapshot = null; }
    await credentials.warm().catch(() => {});
    loadedAt = Date.now();
    return settings;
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
  async function saveSettings(next) { await saveConfig(SETTINGS_KEY, next); await reload(); }
  async function saveSnapshot(next) { await saveConfig(SNAPSHOT_KEY, next); snapshot = next; }

  function circuitOpen(provider) {
    const c = circuits.get(provider);
    return Boolean(c && Date.now() < c.openUntil);
  }
  // Ollama: 3 failures -> 60 s (as before Block D). Gateway: 3 failures -> 120 s.
  function noteResult(provider, ok) {
    const c = circuits.get(provider) ?? { streak: 0, openUntil: 0 };
    if (ok) { c.streak = 0; circuits.set(provider, c); return; }
    c.streak += 1;
    if (c.streak >= 3) { c.openUntil = Date.now() + (provider === "ollama" ? 60_000 : 120_000); c.streak = 0; }
    circuits.set(provider, c);
  }

  function plan(task, opts = {}) {
    refreshSoon();
    return planRoute({ task, env, settings, snapshot, legacy: false, gatewayKey: (v) => credentials.hasKeySync(v), circuitOpen, ...opts });
  }

  // Whether a feature can use generative AI right now (replaces the GROQ_API_KEY checks).
  const available = (task) => plan(task).targets.length > 0;

  function status() {
    const p = resolveProviders(env);
    return {
      enabled: settings.enabled,
      groq: { configured: Boolean(p.groq.apiKey), enabled: settings.groq.enabled },
      ollama: { configured: p.ollama.enabled, enabled: settings.ollama.enabled },
      credentialStorage: credentials.storageEnabled, credentialStorageError: credentials.configError ? "AI_CREDENTIAL_KEYS no es válido." : null,
      snapshot: snapshot ? { variant: snapshot.variant, fetchedAt: snapshot.fetchedAt, count: Object.keys(snapshot.models ?? {}).length } : null,
    };
  }

  return {
    env, fetchImpl, reload, saveSettings, saveSnapshot, plan, available, status, noteResult, circuitOpen,
    settings: () => settings, snapshot: () => snapshot, credentials, budget,
  };
}

// Why a task has no route, in words for the person (null when it has one, or for "no provider configured").
export function aiUnavailableText(task) {
  const reason = current?.plan(task).reason;
  if (reason === "disabled") return "La IA generativa está desactivada en esta instancia.";
  if (reason === "privacy") return "La política de privacidad de esta instancia no permite enviar estos datos a ningún proveedor de IA disponible.";
  return null;
}

// For features that only need to know whether AI is usable (legacy rule without a runtime).
export function isAiAvailable(task, env = process.env) {
  const rt = current;
  if (rt) return rt.available(task);
  const p = resolveProviders(env);
  return Boolean(p.groq.apiKey) || p.ollama.enabled;
}
