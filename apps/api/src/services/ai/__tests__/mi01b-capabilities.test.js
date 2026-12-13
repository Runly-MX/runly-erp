import test from 'node:test';
import assert from 'node:assert/strict';
import { contextPolicy, evaluateCandidate, requestRequirements, recoveryDecision } from '../adaptive-routing.js';
import { aiSettingsSchema } from '../ai-settings.js';
import { planRoute } from '../ai-route-plan.js';
import { clampCustom } from '../ai-effective.js';

const s=over=>aiSettingsSchema.parse({gateway:{enabled:true,variant:'openrouter'},budget:{monthlyUsd:'5'},...over});
const input={estimatedInputTokens:3000,reservedOutputTokens:1000,sections:{images:0}};
test('default/economic preference cannot relax an explicit company or environment context profile',()=>{
  const settings=s({advanced:{routing:{adaptive:true,contextMode:'adaptive',adaptiveInputTokens:9000}}});
  assert.equal(contextPolicy(settings).requestInputLimit,9000);
  assert.equal(contextPolicy(settings,{MIRAI_CONTEXT_PROFILE:'reduced'}).requestInputLimit,4000);
  assert.equal(contextPolicy(s({advanced:{...settings.advanced,contextProfile:'standard'}})).requestInputLimit,8000);
  assert.equal(contextPolicy(s()).source,'default_strict');
});
test('known false and unknown capabilities remain distinct and reject external custom tools',()=>{
  const common={measurement:input,needs:{tools:true},policy:contextPolicy(s()),target:{provider:'groq',model:'custom'}};
  assert.equal(evaluateCandidate({...common,settings:s()}).capabilityState,'unknown');
  assert.equal(evaluateCandidate({...common,settings:s({advanced:{modelCapabilities:[{provider:'groq',model:'custom',tools:false}]}})}).stopReason,'unsupported_capability');
  assert.equal(evaluateCandidate({...common,settings:s({advanced:{modelCapabilities:[{provider:'groq',model:'custom',tools:true,contextMax:3999}]}})}).stopReason,'context_window');
});
test('catalog custom vision mismatch is rejected; caller pin and circuit cannot be bypassed by complexity',()=>{
  const settings=s({profile:'custom',advanced:{tasks:{mirai_vision:{provider:'gateway',model:'gpt-oss-120b'}},routing:{adaptive:true}}});
  const p=planRoute({task:'mirai_vision',settings:{...settings,gateway:{...settings.gateway,vision:true}},gatewayKey:()=>true});
  assert.equal(evaluateCandidate({target:p.targets[0],settings,measurement:input,needs:{vision:true},policy:contextPolicy(settings)}).stopReason,'unsupported_capability');
  const pin=planRoute({task:'mirai_chat',settings,env:{GROQ_API_KEY:'synthetic',CHAT_MIRAI_MODEL:'openai/gpt-oss-120b'},gatewayKey:()=>true,requirements:{advanced:true}});
  assert.equal(pin.pin,true);assert.deepEqual(pin.targets.map(t=>t.provider),['groq']);
  assert.equal(planRoute({task:'mirai_chat',settings,env:{GROQ_API_KEY:'synthetic'},gatewayKey:()=>true,circuitOpen:()=>true}).targets.length,0);
});
test('structure selects advanced without text-keyword inference only when policy opts in',()=>{
  const requirements=requestRequirements({tools:[],measurement:input,requirements:{structuralComplexity:3}});
  const args={task:'mirai_chat',env:{GROQ_API_KEY:'synthetic'},gatewayKey:()=>true,requirements};
  assert.equal(planRoute({...args,settings:s()}).targets[0].provider,'groq');
  const p=planRoute({...args,settings:s({advanced:{routing:{adaptive:true}}})});
  assert.equal(p.targets[0].provider,'gateway');assert.equal(p.targets[0].entry.tier,'advanced');
});
test('company custom settings cannot lift instance context, retry or adaptive restrictions',()=>{
  const effective=clampCustom(s({advanced:{contextProfile:'reduced',routing:{maxAttemptsPerCall:1}}}),s({advanced:{routing:{adaptive:true,contextMode:'adaptive'}}}));
  assert.equal(contextPolicy(effective).adaptable,false);assert.equal(effective.advanced.routing.maxAttemptsPerCall,1);
});
test('recovery excludes ambiguous 413, money/work limits, invalid requests, cancellation and emitted text',()=>{
  for(const reason of ['payload_too_large','request_input','operation_input','operation_budget','invalid_request','privacy_restricted','permission_denied'])assert.equal(recoveryDecision({reason}).allowed,false);
  assert.equal(recoveryDecision({reason:'context_window',contextRecoveries:1}).allowed,false);
  assert.equal(recoveryDecision({reason:'unsupported_capability',partial:true}).allowed,false);
  assert.equal(recoveryDecision({reason:'rate',unknownHistory:true,exposureChanges:true}).allowed,false);
});

test('a pinned custom gateway model unavailable in the snapshot is not silently substituted',()=>{
  const settings=s({profile:'custom',advanced:{tasks:{mirai_chat:{provider:'gateway',model:'gpt-5-mini',pinned:true}}}});
  const p=planRoute({task:'mirai_chat',settings,gatewayKey:()=>true,snapshot:{variant:'openrouter',models:{}}});
  assert.equal(p.targets.length,0);
});
