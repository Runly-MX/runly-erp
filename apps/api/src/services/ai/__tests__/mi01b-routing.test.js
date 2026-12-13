import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarios, executeScenario, fixture, tool, messages, answer } from '../../../../../../scripts/mirai-mi01b/scenarios.mjs';
import { createMiraiRoutingGuard } from '../../../routes/chat/mirai-scoped-context.js';
import { runMiraiToolLoop } from '../../../routes/chat/mirai-tool-loop.js';
import { contextPolicy, evaluateCandidate } from '../adaptive-routing.js';
import { aiSettingsSchema } from '../ai-settings.js';
import { clampCustom } from '../ai-effective.js';
import { buildContext } from '../context-builder.js';
import { createAiRuntime, setAiRuntime } from '../ai-runtime.js';
import { createMiraiHomeTurn } from '../../../routes/chat/mirai-home-turn.js';
import { createHomeQueryService } from '../../home-query/index.js';
import { createInventorySource } from '../../home-query/sources/inventory.js';

for (const spec of scenarios) test(`MI01-B ${String(spec.id).padStart(2,'0')}: ${spec.name}`, async () => {
  const f = await executeScenario(spec);
  assert.equal(f.reason, spec.expected);
  assert.deepEqual(f.sent.map(s => s.provider), spec.providers);
  assert.ok(f.sent.length <= 3);
  if (spec.id === 33) assert.ok(f.charges[0].uncertainMicro > 0n && f.op.spentMicro > 0n);
  if (spec.id === 24) assert.equal(f.error.partial,'parcial');
  if (spec.id === 40) assert.ok(f.result.compaction.recoveredTokens > 2000);
  if (spec.id === 4) assert.equal(f.op.selection.mode,'anticipated');
  if ([7,8,22,28,29].includes(spec.id)) assert.ok(!f.circuitNotes.some(n => n.provider === 'gateway:openrouter'));
  const serialized = JSON.stringify(f.op.selection);
  assert.ok(!serialized.includes('Consulta sintética') && !serialized.includes('synthetic') && !serialized.includes('http'));
});

test('MI01-B 01: exact inventory count runs deterministic backend with no provider', async () => {
  let reads = 0;
  const prisma = { invItem: { count: async () => { reads++; return 10000; } } };
  const registry = { getModule: async () => ({ scope: { isAdmin: true }, module: { tools: [{name:'home.runly.inventory.item'}] } }) };
  const service = createHomeQueryService({ prisma, registry, sources: [createInventorySource({ prisma, access: { scopeFor: async () => ({all:true}) } })] });
  const out = await service.run({ v:1, module:'runly.inventory',entity:'item',op:'count' },{companyId:'company-a',actorProfileId:'actor',actorAuthUserId:'auth'});
  assert.equal(out.status,'ok'); assert.equal(reads,1); assert.equal(out.result.total,10000);
});

for (const id of [25,26,27,41]) test(`MI01-B ${id}: tool transcript survives recovery without repeating effects`, async () => {
  let effects=0, stage=0;
  const f=fixture({ respond: ({body}) => {
    if (++stage===1) return new Response(JSON.stringify({choices:[{message:{tool_calls:[{id:'once',function:{name:'business_test',arguments:'{}'}}]}}]}));
    if (stage===2) return new Response('context_length_exceeded',{status:400});
    assert.ok(body.messages.some(m=>m.role==='tool'&&m.tool_call_id==='once'&&m.content.includes('SN-0001')));
    if(id===41) assert.equal(body.tools.length,3);
    return answer();
  } });
  const ctx={operation:f.op, resultBlocks:[],recordLinks:[]};
  const out=await runMiraiToolLoop({ messages:messages('Procesa el conjunto revisado'),ctx,toolLog:[],
    callModel:async(messages,tools)=>(await f.run({messages,tools})).message,
    getTools:()=>[tool('business_test'),...(effects&&id===41?[tool('dynamic_a'),tool('dynamic_b')]:[])],
    runTool:async()=>{effects++;ctx.resultBlocks.push({total:165});ctx.recordLinks.push({id:'record'});return {serial:'SN-0001',total:165};},
    clampToolResult:JSON.stringify,maxIterations:5,tooManyStepsText:'limit',emptyText:'empty' });
  assert.equal(effects,1);assert.equal(ctx.resultBlocks.length,1);assert.equal(ctx.recordLinks.length,1);
  assert.equal(out.text,'ok');assert.deepEqual(f.sent.map(s=>s.provider),['groq','groq','gateway']);
  assert.equal(f.op.tokenBudget.report().dispatched,3);
});

