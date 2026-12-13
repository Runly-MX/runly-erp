import test from 'node:test';
import assert from 'node:assert/strict';
import { createMiraiHomeTurn } from '../mirai-home-turn.js';
import { createAiRouter } from '../../../services/ai/ai-router.js';
import { estimateRequest } from '../../../services/ai/ai-usage.js';
import { aiSettingsSchema } from '../../../services/ai/ai-settings.js';
import { planRoute } from '../../../services/ai/ai-route-plan.js';

const def = (name, size = 20) => ({ type:'function', function:{name,description:'d'.repeat(size),parameters:{type:'object',properties:{}}} });
function fixture({ growth = 20, privacy = {}, financial = false } = {}) {
  const sent=[]; const env={GROQ_API_KEY:'synthetic'};
  const settings=aiSettingsSchema.parse({privacy:{classes:privacy}});
  const runtime={configFor:()=>({settings,source:'inherit'}),plan:(task,opts)=>planRoute({task,env,settings,...opts}),noteResult(){}};
  const router=createAiRouter({env,runtime,fetchImpl:async(_url,init)=>{
    const body=JSON.parse(init.body);sent.push(body);
    return new Response(JSON.stringify({choices:[{message:sent.length===1
      ? {tool_calls:[{id:'activate',function:{name:'use_module',arguments:JSON.stringify({moduleKey:financial?'runly.ledger':'runly.inventory'})}}]}
      : {content:'Listo.'}}],usage:{prompt_tokens:30,completion_tokens:10}}));
  }});
  const home=createMiraiHomeTurn({prisma:{},env,checkRate:()=>true,checkLiveRate:()=>true,webEnabled:false,webProvider:null,
    model:'synthetic',coreDefs:[],webSearch:{enabled:false},classifyTurn:async()=>({route:'chat',mode:'rule:no-web'}),
    callGroqRaw:async args=>{const out=await router.runTask({...args,operation:args.meter.operation});args.meter.record({task:args.task,usage:out.usage,estimatedInput:out.admission.estimatedInputTokens});return out.message;},
    moduleTools:{toolset:{startTurn:async ctx=>{ctx.activeModules=new Map();},modulesLine:async()=>'',getTools:ctx=>[def('use_module'),...(ctx.activated?[def('dynamic',growth)]:[])]}},
    runTool:async(_name,_args,ctx)=>{ctx.activated=true;ctx.recordLinks=[{entityType:'inventory.item',recordId:'synthetic'}];return {total:42};},
  });
  return {sent,run:(documents,signal)=>home.homeTurn({ctx:{companyId:'company-a',actorProfileId:'actor',workSession:'session'},text:'Analiza mis registros',signal,
    pieces:{recent:[],retrieved:[],documents:documents??[]}})};
}
test('Home measures the exact tools sent after use_module and retains structured records',async()=>{
  const f=fixture();const out=await f.run();
  assert.equal(f.sent.length,2);assert.equal(out.records.length,1);assert.equal(out.text,'Listo.');
  assert.deepEqual(out.run.context.admission.entries.map(e=>e.toolCount),[1,2]);
  f.sent.forEach((body,i)=>assert.equal(out.run.context.admission.entries[i].estimatedInputTokens,estimateRequest({messages:body.messages,tools:body.tools,toolChoice:body.tool_choice}).estimatedInputTokens));
});
test('Home refuses unsafe dynamic growth locally, preserving records and a precise public explanation',async()=>{
  const f=fixture({growth:14000});const out=await f.run();
  assert.equal(f.sent.length,1);assert.equal(out.stop.stopReason,'request_input');assert.equal(out.stop.partialResultsAvailable,true);assert.equal(out.records.length,1);
  assert.match(out.text,/siguen disponibles/);assert.ok(!out.text.includes('Groq'));
});
test('Home document labels restrict business chat before the first external send',async()=>{
  const f=fixture({privacy:{documents:'local'}});const out=await f.run([{refId:'private',jobId:'not-read'}]);
  assert.equal(f.sent.length,0);assert.equal(out.stop.stopReason,'privacy_restricted');assert.equal(out.run.context.admission.dispatched,0);
});
test('financial use_module cannot bypass the class policy on the next round',async()=>{
  const f=fixture({privacy:{financial:'local'},financial:true});const out=await f.run();
  assert.equal(f.sent.length,1);assert.equal(out.stop.stopReason,'privacy_restricted');assert.equal(out.records.length,1);
});
test('Home deadline is timeout while the existing cancelled transport flag remains compatible',async()=>{
  const f=fixture(),abort=new AbortController();abort.abort(new DOMException('synthetic','TimeoutError'));
  const out=await f.run([],abort.signal);assert.equal(f.sent.length,0);assert.equal(out.cancelled,true);
  assert.equal(out.stop.stopReason,'timeout');assert.match(out.text,/tiempo/);
});
