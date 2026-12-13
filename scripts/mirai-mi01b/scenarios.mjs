// Bounded synthetic matrix. No environment files, real credentials, provider discovery or DB connections.
import { createAiRouter } from '../../apps/api/src/services/ai/ai-router.js';
import { aiSettingsSchema } from '../../apps/api/src/services/ai/ai-settings.js';
import { planRoute } from '../../apps/api/src/services/ai/ai-route-plan.js';
import { createOperation, BudgetError } from '../../apps/api/src/services/ai/budget.js';
import { createTokenBudget } from '../../apps/api/src/services/ai/context-admission.js';
import { estimateRequest } from '../../apps/api/src/services/ai/ai-usage.js';
import { MODEL_CATALOG, maxCallCostMicro } from '../../apps/api/src/services/ai/gateway/model-catalog.js';
import { runWithCompanyScope } from '../../apps/api/src/services/ai/ai-runtime.js';

export const tool = (name = 'lookup', size = 10) => ({ type: 'function', function: { name, description: 'd'.repeat(size), parameters: { type: 'object', properties: {} } } });
export const messages = text => [{ role: 'user', content: text }];
export const answer = () => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }], usage: { prompt_tokens: 30, completion_tokens: 10 } }));

export function fixture(options = {}, implementation = {}) {
  const env = { GROQ_API_KEY: 'synthetic', ...(options.local ? { AI_LOCAL_ENABLED: 'true' } : {}), ...options.env };
  const settings = aiSettingsSchema.parse({ gateway: { enabled: true, variant: 'openrouter', vision: true }, budget: { monthlyUsd: '5' }, ...options.settings });
  const sent = [], charges = [], circuitNotes = [], reservations = [];
  let fresh = 0, live = settings;
  const runtime = { env, configFor: companyId => ({ settings: live, source: 'inherit', companyId }),
    ensureFresh: async () => { fresh++; if (options.onFresh) await options.onFresh({ fresh, setSettings: v => { live = aiSettingsSchema.parse(v); } }); },
    plan: (task, opts) => (implementation.planRoute ?? planRoute)({ task, env, settings: opts?.config?.settings ?? live,
      gatewayKey: () => true, circuitOpen: p => options.open?.includes(p), ...opts }),
    noteResult: (p, ok) => circuitNotes.push({ provider: p, ok }), snapshot: () => null, credCompany: () => null,
    credentials: { keyFor: async () => 'synthetic', refOf: () => null },
    budget: { reserve: async args => { if (options.monthlyEmpty) throw new BudgetError('synthetic budget', 'exhausted'); reservations.push(args); return 'reservation'; },
      charge: async (_id, charge) => { charges.push(charge); }, settle: async () => {} } };
  const op = createOperation({ companyId: 'company-a', rounds: 7, inputTokens: 12000 });
  if (options.operationLimit) op.tokenBudget = createTokenBudget({ requestInputLimit: 4000, operationInputLimit: options.operationLimit });
  op.dataClasses = new Set(options.classes ?? []);
  op.unknownHistory = options.unknownHistory === true;
  if (options.guard) op.revalidate = options.guard;
  const abort = new AbortController();
  if (options.preAbort) abort.abort();
  const router = (implementation.createAiRouter ?? createAiRouter)({ env, runtime, fetchImpl: async (url, init) => {
    const provider = url.includes('11434') ? 'ollama' : url.includes('groq') ? 'groq' : 'gateway';
    const body = JSON.parse(init.body);
    const entry = provider === 'gateway' ? MODEL_CATALOG.find(e => e.ids.openrouter === body.model) : null;
    const tokens = estimateRequest({ messages: body.messages, tools: body.tools, toolChoice: body.tool_choice, jsonMode: Boolean(body.response_format), maxTokens: body.max_tokens ?? body.max_completion_tokens });
    const theoretical = entry ? maxCallCostMicro(entry, 'openrouter', { inputTokens: tokens.estimatedInputTokens, maxOutputTokens: tokens.reservedOutputTokens }) : null;
    sent.push({ provider, body, tokens, theoretical });
    if (options.abortOn === sent.length) abort.abort();
    if (options.transportError) throw new Error('synthetic transport error');
    if (options.respond) return options.respond({ provider, body, count: sent.length, abort, init });
    if (options.failFirst && sent.length === 1) return new Response(options.detail ?? 'synthetic', { status: options.failFirst });
    return answer();
  } });
  return { router, op, runtime, sent, charges, circuitNotes, reservations, abort,
    run: args => router.runTask({ task: 'mirai_chat', messages: messages('Consulta sintética'), tools: [tool()], operation: op,
      maxAttempts: 1, retryDelayMs: 0, signal: abort.signal, ...args }) };
}

