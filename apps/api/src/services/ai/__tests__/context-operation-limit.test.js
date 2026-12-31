import test from 'node:test';
import assert from 'node:assert/strict';
import { contextPolicy } from '../adaptive-routing.js';
import { aiSettingsSchema } from '../ai-settings.js';
import { createAiRouter } from '../ai-router.js';
import { createOperationBudget, CONTEXT_PROFILES } from '../context-builder.js';
import { createOperation } from '../budget.js';

const s = (over) => aiSettingsSchema.parse({ gateway: { enabled: true, variant: 'openrouter' }, budget: { monthlyUsd: '5' }, ...over });

test('a profile operation holds five full model rounds', () => {
  for (const name of ['standard', 'extended']) assert.equal(CONTEXT_PROFILES[name].operation, CONTEXT_PROFILES[name].input * 5);
  assert.equal(CONTEXT_PROFILES.reduced.operation, 12000);
});

test('adaptive routing raises the operation limit with the request limit', () => {
  const policy = contextPolicy(s({ advanced: { routing: { adaptive: true, contextMode: 'adaptive', adaptiveInputTokens: 20000 } } }));
  assert.equal(policy.operationInputLimit, 60000);
});

test('the fallback profile applies only without an explicit profile', () => {
  const fallback = contextPolicy(s(), {}, { fallbackProfile: 'standard' });
  assert.deepEqual([fallback.profile, fallback.source, fallback.operationInputLimit], ['standard', 'gateway_default', 40000]);
  const pinned = contextPolicy(s(), { MIRAI_CONTEXT_PROFILE: 'reduced' }, { fallbackProfile: 'standard' });
  assert.deepEqual([pinned.profile, pinned.source], ['reduced', 'explicit_profile']);
});

test('a shared operation budget keeps its own limit', async () => {
  const router = createAiRouter({ env: { GROQ_API_KEY: 'synthetic' }, fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] })) });
  const op = createOperation();
  op.tokenBudget = createOperationBudget('reduced', { operationInputLimit: 40000 });
  // Six calls of ~3k tokens: over the 12000 of the reduced profile the router would apply on its own.
  for (let i = 0; i < 6; i += 1) await router.runTask({ task: 'mirai_classify', operation: op, messages: [{ role: 'user', content: 'x'.repeat(11000) }] });
  assert.ok(op.tokenBudget.spent > 12000);
});
