// apps/api/src/routes/chat/mirai-service.js
//
// MirAI — the runly.chat AI assistant (Spec 1). Owns: the per-company bot
// user_profile, the per-user `mirai` conversation, an in-memory per-actor
// rate limit, and the Groq tool-calling loop. The model never writes to a
// module directly: write actions are proposals (mirai-module-tools.js) the
// user confirms on a card (mirai-proposal-service.js).
//
// user_profile.company_id present on live DB: NO (checked 2026-09-07)
import crypto from "node:crypto";
import { toLocalIso } from "@runly/core";
import { createAiRouter } from "../../services/ai/ai-router.js";
import { AiClientError } from "../../services/ai/ai-client.js";
import { aiUnavailableText, contextProfileFor, currentAiRuntime, isAiAvailable, isAiConfigured } from "../../services/ai/ai-runtime.js";
import { createOperation } from "../../services/ai/budget.js";
import { createOperationBudget } from "../../services/ai/context-builder.js";
import { contextPolicy } from "../../services/ai/adaptive-routing.js";
import { createPublicLookup } from "../../services/ai/public-lookup.js";
import { stripMentionTokens } from "../../lib/mention-utils.js";
import { ChatServiceError } from "./chat-service-error.js";
import { TOOL_DEFS, buildToolRunners, CHANNEL_TOOL_DEFS, buildChannelToolRunners } from "./mirai-tools.js";
import { runMiraiToolLoop } from "./mirai-tool-loop.js";
import { preClassify } from "./mirai-classifier.js";
import { createMiraiHomeTurn } from "./mirai-home-turn.js";
import { createMiraiCapabilityRunner } from "./mirai-capability-runner.js";
import { createCapabilityRegistry } from "../../mcp/registry.js";
import { createAiMeter, estimateRequestTokens, runUsageColumns } from "../../services/ai/ai-usage.js";
import { AiStopError, reasonOf, stopDiagnostic } from '../../services/ai/ai-stop.js';
import { noteHistoryData, noteToolData } from '../../services/ai/context-admission.js';
import { createMiraiThreadsService } from "./mirai-threads-service.js";
import { createWebSearchTool } from "./mirai-web-search.js";
import { parseMiraiPageContext } from "./mirai-module-tools.js";

