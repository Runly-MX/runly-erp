import test from "node:test";
import assert from "node:assert/strict";
import { planRoute, privacyAllows } from "../ai-route-plan.js";
import { aiSettingsSchema, readSettings } from "../ai-settings.js";
import { createAiRouter } from "../ai-router.js";
import { BudgetError } from "../budget.js";
import { planRoute as plan } from "../ai-route-plan.js";

const settings = (over = {}) => aiSettingsSchema.parse({ gateway: { enabled: true, variant: "openrouter" }, budget: { monthlyUsd: "5" }, ...over });
const providers = (r) => r.targets.map((t) => t.provider);
const env = { GROQ_API_KEY: "gk", AI_LOCAL_ENABLED: "true" };

test("settings: the Gateway needs a variant and a budget; damaged rows fall back to defaults with the Gateway off", () => {
  assert.equal(aiSettingsSchema.safeParse({ gateway: { enabled: true, variant: "openrouter" } }).success, false);
  assert.equal(aiSettingsSchema.safeParse({ gateway: { enabled: true }, budget: { monthlyUsd: "5" } }).success, false);
  assert.equal(aiSettingsSchema.safeParse({ budget: { timeZone: "Mars/Olympus" } }).success, false);
  const damaged = readSettings("{not json");
  assert.equal(damaged.gateway.enabled, false);
  assert.equal(readSettings(null).stored, false);
});

test("profiles: economy keeps base providers first; balanced/advanced send heavy work to the Gateway", () => {
  const g = { gatewayKey: () => true, env };
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings(), ...g })), ["ollama", "groq", "gateway"]);
  assert.deepEqual(providers(planRoute({ task: "transcript_analysis", settings: settings({ profile: "balanced" }), ...g })), ["gateway", "ollama", "groq"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings({ profile: "balanced" }), ...g })), ["ollama", "groq", "gateway"], "balanced: daily chat stays on the base provider");
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings({ profile: "advanced" }), ...g })), ["gateway", "ollama", "groq"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_classify", settings: settings({ profile: "advanced" }), ...g })), ["ollama", "groq", "gateway"], "light tasks never go first to the Gateway");
  const adv = planRoute({ task: "mirai_chat", settings: settings({ profile: "advanced" }), ...g }).targets[0];
  assert.equal(adv.entry.key, "gemini-3.6-flash");
  assert.ok(adv.entry.tools);
  assert.equal(planRoute({ task: "mirai_chat", settings: settings(), ...g }).targets[2].entry.tier, "economy");
});

test("custom profile: per-task provider and model; disallowed or unknown models are not used", () => {
  const s = settings({ profile: "custom", advanced: { tasks: { mirai_chat: { provider: "gateway", model: "gpt-5-mini" } } } });
  const r = planRoute({ task: "mirai_chat", settings: s, gatewayKey: () => true, env });
  assert.equal(r.targets[0].model, "openai/gpt-5-mini");
  const limited = settings({ profile: "custom", advanced: { allowedModels: ["gpt-5-nano"], tasks: { mirai_chat: { provider: "gateway", model: "gpt-5-mini" } } } });
  assert.equal(planRoute({ task: "mirai_chat", settings: limited, gatewayKey: () => true, env }).targets[0].model, "openai/gpt-5-nano");
});

test("availability: no key, disabled, Groq-only tasks, vision kept off the Gateway, no fallback", () => {
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings(), gatewayKey: () => false, env: {} })), [], "gateway enabled but no key, no Groq key");
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings(), gatewayKey: () => true, env: {} })), ["gateway"], "gateway-only install");
  assert.equal(planRoute({ task: "mirai_chat", settings: settings({ enabled: false }), gatewayKey: () => true, env }).reason, "disabled");
  assert.deepEqual(providers(planRoute({ task: "pfm_vision", settings: settings(), gatewayKey: () => true, env })), ["groq"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_web", settings: settings({ profile: "advanced" }), gatewayKey: () => true, env })), ["groq"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings({ advanced: { fallback: false } }), gatewayKey: () => true, env })), ["ollama"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", settings: settings({ groq: { enabled: false }, ollama: { enabled: false } }), gatewayKey: () => true, env })), ["gateway"]);
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", circuitOpen: (p) => p === "gateway:openrouter", settings: settings({ profile: "advanced" }), gatewayKey: () => true, env })), ["ollama", "groq"]);
});

