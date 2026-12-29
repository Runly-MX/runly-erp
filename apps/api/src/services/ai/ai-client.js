// apps/api/src/services/ai/ai-client.js
//
// Generic OpenAI-compatible chat-completions transport, shared by every AI
// task in Runly. Groq and local Ollama speak the same wire format, so one
// function handles both — the caller (ai-router.js) supplies baseUrl/apiPath/
// apiKey per provider. It consolidates the retry/transport pattern common to
// all 6 services it unifies; `reasoning_effort` is an explicit per-caller
// opt-in (via the `reasoningEffort` param) that preserves each service's own
// prior behavior, rather than being extracted verbatim from any single one.
// Gateway calls (MirAI 2.0 Block D) add extraBody/extraHeaders, never follow redirects, and report `charged`
// (attempts that failed after possibly reaching the provider) so accounting never treats them as free.
// Retries once on 429/5xx or a network error; throws AiClientError
// otherwise. Domain error classes (ChatServiceError, PfmServiceError,
// VisionServiceError, ...) are NOT thrown here — each service's own
// callGroq*-style wrapper translates AiClientError into its own error type,
// exactly as it did with the raw fetch it replaces.
import { isReasoningModel } from "../groq-model-helpers.js";
import { createSseParser, createStreamAccumulator } from "./ai-stream.js";
import { abortReason, AiStopError, providerStopReason, reasonOf, stopDiagnostic } from './ai-stop.js';

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_RETRY_DELAY_MS = 1200;
const DEFAULT_MAX_ATTEMPTS = 2;

export class AiClientError extends Error {
  constructor(message, { status = 502, retryAfterMs = null, attempts = null, failure = null, charged = 0, stopReason = null, stage = 'transport', origin = 'provider', resetMs = null } = {}) {
    super(message);
    this.name = "AiClientError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.attempts = attempts; // requests actually sent (telemetry: retries = attempts - 1)
    // Block D: what failed (auth, credits, budget, forbidden, model, invalid, privacy, rate, server, timeout, network,
    // cancelled) and how many attempts may have reached the provider and been charged without a known cost.
    this.failure = failure;
    this.charged = charged;
    this.stop = stopDiagnostic(stopReason ?? reasonOf({ failure, status }), { stage, origin,
      fallbackEligible: ['rate', 'server', 'timeout', 'network', 'credits', 'budget', 'model'].includes(failure) });
    if (resetMs) this.stop = { ...this.stop, resetMs };
  }
}

// The provider refused the MODEL's own output (a tool call that does not match its schema, or a tool that was not offered),
// not our request: asking again usually works. Groq reports it as a 400, or inside the stream.
const badGeneration = (detail) => /tool_use_failed|json_validate_failed|failed_generation|tool call validation failed/i.test(String(detail));
const badGenerationError = (provider, attempts, charged) => new AiClientError(`${provider} descarto la respuesta del modelo por formato.`, { status: 502, attempts, failure: "invalid", charged, stopReason: "invalid_response" });

