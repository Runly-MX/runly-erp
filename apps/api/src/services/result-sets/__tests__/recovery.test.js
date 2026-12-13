import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,ctx,plan } from './fixture.js';
import { createMiraiHomeTurn } from '../../../routes/chat/mirai-home-turn.js';
import { createShowQueryResultTool } from '../../../routes/chat/mirai-query-result.js';
import { AiStopError } from '../../ai/ai-stop.js';
import {createHomeConversationsService} from '../../home-conversations/service.js';

for(const reason of ['context_window','request_input','operation_input','output_limit','tool_round_limit','monthly_budget','operation_budget','provider_credits','provider_unavailable','rate','timeout','cancelled','unsupported_capability','invalid_request'])test(`completed query survives failed model summary: ${reason}`,async()=>{
  const f=fixture(100),abort=new AbortController();let calls=0,tools=0;
  const resultTool=createShowQueryResultTool({getService:async()=>f.service});
  const home=createMiraiHomeTurn({prisma:f.prisma,env:{},checkRate:()=>true,checkLiveRate:()=>true,webEnabled:false,coreDefs:[],webSearch:{enabled:false},
    classifyTurn:async()=>({route:'chat',mode:'rule:no-web'}),showQueryResult:{...resultTool,run:async(...args)=>{tools++;return resultTool.run(...args);}},
    callGroqRaw:async()=>{if(++calls===1)return {tool_calls:[{id:'once',function:{name:'show_query_result',arguments:JSON.stringify(plan)}}]};if(reason==='cancelled')abort.abort();throw new AiStopError(reason);},runTool:async()=>({})});
  const out=await home.homeTurn({ctx,text:'Muestra los inventarios',pieces:{recent:[],retrieved:[],documents:[]},signal:abort.signal});
  assert.equal(tools,1);assert.equal(calls,2);assert.equal(out.results.length,1);assert.ok(out.results[0].resultSetId);
  assert.match(out.text,/100 registros/);assert.equal(out.stop.partialResultsAvailable,true);
  assert.equal((await f.make().read(ctx,out.results[0].resultSetId)).result.total,100);
});

test('resuming by handle uses authorized summary and never runs the original Home query tool again',async()=>{
  const f=fixture(1000),a=await f.sets.create(plan,ctx),tool=createShowQueryResultTool({getService:async()=>f.service});
  f.service.run=()=>{throw new Error('original query must not run');};
  const context={...ctx,operation:{dataClasses:new Set()}};
  const summary=await tool.run({resultSetId:a.header.resultSetId,resultAction:'summary'},context);
  assert.equal(summary.count,1000);assert.ok(!JSON.stringify(summary).includes('SN-'));assert.equal(context.resultBlocks[0].resultSetId,a.header.resultSetId);
});

test('a large authorized sample drops whole rows while preserving the compact handle and exact identifiers',async()=>{
  const f=fixture(10);for(const r of f.rows){r.name='n'.repeat(255);r.serialNumber='SN-'+r.id+'x'.repeat(200);r.model='m'.repeat(255);}
  const a=await f.sets.create(plan,ctx),tool=createShowQueryResultTool({getService:async()=>f.service});
  const out=await tool.run({resultSetId:a.header.resultSetId,resultAction:'page'},{...ctx,operation:{dataClasses:new Set()}});
  assert.equal(out.resultSetId,a.header.resultSetId);assert.ok(JSON.stringify(out).length<2400);assert.equal(out.sampleReduced,true);
  for(const row of out.sample)assert.equal(row.serialNumber,f.rows.find(r=>r.id===row.id).serialNumber);
  assert.equal((await f.sets.read(ctx,a.header.resultSetId)).result.total,10);
});

test('explicit result, parent and ambiguous references are distinct, and stable proof is backend-only',async()=>{
  const f=fixture(10),a=await f.sets.create(plan,ctx),b=await f.sets.derive(ctx,a.header.resultSetId,{});
  assert.equal((await f.sets.resolve(ctx,{parentOf:b.header.resultSetId})).resultSetId,a.header.resultSetId);
  await assert.rejects(f.sets.resolve(ctx),e=>e.code==='ambiguous_result');
  const s=await f.sets.select(ctx,b.header.resultSetId);const proof=await f.sets.validateSelection(ctx,s.header.resultSetId);
  assert.equal(proof.records.length,10);assert.ok(!('records' in s.header));assert.ok(!('authorizationScope' in s.header));
  await assert.rejects(f.sets.validateSelection(ctx,a.header.resultSetId),e=>e.code==='selection_not_frozen');
});