test("privacy: class policy filters every target, including fallbacks; ZDR only through a ZDR gateway or local", () => {
  assert.equal(privacyAllows("zdr", "external"), false);
  assert.equal(privacyAllows("zdr", "external-zdr"), true);
  assert.equal(privacyAllows("local", "external-zdr"), false);
  const zdr = settings({ privacy: { classes: { financial: "zdr" } } });
  assert.deepEqual(providers(planRoute({ task: "ledger_import_text", settings: zdr, gatewayKey: () => true, env })), ["ollama", "gateway"], "Groq is not ZDR: never a fallback for financial data");
  const noZdrGateway = settings({ gateway: { enabled: true, variant: "vercel", zdr: false }, privacy: { classes: { financial: "zdr" } } });
  assert.deepEqual(providers(planRoute({ task: "ledger_import_text", settings: noZdrGateway, gatewayKey: () => true, env: { GROQ_API_KEY: "gk" } })), []);
  assert.equal(planRoute({ task: "ledger_import_text", settings: noZdrGateway, gatewayKey: () => true, env: { GROQ_API_KEY: "gk" } }).reason, "privacy");
  const local = settings({ privacy: { classes: { transcripts: "local" } } });
  assert.deepEqual(providers(planRoute({ task: "transcript_analysis", settings: local, gatewayKey: () => true, env })), ["ollama"]);
  assert.equal(planRoute({ task: "mirai_chat", settings: settings({ privacy: { classes: { business: "local" } } }), gatewayKey: () => true, env, explicitModel: "x" }).reason, "privacy", "an operator model override cannot bypass the policy");
});

test("legacy (no runtime): identical to the router before Block D", () => {
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", legacy: true, env: {} })), ["groq"], "Groq is a candidate even without a key, as before");
  assert.deepEqual(providers(planRoute({ task: "mirai_chat", legacy: true, env: { AI_LOCAL_ENABLED: "true" } })), ["ollama", "groq"]);
});

// A runtime with an in-memory budget: the router's paid path, fallback rules and accounting.
function fakeRuntime({ s = settings({ groq: { enabled: false }, ollama: { enabled: false } }), limit = 1_000_000n, runEnv = {} } = {}) {
  const rows = new Map();
  let seq = 0;
  const budget = {
    async reserve({ amountMicro }) {
      const used = [...rows.values()].reduce((n, r) => n + (r.settled ? r.spent : r.reserved > r.spent ? r.reserved : r.spent), 0n);
      if (used + amountMicro > limit) throw new BudgetError("agotado", "exhausted");
      const id = `s${++seq}`; rows.set(id, { reserved: amountMicro, spent: 0n, uncertain: 0n, calls: 0, settled: false }); return id;
    },
    async charge(id, { estimatedMicro, reportedMicro, uncertainMicro }) {
      const r = rows.get(id); r.calls += 1; r.uncertain += uncertainMicro ?? 0n;
      r.spent += (reportedMicro ?? estimatedMicro ?? 0n) + (uncertainMicro ?? 0n);
    },
    async settle(id) { rows.get(id).settled = true; },
  };
  const circuits = new Set();
  return {
    rows,
    plan: (task, opts) => plan({ task, env: runEnv, settings: s, gatewayKey: () => true, circuitOpen: (p) => circuits.has(p), ...opts }),
    noteResult: () => {}, settings: () => s, snapshot: () => null, budget,
    configFor: (companyId) => ({ mode: "inherit", source: "inherit", reason: null, settings: s, quotaUsd: null, companyId }),
    credCompany: () => null,
    credentials: { keyFor: async () => "sk-test-key-0000000000", refOf: () => null },
  };
}
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
const msg = [{ role: "user", content: "hola" }];

test("paid path: reserves before calling, records reported cost, settles; the key goes only to the gateway", async () => {
  const rt = fakeRuntime();
  let auth;
  const router = createAiRouter({ runtime: rt, fetchImpl: async (url, init) => { auth = init.headers.Authorization; return reply({ id: "gen-1", provider: "Groq", choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.00002 } }); } });
  const out = await router.runTask({ task: "mirai_chat", messages: msg, maxTokens: 500 });
  assert.equal(out.provider, "gateway");
  assert.equal(out.route.costReportedMicro, 20n);
  assert.equal(out.route.effectiveProvider, "Groq");
  assert.equal(auth, "Bearer sk-test-key-0000000000");
  const [row] = rt.rows.values();
  assert.ok(row.settled && row.calls === 1 && row.spent === 20n);
});

test("budget: an operation that does not fit is refused before any request; exhaustion falls back to a free provider", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return reply({ choices: [{ message: { content: "ok" } }] }); };
  const rt = fakeRuntime({ limit: 10n });
  await assert.rejects(createAiRouter({ runtime: rt, fetchImpl }).runTask({ task: "mirai_chat", messages: msg }), (e) => e.status === 402 && e.failure === "budget");
  assert.equal(calls, 0);
  const withGroq = fakeRuntime({ limit: 10n, s: settings({ profile: "advanced", ollama: { enabled: false } }), runEnv: { GROQ_API_KEY: "gk" } });
  const out = await createAiRouter({ runtime: withGroq, fetchImpl }).runTask({ task: "mirai_chat", messages: msg });
  assert.equal(out.provider, "groq");
  assert.equal(out.route.fallbackFrom, "gateway:openrouter");
});

