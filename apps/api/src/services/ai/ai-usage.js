// AI usage telemetry (Home 3 Block C, MirAI 2.0 M1.0). Normalizes what an OpenAI-compatible provider reports,
// collects one entry per model call of an operation (classifier apart, by task) and turns them into chat_mirai_run
// columns. Unknown is NULL, never 0; reported and estimated tokens are kept apart. Never stores prompts or content.
import { reasonOf, stopDiagnostic } from './ai-stop.js';

// Conservative estimate when no tokenizer is available: Spanish averages ~3.5-4 characters per token, so chars / 3
// over-counts on purpose; +4 per message for the role/framing overhead. Always labelled "estimated".
export const CHARS_PER_TOKEN = 3;
export const MESSAGE_OVERHEAD_TOKENS = 4;

export function estimateTextTokens(text) {
  const n = String(text ?? "").length;
  return n ? Math.ceil(n / CHARS_PER_TOKEN) : 0;
}

// Block E2: an image part costs a conservative flat amount (1280 px images), never its base64 length.
export const IMAGE_TOKENS = 1600;

function contentTokens(content) {
  if (!Array.isArray(content)) return estimateTextTokens(content);
  return content.reduce((n, part) => n + (part?.type === "image_url" ? IMAGE_TOKENS : estimateTextTokens(part?.text)), 0);
}

export function estimateMessageTokens(m) {
  const toolCalls = m?.tool_calls ? JSON.stringify(m.tool_calls) : "";
  return MESSAGE_OVERHEAD_TOKENS + contentTokens(m?.content) + estimateTextTokens(toolCalls)
    + estimateTextTokens(m?.tool_call_id) + estimateTextTokens(m?.name);
}

export function estimateRequestTokens(messages = [], tools = null, options = {}) {
  let total = 0;
  for (const m of messages) total += estimateMessageTokens(m);
  if (tools?.length) total += estimateTextTokens(JSON.stringify(tools));
  if (tools) total += estimateTextTokens(JSON.stringify(options.toolChoice ?? 'auto'));
  if (options.jsonMode) total += estimateTextTokens(JSON.stringify({ type: 'json_object' }));
  return total;
}

// Shared logical payload estimate. Base64 size is never mistaken for image tokens.
export function estimateRequest({ messages = [], tools = null, toolChoice, jsonMode = false, maxTokens = 0 } = {}) {
  const sections = { instructions: 0, currentAndHistory: 0, toolResults: 0, toolCalls: 0, images: 0, tools: 0, format: 0 };
  for (const m of messages) {
    const images = Array.isArray(m.content) ? m.content.filter(p => p?.type === 'image_url').length * IMAGE_TOKENS : 0;
    const calls = estimateTextTokens(m.tool_calls ? JSON.stringify(m.tool_calls) : '');
    sections.images += images; sections.toolCalls += calls;
    sections[m.role === 'tool' ? 'toolResults' : m.role === 'system' ? 'instructions' : 'currentAndHistory'] += estimateMessageTokens(m) - images - calls;
  }
  sections.tools = tools?.length ? estimateTextTokens(JSON.stringify(tools)) : 0;
  sections.format = (tools ? estimateTextTokens(JSON.stringify(toolChoice ?? 'auto')) : 0)
    + (jsonMode ? estimateTextTokens(JSON.stringify({ type: 'json_object' })) : 0);
  return { estimated: true, estimatedInputTokens: Object.values(sections).reduce((a,b) => a+b,0),
    reservedOutputTokens: maxTokens, toolCount: tools?.length ?? 0, sections };
}

const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

// OpenAI-compatible usage (Groq, Ollama, and later OpenRouter / Vercel AI Gateway) -> { input, output, reasoning,
// cached, total } or null when the provider reported nothing usable.
export function normalizeUsage(u) {
  if (!u || typeof u !== "object") return null;
  const input = count(u.prompt_tokens ?? u.input_tokens);
  const output = count(u.completion_tokens ?? u.output_tokens);
  const reasoning = count(u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens);
  const cached = count(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens);
  const total = count(u.total_tokens) ?? (input != null && output != null ? input + output : null);
  if (input == null && output == null && total == null) return null;
  return { input, output, reasoning, cached, total };
}

