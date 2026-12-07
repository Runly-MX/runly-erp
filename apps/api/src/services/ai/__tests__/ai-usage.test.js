import test from "node:test";
import assert from "node:assert/strict";
import { createAiMeter, estimateRequestTokens, normalizeUsage, runUsageColumns } from "../ai-usage.js";
import { preClassify } from "../../../routes/chat/mirai-classifier.js";

test("normalizeUsage: OpenAI-compatible fields, details, and null for what was not reported", () => {
  assert.deepEqual(normalizeUsage({ prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 4 } }),
    { input: 10, output: 5, reasoning: null, cached: 4, total: 15 });
  assert.deepEqual(normalizeUsage({ input_tokens: 3, output_tokens: 2 }), { input: 3, output: 2, reasoning: null, cached: null, total: 5 });
  assert.equal(normalizeUsage(null), null);
  assert.equal(normalizeUsage({ foo: 1 }), null);
});

test("runUsageColumns: partial when a call reported nothing; none without calls", () => {
  const meter = createAiMeter();
  meter.record({ task: "mirai_chat", provider: "groq", model: "m", usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 }, attempts: 2, estimatedInput: 120 });
  meter.record({ task: "mirai_chat", provider: "ollama", model: "q", usage: null, attempts: 1, estimatedInput: 80 });
  const cols = runUsageColumns(meter, { feature: "home" });
  assert.equal(cols.usageSource, "partial");
  assert.equal(cols.inputTokens, 100);
  assert.equal(cols.estimatedInputTokens, 200);
  assert.equal(cols.retries, 1);
  assert.equal(cols.callCount, 2);
  const none = runUsageColumns(createAiMeter(), { feature: "home" });
  assert.equal(none.usageSource, "none");
  assert.equal(none.inputTokens, null);
  assert.equal(none.callCount, 0);
});

test("estimateRequestTokens is conservative (chars / 3) and counts tools", () => {
  const msgs = [{ role: "user", content: "x".repeat(300) }];
  assert.equal(estimateRequestTokens(msgs), 104);
  assert.ok(estimateRequestTokens(msgs, [{ type: "function", function: { name: "a", description: "b".repeat(90) } }]) > 104);
});

test("preClassify: rules settle what they can, the model only for mixed live signals", () => {
  assert.deepEqual(preClassify("cuanto esta el dolar hoy", { webEnabled: false }), { route: "chat", mode: "rule:no-web" });
  assert.deepEqual(preClassify("cuantos equipos hay en bodega", { webEnabled: true }), { route: "chat", mode: "rule:no-live" });
  assert.deepEqual(preClassify("¿Cuál es el tipo de cambio del dólar?", { webEnabled: true }), { route: "live", mode: "rule:live" });
  assert.equal(preClassify("compara el precio de mis laptops con el mercado", { webEnabled: true }), null);
  assert.equal(preClassify("que noticias hay de hoy", { webEnabled: true })?.route, "live");
  assert.equal(preClassify("que reuniones tengo hoy", { webEnabled: true }), null);
});
