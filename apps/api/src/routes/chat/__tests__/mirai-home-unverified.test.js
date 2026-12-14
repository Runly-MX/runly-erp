import test from 'node:test';
import assert from 'node:assert/strict';
import { createMiraiHomeTurn } from '../mirai-home-turn.js';
import { createAiRouter } from '../../../services/ai/ai-router.js';
import { aiSettingsSchema } from '../../../services/ai/ai-settings.js';
import { planRoute } from '../../../services/ai/ai-route-plan.js';
import { UNVERIFIED_TEXT } from '../mirai-semantics.js';

const def = (name) => ({ type: 'function', function: { name, description: 'd', parameters: { type: 'object', properties: {} } } });
// replies: provider messages in order; the last one repeats.
function fixture({ replies, capabilityRunner = null }) {
  const sent = []; const env = { GROQ_API_KEY: 'synthetic' }; let toolRuns = 0;
  const settings = aiSettingsSchema.parse({});
  const runtime = { configFor: () => ({ settings, source: 'inherit' }), plan: (task, opts) => planRoute({ task, env, settings, ...opts }), noteResult() {} };
  const router = createAiRouter({ env, runtime, fetchImpl: async (_u, init) => { sent.push(JSON.parse(init.body)); const m = replies[Math.min(sent.length - 1, replies.length - 1)]; return new Response(JSON.stringify({ choices: [{ message: m }], usage: { prompt_tokens: 30, completion_tokens: 10 } })); } });
  const home = createMiraiHomeTurn({ prisma: {}, env, checkRate: () => true, checkLiveRate: () => true, webEnabled: false, webProvider: null, model: 'synthetic', coreDefs: [], webSearch: { enabled: false },
    classifyTurn: async () => ({ route: 'chat', mode: 'rule:no-web' }), capabilityRunner,
    callGroqRaw: async (args) => { const out = await router.runTask({ ...args, operation: args.meter.operation }); args.meter.record({ task: args.task, usage: out.usage, estimatedInput: out.admission.estimatedInputTokens }); return out.message; },
    moduleTools: { toolset: { startTurn: async (ctx) => { ctx.activeModules = new Map(); }, modulesLine: async () => '', getTools: () => [def('use_module'), def('inventory_search')] } },
    runTool: async () => { toolRuns++; return { total: 3 }; } });
  return { sent, toolRuns: () => toolRuns, run: (text) => home.homeTurn({ ctx: { companyId: 'company-a', actorProfileId: 'actor', workSession: 'session' }, text, pieces: { recent: [], retrieved: [], documents: [] } }) };
}

test('a data answer with no tool result in the turn is replaced by an explicit "could not verify"', async () => {
  const f = fixture({ replies: [{ content: 'No tienes tareas pendientes en este momento.' }] });
  const out = await f.run('Cuales son mis tareas pendientes?');
  assert.equal(out.text, UNVERIFIED_TEXT); assert.ok(!/No tienes tareas/.test(out.text));
});

test('a conversation that needs no Runly data keeps the model answer', async () => {
  const f = fixture({ replies: [{ content: 'Hola, estoy bien.' }] });
  assert.equal((await f.run('Hola, como estas?')).text, 'Hola, estoy bien.');
});

test('a data answer backed by a tool run in the turn is kept', async () => {
  const f = fixture({ replies: [{ tool_calls: [{ id: 'a', function: { name: 'inventory_search', arguments: '{}' } }] }, { content: 'Tienes 3 equipos.' }] });
  const out = await f.run('Cuantos equipos tengo?');
  assert.equal(f.toolRuns(), 1); assert.equal(out.text, 'Tienes 3 equipos.');
});

test('"mis tareas" runs deterministically with the server identity before the model answers', async () => {
  const calls = []; const capabilityRunner = { enabled: () => true, hint: null, defs: () => [], run: async (name, args) => { assert.equal(name, 'run_capability'); calls.push(args); return { tareas: [{ titulo: 'Instalar switches' }] }; } };
  const f = fixture({ replies: [{ content: 'Tienes 1 tarea: Instalar switches.' }], capabilityRunner });
  const out = await f.run('Cuales son mis tareas pendientes?');
  assert.deepEqual(calls, [{ capabilityId: 'runly.projects:projects_list_tasks', input: { assignee: 'yo' } }]);
  assert.match(JSON.stringify(f.sent[0].messages), /Instalar switches/); assert.equal(out.text, 'Tienes 1 tarea: Instalar switches.');
});

test('a serial number question runs the serial lookup deterministically and the answer rests on it', async () => {
  const calls = []; const capabilityRunner = { enabled: () => true, hint: null, defs: () => [], run: async (_n, args) => { calls.push(args); return { items: [{ name: 'Switch Core 2', serialNumber: 'SWX-002' }] }; } };
  const f = fixture({ replies: [{ content: 'Es el Switch Core 2.' }], capabilityRunner });
  const out = await f.run('Busca el numero de serie SWX-002');
  assert.deepEqual(calls[0].input.where, { field: 'serialNumber', op: 'eq', value: 'SWX-002' }); assert.equal(out.text, 'Es el Switch Core 2.');
});

test('a clarifying question (reply opens with a question) is not replaced, a claim followed by a question is', async () => {
  assert.match((await fixture({ replies: [{ content: '¿Que campo personalizado quieres cambiar?' }] }).run('Cuantos equipos tengo?')).text, /^¿Que campo/);
  assert.equal((await fixture({ replies: [{ content: 'No tienes equipos. ¿Algo mas?' }] }).run('Cuantos equipos tengo?')).text, UNVERIFIED_TEXT);
});
