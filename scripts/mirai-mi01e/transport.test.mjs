import test from 'node:test';
import {reasonOf} from '../../apps/api/src/services/ai/ai-stop.js';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {fixture,tool,messages} from '../mirai-mi01b/scenarios.mjs';
import {createAiRouter} from '../../apps/api/src/services/ai/ai-router.js';
import {runMiraiToolLoop} from '../../apps/api/src/routes/chat/mirai-tool-loop.js';

test('MI01-E real HTTP client and router against loopback Groq/OpenRouter contracts',async t=>{
  let actions=[],calls=[];
  const server=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString()),provider=req.url.startsWith('/groq')?'groq':'gateway';
    calls.push({provider,body});const action=actions.shift()??{};
    if(action.check)action.check(body);
    if(action.delay){await new Promise(r=>setTimeout(r,action.delay));if(res.destroyed)return;}
    res.writeHead(action.status??200,{'Content-Type':action.stream?'text/event-stream':'application/json'});
    if(action.stream){res.write('data: '+JSON.stringify({choices:[{delta:{content:'parcial'}}]})+'\n\n');if(action.broken){setTimeout(()=>res.destroy(),10);return;}return res.end('data: [DONE]\n\n');}
    res.end(JSON.stringify(action.status?{error:{message:action.error??'synthetic error'}}:{choices:[{message:action.message??{role:'assistant',content:'ok'}}],...(action.noUsage?{}:{usage:{prompt_tokens:30,completion_tokens:10,total_tokens:40,cost:0.000001}})}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${server.address().port}`;
  const make=options=>fixture({...options,env:{GROQ_BASE_URL:`${url}/groq`,AI_GATEWAY_LOCAL_OVERRIDE_URL:url,...options?.env}},{createAiRouter:opts=>createAiRouter({...opts,fetchImpl:fetch})});
  const reset=next=>{actions=next;calls=[];};
  try{
    await t.test('success and reported usage travel over HTTP once',async()=>{reset([{}]);const f=make();const out=await f.run();assert.equal(out.message.content,'ok');assert.deepEqual(calls.map(c=>c.provider),['groq']);assert.equal(out.usage.prompt_tokens,30);});
    await t.test('advanced requirement selects OpenRouter directly with zero Groq requests',async()=>{reset([{}]);const f=make({settings:{advanced:{routing:{adaptive:true}}}});await f.run({requirements:{advancedReasoning:true}});assert.deepEqual(calls.map(c=>c.provider),['gateway']);});
    for(const [label,status,error,providers] of [
      ['confirmed context',400,'context_length_exceeded',['groq','gateway']],
      ['ordinary invalid request',400,'bad value',['groq']],
      ['ambiguous payload',413,'payload too large',['groq']],
      ['rate',429,'rate limit',['groq','gateway']],
      ['unavailable',503,'unavailable',['groq','gateway']],
      ['unsupported tool',400,'tools not supported',['groq','gateway']],
      ['model not available',404,'model not found',['groq','gateway']],
    ])await t.test(label,async()=>{reset([{status,error},{}]);const f=make();const result=await Promise.allSettled([f.run()]);assert.equal(result[0].status,providers.length===1?'rejected':'fulfilled');assert.deepEqual(calls.map(c=>c.provider),providers);});
    await t.test('gateway credits failure falls back without changing credential scope',async()=>{reset([{status:402,error:'credits'},{}]);const f=make({settings:{profile:'advanced'}});await f.run();assert.deepEqual(calls.map(c=>c.provider),['gateway','groq']);});
    await t.test('known insufficient capacity skips Groq before any HTTP dispatch',async()=>{reset([{}]);const f=make({settings:{advanced:{modelCapabilities:[{provider:'groq',model:'openai/gpt-oss-120b',contextMax:100,tools:true}]}}});await f.run();assert.deepEqual(calls.map(c=>c.provider),['gateway']);});
    await t.test('unknown usage is retained as unknown',async()=>{reset([{noUsage:true}]);const out=await make().run();assert.equal(out.usage,null);});
    await t.test('pre-cancelled operation makes no HTTP request',async()=>{reset([]);const f=make({preAbort:true});await assert.rejects(f.run());assert.equal(calls.length,0);});
    await t.test('streaming text is emitted once without another provider',async()=>{reset([{stream:true}]);const deltas=[];const out=await make().run({onDelta:x=>deltas.push(x)});assert.equal(out.message.content,'parcial');assert.equal(deltas.join(''),'parcial');assert.equal(calls.length,1);});
    await t.test('broken stream retains partial text and never switches provider',async()=>{reset([{stream:true,broken:true}]);const deltas=[];await assert.rejects(make().run({onDelta:x=>deltas.push(x)}),e=>e.partial==='parcial');assert.equal(deltas.join(''),'parcial');assert.equal(calls.length,1);});
    await t.test('caller cancellation during HTTP request prevents retry and fallback',async()=>{reset([{delay:100}]);const f=make();const timer=setTimeout(()=>f.abort.abort(),20);try{await assert.rejects(f.run(),e=>reasonOf(e)==='cancelled');}finally{clearTimeout(timer);}assert.equal(calls.length,1);});
    await t.test('known incompatible pinned tools stop before HTTP',async()=>{reset([]);const f=make({settings:{advanced:{fallback:false,modelCapabilities:[{provider:'groq',model:'openai/gpt-oss-120b',tools:false}]}}});await assert.rejects(f.run(),e=>reasonOf(e)==='unsupported_capability');assert.equal(calls.length,0);});
    await t.test('timeout preserves uncertainty and allows only bounded alternate',async()=>{reset([{delay:100},{}]);const f=make({settings:{profile:'advanced'}});await f.run({timeoutMs:40});assert.ok(f.charges.some(c=>c.uncertainMicro>0n));assert.ok(calls.length<=2);});
    await t.test('tool result and dynamic definitions survive recovery; tool executes once',async()=>{
      let effects=0;reset([{message:{role:'assistant',tool_calls:[{id:'read-once',type:'function',function:{name:'read_fixture',arguments:'{}'}}]}},{status:400,error:'context_length_exceeded'},{check:body=>{assert.equal(body.tools.length,2);assert.ok(body.messages.some(m=>m.role==='tool'&&m.tool_call_id==='read-once'&&m.content.includes('165')));}}]);
      const f=make(),ctx={operation:f.op,resultBlocks:[],recordLinks:[]};
      const out=await runMiraiToolLoop({messages:messages('Consulta sintética'),ctx,toolLog:[],callModel:async(m,tools)=>(await f.run({messages:m,tools})).message,getTools:()=>[tool('read_fixture'),...(effects?[tool('dynamic')]:[])],runTool:async()=>{effects++;return{total:165};},clampToolResult:JSON.stringify,maxIterations:5,tooManyStepsText:'limit',emptyText:'empty'});
      assert.equal(effects,1);assert.equal(out.text,'ok');assert.deepEqual(calls.map(c=>c.provider),['groq','groq','gateway']);
    });
  }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
