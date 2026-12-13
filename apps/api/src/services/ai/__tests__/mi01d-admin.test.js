import test from 'node:test';
import assert from 'node:assert/strict';
import {adminFixture,COMPANY_A,COMPANY_B} from './mi01d-fixture.js';
import {simulateRouting,effectiveDiagnostics} from '../ai-admin-diagnostics.js';
import {createAiRouter} from '../ai-router.js';
import {estimateRequest} from '../ai-usage.js';
import {operationView} from '../ai-admin-activity.js';
import {aiSettingsSchema,administrativeSettingsSchema,DEFAULT_SETTINGS} from '../ai-settings.js';
import {clampCustom} from '../ai-effective.js';
import {periodOf} from '../budget.js';
import {createAiUsageReport} from '../ai-usage-report.js';

for(const role of ['instance','company','user',''])test(`MI01-D administrative route scope ${role||'anonymous'}`,async()=>{
  const f=await adminFixture();
  for(const path of ['/ai/admin/effective','/ai/admin/activity'])assert.equal((await f.request(path,{role})).status,role==='instance'?200:role?403:401);
  assert.equal((await f.request('/ai/company/effective',{role})).status,['instance','company'].includes(role)?200:role?403:401);
  assert.equal(f.effects.network,0);
});

for(const profile of ['economy','balanced','advanced','custom'])test(`MI01-D simulator matches actual router dispatch ${profile}`,async()=>{
  const f=await adminFixture({settings:{profile}}),messages=[{role:'user',content:'Consulta sintética'}];
  const measure=estimateRequest({messages,maxTokens:1000});
  const sim=simulateRouting({runtime:f.runtime,input:{task:'mirai_chat',inputTokens:measure.estimatedInputTokens,outputTokens:1000,tools:false,vision:false,structured:false}});
  const originalPlan=f.runtime.plan;let actualRequirements;
  f.runtime.plan=(task,opts)=>{actualRequirements=opts.requirements;return originalPlan(task,opts);};
  let model;
  const router=createAiRouter({runtime:f.runtime,env:f.runtime.env,fetchImpl:async(_url,init)=>{model=JSON.parse(init.body).model;return new Response(JSON.stringify({choices:[{message:{content:'ok'}}],usage:{prompt_tokens:10,completion_tokens:1}}));}});
  // Paid execution is stubbed at the financial boundary; real planner/admission/transport are retained.
  f.runtime.budget.reserve=async()=> 'synthetic';f.runtime.budget.charge=async()=>{};f.runtime.budget.settle=async()=>{};
  const out=await router.runTask({task:'mirai_chat',messages,maxTokens:1000,companyId:COMPANY_A});
  assert.equal(model,sim.selected.model);assert.equal(out.provider,sim.selected.provider);
  assert.deepEqual(sim.requirements,actualRequirements);
});

for(const [input,expected] of [[{inputTokens:5000},'request_input'],[{operationInputUsed:12000},'operation_input'],[{dataClasses:['documents']},'privacy_restricted']])test(`MI01-D admission ${expected}`,async()=>{
  const f=await adminFixture({settings:expected==='privacy_restricted'?{privacy:{classes:{documents:'local'}}}:{}});
  const s=simulateRouting({runtime:f.runtime,input});assert.ok(!s.selected);assert.ok(s.candidates.some(c=>c.stopReason===expected));assert.equal(f.effects.network,0);
});

test('MI01-D pin diagnosis, unknown capacity and no secret/endpoints',async()=>{
  const f=await adminFixture({env:{CHAT_MIRAI_MODEL:'unknown-model'}}),d=await effectiveDiagnostics({runtime:f.runtime});
  const task=d.tasks.find(t=>t.key==='mirai_chat');assert.equal(task.pin.variable,'CHAT_MIRAI_MODEL');assert.equal(task.override,'legacy_env_pin');
  assert.equal(task.candidates[0].capabilityState,'unknown');
  const text=JSON.stringify(d);for(const secret of ['synthetic','apiKey','baseUrl','http','fingerprint'])assert.ok(!text.includes(secret),secret);
});

test('MI01-D simulation has no reserve, circuit or persisted side effects',async()=>{
  const f=await adminFixture();const before=JSON.stringify(f.runtime.settings());
  for(const failure of ['rate','provider_unavailable','provider_credits','monthly_budget','timeout','context_window'])simulateRouting({runtime:f.runtime,input:{failure,availableUsd:'0',proposed:aiSettingsSchema.parse({profile:'advanced'})}});
  assert.deepEqual(f.effects,{network:0,writes:0,reserves:0});assert.equal(JSON.stringify(f.runtime.settings()),before);assert.equal(f.runtime.circuitOpen('groq'),false);
  const noFallback=simulateRouting({runtime:f.runtime,input:{failure:'rate',proposed:aiSettingsSchema.parse({gateway:{enabled:false}})}});
  assert.deepEqual(noFallback.recovery,{allowed:false,reason:'no_eligible_fallback'});
});

