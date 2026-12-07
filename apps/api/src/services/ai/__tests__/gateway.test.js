import test from "node:test";
import assert from "node:assert/strict";
import { costMicro, decimalToMicro, microToUsd, perMillionToPico, perTokenToPico } from "../gateway/money.js";
import { MODEL_CATALOG, findModel, maxCallCostMicro, pickModel, priceFor, availabilityOf } from "../gateway/model-catalog.js";
import { gatewayEndpoint, gatewayRequestExtras, reportedCostMicro, effectiveProviderOf, gatewayKeyStatus, fetchGatewayCatalog } from "../gateway/gateway-variants.js";
import { chatComplete, failureOf } from "../ai-client.js";

test("money: exact integers, costs rounded up, never floats", () => {
  assert.equal(decimalToMicro("10"), 10_000_000n);
  assert.equal(decimalToMicro("7.5"), 7_500_000n);
  assert.equal(decimalToMicro("0.0000001"), 1n, "sub-micro rounds up");
  assert.equal(decimalToMicro(0.000123), 123n);
  assert.equal(decimalToMicro("-1"), null);
  assert.equal(perMillionToPico("0.40"), 400_000n);
  assert.equal(perTokenToPico("0.0000004"), 400_000n, "per-token and per-million agree");
  assert.equal(costMicro(1_000_000, 400_000n), 400_000n, "1M tokens at $0.40/M = $0.40");
  assert.equal(costMicro(1, 1n), 1n, "a fraction of a micro-dollar is charged as one");
  assert.equal(microToUsd(1_234_567n), "1.234567");
});

test("catalog: every entry is complete for both gateways and capabilities are explicit", () => {
  for (const e of MODEL_CATALOG) {
    for (const g of ["openrouter", "vercel"]) {
      assert.ok(e.ids[g], `${e.key} id ${g}`);
      assert.ok(e.price[g].input > 0n && e.price[g].output > 0n, `${e.key} price ${g}`);
    }
    assert.equal(typeof e.vision, "boolean");
    assert.ok(e.contextMax > 0 && e.outputMax > 0);
  }
  assert.notEqual(findModel("qwen4-35b-a3b").ids.openrouter, findModel("qwen4-35b-a3b").ids.vercel, "ids differ per gateway");
});

test("catalog: model choice by tier, capability and context; live price can only raise the charge", () => {
  assert.equal(pickModel({ gateway: "openrouter", tier: "economy" }).tier, "economy");
  assert.equal(pickModel({ gateway: "vercel", tier: "advanced" }).key, "gemini-3.6-flash");
  const vision = pickModel({ gateway: "openrouter", tier: "economy", needs: { vision: true, structured: true } });
  assert.ok(vision.vision && vision.structured);
  assert.ok(pickModel({ gateway: "openrouter", tier: "economy", contextTokens: 200_000 }).contextMax >= 200_000);
  assert.equal(pickModel({ gateway: "openrouter", tier: "economy", allowed: ["nope"] }), null);
  const e = findModel("gpt-5-nano");
  const snapshot = { models: { "openai/gpt-5-nano": { input: "100000", output: "100000" } } };
  assert.equal(priceFor(e, "openrouter", snapshot).output, e.price.openrouter.output, "a lower live price is ignored");
  assert.equal(priceFor(e, "openrouter", { models: { "openai/gpt-5-nano": { input: "900000", output: "400000" } } }).input, 900_000n);
  assert.equal(availabilityOf(e, "openrouter", { models: {} }), "unavailable");
  assert.equal(availabilityOf(e, "openrouter", null), "unverified");
  assert.equal(pickModel({ gateway: "openrouter", tier: "economy", allowed: ["gpt-5-nano"], snapshot: { models: {} } }), null, "unavailable models are never routed");
  // 4000 input + 1000 output at $0.05/$0.40 per M = 200 + 400 micro-USD
  assert.equal(maxCallCostMicro(e, "openrouter", { inputTokens: 4000, maxOutputTokens: 1000 }), 600n);
});

test("variants: fixed endpoints, loopback-only override, request extras, cost and provider parsing", () => {
  assert.equal(gatewayEndpoint("openrouter").origin, "https://openrouter.ai");
  assert.equal(gatewayEndpoint("vercel", { AI_GATEWAY_LOCAL_OVERRIDE_URL: "https://evil.example" }).origin, "https://ai-gateway.vercel.sh");
  assert.equal(gatewayEndpoint("vercel", { AI_GATEWAY_LOCAL_OVERRIDE_URL: "http://127.0.0.1:9999" }).origin, "http://127.0.0.1:9999/vercel");
  assert.throws(() => gatewayEndpoint("other"));
  assert.deepEqual(gatewayRequestExtras("openrouter", { zdr: true }).extraBody, { provider: { zdr: true, data_collection: "deny" } });
  assert.deepEqual(gatewayRequestExtras("vercel", { zdr: true }).extraBody, { providerOptions: { gateway: { zeroDataRetention: true } } });
  assert.deepEqual(gatewayRequestExtras("vercel").extraBody, {});
  // The budget's price caps the upstream OpenRouter may pick (0.09 / 0.18 USD per million tokens).
  assert.deepEqual(gatewayRequestExtras("openrouter", { zdr: true, maxPrice: { input: 90000n, output: 180000n } }).extraBody,
    { provider: { zdr: true, data_collection: "deny", max_price: { prompt: 0.09, completion: 0.18 } } });
  assert.equal(reportedCostMicro("openrouter", { usage: { cost: 0.00042 } }), 420n);
  assert.equal(reportedCostMicro("vercel", { usage: { prompt_tokens: 3 } }), null, "unknown is null, not 0");
  assert.equal(effectiveProviderOf("openrouter", { provider: "DeepInfra" }), "DeepInfra");
});

