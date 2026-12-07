import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { aiSettingsSchema, readSettings, SETTINGS_KEY, DATA_CLASSES } from "../ai-settings.js";
import { resolveCompanyConfig } from "../ai-effective.js";
import { createAiRuntime, runWithCompanyScope, aiUnavailableText, setAiRuntime } from "../ai-runtime.js";
import { createAiRouter } from "../ai-router.js";

const A = "01900000-0000-7000-8000-00000000000a", B = "01900000-0000-7000-8000-00000000000b", C = "01900000-0000-7000-8000-00000000000c";
const parse = (o = {}) => aiSettingsSchema.parse(o);
const instance = (o = {}) => ({ ...parse({ gateway: { enabled: true, variant: "openrouter" }, budget: { monthlyUsd: "10" }, ...o }), stored: true });
const own = (o = {}) => parse({ gateway: { enabled: true, variant: "openrouter" }, budget: { monthlyUsd: "5" }, groq: { enabled: false }, ollama: { enabled: false }, ...o });

test("effective config: inherit by default, disabled and the instance switch win, custom is clamped by the instance", () => {
  const inst = instance({ privacy: { classes: { financial: "zdr" } }, gateway: { enabled: true, variant: "openrouter", zdr: true, vision: false }, advanced: { allowedModels: ["gpt-5-nano", "gemini-3.6-flash"], maxOutputTokens: 2000 } });
  assert.equal(resolveCompanyConfig(inst, undefined).source, "inherit", "no row = the behaviour before D-MT");
  assert.equal(resolveCompanyConfig({ ...inst, companies: { ...inst.companies, defaultMode: "disabled" } }, undefined).source, "disabled");
  assert.equal(resolveCompanyConfig(inst, { mode: "disabled" }).reason, "company-disabled");
  assert.equal(resolveCompanyConfig({ ...inst, enabled: false }, { mode: "custom", settings: own() }).reason, "disabled");
  const row = { mode: "custom", settings: own({ privacy: { classes: { financial: "external", documents: "local" } }, gateway: { enabled: true, variant: "openrouter", zdr: false, vision: true }, advanced: { allowedModels: ["gpt-5-nano", "qwen4-35b-a3b"], maxOutputTokens: 6000 } }) };
  const cfg = resolveCompanyConfig(inst, row);
  assert.equal(cfg.source, "custom");
  assert.equal(cfg.settings.privacy.classes.financial, "zdr", "a company cannot relax the instance privacy floor");
  assert.equal(cfg.settings.privacy.classes.documents, "local", "but it can be stricter");
  assert.equal(cfg.settings.gateway.zdr, true);
  assert.equal(cfg.settings.gateway.vision, false);
  assert.deepEqual(cfg.settings.advanced.allowedModels, ["gpt-5-nano"]);
  assert.equal(cfg.settings.advanced.maxOutputTokens, 2000);
  const blocked = resolveCompanyConfig({ ...inst, companies: { ...inst.companies, allowedGateways: ["vercel"] } }, row);
  assert.equal(blocked.settings.gateway.enabled, false, "a gateway the instance does not allow is off");
  assert.equal(resolveCompanyConfig({ ...inst, companies: { ...inst.companies, allowCustom: false } }, row).source, "disabled");
});

// Runtime with fake storage: instance settings, company rows and sealed credentials, no network.
function fakeRuntime({ inst = instance(), rows = [], env = {} } = {}) {
  const creds = [];
  const prisma = {
    $queryRawUnsafe: async (sql) => {
      if (sql.includes("instance_config")) return [{ key: SETTINGS_KEY, value: JSON.stringify(inst) }];
      if (sql.includes("ai_company_config")) return rows;
      if (sql.includes("FROM ai_credential")) return creds;
      return [];
    },
    $executeRawUnsafe: async (sql, ...p) => { if (sql.includes("INSERT INTO ai_credential")) creds.push({ id: `c${creds.length}`, variant: p[0], company_id: p[1], key_id: p[2], nonce: p[3], ciphertext: p[4], tag: p[5], fingerprint: p[6], enabled: true }); },
  };
  return { prisma, rt: createAiRuntime({ prisma, env: { AI_CREDENTIAL_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, ...env } }) };
}

