import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateAdmission, createTokenBudget, compactRequest } from '../context-admission.js';
import { estimateRequest, estimateRequestTokens, createAiMeter, runUsageColumns } from '../ai-usage.js';
import { AiStopError, providerStopReason, stopDiagnostic, stopText } from '../ai-stop.js';
import { createAiRouter } from '../ai-router.js';
import { aiSettingsSchema } from '../ai-settings.js';
import { planRoute } from '../ai-route-plan.js';
import { createOperation } from '../budget.js';
import { buildContext, createOperationBudget } from '../context-builder.js';
import { runMiraiToolLoop } from '../../../routes/chat/mirai-tool-loop.js';
import { runWithCompanyScope } from '../ai-runtime.js';
import { noteHistoryData } from '../context-admission.js';
import { createVisionService } from '../../vision-service.js';

const user = text => [{ role: 'user', content: text }];
const tool = (name, size = 10) => ({ type: 'function', function: { name, description: 'd'.repeat(size), parameters: { type: 'object', properties: {} } } });
const env = { GROQ_API_KEY: 'synthetic' };
const reply = (usage = null, finish = 'stop') => new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: finish }], usage }));
function runtime({ settings = {}, budget = {}, onFresh = () => {} } = {}) {
  const s = aiSettingsSchema.parse(settings);
  return { configFor: companyId => ({ settings: s, source: 'inherit', companyId }), ensureFresh: onFresh,
    plan: (task, opts) => planRoute({ task, env, settings: s, gatewayKey: () => true, ...opts }),
    noteResult() {}, snapshot: () => null, credCompany: () => null,
    credentials: { keyFor: async () => 'synthetic', refOf: () => null }, budget };
}