test('MI01-B 34: concurrent recovery shares reserve, attempt cap and uncertain costs',async()=>{
  const f=fixture({settings:{profile:'advanced',advanced:{routing:{maxAttemptsPerOperation:2}}},respond:()=>new Response('down',{status:503})});
  const results=await Promise.allSettled([f.run(),f.run(),f.run()]);
  assert.ok(results.every(r=>r.status==='rejected'));assert.equal(f.sent.length,2);assert.equal(f.reservations.length,1);
  assert.ok(f.charges[0].uncertainMicro>0n);assert.equal(f.op.routing.attempts,2);
});

test('MI01-B 42: companies keep intersected privacy and adaptive restrictions',async()=>{
  const instance=aiSettingsSchema.parse({advanced:{routing:{adaptive:false},contextProfile:'reduced'},privacy:{classes:{documents:'local'}}});
  const own=aiSettingsSchema.parse({advanced:{routing:{adaptive:true,contextMode:'adaptive'}},privacy:{classes:{documents:'external'}}});
  const effective=clampCustom(instance,own);
  assert.equal(effective.privacy.classes.documents,'local');assert.equal(effective.advanced.routing.adaptive,false);
  assert.equal(contextPolicy(effective).requestInputLimit,4000);
  const a=fixture({classes:['documents'],settings:effective}),b=fixture();
  await assert.rejects(a.run(),e=>e.stop.stopReason==='privacy_restricted');await b.run();assert.equal(a.sent.length,0);assert.equal(b.sent.length,1);
});

test('trusted context policy builds from full authorized pieces before discarding secondary history',()=>{
  const settings=aiSettingsSchema.parse({advanced:{routing:{adaptive:true,contextMode:'adaptive',adaptiveInputTokens:8000}}});
  const pieces={requiredTools:true,current:'actual',recent:[{role:'user',content:'historial'.repeat(1800)}],tools:[tool()]};
  const strict=buildContext(pieces),adaptive=buildContext({...pieces,inputLimit:contextPolicy(settings).requestInputLimit});
  assert.ok(strict.report.dropped.recent>0);assert.equal(adaptive.report.dropped.recent,0);
  assert.equal(adaptive.messages.at(-1).content,'actual');assert.ok(contextPolicy(settings,{MIRAI_CONTEXT_PROFILE:'reduced'}).adaptable===false);
});

test('unknown custom tools cannot be assumed, even without a known context window',async()=>{
  const f=fixture({env:{CHAT_MIRAI_MODEL:'custom-without-evidence'}});
  await assert.rejects(f.run(),e=>e.stop.stopReason==='unsupported_capability');assert.equal(f.sent.length,0);
});

test('routing guard revalidates identity, company, permission fingerprint and membership',async()=>{
  const ctx={companyId:'company-a',actorProfileId:'actor'};
  let scope={companyId:ctx.companyId,userId:ctx.actorProfileId,isAdmin:false,permissionSet:new Set(['chat.mirai.use','inventory.read']),uctx:{memberships:[{companyId:'company-a',role:{key:'reader'}}]}};
  const guard=await createMiraiRoutingGuard(async()=>scope,ctx);assert.equal(await guard(),true);
  scope={...scope,permissionSet:new Set(['chat.mirai.use'])};assert.equal(await guard(),false);
  scope={...scope,userId:'other'};assert.equal(await guard(),false);
});

test('real runtime Groq circuit opens after three outages; invalid requests and cancellations do not count',async()=>{
  const rt=createAiRuntime({prisma:{$queryRawUnsafe:async()=>[]},env:{GROQ_API_KEY:'synthetic'}});
  for(let i=0;i<3;i++)rt.noteResult('groq',false);
  assert.equal(rt.circuitOpen('groq'),true);assert.equal(rt.plan('mirai_chat',{companyId:'company-a'}).targets.length,0);
  const f=fixture({failFirst:400,detail:'bad value'});await assert.rejects(f.run());assert.equal(f.circuitNotes.length,0);
});

test('one confirmed context recovery per operation; provider changes never reset input work',async()=>{
  const f=fixture({respond:({provider})=>provider==='groq'?new Response('context_length_exceeded',{status:400}):answer()});
  await f.run();const spent=f.op.tokenBudget.spent;
  await assert.rejects(f.run(),e=>e.stop.stopReason==='context_window');
  assert.equal(f.op.routing.contextRecoveries,1);assert.ok(f.op.tokenBudget.spent>spent);assert.equal(f.sent.length,3);
});