const DEFAULT_MIRAI_MODEL = "openai/gpt-oss-120b";
const DEFAULT_WEB_MODEL = "groq/compound-mini";
import {CHAT_TOOL_ROUNDS as MAX_TOOL_ITERATIONS} from '../../services/ai/ai-execution-limits.js';
const HISTORY_LIMIT = 20;
const HISTORY_MESSAGE_MAX_CHARS = 4000;
// ~2.5K tokens: keeps a multi-round turn under the provider's per-minute limit.
const HISTORY_TOTAL_MAX_CHARS = 10_000;
const RATE_MAX = 20;
const RATE_WINDOW_MS = 60_000;
const GROQ_TIMEOUT_MS = 25_000;
// Reply left in the thread when the person stops a turn ("Detener").
const CANCELLED_TEXT = "Detuviste la respuesta. Puedes volver a preguntar cuando quieras.";
const TOOL_RESULT_MAX_BYTES = 8_000;
const BOT_EMAIL_DOMAIN = "bots.runly.local";
// Spec 4 — per-turn model routing.
const ROUTER_TIMEOUT_MS = 3_000;
const ROUTER_HISTORY_LIMIT = 4;
// gpt-oss is a reasoning model: with reasoning_format hidden the hidden chain
// still counts against max_tokens, so a tiny cap leaves `content` empty and
// every turn falls to the default. 120 is plenty for reasoning + one word and
// still costs a fraction of a cent.
const ROUTER_MAX_TOKENS = 120;
const ROUTER_BREAKER_MAX = 3;
const WEB_TIMEOUT_MS = 40_000;
// Compound models have a modest context window and reject big payloads (413).
// A live question is almost always self-contained — keep only a little context.
const WEB_HISTORY_LIMIT = 4;
const WEB_MSG_MAX_CHARS = 600;
const LIVE_RATE_MAX = 10;
const LIVE_RATE_WINDOW_MS = 300_000;
const ROUTES = ["chat", "general", "live"];
// Spec 3 — @MirAI channel mention.
const CHANNEL_COOLDOWN_MS = 15_000;
// Literal "@MirAI" token where a mention could sit. Case-insensitive.
// Does NOT match an email local-part ("x@mirai.com") or a longer word starting with "mirai".
const MIRAI_MENTION_RE = /(^|[\s([{<"'])@mirai\b/i;
// Sentinel id the composer inserts for the "@MirAI" autocomplete candidate,
// serialized by MentionTextarea as @[<id>:MirAI]. MUST stay byte-identical
// to MIRAI_MENTION_ID in apps/desktop/src/modules/runly.chat/lib/mirai.js.
const MIRAI_MENTION_ID = "00000000-0000-0000-0000-00000000b07a";

export function matchMiraiMention(body) {
  const s = String(body ?? "");
  return MIRAI_MENTION_RE.test(s) || s.includes(`@[${MIRAI_MENTION_ID}:`);
}

export { stripMentionTokens };

// Every tool round resends the whole history, so it shares one char budget.
// `rows` newest first; returns oldest first. The latest message always fits.
export function trimHistoryRows(rows) {
  let budget = HISTORY_TOTAL_MAX_CHARS;
  const kept = [];
  for (const m of rows) {
    const len = Math.min(String(m.body || "").length, HISTORY_MESSAGE_MAX_CHARS);
    if (kept.length && len > budget) break;
    budget -= len;
    kept.push(m);
  }
  return kept.reverse();
}

import { createMiraiHistoryAccess, RESTRICTED_HISTORY_TEXT } from "./mirai-history-access.js";
import { createScopedErpContextResolver, createMiraiRoutingGuard } from "./mirai-scoped-context.js";
import { partialResultText } from '../../services/result-sets/index.js';
import { ROUTER_SYSTEM, chatSystemPrompt, liveSystemPrompt, channelSystemPrompt, panelSystemPrompt, sanitizeAssistantText, turnErrorText } from "./mirai-prompts.js";

export { sanitizeAssistantText };

export function __systemPromptForTest() {
  return chatSystemPrompt();
}

export function __liveSystemPromptForTest() {
  return liveSystemPrompt();
}

export function __channelSystemPromptForTest() {
  return channelSystemPrompt();
}

export function __panelSystemPromptForTest() {
  return panelSystemPrompt();
}

export function createMiraiService({
  prisma,
  env = process.env,
  fetchImpl,
  visionService,
  chatSearchService,
  listMessages,          // = chatService.listMessages
  broadcaster = null,
  signAttachmentUrl = null, // (bucket, objectKey) => Promise<string>
  insertAssistantMessage = null, // ({ conversationId, botProfileId, body }) => Promise<msgRow>
  resolveUserContext = null, // (authUserId) => { profile, memberships, permissionSet, isAdmin } — for the ERP tools
  calendarEventService = null,
  callTranscriptService = null,
  moduleTools = null, // { toolset, attachMessage } from mirai-actions-wiring.js
  showRecords = null, // { def, run } from mirai-record-links.js (direct conversation only)
  showQueryResult = null, // { def, run } from mirai-query-result.js (direct conversation only)
  documentTools = null, // { def, run, available } from mirai-documents.js (Home turns)
}) {
  const fetchFn = fetchImpl ?? globalThis.fetch;
  // One router instance serves both mirai_classify (called before every
  // turn) and mirai_chat (the reply loop) — they share circuit-breaker
  // fate: repeated local failures on either task will open the circuit for
  // both for the cooldown window, even if the other task's model was
  // answering fine. Accepted tradeoff: both tasks safely fall back to
  // Groq either way, and splitting into two router instances per task
  // wasn't worth the added complexity for this service.
  const aiRouter = createAiRouter({ env, fetchImpl: fetchFn });
  // Kept as informational defaults (audit rows, _internals) — the actual
  // provider/model used per call is decided by aiRouter, not by these.
  const model = env.CHAT_MIRAI_MODEL || DEFAULT_MIRAI_MODEL;
  const webModel = env.CHAT_MIRAI_WEB_MODEL || DEFAULT_WEB_MODEL;
  const tavilyKey = env.TAVILY_API_KEY || "";
  const webKillSwitch = String(env.CHAT_MIRAI_WEB ?? "true").toLowerCase() === "false";
  // Prefer Tavily (works on the free tier); fall back to a Groq compound model
  // only if one is explicitly configured. `null` => no web path, `live` turns
  // degrade to "no internet". Unchanged: `live` always needs Groq (compound)
  // or Tavily+Groq-phrasing — mirai_web is not local-capable.
  const webProvider = webKillSwitch ? null : (tavilyKey ? "tavily" : (env.CHAT_MIRAI_WEB_MODEL ? "compound" : null));
  const webEnabled = webProvider !== null && Boolean(env.GROQ_API_KEY);
  // Shared Tavily client + record lookup for module assistants (public-lookup.js).
  const publicLookup = createPublicLookup({ env, fetchImpl: fetchFn });
  const tavilySearch = publicLookup.search;

  // What a reply read is kept with it; the history is shown to the model and to the reader only while that access holds.
  const resolveRoutingScope = createScopedErpContextResolver({ prisma, resolveUserContext });
  const historyAccess = createMiraiHistoryAccess({ prisma, resolveScope: resolveRoutingScope });
  const routingGuard = ctx => createMiraiRoutingGuard(resolveRoutingScope, ctx);

  const runners = buildToolRunners({
    prisma, listMessages, chatSearchService, visionService, resolveUserContext,
    callTranscriptService,
    signAttachmentUrl: signAttachmentUrl ?? (async () => { throw new Error("firma de adjuntos no disponible"); }),
  });

  // Per-process state: a multi-instance deployment gets N x the rate limit and
  // no global serialization of concurrent turns. Acceptable for v1.
  const buckets = new Map();       // actorProfileId -> number[]
  const liveBuckets = new Map();    // actorProfileId -> number[]  (Spec 4: `live` sub-limit)
  const channelCooldowns = new Map(); // conversationId -> last @MirAI reply epoch ms (Spec 3)
  const inFlight = new Set();       // conversationId currently being processed
  const turnAborts = new Map();     // conversationId -> Set<AbortController> of its pending direct turns
  let routerFailStreak = 0;         // Spec 4: classifier circuit breaker
  const channelRunners = buildChannelToolRunners({ prisma, callTranscriptService });

  function isConfigured() {
    return isAiAvailable("mirai_chat", env);
  }

  function checkRate(actorProfileId) {
    const now = Date.now();
    const arr = (buckets.get(actorProfileId) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
    // Reap a bucket once its window has fully drained instead of leaving one
    // empty array per past actor in the Map.
    if (arr.length === 0) buckets.delete(actorProfileId);
    if (arr.length >= RATE_MAX) return false;
    arr.push(now);
    buckets.set(actorProfileId, arr);
    return true;
  }

  // Spec 3: at most one @MirAI reply per channel per CHANNEL_COOLDOWN_MS —
  // stops a channel from being flooded with bot replies.
  function checkChannelCooldown(conversationId) {
    const now = Date.now();
    const last = channelCooldowns.get(conversationId) ?? 0;
    if (now - last < CHANNEL_COOLDOWN_MS) return false;
    channelCooldowns.set(conversationId, now);
    return true;
  }

  // Spec 4: `live` turns hit a Groq compound model (web search) which costs
  // more per call — a tighter per-actor sub-limit on top of the base rate.
  function checkLiveRate(actorProfileId) {
    const now = Date.now();
    const arr = (liveBuckets.get(actorProfileId) ?? []).filter((t) => now - t < LIVE_RATE_WINDOW_MS);
    if (arr.length === 0) liveBuckets.delete(actorProfileId);
    if (arr.length >= LIVE_RATE_MAX) return false;
    arr.push(now);
    liveBuckets.set(actorProfileId, arr);
    return true;
  }

  // Spec 2026-09-30 §8 — web_search tool, available when Tavily is configured
  // and GROQ_API_KEY is set (it shares the Groq-backed tool loop).
  const webSearch = createWebSearchTool({ search: tavilySearch, enabled: webProvider === "tavily" && Boolean(env.GROQ_API_KEY), checkRate: checkLiveRate });

  // Core tools: always-on chat tools + web_search (if enabled); module tools
  // (mirai-module-tools.js) join per-ctx once a module is active for the turn.
  const coreDefs = [...TOOL_DEFS, ...(webSearch.enabled ? [webSearch.def] : [])];
  // Home turns build their own tool list; the MirAI conversation and the side panel share this one (text results: no card, no export there).
  const DOC_SURFACES = new Set(["direct", "panel"]);
  const getTools = (ctx) => [
    ...coreDefs,
    // Cards live in chat_messages.metadata, which the private panel doesn't have.
    ...(showRecords && ctx.surface === "direct" ? [showRecords.def] : []),
    ...(showQueryResult && ctx.surface === "direct" ? [showQueryResult.def] : []),
    ...(documentTools && DOC_SURFACES.has(ctx.surface) && documentTools.available(ctx) ? [documentTools.def] : []),
    ...(moduleTools ? moduleTools.toolset.getTools(ctx) : []),
  ];
  const runTool = async (name, args, ctx) => {
    if (runners[name]) return runners[name](args, ctx);
    if (name === "web_search") return webSearch.run(args, ctx);
    if (name === "show_records" && showRecords && ctx.surface === "direct") return showRecords.run(args, ctx);
    if (name === "show_query_result" && showQueryResult && ctx.surface === "direct") return showQueryResult.run(args, ctx);
    if (name === "documents" && documentTools && DOC_SURFACES.has(ctx.surface)) return documentTools.run(args, ctx);
    const r = moduleTools ? await moduleTools.toolset.run(name, args, ctx) : undefined;
    return r ?? { error: `Herramienta desconocida: ${name}` };
  };

  // -- bot identity -----------------------------------------------------
  async function getOrCreateMiraiProfile({ companyId }) {
    const existing = await prisma.$queryRaw`
      SELECT up.id
      FROM user_profile up
      JOIN membership mm ON mm.user_id = up.id AND mm.company_id = ${companyId}::uuid AND mm.enabled = true
      WHERE up.is_bot = true
      LIMIT 1
    `;
    if (existing.length) return existing[0].id;

    const authUserId = crypto.randomUUID();
    const email = `mirai+${companyId}@${BOT_EMAIL_DOMAIN}`;
    const inserted = await prisma.$queryRaw`
      INSERT INTO user_profile (id, auth_user_id, display_name, first_name, last_name, email, is_bot, enabled, updated_at)
      VALUES (uuidv7(), ${authUserId}::uuid, 'MirAI', 'MirAI', '', ${email}, true, true, NOW())
      ON CONFLICT (email) DO UPDATE SET is_bot = true
      RETURNING id
    `;
    const botId = inserted[0].id;
    await prisma.$executeRaw`
      INSERT INTO membership (id, company_id, user_id, enabled, updated_at)
      VALUES (uuidv7(), ${companyId}::uuid, ${botId}::uuid, true, NOW())
      ON CONFLICT DO NOTHING
    `;
    return botId;
  }

  // -- the mirai conversation --------------------------------------
  const threads = createMiraiThreadsService({ prisma, getOrCreateMiraiProfile });

  // Latest MirAI thread of the caller (created on first use); see mirai-threads-service.js.
  async function ensureMiraiConversation({ companyId, actorProfileId }) {
    return threads.ensure({ companyId, actorProfileId });
  }

  // -- the Groq tool-calling loop (Task 7) ----------------------------
  function clampToolResult(value) {
    let json = JSON.stringify(value ?? null);
    if (json.length > TOOL_RESULT_MAX_BYTES) {
      json = JSON.stringify({ truncated: true, note: "Resultado demasiado grande; pide un rango mas chico." });
    }
    return json;
  }

  // Thin wrapper: the actual HTTP transport, retry, local/Groq routing and
  // fallback all live in ai-router.js/ai-client.js. This function only adds
  // the one piece of behavior that's specific to MirAI: translating a
  // rate-limited Groq response into ChatServiceError when the caller asked
  // to respect the provider's rate limit (answerWithTools's respectRateLimit).
  // `meter` (ai-usage.js) records every call of the operation: provider, model, reported usage, attempts and the
  // conservative input estimate. No content is recorded.
  async function callGroqRaw({ task, model: m, messages, tools, toolChoice, maxTokens = 1000, timeoutMs = GROQ_TIMEOUT_MS, respectRateLimit = false, signal = null, meter = null, onDelta = null, jsonMode = false, requirements = {}, reasoningEffort }) {
    const started = Date.now();
    const estimatedInput = estimateRequestTokens(messages, tools);
    try {
      // meter.operation (Block D): one budget reservation for every round of the turn.
      const out = await aiRouter.runTask({ task, model: m, messages, tools, toolChoice, maxTokens, reasoningEffort, timeoutMs, respectRateLimit, signal, onDelta, jsonMode, requirements, operation: meter?.operation ?? null, feature: meter?.operation?.feature ?? "mirai" });
      meter?.record({ task, provider: out.provider, model: out.model, usage: out.usage, ms: Date.now() - started, attempts: out.attempts,
        estimatedInput: out.admission?.estimatedInputTokens ?? estimatedInput, route: out.route, stop: out.stop,
        reservedOutput: out.admission?.reservedOutputTokens ?? maxTokens, compaction: out.compaction });
      return out.message;
    } catch (err) {
      meter?.record({ task, model: m ?? null, usage: err?.usage ?? null, ms: Date.now() - started, attempts: err?.attempts ?? null,
        estimatedInput: err.stop?.estimatedInputTokens ?? estimatedInput, error: err, stop: err.stop,
        reservedOutput: err.stop?.reservedOutputTokens ?? maxTokens,
        cancelled: Boolean(signal?.aborted), route: err?.route ?? (err?.failure ? { failure: err.failure } : null) });
      if (respectRateLimit && err instanceof AiClientError && err.status === 429) {
        const rateError = new ChatServiceError('La IA alcanzó el límite temporal del proveedor. Espera un momento y vuelve a enviar; no se ha creado ningún registro.', 429);
        rateError.stop = err.stop; throw rateError;
      }
      throw err;
    }
  }

  // Rows of the direct chat as the reader may use them now: a reply whose sources were lost is not passed on.
  async function visibleRows(rows, reader) {
    if (!reader) return rows;
    return (await historyAccess.mark(rows, reader)).map((r) => (r.restricted ? { ...r, body: RESTRICTED_HISTORY_TEXT } : r));
  }

  async function loadHistory(conversationId, ctx = null) {
    if (typeof resolveUserContext === 'function' && ctx?.operation && ctx.actorAuthUserId && !ctx.operation.revalidate) ctx.operation.revalidate = await routingGuard(ctx);
    const rows = await prisma.$queryRaw`
      SELECT m.sender_type, m.body, m.message_type, m.metadata->'miraiSources' AS sources
      FROM chat_messages m
      WHERE m.conversation_id = ${conversationId}::uuid
        AND m.deleted_at IS NULL
        AND m.thread_root_id IS NULL
      ORDER BY m.created_at DESC
      LIMIT ${HISTORY_LIMIT}
    `;
    const kept = ctx ? await historyAccess.mark(trimHistoryRows(rows), ctx) : trimHistoryRows(rows);
    noteHistoryData(ctx?.operation, kept);
    // One huge pasted message must not be replayed in full on every later turn.
    const clip = (text) => (text.length > HISTORY_MESSAGE_MAX_CHARS ? `${text.slice(0, HISTORY_MESSAGE_MAX_CHARS)}
[mensaje largo recortado]` : text);
    return kept.map((m) => {
      if (m.sender_type === "assistant") return { role: "assistant", content: m.restricted ? RESTRICTED_HISTORY_TEXT : clip(m.body || "") };
      if (m.sender_type === "system") return { role: "user", content: `[sistema] ${clip(m.body || "")}` };
      return { role: "user", content: clip(m.body || "") };
    });
  }

  // -- Spec 4: turn classifier + web turn -----------------------------
  // Classify the turn in one word (chat | general | live). Never throws — on
  // failure returns { route: "chat" } and trips the circuit breaker.
  // Deterministic rules first (mirai-classifier.js); the model classifier only runs when they cannot settle it.
  // history: [{ role, content }] already filtered by the caller (Home turns); otherwise the last rows of the conversation.
  async function classifyTurn({ conversationId, userText, signal = null, meter = null, history = null, reader = null }) {
    const ruled = preClassify(userText, { webEnabled });
    if (ruled) return { route: ruled.route, ms: 0, mode: ruled.mode };
    if (routerFailStreak >= ROUTER_BREAKER_MAX) return { route: "chat", ms: 0, mode: "breaker" };
    const started = Date.now();
    try {
      if (typeof resolveUserContext === 'function' && reader?.actorAuthUserId && meter?.operation && !meter.operation.revalidate) meter.operation.revalidate = await routingGuard(reader);
      const rows = history
        ? history.slice(-ROUTER_HISTORY_LIMIT).map((m) => ({ sender_type: m.role === "assistant" ? "assistant" : "user", body: m.content }))
        : (await visibleRows(await prisma.$queryRaw`
        SELECT m.sender_type, m.body, m.metadata->'miraiSources' AS sources
        FROM chat_messages m
        WHERE m.conversation_id = ${conversationId}::uuid
          AND m.deleted_at IS NULL
          AND m.thread_root_id IS NULL
        ORDER BY m.created_at DESC
        LIMIT ${ROUTER_HISTORY_LIMIT}
      `, reader)).reverse();
      noteHistoryData(meter?.operation, rows);
      const messages = [
        { role: "system", content: ROUTER_SYSTEM },
        ...rows.map((m) => ({
          role: m.sender_type === "assistant" ? "assistant" : "user",
          content: String(m.body || "").slice(0, 500),
        })),
        { role: "user", content: String(userText).slice(0, 500) },
      ];
      const msg = await callGroqRaw({
        task: "mirai_classify", messages, maxTokens: ROUTER_MAX_TOKENS, timeoutMs: ROUTER_TIMEOUT_MS, signal, meter,
      });
      const word = String(msg?.content ?? "").trim().toLowerCase().split(/[^a-z]+/).filter(Boolean)[0];
      routerFailStreak = 0;
      return { route: ROUTES.includes(word) ? word : "general", ms: Date.now() - started, mode: "model" };
    } catch (err) {
      if (signal?.aborted) return { route: "chat", ms: Date.now() - started, routerError: "cancelled", mode: "model" };
      routerFailStreak += 1;
      if (err instanceof AiStopError) throw err;
      return { route: "chat", ms: Date.now() - started, routerError: reasonOf(err), mode: "model" };
    }
  }

  async function loadWebHistory(conversationId, reader = null) {
    const rows = await visibleRows(await prisma.$queryRaw`
      SELECT m.sender_type, m.body, m.metadata->'miraiSources' AS sources
      FROM chat_messages m
      WHERE m.conversation_id = ${conversationId}::uuid
        AND m.deleted_at IS NULL
        AND m.thread_root_id IS NULL
      ORDER BY m.created_at DESC
      LIMIT ${WEB_HISTORY_LIMIT}
    `, reader);
    rows.reverse();
    return rows.map((m) => ({
      role: m.sender_type === "assistant" ? "assistant" : "user",
      content: String(m.body || "").slice(0, WEB_MSG_MAX_CHARS),
    }));
  }

  // Resolve a `live` question. Tavily: search, then one gpt-oss call to phrase
  // the answer in Spanish with the source domain. Compound: a single call to
  // the compound model, which runs its own web tools.
  async function callWeb({ conversationId, query, signal = null, meter = null, reader = null }) {
    if (webProvider === "tavily") {
      const data = await tavilySearch(query || "");
      const results = Array.isArray(data?.results) ? data.results.slice(0, 5) : [];
      const evidence = [
        data?.answer ? `Resumen de la busqueda: ${data.answer}` : "",
        ...results.map((r, i) => `[${i + 1}] ${r.title ?? ""} (${r.url ?? ""})\n${String(r.content ?? "").slice(0, 500)}`),
      ].filter(Boolean).join("\n\n");
      if (!evidence.trim()) return "";
      const msg = await callGroqRaw({
        task: "mirai_web",
        model,
        meter,
        maxTokens: 700,
        timeoutMs: GROQ_TIMEOUT_MS,
        messages: [
          { role: "system", content: liveSystemPrompt() },
          { role: "user", content: `Pregunta del usuario: ${query || "(sin texto)"}\n\nResultados de una busqueda web (${toLocalIso()}):\n${evidence}\n\nResponde a la pregunta con estos resultados. Cita el dominio de la fuente entre parentesis y di la fecha si aparece. Si los resultados no responden, dilo.` },
        ],
      });
      return String(msg?.content ?? "").trim();
    }
    // compound
    const messages = [
      { role: "system", content: liveSystemPrompt() },
      ...(await loadWebHistory(conversationId, reader)),
    ];
    const m = await callGroqRaw({ task: "mirai_web", model: webModel, messages, maxTokens: 1000, timeoutMs: WEB_TIMEOUT_MS, signal, meter });
    return String(m?.content ?? "").trim();
  }

  // Block E5: one budget operation per MirAI request on every surface (classifier, every tool round, live search),
  // sized like the Home turn and settled once when the request ends.
  function requestMeter(feature, companyId) {
    const meter = createAiMeter();
    const policy = contextPolicy(currentAiRuntime()?.configFor(companyId)?.settings, env, { fallbackProfile: contextProfileFor(companyId) });
    meter.operation = createOperation({ feature, companyId: companyId ?? null, rounds: MAX_TOOL_ITERATIONS + 2, inputTokens: policy.operationInputLimit });
    meter.operation.tokenBudget = createOperationBudget(policy.profile, { operationInputLimit: policy.operationInputLimit });
    meter.operation.dataClasses = new Set();
    return meter;
  }
  const settleMeter = async (meter) => { if (meter?.operation?.spendId) await currentAiRuntime()?.budget.settle(meter.operation.spendId).catch(() => {}); };

  async function runTurn({ companyId, conversationId, actorProfileId, actorAuthUserId, triggerMessageId, route = "chat", routerMs = null, routerError = null, userText = "", pageContext = null, signal = null, meter = createAiMeter(), classifier = null }) {
    const startedAt = Date.now();
    const toolLog = [];
    if (routerError) toolLog.push({ routerError });
    let iterations = 0;
    let finalText = "";
    let runError = null;
    let runModel = model;
    let proposalId = null;
    let recordLinks = [];
    let resultBlocks = [];
    let turnCtx = null;

    if (route === "live") {
      // Tavily does the search, then the base model phrases the answer; compound
      // does everything itself. Record the model that actually ran the LLM.
      runModel = webProvider === "tavily" ? model : webModel;
      if (!webEnabled) {
        finalText = "No tengo acceso a datos en vivo ni a internet.";
        runError = "web-disabled";
      } else if (!checkLiveRate(actorProfileId)) {
        finalText = "Estoy limitando las busquedas en internet; intenta en unos minutos.";
        runError = "live-rate-limited";
      } else {
        try {
          finalText = (await callWeb({ conversationId, query: userText, signal, meter, reader: { companyId, actorProfileId, actorAuthUserId } })) || "Busque pero no encontre un dato confiable ahora mismo.";
        } catch (err) {
          const detail = String(err?.message ?? err);
          // The Groq compound (web-search) model is gated by plan/account and
          // returns 413 when it is not enabled — surface that as "no puedo
          // buscar", not a transient error.
          finalText = /413|request_too_large|not.*(enabled|available)/i.test(detail)
            ? "Ahora mismo no puedo consultar internet en este entorno."
            : "No pude buscar eso ahora mismo, intentalo de nuevo en un momento.";
          runError = detail.slice(0, 200);
        }
      }
    } else {
    try {
      const ctx = { companyId, actorProfileId, actorAuthUserId, conversationId, surface: "direct", pageContext, operation: meter.operation, meter, signal };
      turnCtx = ctx;
      const history = await loadHistory(conversationId, ctx);
      const contextLine = moduleTools ? await moduleTools.toolset.startTurn(ctx).catch(() => null) : null;
      const modulesLine = moduleTools ? await moduleTools.toolset.modulesLine(ctx) : null;
      const llmMessages = [
        { role: "system", content: chatSystemPrompt({ actions: Boolean(moduleTools), web: webEnabled }) },
        ...(modulesLine ? [{ role: "system", content: `Modulos disponibles (usa use_module directamente, sin list_modules): ${modulesLine}.` }] : []),
        ...(contextLine ? [{ role: "system", content: `Contexto de pantalla: ${contextLine}` }] : []),
        ...history,
      ];
      const out = await runMiraiToolLoop({
        callModel: (messages, tools) => callGroqRaw({ task: "mirai_chat", messages, tools, toolChoice: "auto", maxTokens: 1000, timeoutMs: GROQ_TIMEOUT_MS, respectRateLimit: true, signal, meter }),
        getTools: () => getTools(ctx), runTool,
        messages: llmMessages, ctx, toolLog, clampToolResult, signal,
        maxIterations: MAX_TOOL_ITERATIONS,
        tooManyStepsText: "No pude terminar de revisarlo (demasiados pasos). Intenta con algo mas concreto.",
        emptyText: "No pude responder ahora mismo, intentalo de nuevo en un momento.",
      });
      finalText = out.text;
      iterations = out.iterations;
      proposalId = ctx.proposalId ?? null;
      recordLinks = ctx.recordLinks ?? [];
      resultBlocks = ctx.resultBlocks ?? [];
    } catch (err) {
      // Admission can stop after tools have already produced useful cards/proposals.
      recordLinks = turnCtx?.recordLinks ?? recordLinks;
      resultBlocks = turnCtx?.resultBlocks ?? resultBlocks;
      proposalId = turnCtx?.proposalId ?? proposalId;
      err.stop = stopDiagnostic(reasonOf(err), { ...err.stop, partialResultsAvailable: Boolean(recordLinks.length || resultBlocks.length) });
      finalText = turnErrorText(err);
      toolLog.push({ error: reasonOf(err) });
      if (meter.operation) meter.operation.stop = stopDiagnostic(reasonOf(err), err.stop);
    }
    } // end route !== "live"

    // "Detener": whatever was in progress is dropped; the thread gets a short note
    // instead of a partial answer, and a proposal prepared mid-turn is not attached.
    if (signal?.aborted) {
      finalText = CANCELLED_TEXT;
      runError = "cancelled";
      proposalId = null;
      recordLinks = [];
      resultBlocks = (turnCtx?.resultBlocks??[]).filter(b=>b.resultSetId);
    }
    if(turnCtx&&showQueryResult?.revalidateResults&&!await showQueryResult.revalidateResults(turnCtx)){
      finalText='Los resultados ya no están disponibles con tus permisos actuales. Vuelve a consultar.';
      resultBlocks=turnCtx.resultBlocks??[];
    }
    if(turnCtx?.retainedResults?.length&&(runError||signal?.aborted||meter.operation?.stop?.stopReason&&meter.operation.stop.stopReason!=='completed')){
      finalText=`${signal?.aborted?'Detuviste la respuesta. ':''}${partialResultText(turnCtx.retainedResults)}`;
    }

    if(meter.operation)meter.operation.outcome={queryState:turnCtx?.retainedResults?.length?(turnCtx.retainedResults.some(r=>r.completeness!=='complete')?'partial':'completed'):'unknown',resultState:turnCtx?.retainedResults?.length?(turnCtx.retainedResults.some(r=>r.completeness!=='complete')?'partial':'available'):'unknown'};
    let replyInsertError = null;
    const miraiSources = turnCtx ? await historyAccess.stamp(turnCtx).catch(() => []) : [];
    try {
      const reply = await insertAssistantMessage({
        conversationId,
        body: sanitizeAssistantText(finalText),
        metadata: proposalId || recordLinks.length || resultBlocks.length || miraiSources.length
          ? { ...(proposalId ? { miraiProposalId: proposalId } : {}), ...(recordLinks.length ? { entityRefs: recordLinks } : {}), ...(resultBlocks.length ? { resultBlocks } : {}), ...(miraiSources.length ? { miraiSources } : {}) }
          : null,
      });
      if (proposalId && reply?.id) await moduleTools.attachMessage(proposalId, reply.id);
    } catch (err) {
      replyInsertError = String(err?.message ?? err).slice(0, 200);
      console.error("[runly.chat] mirai reply insert failed", err);
    }
    await settleMeter(meter);
    try {
      await prisma.chatMiraiRun.create({
        data: {
          companyId: companyId ?? null, conversationId, actorProfileId,
          triggerMessageId: triggerMessageId ?? null, model: runModel,
          toolCalls: toolLog, iterations, latencyMs: Date.now() - startedAt,
          route: route ?? "chat", routerMs: routerMs ?? null, surface: "direct",
          error: replyInsertError ?? runError ?? toolLog.find((x) => x.error)?.error ?? null,
          ...runUsageColumns(meter, { feature: "direct", classifier, cancelled: Boolean(signal?.aborted) }),
        },
      });
    } catch { /* audit is best-effort */ }
  }

  async function emitTyping(conversationId, typing) {
    if (!broadcaster) return;
    await broadcaster.broadcastToChannel(
      `chat:presence:${conversationId}`, "typing",
      { userId: "mirai", isTyping: typing },
    ).catch(() => {});
  }

  async function handleUserMessage({ companyId, conversationId, actorProfileId, actorAuthUserId, triggerMessageId }) {
    if (!isConfigured()) {
      await insertAssistantMessage({ conversationId, body: "MirAI no esta configurado en este entorno." });
      return;
    }
    if (!checkRate(actorProfileId)) {
      await insertAssistantMessage({ conversationId, body: "Voy un poco saturado, dame un momento e intentalo de nuevo." });
      return;
    }

    // "escribiendo..." starts right away: the classifier call below and a
    // provider rate-limit wait can take seconds. 3s refresh, not longer: the
    // chat client's presence hook auto-clears a typing flag after 4s of
    // silence (useChatPresence). A slower refresh flickers.
    emitTyping(conversationId, true);
    const keepAlive = setInterval(() => { emitTyping(conversationId, true); }, 3_000);
    let joined = false;
    // Every pending turn of the conversation is cancellable (cancelTurn aborts them all).
    const abort = new AbortController();
    abort.companyId = companyId ?? null; // a cancel from another company must never stop this turn
    if (!turnAborts.has(conversationId)) turnAborts.set(conversationId, new Set());
    turnAborts.get(conversationId).add(abort);
    try {
      // Spec 4: classify the turn (cheap Groq call) using the just-sent message.
      // Any failure falls back to route "chat" (Spec 1 behavior).
      let route = "chat";
      let routerMs = 0;
      let routerError = null;
      let userText = "";
      let pageContext = null;
      let classifier = null;
      const meter = requestMeter("direct", companyId);
      try {
        const [trigger] = triggerMessageId
          ? await prisma.$queryRaw`SELECT body, metadata FROM chat_messages WHERE id = ${triggerMessageId}::uuid LIMIT 1`
          : [];
        userText = String(trigger?.body ?? "").trim();
        pageContext = parseMiraiPageContext(trigger?.metadata?.miraiPageContext);
        if (userText) threads.autoTitle({ conversationId, text: userText }).catch(() => {});
        if (userText) {
          const c = await classifyTurn({ conversationId, userText, signal: abort.signal, meter, reader: { companyId, actorProfileId, actorAuthUserId } });
          route = c.route;
          routerMs = c.ms;
          routerError = c.routerError ?? null;
          classifier = c.mode ?? null;
        }
      } catch (e) {
        console.error("[runly.chat] mirai classify", e?.message ?? e);
      }

      // Serialize per conversation so replies stay in order.
      const waitStart = Date.now();
      while (inFlight.has(conversationId) && !abort.signal.aborted && Date.now() - waitStart < 30_000) {
        await new Promise((r) => setTimeout(r, 150));
      }
      inFlight.add(conversationId);
      joined = true;
      await runTurn({ companyId, conversationId, actorProfileId, actorAuthUserId, triggerMessageId, route, routerMs, routerError, userText, pageContext, signal: abort.signal, meter, classifier });
    } finally {
      const pending = turnAborts.get(conversationId);
      pending?.delete(abort);
      if (pending?.size === 0) turnAborts.delete(conversationId);
      clearInterval(keepAlive);
      if (joined) inFlight.delete(conversationId);
      await emitTyping(conversationId, false);
    }
  }

  // -- Spec 3: @MirAI channel mention -----------------------------
  async function runChannelTurn({ conversationId, actorProfileId, actorAuthUserId, route, userText = "", meter = null }) {
    if (route === "live") {
      if (!webEnabled) return { text: "No tengo acceso a datos en vivo ni a internet.", error: "web-disabled" };
      if (!checkLiveRate(actorProfileId)) return { text: "Estoy limitando las busquedas en internet; intenta en unos minutos.", error: "live-rate-limited" };
      try {
        return { text: (await callWeb({ conversationId, query: userText, meter })) || "Busque pero no encontre un dato confiable ahora mismo." };
      } catch (err) {
        const d = String(err?.message ?? err);
        return {
          text: /413|request_too_large|not.*(enabled|available)/i.test(d)
            ? "Ahora mismo no puedo consultar internet en este entorno."
            : "No pude buscar eso ahora mismo, intentalo de nuevo en un momento.",
          error: d.slice(0, 200),
        };
      }
    }
    const ctx = { conversationId, actorProfileId, actorAuthUserId, operation: meter?.operation, meter };
    const q = String(userText || "").replace(/@mirai/gi, "").trim();
    const llmMessages = [
      { role: "system", content: channelSystemPrompt() },
      {
        role: "user",
        content: q
          ? `Te mencionaron en la conversacion con: "${q}". Usa get_channel_messages si necesitas el contexto del hilo; si no, responde directamente.`
          : "(Te mencionaron sin una pregunta clara. Di brevemente que puedes hacer.)",
      },
    ];
    const toolLog = [];
    for (let iter = 0; iter < MAX_TOOL_ITERATIONS; iter += 1) {
      if (iter === MAX_TOOL_ITERATIONS - 1) {
        const stop = stopDiagnostic('tool_round_limit', { stage: 'tools', origin: 'execution', round: iter + 1 });
        if (meter?.operation) meter.operation.stop = stop;
        return { text: turnErrorText({ stop }), toolLog };
      }
      const msg = await callGroqRaw({
        task: "mirai_chat", messages: llmMessages, tools: CHANNEL_TOOL_DEFS, toolChoice: "auto",
        maxTokens: 800, timeoutMs: GROQ_TIMEOUT_MS, meter,
      });
      const toolCalls = msg?.tool_calls ?? [];
      if (!toolCalls.length) {
        const answer = String(msg?.content ?? "").trim();
        return answer
          ? { text: answer, toolLog }
          : { text: "No pude responder ahora mismo, intentalo de nuevo en un momento.", toolLog, error: "respuesta vacia de Groq" };
      }
      llmMessages.push({ role: "assistant", content: msg.content ?? "", tool_calls: toolCalls });
      for (const c of toolCalls) {
        let args = {};
        try { args = JSON.parse(c.function?.arguments || "{}"); } catch { args = {}; }
        const runner = channelRunners[c.function?.name];
        const t0 = Date.now();
        let result;
        noteToolData(meter?.operation, c.function?.name, args);
        try {
          result = runner ? await runner(args, ctx) : { error: `Herramienta desconocida: ${c.function?.name}` };
        } catch (err) {
          result = { error: `La herramienta fallo: ${String(err?.message ?? err).slice(0, 160)}` };
        }
        toolLog.push({ name: c.function?.name, ms: Date.now() - t0, ok: !result?.error });
        llmMessages.push({ role: "tool", tool_call_id: c.id, content: clampToolResult(result) });
      }
    }
    return { text: "No pude terminar de revisarlo; se mas concreto.", toolLog };
  }

  async function handleChannelMention({ companyId, conversationId, actorProfileId, actorAuthUserId, triggerMessageId, mentionText }) {
    if (!isConfigured()) return;
    if (!checkRate(actorProfileId)) return;             // silent — no "saturado" bubble in a public channel
    if (!checkChannelCooldown(conversationId)) return;  // silent
    const started = Date.now();
    // The body may carry @[uuid:Name] mention tokens (incl. @[<sentinel>:MirAI]) —
    // give the classifier and the model a readable "@Name" instead.
    const cleanText = stripMentionTokens(mentionText);
    let route = "chat";
    let routerMs = 0;
    let routerError = null;
    let classifier = null;
    const meter = requestMeter("mention", companyId);
    try {
      const c = await classifyTurn({ conversationId, userText: cleanText, meter });
      route = c.route;
      routerMs = c.ms;
      routerError = c.routerError ?? null;
      classifier = c.mode ?? null;
    } catch (e) {
      console.error("[runly.chat] mirai mention classify", e?.message ?? e);
    }

    let out;
    try {
      out = await runChannelTurn({ conversationId, actorProfileId, actorAuthUserId, route, userText: cleanText, meter });
    } catch (err) {
      out = { text: "No pude responder ahora mismo, intentalo de nuevo en un momento.", error: String(err?.message ?? err).slice(0, 200) };
    }

    try {
      await insertAssistantMessage({ conversationId, body: sanitizeAssistantText(out.text), replyToMessageId: triggerMessageId ?? null });
    } catch (err) {
      console.error("[runly.chat] mirai mention reply insert failed", err);
    }
    await settleMeter(meter);
    try {
      await prisma.chatMiraiRun.create({
        data: {
          companyId: companyId ?? null, conversationId, actorProfileId,
          triggerMessageId: triggerMessageId ?? null, model, surface: "mention",
          toolCalls: [...(routerError ? [{ routerError }] : []), ...(out.toolLog ?? [])],
          iterations: null, latencyMs: Date.now() - started, route, routerMs,
          error: out.error ?? null,
          ...runUsageColumns(meter, { feature: "mention", classifier }),
        },
      });
    } catch { /* audit is best-effort */ }
  }

  // -- Spec 2: private assistant panel -------------------------------
  async function getOrCreatePanelThread({ companyId, ownerProfileId, hostConversationId }) {
    const ins = await prisma.$queryRaw`
      INSERT INTO chat_mirai_thread (company_id, owner_profile_id, host_conversation_id)
      VALUES (${companyId ?? null}, ${ownerProfileId}::uuid, ${hostConversationId}::uuid)
      ON CONFLICT (owner_profile_id, host_conversation_id) WHERE enabled = true DO NOTHING
      RETURNING id
    `;
    if (ins.length) return ins[0].id;
    const [row] = await prisma.$queryRaw`
      SELECT id FROM chat_mirai_thread
      WHERE owner_profile_id = ${ownerProfileId}::uuid AND host_conversation_id = ${hostConversationId}::uuid AND enabled = true
      LIMIT 1
    `;
    return row?.id ?? null;
  }

  async function getPanelThread({ ownerProfileId, hostConversationId, reader = null }) {
    const threadId = await getOrCreatePanelThread({ companyId: null, ownerProfileId, hostConversationId });
    const rows = threadId
      ? await prisma.$queryRaw`
          SELECT role, content, sources, proposal_id AS "proposalId", created_at AS "createdAt"
          FROM chat_mirai_message WHERE thread_id = ${threadId}::uuid ORDER BY created_at ASC
        `
      : [];
    const marked = reader ? await historyAccess.mark(rows, reader) : rows;
    const messages = marked.map(({ sources: _sources, restricted, ...m }) => (restricted ? { ...m, content: RESTRICTED_HISTORY_TEXT, proposalId: null } : m));
    return { threadId, messages };
  }

  async function clearPanelThread({ ownerProfileId, hostConversationId }) {
    await prisma.$executeRaw`
      UPDATE chat_mirai_thread SET enabled = false, updated_at = NOW()
      WHERE owner_profile_id = ${ownerProfileId}::uuid AND host_conversation_id = ${hostConversationId}::uuid AND enabled = true
    `;
    return { cleared: true };
  }

  async function focusMessageContext({ hostConversationId, focusMessageId }) {
    if (!focusMessageId) return null;
    const [m] = await prisma.$queryRaw`
      SELECT m.body, m.conversation_id, up.display_name AS sender_name,
             (SELECT a.id FROM chat_attachments a WHERE a.message_id = m.id AND a.mime_type LIKE 'image/%' ORDER BY a.created_at LIMIT 1) AS image_attachment_id
      FROM chat_messages m LEFT JOIN user_profile up ON up.id = m.sender_user_id
      WHERE m.id = ${focusMessageId}::uuid LIMIT 1
    `;
    if (!m || m.conversation_id !== hostConversationId) return null;
    let line = `El usuario pregunta sobre este mensaje del chat: "${String(m.body ?? "").slice(0, 800)}" (de ${m.sender_name ?? "alguien"}).`;
    if (m.image_attachment_id) line += ` Tiene una imagen adjunta: attachmentId ${m.image_attachment_id} (usa describe_image).`;
    return line;
  }

  async function handlePanelMessage({ companyId, ownerProfileId, ownerAuthUserId, hostConversationId, threadId, content, focusMessageId }) {
    if (!isConfigured()) throw new Error("MIRAI_NOT_CONFIGURED");
    if (!checkRate(ownerProfileId)) throw new Error("MIRAI_RATE_LIMITED");
    const started = Date.now();

    await prisma.$executeRaw`
      INSERT INTO chat_mirai_message (thread_id, role, content)
      VALUES (${threadId}::uuid, 'user', ${String(content).slice(0, 2000)})
    `;

    let route = "chat";
    let routerMs = 0;
    let routerError = null;
    let classifier = null;
    const meter = requestMeter("panel", companyId);
    try {
      const c = await classifyTurn({ conversationId: hostConversationId, userText: String(content), meter });
      route = c.route;
      routerMs = c.ms;
      routerError = c.routerError ?? null;
      classifier = c.mode ?? null;
    } catch (e) {
      console.error("[runly.chat] mirai panel classify", e?.message ?? e);
    }

    let finalText = "";
    let runError = null;
    let proposalId = null;
    let panelCtx = null;
    const toolLog = routerError ? [{ routerError }] : [];

    if (route === "live") {
      if (!webEnabled) { finalText = "No tengo acceso a datos en vivo ni a internet."; runError = "web-disabled"; }
      else if (!checkLiveRate(ownerProfileId)) { finalText = "Estoy limitando las busquedas en internet; intenta en unos minutos."; runError = "live-rate-limited"; }
      else {
        try {
          finalText = (await callWeb({ conversationId: hostConversationId, query: String(content ?? ""), meter })) || "Busque pero no encontre un dato confiable ahora mismo.";
        } catch (err) {
          const d = String(err?.message ?? err);
          finalText = /413|request_too_large|not.*(enabled|available)/i.test(d)
            ? "Ahora mismo no puedo consultar internet en este entorno."
            : "No pude buscar eso ahora mismo, intentalo de nuevo en un momento.";
          runError = d.slice(0, 200);
        }
      }
    } else {
      const focus = await focusMessageContext({ hostConversationId, focusMessageId }).catch(() => null);
      const history = await prisma.$queryRaw`
        SELECT role, content, sources FROM chat_mirai_message
        WHERE thread_id = ${threadId}::uuid ORDER BY created_at DESC LIMIT ${HISTORY_LIMIT}
      `;
      history.reverse();
      const panelActor = { companyId, actorProfileId: ownerProfileId, actorAuthUserId: ownerAuthUserId };
      const seen = await historyAccess.mark(history, panelActor);
      noteHistoryData(meter.operation, seen);
      const llmMessages = [
        { role: "system", content: panelSystemPrompt({ actions: Boolean(moduleTools), web: webEnabled }) },
        ...(focus ? [{ role: "system", content: focus }] : []),
        ...seen.map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.restricted ? RESTRICTED_HISTORY_TEXT : m.role === "system" ? `[sistema] ${m.content || ""}` : (m.content || ""),
        })),
      ];
      const ctx = { companyId, actorProfileId: ownerProfileId, actorAuthUserId: ownerAuthUserId, conversationId: hostConversationId, surface: "panel", threadId, operation: meter.operation, meter };
      panelCtx = ctx;
      // The panel has no page-context sidebar; startTurn just resets ctx.activeModules.
      if (moduleTools) await moduleTools.toolset.startTurn(ctx).catch(() => null);
      try {
        const out = await runMiraiToolLoop({
          callModel: (messages, tools) => callGroqRaw({ task: "mirai_chat", messages, tools, toolChoice: "auto", maxTokens: 900, timeoutMs: GROQ_TIMEOUT_MS, respectRateLimit: true, meter }),
          getTools: () => getTools(ctx), runTool,
          messages: llmMessages, ctx, toolLog, clampToolResult,
          maxIterations: MAX_TOOL_ITERATIONS,
          tooManyStepsText: "No pude terminar de revisarlo; se mas concreto.",
          emptyText: "No pude responder ahora mismo, intentalo de nuevo en un momento.",
        });
        finalText = out.text;
        proposalId = ctx.proposalId ?? null;
      } catch (err) {
        proposalId = panelCtx?.proposalId ?? proposalId;
        finalText = turnErrorText(err);
        toolLog.push({ error: reasonOf(err) });
        if (meter.operation) meter.operation.stop = stopDiagnostic(reasonOf(err), err.stop);
      }
    }

    finalText = sanitizeAssistantText(String(finalText)).slice(0, 4000);
    const panelSources = await historyAccess.stamp(panelCtx).catch(() => []);
    const [saved] = await prisma.$queryRaw`
      INSERT INTO chat_mirai_message (thread_id, role, content, proposal_id, sources)
      VALUES (${threadId}::uuid, 'assistant', ${finalText}, ${proposalId}::uuid, ${panelSources.length ? JSON.stringify(panelSources) : null}::jsonb)
      RETURNING created_at AS "createdAt"
    `;
    await prisma.$executeRaw`UPDATE chat_mirai_thread SET updated_at = NOW() WHERE id = ${threadId}::uuid`;
    await settleMeter(meter);
    try {
      await prisma.chatMiraiRun.create({
        data: {
          companyId: companyId ?? null, conversationId: hostConversationId, actorProfileId: ownerProfileId,
          triggerMessageId: focusMessageId ?? null, model, surface: "panel",
          toolCalls: toolLog, iterations: null, latencyMs: Date.now() - started, route, routerMs,
          error: runError ?? toolLog.find((x) => x.error)?.error ?? null,
          ...runUsageColumns(meter, { feature: "panel", classifier }),
        },
      });
    } catch { /* audit is best-effort */ }

    return { message: { role: "assistant", content: finalText, proposalId, createdAt: saved?.createdAt ?? new Date() } };
  }

  // Module surfaces reuse MirAI's transport and limits without constructing
  // fake chat conversations or granting access to Chat's tool registry.
  async function answerWithTools({ messages, tools, executeTool, actorProfileId, actorAuthUserId = null, revalidate = null, finishAfterTools, companyId = null }) {
    if (!isConfigured()) throw new ChatServiceError('La IA no está configurada.', 503);
    if (!checkRate(actorProfileId)) throw new ChatServiceError('Espera un momento antes de volver a consultar.', 429);
    const meter = requestMeter("module", companyId);
    meter.operation.unknownHistory = true; // Arbitrary legacy module transcripts have no complete provenance contract.
    meter.operation.revalidate = revalidate ?? (actorAuthUserId && typeof resolveUserContext === 'function'
      ? await routingGuard({companyId,actorProfileId,actorAuthUserId}) : null);
    try { return await moduleToolLoop({ messages, tools, executeTool, finishAfterTools, meter }); }
    finally { await settleMeter(meter); }
  }

  async function moduleToolLoop({ messages, tools, executeTool, finishAfterTools, meter }) {
    const transcript = [...messages];
    const started = Date.now();
    let calls = 0;
    for (let step = 0; step < 5 && Date.now() - started < 60_000; step++) {
      const reply = await callGroqRaw({ task: "mirai_chat", messages: transcript, tools, toolChoice: 'auto', maxTokens: 1200, respectRateLimit: true, meter });
      if (!reply?.tool_calls?.length) {
        if (!reply?.content?.trim()) throw new ChatServiceError('La IA no pudo responder. Intenta de nuevo.', 502);
        return { text: reply.content.trim().slice(0, 6000), model, calls };
      }
      transcript.push({ role: 'assistant', content: reply.content ?? '', tool_calls: reply.tool_calls });
      for (const tool of reply.tool_calls) {
        if (++calls > 8 || Date.now() - started >= 60_000) {
          const err = new AiStopError(calls > 8 ? 'tool_limit' : 'timeout', { stage: 'tools', origin: 'execution', applicableLimit: calls > 8 ? 8 : 60000 });
          err.status = 400; if (meter?.operation) meter.operation.stop = err.stop; throw err;
        }
        let args;
        try { args = JSON.parse(tool.function?.arguments || '{}'); } catch { args = null; }
        noteToolData(meter?.operation, tool.function?.name, args);
        const result = await executeTool(tool.function?.name, args);
        transcript.push({ role: 'tool', tool_call_id: tool.id, content: clampToolResult(result) });
      }
      const finalText = finishAfterTools?.();
      if (finalText) return { text: finalText, model, calls };
    }
    const err = new AiStopError(Date.now() - started >= 60_000 ? 'timeout' : 'tool_round_limit', { stage: 'tools', origin: 'execution' });
    err.status = 400; if (meter?.operation) meter.operation.stop = err.stop; throw err;
  }

  // Stops the running direct turn of a MirAI conversation. The route checks that
  // the caller is a member of that conversation before calling this.
  function cancelTurn(conversationId, companyId = undefined) {
    const pending = turnAborts.get(conversationId);
    if (!pending?.size) return { cancelled: false };
    let cancelled = false;
    for (const abort of pending) {
      if (companyId !== undefined && abort.companyId !== companyId) continue;
      abort.abort();
      cancelled = true;
    }
    return { cancelled };
  }

  // Home 3 Block C: explicit MirAI turns inside Home conversations (same transport, limits and tools).
  const home = createMiraiHomeTurn({
    prisma, env, callGroqRaw, classifyTurn, callWeb, checkRate, checkLiveRate, webEnabled, webProvider, model,
    coreDefs, runTool, moduleTools, showRecords, showQueryResult, webSearch, documentTools,
    capabilityRunner: createMiraiCapabilityRunner({ prisma, env, registry: () => createCapabilityRegistry({ prisma }) }),
    canRoute: (task) => aiRouter.plan(task).targets.length > 0,
  });

  return {
    answerWithTools,
    cancelTurn,
    routingGuard,
    homeTurn: async args => home.homeTurn({ ...args, ctx: { ...args.ctx,
      revalidateAi: args.ctx.revalidateAi ?? (args.ctx.actorAuthUserId && typeof resolveUserContext === 'function' ? await routingGuard(args.ctx) : null) } }),
    recordRun: home.recordRun,
    publicLookup,
    isConfigured,
    isProviderConfigured: () => isAiConfigured("mirai_chat", env),
    unavailableText: () => aiUnavailableText("mirai_chat"),
    isWebEnabled: () => webEnabled,
    getOrCreateMiraiProfile,
    ensureMiraiConversation,
    threads,
    handleUserMessage,
    handleChannelMention,
    matchMiraiMention,
    getPanelThread,
    // Direct-chat messages as the reader may see them now (replies that read data they can no longer access are hidden).
    redactForReader: async (messages, reader) => {
      const rows = (messages ?? []).map((m) => ({ ...m, sources: m.sender_type === "assistant" ? m.metadata?.miraiSources : null }));
      return (await historyAccess.mark(rows, reader)).map(({ sources: _s, restricted, ...m }) => (restricted ? { ...m, body: RESTRICTED_HISTORY_TEXT, metadata: { restricted: true } } : m));
    },
    handlePanelMessage,
    clearPanelThread,
    _internals: { checkRate, systemPrompt: chatSystemPrompt, model, runners, inFlight, classifyTurn, webModel, webEnabled },
  };
}