test("runtime: each company resolves its own route and key; disabled and unknown companies get none; the request scope picks the company", async () => {
  const { rt } = fakeRuntime({
    rows: [{ company_id: A, mode: "custom", settings: own() }, { company_id: B, mode: "custom", settings: own({ gateway: { enabled: true, variant: "vercel" } }) }, { company_id: C, mode: "disabled", settings: null }],
    env: { OPENROUTER_API_KEY: "sk-instance-env-aaaaaaaaaaaa", AI_GATEWAY_API_KEY: "vck-instance-env-aaaaaaaaaaaa", GROQ_API_KEY: "gsk-instance-env-aaaaaaaaaaaa" },
  });
  await rt.reload();
  await rt.credentials.save("openrouter", "sk-or-v1-company-a-0123456789abcdef", { companyId: A });
  // A has its own OpenRouter key, B (Vercel) has none yet, C is disabled.
  const planA = rt.plan("mirai_chat", { companyId: A });
  assert.deepEqual(planA.targets.map((t) => t.provider), ["gateway"], "A: its own gateway only (own Groq off, Ollama off), the instance Groq env key is not used");
  assert.equal(planA.targets[0].gateway, "openrouter");
  assert.equal(planA.config.source, "custom");
  assert.deepEqual(rt.plan("mirai_chat", { companyId: B }).targets, [], "B has no key of its own: nothing is borrowed from the instance");
  const planC = rt.plan("mirai_chat", { companyId: C });
  assert.deepEqual([planC.targets, planC.reason], [[], "company-disabled"]);
  const none = rt.plan("mirai_chat", { companyId: null });
  assert.deepEqual([none.targets, none.reason], [[], "no-company"], "no valid company: no generative request");
  assert.deepEqual(rt.plan("mirai_chat", { companyId: "01900000-0000-7000-8000-0000000000dd" }).targets.map((t) => t.provider).includes("gateway"), true, "an unknown company follows the instance default (inherit)");
  // Inside a request, the company comes from the validated context, read lazily.
  let active = A;
  const seen = await runWithCompanyScope(() => active, async () => { const a = rt.plan("mirai_chat").config.companyId; active = C; return [a, rt.plan("mirai_chat").config.companyId]; });
  assert.deepEqual(seen, [A, C]);
  setAiRuntime(rt);
  assert.equal(runWithCompanyScope(() => C, () => aiUnavailableText("mirai_chat")), "La IA generativa está desactivada para esta empresa.");
  setAiRuntime(null);
});

test("router: a disabled company never reaches a provider, even with the instance configured; a pinned operation keeps its configuration", async () => {
  const { rt } = fakeRuntime({
    rows: [{ company_id: A, mode: "custom", settings: own({ groq: { enabled: true } }) }, { company_id: C, mode: "disabled", settings: null }],
  });
  await rt.reload();
  await rt.credentials.save("groq", "gsk-company-a-0123456789abcdefgh", { companyId: A });
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url: String(url), auth: init.headers.Authorization }); return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }); };
  const router = createAiRouter({ runtime: rt, fetchImpl });
  const msg = [{ role: "user", content: "hola" }];
  await assert.rejects(router.runTask({ task: "help_assistant", messages: msg, companyId: C }), (e) => e.status === 503 && e.failure === "company-disabled");
  await assert.rejects(router.runTask({ task: "help_assistant", messages: msg }), (e) => e.failure === "no-company");
  assert.equal(sent.length, 0, "no provider was called");
  const out = await router.runTask({ task: "help_assistant", messages: msg, companyId: A });
  assert.equal(out.provider, "groq");
  assert.equal(sent[0].auth, "Bearer gsk-company-a-0123456789abcdefgh", "the company's own Groq key, not the instance's");
});

test("cross-process: a switch-off or a stricter privacy policy saved by another API process applies to the very next provider call", async () => {
  // One shared database, two API processes: P1 writes, P2 has its settings cached and must not wait 30 s.
  const db = { inst: instance({ groq: { enabled: true } }), rows: [], ver: 1 };
  const prisma = {
    $queryRawUnsafe: async (sql) => {
      if (sql.includes("AS s")) return [{ s: `v${db.ver}`, c: `${db.rows.length}` }];
      if (sql.includes("instance_config")) return [{ key: SETTINGS_KEY, value: JSON.stringify(db.inst) }];
      if (sql.includes("ai_company_config")) return db.rows;
      return [];
    },
    $executeRawUnsafe: async () => {},
  };
  const p2 = createAiRuntime({ prisma, env: { GROQ_API_KEY: "gsk-instance-0123456789abcdefgh" } });
  await p2.reload();
  const sent = [];
  const fetchImpl = async () => { sent.push(1); return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 }); };
  const router = createAiRouter({ runtime: p2, fetchImpl });
  const msg = [{ role: "user", content: "hola" }];
  const op = { companyId: A };
  await router.runTask({ task: "help_assistant", messages: msg, operation: op });
  assert.equal(sent.length, 1, "control: the call goes out");
  // P1 makes every data class local-only (no local provider here): the pinned operation must not keep the old policy.
  db.inst = instance({ groq: { enabled: true }, privacy: { classes: Object.fromEntries(DATA_CLASSES.map((c) => [c, "local"])) } }); db.ver += 1;
  await assert.rejects(router.runTask({ task: "help_assistant", messages: msg, operation: op }), (e) => e.failure === "privacy");
  // P1 switches company A off.
  db.inst = instance({ groq: { enabled: true } }); db.rows = [{ company_id: A, mode: "disabled", settings: null }]; db.ver += 1;
  await assert.rejects(router.runTask({ task: "help_assistant", messages: msg, companyId: A }), (e) => e.failure === "company-disabled");
  assert.equal(sent.length, 1, "nothing else reached the provider");
});