export const scenarios = [
  { id: 2, name: 'simple Groq', options: {}, expected: 'completed', providers: ['groq'] },
  { id: 3, name: 'simple local legacy probe', options: { local: true }, expected: 'completed', providers: ['ollama'] },
  { id: 4, name: 'advanced anticipated gateway', options: { settings: { advanced: { routing: { adaptive: true } } } }, args: { requirements: { advancedReasoning: true, crossModulePlanning: true } }, expected: 'completed', providers: ['gateway'] },
  { id: 5, name: 'known Groq context incompatible', options: { settings: { advanced: { modelCapabilities: [{ provider: 'groq', model: 'openai/gpt-oss-120b', contextMax: 100, tools: true }] } } }, expected: 'completed', providers: ['gateway'] },
  { id: 6, name: '400 confirmed context recovery', options: { failFirst: 400, detail: 'context_length_exceeded' }, expected: 'completed', providers: ['groq','gateway'] },
  { id: 7, name: '400 invalid no recovery', options: { failFirst: 400, detail: 'bad value' }, expected: 'invalid_request', providers: ['groq'] },
  { id: 8, name: '413 ambiguous no paid escalation', options: { failFirst: 413 }, expected: 'payload_too_large', providers: ['groq'] },
  { id: 9, name: '400 tools unsupported', options: { failFirst: 400, detail: 'tools not supported' }, expected: 'completed', providers: ['groq','gateway'] },
  { id: 10, name: '400 vision unsupported', options: { failFirst: 400, detail: 'images not supported' }, args: { task: 'mirai_vision', tools: null, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,c3ludGhldGlj' } }] }] }, expected: 'completed', providers: ['groq','gateway'] },
  { id: 11, name: '429 Groq saturated', options: { failFirst: 429 }, expected: 'completed', providers: ['groq','gateway'] },
  { id: 12, name: '503 Groq unavailable', options: { failFirst: 503 }, expected: 'completed', providers: ['groq','gateway'] },
  { id: 13, name: 'gateway credits to free', options: { settings: { profile: 'advanced' }, failFirst: 402, detail: 'credits' }, expected: 'completed', providers: ['gateway','groq'] },
  { id: 14, name: 'monthly budget free alternative', options: { settings: { profile: 'advanced' }, monthlyEmpty: true }, expected: 'completed', providers: ['groq'] },
  { id: 15, name: 'operation input never reset', options: { operationLimit: 30 }, expected: 'operation_input', providers: [] },
  { id: 16, name: 'custom no tools pinned', options: { env: { CHAT_MIRAI_MODEL: 'custom-model' }, settings: { advanced: { modelCapabilities: [{ provider: 'groq', model: 'custom-model', tools: false, contextMax: 8000 }] } } }, expected: 'unsupported_capability', providers: [] },
  { id: 17, name: 'custom context unknown simple text allowed bounded', options: { env: { CHAT_MIRAI_MODEL: 'custom-model' } }, args: { tools: null }, expected: 'completed', providers: ['groq'] },
  { id: 18, name: 'output reserve exceeds known pinned capacity', options: { env: { CHAT_MIRAI_MODEL: 'custom-model' }, settings: { advanced: { modelCapabilities: [{ provider: 'groq', model: 'custom-model', tools: true, outputMax: 100 }] } } }, args: { maxTokens: 500 }, expected: 'output_limit', providers: [] },
  { id: 19, name: 'legacy override keeps Groq pin on context error', options: { env: { CHAT_MIRAI_MODEL: 'openai/gpt-oss-120b' }, failFirst: 400, detail: 'context_length_exceeded' }, expected: 'context_window', providers: ['groq'] },
  { id: 20, name: 'explicit task provider pin', options: { settings: { profile: 'custom', advanced: { tasks: { mirai_chat: { provider: 'groq', pinned: true } } } }, failFirst: 503 }, expected: 'provider_unavailable', providers: ['groq'] },
  { id: 21, name: 'Groq circuit excludes planning', options: { open: ['groq'] }, expected: 'completed', providers: ['gateway'] },
  { id: 22, name: 'cancel before recovery', options: { abortOn: 1, failFirst: 503 }, expected: 'cancelled', providers: ['groq'] },
  { id: 23, name: 'cancel during destination change', options: { failFirst: 503 }, expected: 'cancelled', providers: ['groq'] },
  { id: 24, name: 'stream already emitted no second answer', options: { respond: () => { let n=0; return new Response(new ReadableStream({ pull(c) { if (++n===1) c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"parcial"}}]}\n\n')); else c.error(new Error('synthetic stream interruption')); } }), { headers: { 'Content-Type': 'text/event-stream' } }); } }, args: { onDelta: () => {} }, expected: 'provider_unavailable', providers: ['groq'] },
  { id: 28, name: 'company switches before fallback', options: { failFirst: 503 }, expected: 'permission_denied', providers: ['groq'] },
  { id: 29, name: 'permission revoked before fallback', options: { failFirst: 503, guard: (() => { let n = 0; return async () => ++n === 1; })() }, expected: 'permission_denied', providers: ['groq'] },
  { id: 30, name: 'document restricted in business chat', options: { classes: ['documents'], settings: { privacy: { classes: { documents: 'local' } } } }, expected: 'privacy_restricted', providers: [] },
  { id: 31, name: 'financial restriction intersects', options: { classes: ['documents','financial'], settings: { privacy: { classes: { documents: 'zdr', financial: 'local' } } } }, expected: 'privacy_restricted', providers: [] },
  { id: 32, name: 'unknown history cannot cross to gateway', options: { unknownHistory: true, failFirst: 400, detail: 'context_length_exceeded' }, expected: 'context_window', providers: ['groq'] },
  { id: 33, name: 'uncertain paid timeout retains cost', options: { settings: { profile: 'advanced' }, respond: ({provider,init}) => provider === 'gateway'
    ? new Promise((_resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('synthetic timed out transport')),{once:true})) : answer() },
    args: {timeoutMs:2}, expected: 'completed', providers: ['gateway','groq'] },
  { id: 35, name: 'all destinations unavailable', options: { open: ['groq','gateway:openrouter'] }, expected: 'provider_unavailable', providers: [] },
  { id: 36, name: 'explicit reduced remains hard', options: { settings: { advanced: { contextProfile: 'reduced', routing: { adaptive: true, contextMode: 'adaptive' } } } }, args: { messages: messages('x'.repeat(15000)) }, expected: 'request_input', providers: [] },
  { id: 37, name: 'authorized adaptive preference', options: { settings: { advanced: { routing: { adaptive: true, contextMode: 'adaptive' } } } }, args: { messages: messages('x'.repeat(15000)) }, expected: 'completed', providers: ['groq'] },
  { id: 38, name: 'larger request fits only gateway', options: { settings: { advanced: { routing: { adaptive: true, contextMode: 'adaptive' }, modelCapabilities: [{ provider: 'groq', model: 'openai/gpt-oss-120b', contextMax: 4000, tools: true }] } } }, args: { messages: messages('x'.repeat(15000)) }, expected: 'completed', providers: ['gateway'] },
  { id: 39, name: 'no destination admits operation', options: { settings: { advanced: { routing: { adaptive: true, contextMode: 'adaptive' } } } }, args: { messages: messages('x'.repeat(60000)) }, expected: 'request_input', providers: [] },
  { id: 40, name: 'exact compaction and context recovery', options: { failFirst: 400, detail: 'context_length_exceeded' }, args: { messages: [{ role: 'system', content: 's'.repeat(6500) }, { role: 'system', content: 's'.repeat(6500) }, ...messages('SN-0001') ] }, expected: 'completed', providers: ['groq','gateway'] },
];

export async function executeScenario(spec, implementation = {}) {
  // Per-execution closures keep repetitions independent.
  const options = { ...spec.options };
  if (spec.id === 29) { let n = 0; options.guard = async () => ++n === 1; }
  let f;
  if (spec.id === 23) options.onFresh = ({ fresh }) => { if (fresh >= 3) f.abort.abort(); };
  let company = 'company-a';
  if (spec.id === 28) options.respond = () => { company = 'company-b'; return new Response('unavailable', { status: 503 }); };
  f = fixture(options, implementation);
  let result = null, error = null;
  const started = performance.now();
  try { result = await runWithCompanyScope(() => company, () => f.run(spec.args)); } catch (e) { error = e; }
  const elapsed = performance.now() - started;
  return { ...f, result, error, elapsed, reason: result?.stop?.stopReason ?? error?.stop?.stopReason ?? 'internal_error' };
}