// One operation (a MirAI turn): every model call it made, in order.
export function createAiMeter() {
  const calls = [];
  return {
    calls,
    // route (Block D, from ai-router runTask): gateway, effective upstream provider, generation id, costs in micro-USD
    // as strings (estimated from catalog prices; reported by the gateway; null = unknown), fallback, failure class.
    record({ task, provider = null, model = null, usage = null, ms = null, attempts = null, estimatedInput = null, error = null, cancelled = false, route = null, stop = null, reservedOutput = null, compaction = null }) {
      calls.push({
        task, provider, model, usage: normalizeUsage(usage), ms: count(ms), attempts: count(attempts),
        estimatedInput: count(estimatedInput), reservedOutput: count(reservedOutput),
        ...(error ? { error: reasonOf(error) } : {}), ...(cancelled ? { cancelled: true } : {}),
        ...(stop ? { stop: stopDiagnostic(stop.stopReason, stop) } : {}),
        ...(compaction ? { compaction: { removedInstructions: count(compaction.removedInstructions), removedTools: count(compaction.removedTools), recoveredTokens: count(compaction.recoveredTokens) } } : {}),
        ...routeFields(route),
      });
    },
  };
}

const ROUTE_KEYS = ["gateway", "effectiveProvider", "generationId", "costEstimatedMicro", "costReportedMicro", "fallbackFrom", "failure", "spendId", "charged"];
function routeFields(route) {
  if (!route) return {};
  const out = {};
  for (const k of ROUTE_KEYS) if (route[k] != null) out[k] = typeof route[k] === "bigint" ? route[k].toString() : route[k];
  return out;
}

const sum = (calls, key) => {
  const values = calls.map((c) => c.usage?.[key]).filter((v) => v != null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
};

// chat_mirai_run columns from a meter. `feature`: home | direct | panel | mention. `context`: Context Builder report.
export function runUsageColumns(meter, { feature, classifier = null, cancelled = false, context = null } = {}) {
  const calls = meter?.calls ?? [];
  const reported = calls.filter((c) => c.usage);
  const estimates = calls.map((c) => c.estimatedInput).filter((v) => v != null);
  const usageSource = !calls.length ? "none"
    : reported.length === calls.length ? "reported"
      : reported.length ? "partial"
        : estimates.length ? "estimated" : "none";
  const main = calls.filter((c) => c.task !== "mirai_classify").at(-1) ?? calls.at(-1) ?? null;
  return {
    feature: feature ?? null,
    provider: main?.provider ?? null,
    ...(main?.model ? { model: main.model } : {}), // the model that really answered, not the configured default
    inputTokens: sum(reported, "input"),
    outputTokens: sum(reported, "output"),
    reasoningTokens: sum(reported, "reasoning"),
    cachedTokens: sum(reported, "cached"),
    totalTokens: sum(reported, "total"),
    usageSource,
    estimatedInputTokens: estimates.length ? estimates.reduce((a, b) => a + b, 0) : null,
    callCount: calls.length,
    retries: calls.reduce((n, c) => n + Math.max(0, (c.attempts ?? 1) - 1), 0),
    classifier,
    cancelled: Boolean(cancelled),
    aiCalls: calls,
    ...((context || meter?.operation?.tokenBudget) ? { context: { ...context,
      ...(meter?.operation?.tokenBudget ? { operationId: meter.operation.id, admission: meter.operation.tokenBudget.report(),
        selection: meter.operation.selection ?? null, stop: meter.operation.stop ?? null, outcome: meter.operation.outcome ?? null } : {}) } } : {}),
  };
}