// "Please try again in 13m22.5s" (the provider's own figure; never assumed when absent).
export function resetFromDetail(detail = '') {
  const m = /try again in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i.exec(detail);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Math.round(((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000);
}

// Status (and gateway error type) -> failure class. 402 = no credits; 403 with a limit/budget type = key or budget
// limit; 400 no_zdr_providers_available = privacy requirement could not be met.
export function failureOf(status, detail = "") {
  const d = String(detail);
  if (status === 401) return "auth";
  if (status === 402) return /quota_for_entity|budget|limit/i.test(d) && !/credits/i.test(d) ? "budget" : "credits";
  if (status === 403) return /limit|budget|quota/i.test(d) ? "budget" : "forbidden";
  if (status === 404) return "model";
  if (status === 400 && /no_zdr|zero.?data/i.test(d)) return "privacy";
  if (status === 400 && /model/i.test(d) && /not.?(found|exist|available)|invalid model/i.test(d)) return "model";
  return "invalid";
}

export async function chatComplete({
  provider,
  baseUrl,
  apiPath,
  apiKey,
  model,
  messages,
  tools,
  toolChoice,
  temperature = 0.2,
  maxTokens = 1000,
  jsonMode = false,
  useMaxCompletionTokens = false,
  reasoningEffort,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  respectRateLimit = false,
  fetchImpl,
  signal = null, // caller cancellation (e.g. the person pressed "Detener"): aborts the request, no retry
  dialect = "openai", // "gateway": no Groq-only fields; reasoning hidden through the standard `reasoning` object
  extraBody = null,
  extraHeaders = null,
  // Block E1: real streaming. onDelta(text) receives content as the provider produces it; the call still resolves
  // with the whole message. Once any text went out the call is never retried (the reader already saw it): a later
  // failure throws with failure "stream" (or "cancelled") and err.partial set.
  onDelta = null,
}) {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const reasoning = dialect === "gateway"
    // Without an explicit effort a reasoning model defaults to a high one and spends the whole output cap thinking (an empty answer).
    ? { reasoning: { effort: reasoningEffort ?? "low", exclude: true } }
    : (isReasoningModel(model) ? { reasoning_format: "hidden", ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) } : {});
  const body = {
    model,
    temperature,
    [useMaxCompletionTokens ? "max_completion_tokens" : "max_tokens"]: maxTokens,
    ...(tools ? { tools, tool_choice: toolChoice ?? "auto" } : {}),
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    ...reasoning,
    ...(extraBody ?? {}),
    ...(onDelta ? { stream: true, stream_options: { include_usage: true } } : {}),
    messages,
  };
  let lastErr;
  let delay = retryDelayMs;
  let charged = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delay));
    if (signal?.aborted) throw new AiClientError("Solicitud cancelada.", { status: 499, attempts: attempt, failure: "cancelled", stopReason: abortReason(signal), charged });
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const onCancel = () => controller.abort();
    signal?.addEventListener("abort", onCancel, { once: true });
    let res;
    try {
      res = await fetchFn(`${baseUrl}${apiPath}`, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          ...(extraHeaders ?? {}),
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCancel);
      if (err instanceof AiStopError) { err.charged = charged; err.attempts = attempt; throw err; } // Preserve prior uncertain sends.
      // A refused connection never reached the provider; anything else may have (and non-streaming calls keep running).
      const refused = err?.cause?.code === "ECONNREFUSED";
      if (!refused) charged += 1;
      if (signal?.aborted) throw new AiClientError("Solicitud cancelada.", { status: 499, attempts: attempt + 1, failure: "cancelled", stopReason: abortReason(signal), charged });
      lastErr = new AiClientError(`No se pudo contactar al proveedor de IA (${provider})${timedOut ? ": tiempo de espera agotado" : ""}.`, { status: 502, attempts: attempt + 1, failure: timedOut ? "timeout" : "network", charged });
      continue;
    }
    clearTimeout(timer);
    if (onDelta && res.ok && res.body) {
      // The stream keeps the same cancellation; the timeout becomes an idle timeout between chunks.
      const out = await readStream(res, { controller, signal, onCancel, timeoutMs, onDelta, provider, attempt, charged });
      if (out.retry) { charged = out.charged; lastErr = out.error; continue; }
      return { message: out.acc.message(), model: out.acc.payload().model ?? model, provider, usage: out.acc.usage, attempts: attempt + 1, charged, payload: out.acc.payload(), streamed: true };
    }
    signal?.removeEventListener("abort", onCancel);
    if (res.status >= 500) charged += 1;
    if (res.status === 429) {
      // A DAILY quota (tokens or requests per day) will not clear in seconds: say so and do not spend another attempt on it.
      const detail = (await res.text().catch(() => "")).slice(0, 600);
      if (/\((?:TPD|RPD)\)/i.test(detail)) throw new AiClientError(`${provider} alcanzo su limite diario.`, { status: 429, attempts: attempt + 1, failure: "budget", charged, stopReason: "provider_budget", resetMs: resetFromDetail(detail) });
    }
    if (res.status === 429 || res.status >= 500) {
      let retryAfterMs = null;
      if (respectRateLimit && res.status === 429) {
        const retrySeconds = Number(res.headers.get("retry-after"));
        if (Number.isFinite(retrySeconds) && retrySeconds > 0) {
          retryAfterMs = Math.min(30_000, Math.max(15_000, retrySeconds * 1000 + 5000));
          delay = retryAfterMs;
        }
      }
      lastErr = new AiClientError(`${provider} respondio ${res.status}`, { status: res.status === 429 ? 429 : 502, retryAfterMs, attempts: attempt + 1, failure: res.status === 429 ? "rate" : "server", charged });
      continue;
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 600);
      if (res.status === 400 && badGeneration(detail)) { charged += 1; lastErr = badGenerationError(provider, attempt + 1, charged); continue; }
      // Rejected before inference (nothing charged). The detail is the provider's own message, never our request.
      throw new AiClientError(`${provider} rechazo la peticion (${res.status}).`, { status: 502, attempts: attempt + 1,
        failure: failureOf(res.status, detail), charged, stopReason: providerStopReason(res.status, detail) });
    }
    const payload = await res.json().catch(() => null);
    // Gateways may report a generation failure inside a 200 body: it may have been charged.
    if (!payload || (payload.error && !payload.choices)) {
      charged += 1;
      throw new AiClientError(`${provider} devolvio una respuesta no valida.`, { status: 502, attempts: attempt + 1, failure: "invalid", charged });
    }
    const message = payload?.choices?.[0]?.message ?? null;
    return { message, model: payload?.model ?? model, provider, usage: payload?.usage ?? null, attempts: attempt + 1, charged, payload };
  }
  throw lastErr ?? new AiClientError(`${provider} no respondio`, { status: 502, charged });
}