for (const n of [99,100,101]) test(`strict input boundary ${n}`, () => {
  const out = evaluateAdmission({ estimatedInputTokens: n, reservedOutputTokens: 20, requestInputLimit: 100 });
  assert.equal(out.admitted, n <= 100); if (n > 100) { assert.equal(out.stopReason,'request_input'); assert.equal(out.reductionNeededTokens,1); }
});
for (const [args, reason] of [
  [{ operationInputLimit: 100, operationInputUsed: 95 }, 'operation_input'],
  [{ candidate: { contextMax: 29 } }, 'context_window'],
  [{ outputLimit: 19 }, 'output_limit'],
  [{ candidate: { tools: false }, needs: { tools: true } }, 'unsupported_capability'],
  [{ candidate: { vision: false }, needs: { vision: true } }, 'unsupported_capability'],
  [{ policyAllowed: false }, 'privacy_restricted'], [{ cancelled: true }, 'cancelled'],
  [{ requestInputLimit: NaN }, 'configuration_error'], [{ estimatedInputTokens: -1 }, 'configuration_error'],
]) test(`admission distinguishes ${reason}`, () => assert.equal(evaluateAdmission({ estimatedInputTokens: 10, reservedOutputTokens: 20, ...args }).stopReason, reason));
test('unknown model capacity stays explicitly unknown; output reserve fits at equality', () => {
  assert.equal(evaluateAdmission({ estimatedInputTokens: 10 }).modelCapacityKnown,false);
  assert.equal(evaluateAdmission({ estimatedInputTokens: 10, reservedOutputTokens: 20, candidate: { contextMax: 30 } }).admitted,true);
  assert.equal(evaluateAdmission({ estimatedInputTokens: 101, requestInputLimit: 100, candidate: { contextMax: 100000 } }).stopReason,'request_input');
});
test('shared estimate counts Unicode, JSON schema, calls, results, references and images consistently', () => {
  const messages = [{ role: 'system', content: 'reglas' }, { role: 'user', content: [{ type: 'text', text: 'México 漢字 🦝' }, { type: 'image_url', image_url: { url: 'private-base64' } }] },
    { role: 'assistant', content: '', tool_calls: [{ id: 'one', function: { name: 'demo', arguments: '{"a":12}' } }] }, { role: 'tool', tool_call_id: 'one', content: '{"total":12}' }];
  const tools = [tool('demo')], out = estimateRequest({ messages, tools, jsonMode: true, maxTokens: 100 });
  assert.equal(out.estimatedInputTokens,estimateRequestTokens(messages,tools,{ jsonMode:true }));
  assert.equal(out.sections.images,1600); assert.ok(out.sections.tools > 0 && out.sections.toolResults > 0 && out.sections.toolCalls > 0);
  assert.equal(out.reservedOutputTokens,100); assert.ok(!JSON.stringify(out).includes('private'));
});
test('ledger reserves pending input atomically and records one completion; unknown usage is not zero', () => {
  const b = createTokenBudget({ requestInputLimit: 100, operationInputLimit: 100 });
  const t = b.begin({ estimatedInputTokens: 60, reservedOutputTokens: 20 });
  assert.throws(()=>b.begin({ estimatedInputTokens: 60, reservedOutputTokens: 20 }), e=>e.stop.stopReason==='operation_input');
  t.dispatch(); t.dispatch(); t.finish(); t.finish({ usage: { prompt_tokens:999 } });
  assert.equal(b.spent,60); assert.equal(b.rounds,1); assert.equal(b.report().operationInputReserved,0);
  assert.equal(b.report().entries[0].state,'usage_unknown'); assert.equal(b.report().entries[0].usage,null);
});
test('cancel before dispatch releases only technical pending input, never invents consumption', () => {
  const b=createTokenBudget(); const t=b.begin({estimatedInputTokens:10,reservedOutputTokens:20}); t.finish({cancelled:true}); t.dispatch();
  assert.equal(b.spent,0); assert.equal(b.rounds,0); assert.equal(b.report().entries[0].usageUnknown,false);
});
test('reported usage reconciles alongside estimates, with reasoning and unknown fields', () => {
  const b=createTokenBudget(); const t=b.begin({estimatedInputTokens:100,reservedOutputTokens:50}); t.dispatch(); t.finish({usage:{input_tokens:90,output_tokens:30,output_tokens_details:{reasoning_tokens:12}}});
  assert.equal(b.report().entries[0].usage.input,90); assert.equal(b.spent,100); assert.equal(b.report().entries[0].usage.reasoning,12);
});
test('safe compaction removes exact instruction/schema duplicates, preserves exact values and tool pairs', () => {
  const messages=[{role:'system',content:'policy'}, {role:'system',content:'policy'}, ...user('SN-0001 != SN-OOO1; 123.45'), {role:'assistant',tool_calls:[{id:'c',function:{name:'demo',arguments:'{}'}}]}, {role:'tool',tool_call_id:'c',content:'{"total":123.45}'}];
  const c=compactRequest({messages,tools:[tool('demo'),tool('demo')]});
  assert.equal(c.report.removedInstructions,1); assert.equal(c.report.removedTools,1); assert.deepEqual(c.messages.slice(1),messages.slice(2));
  assert.throws(()=>compactRequest({tools:[tool('demo',1),tool('demo',2)]}),AiStopError);
});
test('Home strict builder preserves tools, full references and current question or refuses precisely', () => {
  const args={requiredTools:true,instructions:['security'],current:'SN-0001',references:[{content:'required-ref'}],tools:[tool('demo',14000)]};
  assert.equal(buildContext(args).overflow,true);
  const b=buildContext({...args,tools:[tool('demo')],recent:Array.from({length:20},()=>({role:'assistant',content:'x'.repeat(1000)}))});
  assert.equal(b.overflow,false); assert.ok(b.messages.some(m=>m.content==='required-ref')); assert.equal(b.messages.at(-1).content,'SN-0001');
  assert.equal(b.report.used,estimateRequestTokens(b.messages,b.tools));
});