test('MI01-D concurrent preview/save accepts one revision and rejects stale save',async()=>{
  const f=await adminFixture(),d=await effectiveDiagnostics({runtime:f.runtime});
  const next=aiSettingsSchema.parse({...f.runtime.settings(),profile:'balanced'});
  const preview=await f.request('/ai/admin/preview',{method:'POST',body:{settings:next,revision:d.revision}});assert.equal(preview.status,200);assert.equal(f.effects.writes,0);
  const saves=await Promise.all([f.request('/ai/admin/settings',{method:'PUT',body:{settings:next,revision:d.revision}}),f.request('/ai/admin/settings',{method:'PUT',body:{settings:{...next,profile:'advanced'},revision:d.revision}})]);
  assert.deepEqual(saves.map(s=>s.status).sort(),[200,409]);assert.equal(f.effects.writes,1);
});

test('MI01-D company cannot bypass instance privacy or select another company through body',async()=>{
  const f=await adminFixture({settings:{privacy:{classes:{documents:'local'}}}});
  f.companies.set(COMPANY_A,{company_id:COMPANY_A,mode:'custom',settings:aiSettingsSchema.parse({privacy:{classes:{documents:'external'}}})});await f.runtime.reload();
  const sim=simulateRouting({runtime:f.runtime,company:true,companyId:COMPANY_A,input:{dataClasses:['documents'],proposed:aiSettingsSchema.parse({privacy:{classes:{documents:'external'}}})}});assert.equal(sim.selected,null);
  const response=await f.request('/ai/company/simulate',{role:'company',method:'POST',body:{companyId:COMPANY_B}});assert.equal(response.status,400);
  const diag=await (await f.request('/ai/company/effective',{role:'company'})).json();assert.equal(diag.data.privacy.documents,'local');assert.ok(!JSON.stringify(diag).includes('monthlyUsd'));
  const cfg=f.runtime.configFor(COMPANY_A);for(let i=0;i<3;i++)f.runtime.noteResult('groq',false,cfg);
  assert.equal(simulateRouting({runtime:f.runtime,company:true,companyId:COMPANY_A,input:{}}).unavailable.groq,'circuit_open');
  const disabled=await adminFixture({settings:{companies:{allowCustom:false}}});disabled.companies.set(COMPANY_A,{company_id:COMPANY_A,mode:'custom',settings:aiSettingsSchema.parse({})});await disabled.runtime.reload();for(let i=0;i<3;i++)disabled.runtime.noteResult('groq',false);
  const privateScope=await effectiveDiagnostics({runtime:disabled.runtime,company:true,companyId:COMPANY_A});const groq=privateScope.providers.find(p=>p.key==='groq');assert.equal(groq.configured,false);assert.equal(groq.circuitOpen,false);
});

test('MI01-D activity pagination/detail hide other company and private payloads',async()=>{
  const a={id:COMPANY_A,companyId:COMPANY_A,createdAt:new Date(),context:{stop:{stopReason:'context_window'},outcome:{queryState:'completed',resultState:'available'},private:'PRIVATE'},aiCalls:[{task:'mirai_chat',provider:'groq',arguments:'PRIVATE'}],model:'openai/gpt-oss-120b',provider:'groq'};
  const f=await adminFixture({runs:[a,{...a,id:COMPANY_B,companyId:COMPANY_B}]});
  const r=await f.request('/ai/company/activity?limit=1',{role:'company'}),body=await r.json();assert.equal(body.data.total,1);assert.equal(body.data.items[0].queryState,'completed');assert.equal(body.data.items[0].generationState,'interrupted');assert.ok(!JSON.stringify(body).includes('PRIVATE'));assert.equal(r.headers.get('Cache-Control'),'private, no-store');
  assert.equal((await f.request(`/ai/company/activity/${COMPANY_B}`,{role:'company'})).status,404);
  assert.equal((await f.request('/ai/admin/activity?limit=10000')).status,400);
  assert.equal(operationView({...a,context:null,aiCalls:null}).stopReason,null);
});

test('MI01-D invalid task capabilities, provider restrictions and invalid budget reject',()=>{
  assert.equal(administrativeSettingsSchema.safeParse({profile:'custom',advanced:{tasks:{pfm_vision:{provider:'gateway'}}}}).success,false);
  assert.equal(administrativeSettingsSchema.safeParse({profile:'custom',advanced:{allowedModels:['gpt-5-mini'],tasks:{mirai_chat:{provider:'gateway',model:'gpt-5-nano'}}}}).success,false);
  assert.equal(aiSettingsSchema.safeParse({budget:{monthlyUsd:'-5'}}).success,false);
  for(const value of ['5','10'])assert.equal(aiSettingsSchema.parse({budget:{monthlyUsd:value}}).budget.monthlyUsd,value);
});