test("failure classes: pre-processing rejections are never charged; 5xx, timeouts and 200-with-error may be", async () => {
  assert.equal(failureOf(401), "auth");
  assert.equal(failureOf(402, '{"error":{"message":"Insufficient credits"}}'), "credits");
  assert.equal(failureOf(402, '{"error":{"type":"quota_for_entity_exceeded"}}'), "budget");
  assert.equal(failureOf(403, "key limit exceeded"), "budget");
  assert.equal(failureOf(404), "model");
  assert.equal(failureOf(400, '{"type":"no_zdr_providers_available"}'), "privacy");
  const res = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const base = { provider: "gateway", baseUrl: "http://x", apiPath: "/c", apiKey: "k", model: "m", messages: [], retryDelayMs: 1, dialect: "gateway" };
  await assert.rejects(chatComplete({ ...base, fetchImpl: res(402, { error: { message: "Insufficient credits" } }) }), (e) => e.failure === "credits" && e.charged === 0);
  await assert.rejects(chatComplete({ ...base, fetchImpl: res(503, {}) }), (e) => e.failure === "server" && e.charged === 2);
  await assert.rejects(chatComplete({ ...base, fetchImpl: res(200, { error: { message: "upstream" } }) }), (e) => e.failure === "invalid" && e.charged === 1);
  let sent;
  const ok = await chatComplete({ ...base, reasoningEffort: "low", extraBody: { provider: { zdr: true } }, fetchImpl: async (url, init) => { sent = init; return new Response(JSON.stringify({ id: "gen-1", choices: [{ message: { content: "hola" } }], usage: { cost: 0.001 } }), { status: 200 }); } });
  const body = JSON.parse(sent.body);
  assert.equal(sent.redirect, "error");
  assert.equal(body.reasoning_format, undefined, "no Groq-only fields on gateways");
  assert.deepEqual(body.reasoning, { effort: "low", exclude: true });
  assert.deepEqual(body.provider, { zdr: true });
  assert.equal(ok.payload.id, "gen-1");
});

test("connection test and catalog refresh read without inference; the catalog never gets the key", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization ?? null });
    if (url.endsWith("/api/v1/key")) return new Response(JSON.stringify({ data: { limit: 10, limit_remaining: 9.5, usage_monthly: 0.5, limit_reset: "monthly" } }), { status: 200 });
    if (url.endsWith("/v1/credits")) return new Response("{}", { status: 401 });
    return new Response(JSON.stringify({ data: [{ id: "openai/gpt-5-nano", pricing: { prompt: "0.00000005", completion: "0.0000004" }, context_length: 400000 }, { id: "router/auto", pricing: { prompt: "-1", completion: "-1" } }] }), { status: 200 });
  };
  assert.deepEqual(await gatewayKeyStatus("openrouter", "sk-test", { fetchImpl }), { ok: true, limitUsd: 10, remainingUsd: 9.5, usedUsd: 0.5, reset: "monthly", freeTier: null });
  assert.deepEqual(await gatewayKeyStatus("vercel", "bad", { fetchImpl }), { ok: false, reason: "auth" });
  const models = await fetchGatewayCatalog("openrouter", { fetchImpl });
  assert.deepEqual(Object.keys(models), ["openai/gpt-5-nano"], "dynamic-price routers are skipped");
  assert.equal(models["openai/gpt-5-nano"].output, "400000");
  assert.equal(seen.at(-1).auth, null);
});

test("catalog: exponent prices parse; a snapshot of one gateway never judges the other", () => {
  assert.equal(perTokenToPico("6e-8"), 60_000n);
  assert.equal(perTokenToPico("1.5E-7"), 150_000n);
  const e = findModel("gpt-5-mini");
  const vercelSnap = { variant: "vercel", models: { [e.ids.vercel]: { input: String(e.price.vercel.input), output: String(e.price.vercel.output) } } };
  assert.equal(availabilityOf(e, "vercel", vercelSnap), "available");
  assert.equal(availabilityOf(e, "openrouter", vercelSnap), "unverified");
  assert.ok(pickModel({ gateway: "openrouter", tier: "standard", needs: { tools: true }, snapshot: vercelSnap }));
});
