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

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_RETRY_DELAY_MS = 1200;
const DEFAULT_MAX_ATTEMPTS = 2;

export class AiClientError extends Error {
  constructor(message, { status = 502, retryAfterMs = null, attempts = null, failure = null, charged = 0 } = {}) {
    super(message);
    this.name = "AiClientError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.attempts = attempts; // requests actually sent (telemetry: retries = attempts - 1)
    // Block D: what failed (auth, credits, budget, forbidden, model, invalid, privacy, rate, server, timeout, network,
    // cancelled) and how many attempts may have reached the provider and been charged without a known cost.
    this.failure = failure;
    this.charged = charged;
  }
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
}) {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const reasoning = dialect === "gateway"
    ? (reasoningEffort ? { reasoning: { effort: reasoningEffort, exclude: true } } : {})
    : (isReasoningModel(model) ? { reasoning_format: "hidden", ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) } : {});
  const body = {
    model,
    temperature,
    [useMaxCompletionTokens ? "max_completion_tokens" : "max_tokens"]: maxTokens,
    ...(tools ? { tools, tool_choice: toolChoice ?? "auto" } : {}),
    ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    ...reasoning,
    ...(extraBody ?? {}),
    messages,
  };
  let lastErr;
  let delay = retryDelayMs;
  let charged = 0;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, delay));
    if (signal?.aborted) throw new AiClientError("Solicitud cancelada.", { status: 499, attempts: attempt, failure: "cancelled", charged });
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
      // A refused connection never reached the provider; anything else may have (and non-streaming calls keep running).
      const refused = err?.cause?.code === "ECONNREFUSED";
      if (!refused) charged += 1;
      if (signal?.aborted) throw new AiClientError("Solicitud cancelada.", { status: 499, attempts: attempt + 1, failure: "cancelled", charged });
      lastErr = new AiClientError(`No se pudo contactar al proveedor de IA (${provider})${timedOut ? ": tiempo de espera agotado" : ""}.`, { status: 502, attempts: attempt + 1, failure: timedOut ? "timeout" : "network", charged });
      continue;
    }
    clearTimeout(timer);
    signal?.removeEventListener("abort", onCancel);
    if (res.status >= 500) charged += 1;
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
      // Rejected before inference (nothing charged). The detail is the provider's own message, never our request.
      throw new AiClientError(`${provider} rechazo la peticion (${res.status}): ${detail.slice(0, 300)}`, { status: 502, attempts: attempt + 1, failure: failureOf(res.status, detail), charged });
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