// Reads one streamed response. -> { acc } on success, { retry, error, charged } when nothing reached the reader and
// another attempt may run; throws when text was already delivered, on cancellation, or on an in-stream error.
async function readStream(res, { controller, signal, onCancel, timeoutMs, onDelta, provider, attempt, charged }) {
  const acc = createStreamAccumulator();
  const decoder = new TextDecoder();
  const reader = res.body.getReader();
  let emitted = false;
  let streamError = null;
  let timedOut = false;
  let idle = null;
  const arm = () => { clearTimeout(idle); idle = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs); };
  const parser = createSseParser((data) => {
    if (data === "[DONE]" || streamError) return;
    let chunk;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk?.error && !chunk.choices?.length) { streamError = chunk.error; return; }
    const text = acc.add(chunk);
    if (text) { emitted = true; onDelta(text); }
  });
  const fail = (failure, message) => {
    const partial = acc.message().content;
    const err = new AiClientError(message, { status: failure === "cancelled" ? 499 : 502, attempts: attempt + 1,
      failure: emitted && failure !== "cancelled" ? "stream" : failure, stopReason: failure === 'cancelled' ? abortReason(signal) : reasonOf({ failure }), charged: charged + 1 });
    if (partial) err.partial = partial;
    return err;
  };
  arm();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      parser.feed(decoder.decode(value, { stream: true }));
      if (streamError) break;
    }
    parser.end();
  } catch {
    clearTimeout(idle);
    if (signal?.aborted) throw fail("cancelled", "Solicitud cancelada.");
    const error = fail(timedOut ? "timeout" : "network", `La respuesta de ${provider} se interrumpió${timedOut ? " (tiempo de espera agotado)" : ""}.`);
    if (emitted) throw error;
    return { retry: true, error, charged: charged + 1 };
  } finally {
    clearTimeout(idle);
    signal?.removeEventListener("abort", onCancel);
  }
  // A failure reported inside the stream may have been charged.
  if (streamError && !emitted && badGeneration(`${streamError.code} ${streamError.message}`)) return { retry: true, error: badGenerationError(provider, attempt + 1, charged + 1), charged: charged + 1 };
  if (streamError) throw fail("invalid", `${provider} devolvio un error durante la respuesta.`);
  return { acc };
}