test('MI01-D circuit states remain distinct from configuration and credentials',async()=>{
  const f=await adminFixture();for(let i=0;i<3;i++)f.runtime.noteResult('groq',false);
  const d=await effectiveDiagnostics({runtime:f.runtime}),g=d.providers.find(p=>p.key==='groq');assert.equal(g.configured,true);assert.equal(g.operational,'temporarily_unavailable');assert.equal(d.providers.find(p=>p.key==='gateway:vercel').enabled,false);
});

test('MI01-D omitted advanced defaults are complete and inherited company screen opens',async()=>{
  assert.equal(DEFAULT_SETTINGS.advanced.routing.adaptive,false);
  assert.deepEqual(DEFAULT_SETTINGS.advanced.modelCapabilities,[]);
  assert.equal(clampCustom(DEFAULT_SETTINGS,DEFAULT_SETTINGS).advanced.routing.contextMode,'strict');
  const f=await adminFixture();assert.equal((await f.request('/ai/company/settings',{role:'company'})).status,200);
});

for(const [settings,input,check] of [
  [{advanced:{fallback:false}}, {},s=>assert.equal(s.fallback.length,0)],
  [{advanced:{tasks:{mirai_chat:{provider:'gateway',pinned:true}},contextProfile:'reduced'},profile:'custom'}, {},s=>assert.equal(s.pin,true)],
  [{advanced:{routing:{adaptive:true,contextMode:'adaptive'}}}, {inputTokens:5000},s=>assert.equal(s.policy.adaptable,true)],
  [{advanced:{contextProfile:'reduced',routing:{adaptive:true,contextMode:'adaptive'}}}, {inputTokens:5000},s=>assert.equal(s.policy.adaptable,false)],
  [{profile:'advanced'}, {availableUsd:'0'},s=>assert.ok(s.candidates.some(c=>c.stopReason==='monthly_budget'))],
])test(`MI01-D policy proposal ${JSON.stringify(settings)}`,async()=>{const f=await adminFixture({settings});check(simulateRouting({runtime:f.runtime,input}));});

test('MI01-D noncatalogued infrastructure model is never echoed as an environment value',async()=>{
  const f=await adminFixture({env:{CHAT_MIRAI_MODEL:'not-a-model-sensitive-value'}});
  const d=await effectiveDiagnostics({runtime:f.runtime});assert.ok(!JSON.stringify(d).includes('not-a-model-sensitive-value'));
});

test('MI01-D unverifiable freshness returns unavailable instead of claiming effective defaults',async()=>{
  const f=await adminFixture();f.runtime.ensureFresh=async()=>false;
  assert.equal((await f.request('/ai/admin/effective')).status,503);
  assert.equal((await f.request('/ai/company/simulate',{role:'company',method:'POST',body:{}})).status,503);
});

test('MI01-D recovery in an earlier round and fractional telemetry costs remain distinguishable',()=>{
  const op=operationView({id:COMPANY_A,provider:'gateway',context:{selection:{mode:'profile'},outcome:{queryState:'completed',resultState:'available'},stop:{stopReason:'context_window'}},aiCalls:[{provider:'gateway',gateway:'openrouter',fallbackFrom:'groq',costEstimatedMicro:'1',costReportedMicro:'2'}]});
  assert.equal(op.recovered,true);assert.equal(op.gateway,'openrouter');assert.equal(op.initialProvider,'groq');assert.equal(op.estimatedCostUsd,'0.000001');assert.equal(op.reportedCostUsd,'0.000002');assert.equal(op.costUsd,null);assert.equal(op.queryState,'completed');assert.equal(op.generationState,'interrupted');
});

test('MI01-D monetary period follows the configured zone at the year boundary',()=>{
  assert.equal(periodOf(new Date('2027-01-01T05:59:59Z'),'America/Mexico_City'),'2026-12');
  assert.equal(periodOf(new Date('2027-01-01T06:00:00Z'),'America/Mexico_City'),'2027-01');
  assert.equal(periodOf(new Date('2027-01-01T05:59:59Z'),'UTC'),'2027-01');
});

test('MI01-D inherited company without quota has unknown budget, distinct from zero measured spend',async()=>{
  const f=await adminFixture();
  const prisma={$queryRawUnsafe:async sql=>{
    if(sql.includes('AS operations, COALESCE')&&!sql.includes('GROUP BY'))return [{operations:0,charged:0n,reported:0n,estimated:0n,reconciled:0n,uncertain:0n,failures:0}];
    if(sql.includes('AS requests, SUM(input_tokens)')&&!sql.includes('GROUP BY'))return [{requests:0,errors:0,cancelled:0,fallbacks:0,retries:0}];
    return [];
  }};
  f.runtime.budget.state=async()=>{throw new Error('Do not read instance budget for an unquoted company');};
  const result=await createAiUsageReport({prisma,runtime:f.runtime})(undefined,undefined,{companyId:COMPANY_A});
  assert.equal(result.budget.committedUsd,null);assert.equal(result.budget.reservedUsd,null);assert.equal(result.budget.availableUsd,null);assert.equal(result.spend.costUsd,'0.000000');
});