for (const [status,detail,reason] of [[400,'context_length_exceeded','context_window'],[400,'ordinary bad value','invalid_request'],[413,'unknown size','payload_too_large'],
  [429,'rate','rate'],[503,'down','provider_unavailable'],[402,'credits','provider_credits'],[403,'budget limit','provider_budget'],[400,'tools not supported','unsupported_capability'],[400,'images not supported','unsupported_capability']]) {
  test(`typed provider ${status}/${reason}, without new fallback or private detail`,async()=>{
    let calls=0; const r=createAiRouter({env,fetchImpl:async()=>{calls++;return new Response(`${detail} private-secret`,{status});}});
    await assert.rejects(()=>r.runTask({task:'mirai_chat',messages:user('hola'),maxAttempts:1}),e=>e.stop.stopReason===reason&&!e.message.includes('private-secret'));
    assert.equal(calls,1); assert.equal(providerStopReason(status,detail),reason);
  });
}
test('dispatch ledger sees growth of tools, retries, and all classifier/chat/vision calls on the same operation',async()=>{
  const op=createOperation({companyId:'synthetic'}), router=createAiRouter({env,fetchImpl:async()=>reply({prompt_tokens:20,completion_tokens:3})});
  for (const [task,tools] of [['mirai_classify',null],['mirai_chat',[tool('use_module')]],['mirai_chat',[tool('use_module'),tool('dynamic',300)]],['mirai_vision',null]]) await router.runTask({task,messages:user('hola'),tools,operation:op});
  const rows=op.tokenBudget.report().entries;
  assert.equal(rows.length,4); assert.deepEqual(rows.map(r=>r.toolCount),[0,1,2,0]); assert.ok(rows[2].estimatedInputTokens>rows[1].estimatedInputTokens);
  assert.deepEqual(rows.map(r=>r.stage),['classification','chat','chat','vision']); assert.ok(rows.every(r=>r.usage.input===20));
});
test('individual and accumulated rejections are not provider calls',async()=>{
  let calls=0;const r=createAiRouter({env,fetchImpl:async()=>{calls++;return reply();}}), op=createOperation();
  await assert.rejects(()=>r.runTask({task:'mirai_chat',operation:op,messages:user('x'.repeat(13000))}),e=>e.stop.stopReason==='request_input');
  assert.equal(calls,0); assert.equal(op.tokenBudget.spent,0);
  for(let i=0;i<3;i++) await r.runTask({task:'mirai_chat',operation:op,messages:user('x'.repeat(11000))});
  await assert.rejects(()=>r.runTask({task:'mirai_chat',operation:op,messages:user('x'.repeat(11000))}),e=>e.stop.stopReason==='operation_input');
  assert.equal(calls,3);
});
test('five rounds complete after exact duplicate compaction; historical uncompact input would exceed 12k',async()=>{
  const messages=[{role:'system',content:'s'.repeat(6500)},{role:'system',content:'s'.repeat(6500)},...user('hola')];
  assert.ok(estimateRequestTokens(messages)*5>12000);
  const op=createOperation();const r=createAiRouter({env,fetchImpl:async()=>reply()});
  for(let i=0;i<5;i++) await r.runTask({task:'mirai_chat',messages,operation:op});
  assert.equal(op.tokenBudget.rounds,5);assert.ok(op.tokenBudget.spent<12000);
});
test('cancellation and transport timeout are distinct, no send on pre-abort',async()=>{
  const abort=new AbortController();abort.abort();let calls=0;
  const r=createAiRouter({env,fetchImpl:async(_url,args)=>{calls++;return new Promise((_,reject)=>args.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true}));}});
  await assert.rejects(()=>r.runTask({task:'mirai_chat',messages:user('hola'),signal:abort.signal}),e=>e.stop.stopReason==='cancelled');assert.equal(calls,0);
  await assert.rejects(()=>r.runTask({task:'mirai_chat',messages:user('hola'),timeoutMs:2,maxAttempts:1}),e=>e.stop.stopReason==='timeout');assert.equal(calls,1);
});
test('provider retries count each dispatch once and absent usage remains unknown',async()=>{
  const op=createOperation();let calls=0;const r=createAiRouter({env,fetchImpl:async()=>++calls===1?new Response('rate',{status:429}):reply()});
  await r.runTask({task:'mirai_chat',messages:user('hola'),operation:op,retryDelayMs:0});
  const rows=op.tokenBudget.report().entries;assert.equal(rows.length,2);assert.equal(op.tokenBudget.rounds,2);assert.equal(rows[1].usageUnknown,true);
});
test('concurrent calls use one monetary reserve, independent operations keep separate ledgers',async()=>{
  let reserves=0,charges=0;const rt=runtime({settings:{gateway:{enabled:true,variant:'openrouter'},groq:{enabled:false},budget:{monthlyUsd:'5'}},budget:{reserve:async()=>{reserves++;await Promise.resolve();return 's';},charge:async()=>{charges++;},settle:async()=>{}}});
  const r=createAiRouter({runtime:rt,fetchImpl:async()=>reply()}),op=createOperation({rounds:5,inputTokens:12000});
  await Promise.all([1,2,3].map(()=>r.runTask({task:'mirai_chat',messages:user('hola'),operation:op})));
  assert.equal(reserves,1);assert.equal(charges,3);assert.equal(op.tokenBudget.rounds,3);
  const separate=createOperation({rounds:2});await r.runTask({task:'mirai_chat',messages:user('hola'),operation:separate});assert.equal(separate.tokenBudget.rounds,1);assert.equal(reserves,2);
});
for(const dataClass of ['documents','financial']) test(`policy ${dataClass} is enforced inside business chat, never sends to forbidden destination`,async()=>{
  let calls=0;const rt=runtime({settings:{privacy:{classes:{[dataClass]:'local'}}}}),op=createOperation({companyId:'company-a'});op.dataClasses=new Set([dataClass]);
  await assert.rejects(()=>createAiRouter({runtime:rt,fetchImpl:async()=>{calls++;return reply();}}).runTask({task:'mirai_chat',messages:user('PRIVATE-DATA'),operation:op}),e=>e.stop.stopReason==='privacy_restricted');assert.equal(calls,0);
});
test('policy revocation between route and dispatch stops without restoring prior uncertain costs',async()=>{
  let calls=0,fresh=0;const rt=runtime({onFresh:async()=>{if(++fresh===2)rt.configFor=()=>({source:'inherit',settings:aiSettingsSchema.parse({enabled:false})});}});
  await assert.rejects(()=>createAiRouter({runtime:rt,fetchImpl:async()=>{calls++;return reply();}}).runTask({task:'mirai_chat',messages:user('hola')}),e=>e.stop.stopReason==='configuration_error');assert.equal(calls,0);
});
test('technical diagnostics never copy content, credentials or arbitrary error fields',()=>{
  const stop=stopDiagnostic('request_input',{message:'SECRET',provider:'SECRET',task:'SECRET',apiKey:'SECRET',estimatedInputTokens:20});
  assert.ok(!JSON.stringify(stop).includes('SECRET'));assert.ok(!stopText(stop).includes('SECRET'));
  const meter=createAiMeter();meter.record({task:'mirai_chat',error:new Error('PRIVATE-DOCUMENT'),estimatedInput:10});assert.ok(!JSON.stringify(runUsageColumns(meter)).includes('PRIVATE-DOCUMENT'));
});
test('tool-round refusal preserves structured results already produced for the client',async()=>{
  const ctx={operation:{dataClasses:new Set()},resultBlocks:[{total:42}]};
  const out=await runMiraiToolLoop({callModel:async()=>({tool_calls:[{id:'c',function:{name:'demo',arguments:'{}'}}]}),getTools:()=>[],runTool:async()=>({ok:true}),messages:[],ctx,toolLog:[],clampToolResult:JSON.stringify,maxIterations:2,emptyText:'empty',tooManyStepsText:'limit'});
  assert.equal(out.stopReason,'tool_round_limit');assert.equal(ctx.resultBlocks[0].total,42);assert.equal(ctx.operation.stop.partialResultsAvailable,true);
});
test('a company switch rejects an operation bound to the previous company before any fetch',async()=>{
  let calls=0;const op=createOperation({companyId:'company-a'});
  await assert.rejects(()=>runWithCompanyScope(()=> 'company-b',()=>createAiRouter({runtime:runtime(),fetchImpl:async()=>{calls++;return reply();}})
    .runTask({task:'mirai_chat',messages:user('hola'),operation:op})),e=>e.stop.stopReason==='permission_denied');
  assert.equal(calls,0);
});
test('MI01-B: no nested paid retry; next call admission preserves the first uncertain charge',async()=>{
  const charges=[];let fetches=0;
  const rt=runtime({settings:{gateway:{enabled:true,variant:'openrouter'},groq:{enabled:false},budget:{monthlyUsd:'5'}},
    budget:{reserve:async()=> 's',charge:async(_id,value)=>{charges.push(value);},settle:async()=>{}}});
  const op=createOperation({rounds:2,inputTokens:500});op.tokenBudget=createTokenBudget({operationInputLimit:500});
  const router=createAiRouter({runtime:rt,fetchImpl:async()=>{fetches++;throw new Error('private-network-detail');}});
  const run=()=>router.runTask({task:'mirai_chat',messages:user('x'.repeat(1000)),operation:op,retryDelayMs:0});
  await assert.rejects(run,e=>e.stop.stopReason==='provider_unavailable');
  await assert.rejects(run,e=>e.stop.stopReason==='operation_input');
  assert.equal(fetches,1);assert.ok(charges[0].uncertainMicro>0n);assert.ok(op.spentMicro>0n);assert.equal(op.tokenBudget.rounds,1);
});
test('MI01-B: known capacity refusal selects a compatible free alternative before paid reserve',async()=>{
  let reserves=0,fetches=0;const rt=runtime({settings:{gateway:{enabled:true,variant:'openrouter'},profile:'advanced',budget:{monthlyUsd:'5'}},budget:{reserve:async()=>{reserves++;return 's';}}});
  const plan=rt.plan;rt.plan=(...args)=>{const p=plan(...args);p.targets[0].entry={...p.targets[0].entry,contextMax:1};return p;};
  const out=await createAiRouter({runtime:rt,fetchImpl:async()=>{fetches++;return reply();}}).runTask({task:'mirai_chat',messages:user('hola')});
  assert.equal(out.provider,'groq');assert.equal(reserves,0);assert.equal(fetches,1);
});
test('output finish length preserves the response and identifies output_limit',async()=>{
  const out=await createAiRouter({env,fetchImpl:async()=>reply(null,'length')}).runTask({task:'mirai_chat',messages:user('hola')});
  assert.equal(out.stop.stopReason,'output_limit');assert.equal(out.message.content,'ok');
});
test('history classification survives subsequent turns but hidden sources do not contribute content',()=>{
  const op=createOperation();noteHistoryData(op,[{sources:[{k:'conv',id:'synthetic',dataClasses:['documents','SECRET']}]},{restricted:true,sources:[{k:'erp',m:'runly.ledger'}]}]);
  assert.deepEqual([...op.dataClasses],['documents']);assert.ok(!JSON.stringify([...op.dataClasses]).includes('SECRET'));
});
test('legacy Chat vision helper shares the technical operation and reported meter usage',async()=>{
  const op=createOperation();op.tokenBudget=createOperationBudget();
  const meter=createAiMeter();meter.operation=op;
  const vision=createVisionService({env:{GROQ_API_KEY:'synthetic'},fetchImpl:async()=>reply({prompt_tokens:1500,completion_tokens:20})});
  await vision.describeImage({imageBase64:'c3ludGhldGlj',mimeType:'image/png',operation:op,meter});
  assert.equal(op.tokenBudget.rounds,1);assert.equal(op.tokenBudget.report().entries[0].stage,'vision');
  assert.equal(runUsageColumns(meter).inputTokens,1500);assert.equal(meter.calls.length,1);
});
test('a paid reservation whose first send is refused records no provider charge',async()=>{
  let charges=0,fresh=0;const rt=runtime({settings:{profile:'advanced',gateway:{enabled:true,variant:'openrouter'},budget:{monthlyUsd:'5'}},
    budget:{reserve:async()=> 's',charge:async()=>{charges++;},settle:async()=>{}},
    onFresh:async()=>{if(++fresh===2)rt.configFor=()=>({source:'inherit',settings:aiSettingsSchema.parse({enabled:false})});}});
  await assert.rejects(()=>createAiRouter({runtime:rt,fetchImpl:async()=>{throw new Error('must-not-send');}}).runTask({task:'mirai_chat',messages:user('hola')}),e=>e.stop.stopReason==='configuration_error');
  assert.equal(charges,0);
});
test('failed calls diagnose the effective output cap rather than the requested maximum',async()=>{
  let output;const r=createAiRouter({runtime:runtime({settings:{advanced:{maxOutputTokens:256}}}),fetchImpl:async(_url,init)=>{
    output=JSON.parse(init.body).max_tokens;return new Response('rate',{status:429});}});
  await assert.rejects(()=>r.runTask({task:'mirai_chat',messages:user('hola'),maxTokens:1000,maxAttempts:1}),e=>e.stop.reservedOutputTokens===256);
  assert.equal(output,256);
});
test('a disabled configuration is a routing refusal, not a provider outage',async()=>{
  let calls=0;await assert.rejects(()=>createAiRouter({runtime:runtime({settings:{enabled:false}}),fetchImpl:async()=>{calls++;return reply();}})
    .runTask({task:'mirai_chat',messages:user('hola')}),e=>e.status===503&&e.stop.stopReason==='configuration_error'&&e.stop.origin==='configuration'&&e.stop.stage==='routing');
  assert.equal(calls,0);
});