test('structural requirements and custom catalog selection validate streaming and minimum output',async()=>{
  const f=fixture({settings:{advanced:{maxOutputTokens:256}}});
  await assert.rejects(f.run({requirements:{minOutputTokens:500}}),e=>e.stop.stopReason==='output_limit');assert.equal(f.sent.length,0);
  const d=evaluateCandidate({target:{provider:'groq',model:'x'},settings:{advanced:{modelCapabilities:[{provider:'groq',model:'x',streaming:false}]}},
    measurement:{estimatedInputTokens:10,reservedOutputTokens:20},needs:{streaming:true},policy:{requestInputLimit:4000,operationInputLimit:12000}});
  assert.equal(d.stopReason,'unsupported_capability');
});

for (const [journey,text,advanced] of [
  ['A','Inventarios de computadoras que realicé en agosto y noviembre',false],
  ['B','A este conjunto asígnale el grupo Necesidades Aeropuerto después de confirmar diferencias',false],
  ['C','Valida los registros de la factura y prepara una propuesta para el campo X',true],
  ['D','Planifica una compra desde PDF y relaciones por series; no confirmes por modelo o fecha solamente',true],
  ['E','Resume el conjunto de 10000 registros con totales y muestras limitadas',false],
]) test(`enterprise journey ${journey}: routing envelope only, no new business operation`,async()=>{
  const f=fixture({classes:advanced?['documents','financial']:[],settings:{advanced:{routing:{adaptive:true}},privacy:{classes:{documents:'zdr',financial:'zdr'}}}});
  const out=await f.run({messages:messages(text),requirements:advanced?{crossModulePlanning:true,advancedReasoning:true}:{},tools:[tool('structured_backend_summary')]});
  assert.equal(out.provider,advanced?'gateway':'groq');assert.equal(f.sent.length,1);
  assert.ok(f.sent[0].tokens.estimatedInputTokens<250);assert.ok(f.op.tokenBudget.spent<250);
});

test('known document ZDR requirements discard Groq before dispatch and choose the authorized gateway',async()=>{
  const f=fixture({classes:['documents'],settings:{privacy:{classes:{documents:'zdr'}}}});
  const out=await f.run();assert.equal(out.provider,'gateway');assert.equal(f.sent.length,1);
  assert.equal(f.op.selection.mode,'capability');assert.equal(f.charges.length,1);
});

test('actual Home builder and loop use an authorized larger context, while explicit reduced refuses',async()=>{
  for(const strict of [false,true]){
    const f=fixture({settings:{advanced:{contextProfile:strict?'reduced':null,routing:{adaptive:true,contextMode:'adaptive',adaptiveInputTokens:8000},
      modelCapabilities:[{provider:'groq',model:'openai/gpt-oss-120b',tools:true,contextMax:4000}]}}});
    setAiRuntime(f.runtime);
    try {
      const home=createMiraiHomeTurn({prisma:{},env:f.runtime.env,checkRate:()=>true,checkLiveRate:()=>true,webEnabled:false,
        coreDefs:[],webSearch:{enabled:false},classifyTurn:async()=>({route:'chat',mode:'rule:no-web'}),
        callGroqRaw:async args=>(await f.router.runTask({...args,operation:args.meter.operation})).message,
        runTool:async()=>{throw new Error('no business tools expected');}});
      const out=await home.homeTurn({ctx:{companyId:'company-a',actorProfileId:'actor',revalidateAi:async()=>true},text:'x'.repeat(15000),pieces:{recent:[],retrieved:[],documents:[]}});
      assert.equal(out.stop.stopReason,strict?'request_input':'completed');
      assert.equal(f.sent.length,strict?0:1);if(!strict)assert.equal(f.sent[0].provider,'gateway');
    } finally {setAiRuntime(null);}
  }
});

test('unverifiable policy freshness fails closed before any provider attempt',async()=>{
  const f=fixture();f.runtime.ensureFresh=async()=>false;
  await assert.rejects(f.run(),e=>e.stop.stopReason==='privacy_restricted');assert.equal(f.sent.length,0);
  const rt=createAiRuntime({prisma:{$queryRawUnsafe:async()=>{throw new Error('synthetic unavailable database');}},env:{}});
  assert.equal(await rt.ensureFresh(),false);
});

test('all known model windows can reject below ERP limits without dispatch or monetary reserve',async()=>{
  const f=fixture({settings:{advanced:{modelCapabilities:[{provider:'groq',model:'openai/gpt-oss-120b',tools:true,contextMax:100}]}}});
  const original=f.runtime.plan;
  f.runtime.plan=(...args)=>{const p=original(...args);for(const t of p.targets)if(t.entry)t.entry={...t.entry,contextMax:100};return p;};
  await assert.rejects(f.run(),e=>e.stop.stopReason==='context_window');assert.equal(f.sent.length,0);assert.equal(f.reservations.length,0);
});