test("failures: 5xx and timeouts count as uncertain cost; 401 never falls back; cancellation never falls back", async () => {
  const rt = fakeRuntime({ s: settings({ profile: "advanced", ollama: { enabled: false } }), runEnv: { GROQ_API_KEY: "gk" } });
  const order = [];
  const router = createAiRouter({ runtime: rt, fetchImpl: async (url) => { order.push(url.includes("groq") ? "groq" : "gw"); return url.includes("groq") ? reply({ choices: [{ message: { content: "g" } }] }) : reply({}, 503); } });
  const out = await router.runTask({ task: "mirai_chat", messages: msg, retryDelayMs: 1 });
  assert.equal(out.provider, "groq");
  assert.deepEqual(order, ["gw", "groq"], "one gateway attempt (not the last target), then fallback");
  const [row] = rt.rows.values();
  assert.ok(row.uncertain > 0n, "a 5xx may have been billed: counted, not zero");
  const auth = fakeRuntime({ s: settings({ profile: "advanced", ollama: { enabled: false } }), runEnv: { GROQ_API_KEY: "gk" } });
  const seen = [];
  await assert.rejects(createAiRouter({ runtime: auth, fetchImpl: async (url) => { seen.push(url); return reply({ error: { message: "bad key" } }, 401); } }).runTask({ task: "mirai_chat", messages: msg }), (e) => e.failure === "auth");
  assert.equal(seen.length, 1, "an invalid credential is not retried elsewhere");
  const abort = new AbortController();
  const cancel = fakeRuntime({ s: settings({ profile: "advanced", ollama: { enabled: false } }), runEnv: { GROQ_API_KEY: "gk" } });
  const hits = [];
  await assert.rejects(createAiRouter({ runtime: cancel, fetchImpl: async (url, init) => { hits.push(url); abort.abort(); throw Object.assign(new Error("aborted"), { name: "AbortError" }); } }).runTask({ task: "mirai_chat", messages: msg, signal: abort.signal }), (e) => e.failure === "cancelled");
  assert.equal(hits.length, 1);
  const [c] = cancel.rows.values();
  assert.ok(c.uncertain > 0n, "a cancelled non-streaming call may still be billed");
});

test("operation: every round is checked against one reservation", async () => {
  const rt = fakeRuntime({ limit: 100_000_000n });
  const router = createAiRouter({ runtime: rt, fetchImpl: async () => reply({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 100, completion_tokens: 100, cost: 0.01 } }) });
  const op = { feature: "home", companyId: null, rounds: 2, inputTokens: null, spendId: null, reservedMicro: 0n, spentMicro: 0n };
  await router.runTask({ task: "mirai_chat", messages: msg, maxTokens: 1000, operation: op });
  assert.equal(rt.rows.size, 1);
  assert.equal(op.spentMicro, 10_000n, "the reported cost (higher than the estimate) is what counts");
  await assert.rejects(router.runTask({ task: "mirai_chat", messages: msg, maxTokens: 1000, operation: op }), (e) => e.status === 402, "the reservation for 2 rounds cannot cover a $0.01 round");
});

test("Block E2: mirai_vision never runs locally and reaches the Gateway only with the vision switch", () => {
  const g = { gatewayKey: () => true, env };
  assert.deepEqual(providers(planRoute({ task: "mirai_vision", settings: settings(), ...g })), ["groq"], "switch off by default: no Gateway, no Ollama");
  const on = planRoute({ task: "mirai_vision", settings: settings({ gateway: { enabled: true, variant: "openrouter", vision: true } }), ...g });
  assert.deepEqual(providers(on), ["groq", "gateway"]);
  assert.ok(on.targets[1].entry.vision, "a vision-capable catalog model");
  const localOnly = settings({ gateway: { enabled: true, variant: "openrouter", vision: true }, privacy: { classes: { images: "local" } } });
  assert.equal(planRoute({ task: "mirai_vision", settings: localOnly, ...g }).reason, "privacy", "the images privacy class still applies");
  const pfm = planRoute({ task: "mirai_vision", settings: settings({ gateway: { enabled: true, variant: "openrouter", vision: true } }), gatewayKey: () => true, env: { ...env, PFM_VISION_MODEL: "pfm-model" } });
  assert.deepEqual(providers(pfm), ["groq", "gateway"], "the receipt-OCR model var does not pin the task to Groq");
  assert.equal(pfm.targets[0].model, "pfm-model");
});
