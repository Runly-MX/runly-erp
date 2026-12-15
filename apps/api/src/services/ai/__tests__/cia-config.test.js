// Configuration reliability: planner route over the Gateway, zero data retention vs catalog, reload safety, provider evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { planRoute } from "../ai-route-plan.js";
import { aiSettingsSchema, SETTINGS_KEY } from "../ai-settings.js";
import { createAiRuntime } from "../ai-runtime.js";
import { providerEvidence } from "../ai-admin-diagnostics.js";

const custom = (tasks, zdr) => aiSettingsSchema.parse({
  profile: "custom", gateway: { enabled: true, variant: "openrouter", vision: true, zdr }, budget: { monthlyUsd: "5" },
  advanced: { tasks, allowedModels: null },
});
const plan = (task, settings, requirements) => planRoute({ task, settings, env: { GROQ_API_KEY: "gk" }, gatewayKey: () => true, groqKey: "gk", requirements });

test("the planner call (mirai_chat, structured JSON) goes to the Gateway model chosen for the conversation, not to Groq", () => {
  const r = plan("mirai_chat", custom({ mirai_chat: { provider: "gateway", model: "gpt-5-nano" } }, true), { needs: { structured: true } });
  assert.equal(r.targets[0].provider, "gateway");
  assert.equal(r.targets[0].model, "openai/gpt-5-nano");
});

test("zero data retention: a model without a retention-free OpenRouter endpoint is not chosen, another compatible one is", () => {
  const tasks = { mirai_vision: { provider: "gateway", model: "gemini-2.5-flash-lite" } };
  const off = plan("mirai_vision", custom(tasks, false)).targets.find((t) => t.provider === "gateway");
  assert.equal(off.entry.key, "gemini-2.5-flash-lite");
  const on = plan("mirai_vision", custom(tasks, true)).targets.find((t) => t.provider === "gateway");
  assert.notEqual(on?.entry.key, "gemini-2.5-flash-lite");
  assert.ok(on?.entry.vision);
});

test("a failed configuration read keeps the loaded settings and verified catalog instead of resetting to defaults", async () => {
  const stored = JSON.stringify(aiSettingsSchema.parse({ gateway: { enabled: true, variant: "openrouter" }, budget: { monthlyUsd: "5" } }));
  const snap = JSON.stringify({ variant: "openrouter", fetchedAt: "2026-12-14T00:00:00Z", models: { "openai/gpt-5-nano": { input: "50000000", output: "400000000" } } });
  let fail = false;
  const prisma = { $queryRawUnsafe: async (sql) => {
    if (sql.includes("FROM instance_config WHERE key IN")) { if (fail) throw new Error("db down"); return [{ key: SETTINGS_KEY, value: stored }, { key: "ai.catalog.snapshot", value: snap }]; }
    return [];
  } };
  const runtime = createAiRuntime({ prisma, env: {} });
  await runtime.reload();
  assert.equal(runtime.settings().gateway.enabled, true);
  fail = true;
  await assert.rejects(runtime.reload());
  assert.equal(runtime.settings().gateway.enabled, true);
  assert.equal(runtime.snapshot().variant, "openrouter");
});

test("provider evidence reports the last successful real operation per provider", async () => {
  const prisma = { $queryRawUnsafe: async (sql) => (sql.includes("ai_spend")
    ? [{ key: "gateway:openrouter", ok: "2026-12-14T10:00:00Z", bad: null, calls: 3 }]
    : [{ key: "groq", ok: null, bad: "2026-12-13T10:00:00Z", calls: 2 }]) };
  const ev = await providerEvidence(prisma, null);
  assert.equal(ev["gateway:openrouter"].lastOkAt, "2026-12-14T10:00:00.000Z");
  assert.equal(ev.groq.lastOkAt, null);
  assert.equal(ev.groq.calls, 2);
});

test("capability brief names why capabilities are off and what to do, without listing internals", async () => {
  const { capabilityBrief } = await import("../capability-admin.js");
  const runtime = { settings: () => aiSettingsSchema.parse({}), companyRow: () => null };
  const off = capabilityBrief({ runtime, env: {} });
  assert.ok(off.diagnosis.some((d) => d.code === "infrastructure" && d.count > 0 && /MIRAI_UNIVERSAL/.test(d.action)));
  const on = capabilityBrief({ runtime, env: { MIRAI_UNIVERSAL_WRITES: "true", MIRAI_UNIVERSAL_READS: "true" } });
  assert.ok(on.diagnosis.some((d) => d.code === "not-enabled" && /Operativo ampliado/.test(d.action)));
  assert.ok(on.active > 0 && on.active < on.configurable);
  assert.ok(on.neverActivatable > 0);
});

test("an empty reply cut at the output cap fails with its real cause (not provider_unavailable), keeping the usage", async () => {
  const { createAiRouter } = await import("../ai-router.js");
  const body = { model: "m", choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 2038, completion_tokens: 1152 } };
  const router = createAiRouter({ env: { GROQ_API_KEY: "gk" }, fetchImpl: async () => ({ ok: true, status: 200, headers: new Map(), json: async () => body, text: async () => "" }) });
  await assert.rejects(router.runTask({ task: "mirai_classify", messages: [{ role: "user", content: "hola" }] }), (e) => e.stop?.stopReason === "output_limit" && e.usage?.completion_tokens === 1152);
});

test("a gateway request without an explicit effort asks the reasoning model for a low one (no whole-cap thinking)", async () => {
  const { chatComplete } = await import("../ai-client.js");
  let sent;
  await chatComplete({ baseUrl: "https://openrouter.ai/api/v1", apiPath: "/chat/completions", apiKey: "k", model: "openai/gpt-5-nano", dialect: "gateway", messages: [{ role: "user", content: "hola" }], maxTokens: 900,
    fetchImpl: async (_u, o) => { sent = JSON.parse(o.body); return { ok: true, status: 200, headers: new Map(), json: async () => ({ model: "m", choices: [{ message: { content: "ok" } }] }), text: async () => "" }; } });
  assert.deepEqual(sent.reasoning, { effort: "low", exclude: true });
});

test("a failed gateway call logs one safe JSON line with the cause and why there was no fallback (no prompt, no key)", async () => {
  const { createAiRouter } = await import("../ai-router.js");
  const lines = [], orig = console.warn;
  console.warn = (l) => lines.push(l);
  try {
    const body = { model: "m", choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { prompt_tokens: 10, completion_tokens: 1152 } };
    const router = createAiRouter({ env: { GROQ_API_KEY: "SECRET-KEY" }, fetchImpl: async () => ({ ok: true, status: 200, headers: new Map(), json: async () => body, text: async () => "" }) });
    await assert.rejects(router.runTask({ task: "mirai_classify", messages: [{ role: "user", content: "PRIVATE-PROMPT" }] }));
  } finally { console.warn = orig; }
  const log = lines.map((l) => JSON.parse(l)).find((l) => l.event === "ai.call.failed");
  assert.equal(log.stopReason, "output_limit");
  assert.equal(log.finishReason, "length");
  assert.equal(log.fallback, "none");
  assert.equal(log.fallbackReason, "no_next_target");
  assert.equal(log.outputTokens, 1152);
  assert.ok(!lines.join("").includes("SECRET-KEY") && !lines.join("").includes("PRIVATE-PROMPT"));
});