test('unbound new-conversation results cannot be recovered until server binding commits',async()=>{
  const f=fixture(1),a=await f.sets.create(plan,{...ctx,conversationId:null});
  await assert.rejects(f.sets.read(ctx,a.header.resultSetId));
  await f.sets.bind(ctx,a.header.resultSetId,ctx.conversationId);
  assert.equal((await f.sets.read(ctx,a.header.resultSetId)).result.total,1);
});

test('revocation after query but before model failure removes old counts from deterministic recovery',async()=>{
  const f=fixture(100),tool=createShowQueryResultTool({getService:async()=>f.service});let calls=0;
  const home=createMiraiHomeTurn({prisma:f.prisma,env:{},checkRate:()=>true,checkLiveRate:()=>true,webEnabled:false,coreDefs:[],webSearch:{enabled:false},showQueryResult:tool,
    classifyTurn:async()=>({route:'chat'}),callGroqRaw:async()=>{if(++calls===1)return {tool_calls:[{id:'once',function:{name:'show_query_result',arguments:JSON.stringify(plan)}}]};f.revoke();throw new AiStopError('permission_denied');},runTool:async()=>({})});
  const out=await home.homeTurn({ctx,text:'Consulta',pieces:{recent:[],retrieved:[],documents:[]}});
  assert.equal(out.results.length,0);assert.ok(!out.text.includes('100'));assert.equal(out.stop.stopReason,'permission_denied');
});

for(const fresh of [false,true])test(`Home conversation turn commits useful results after cancellation (${fresh?'new':'existing'} conversation)`,async()=>{
  const f=fixture(10),abort=new AbortController(),tool=createShowQueryResultTool({getService:async()=>f.service});let calls=0,sequence=1000;
  const stored=[];
  f.prisma.$executeRaw=async()=>0;
  f.prisma.$queryRaw=async(strings,...values)=>{
    const sql=strings.join(' ')+values.map(v=>v?.sql??'').join(' ');
    if(sql.includes('INSERT INTO chat_conversations'))return [{id:ctx.conversationId}];
    if(sql.includes('INSERT INTO chat_messages')){
      const metadata=JSON.parse(values.find(v=>typeof v==='string'&&v.startsWith('{"home":')));
      const row={id:`01900000-0000-7000-8000-${String(sequence++).padStart(12,'0')}`,client_key:values.find(v=>typeof v==='string'&&v.startsWith('cancel-fixture')),
        sender_type:metadata.home.origin==='user'?'user':'assistant',body:values.find(v=>typeof v==='string'&&v.includes('registros'))??'',metadata,created_at:new Date()};stored.push(row);return [row];
    }
    if(sql.includes('FROM chat_conversations'))return [{id:ctx.conversationId,title:'Fixture',created_at:new Date(),company_id:ctx.companyId,created_by_user_id:ctx.actorProfileId}];
    return [];
  };
  const home=createMiraiHomeTurn({prisma:f.prisma,env:{},checkRate:()=>true,checkLiveRate:()=>true,webEnabled:false,coreDefs:[],webSearch:{enabled:false},showQueryResult:tool,
    classifyTurn:async()=>({route:'chat'}),callGroqRaw:async()=>{if(++calls===1)return {tool_calls:[{id:'once',function:{name:'show_query_result',arguments:JSON.stringify(plan)}}]};abort.abort();throw new AiStopError('cancelled');},runTool:async()=>({})});
  const mirai={isConfigured:()=>true,homeTurn:home.homeTurn,getOrCreateMiraiProfile:async()=>ctx.actorProfileId,recordRun:async()=>{}};
  const service=createHomeConversationsService({prisma:f.prisma,getQueryService:async()=>f.service,getMirai:()=>mirai,resolveUserContext:async()=>({isAdmin:true})});
  const out=await service.turn(fresh?'new':ctx.conversationId,{clientKey:'cancel-fixture-turn',text:'Muestra los inventarios',user:{kind:'mirai'}},ctx,{signal:abort.signal});
  assert.equal(out.reply.home.results.length,1);assert.equal(stored.length,2);assert.match(out.reply.body,/10 registros/);
  assert.equal((await f.make().read(ctx,out.reply.home.results[0].resultSetId)).result.total,10);
});
