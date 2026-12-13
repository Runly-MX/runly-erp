import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,ctx,plan} from './fixture.js';
import {createHomeConversationsService} from '../../home-conversations/service.js';

for(const fresh of [true,false])test(`deterministic Home query retains and derives results in ${fresh?'new':'existing'} conversation`,async()=>{
  const f=fixture(10);let sequence=5000;
  f.prisma.$executeRaw=async()=>0;
  f.prisma.$queryRaw=async(strings,...values)=>{
    const sql=strings.join(' ')+values.map(v=>v?.sql??'').join(' ');
    if(sql.includes('INSERT INTO chat_conversations'))return [{id:ctx.conversationId}];
    if(sql.includes('INSERT INTO chat_messages')){
      const metadata=JSON.parse(values.find(v=>typeof v==='string'&&v.startsWith('{"home":')));
      return [{id:`01900000-0000-7000-8000-${String(sequence++).padStart(12,'0')}`,client_key:values.find(v=>typeof v==='string'&&v.startsWith('retention-')),
        sender_type:metadata.home.origin==='user'?'user':'assistant',body:'Consulta sintética',metadata,created_at:new Date()}];
    }
    if(sql.includes('FROM chat_conversations'))return [{id:ctx.conversationId,title:'Fixture',created_at:new Date(),company_id:ctx.companyId,created_by_user_id:ctx.actorProfileId}];
    return [];
  };
  const service=createHomeConversationsService({prisma:f.prisma,getQueryService:async()=>f.service});
  const out=await service.turn(fresh?'new':ctx.conversationId,{clientKey:'retention-first',text:'Muestra los equipos',user:{kind:'query',plan}},ctx);
  assert.equal(out.reply.home.kind,'result');assert.equal(out.reply.home.receipt.total,10);
  const parent=out.reply.home.resultSetId;assert.ok(parent);
  assert.equal((await f.make().read(ctx,parent)).result.total,10);
  const next=await service.turn(ctx.conversationId,{clientKey:'retention-derived',text:'Conserva los disponibles',user:{kind:'query',plan:{...plan,filters:{status:'available'}},continuation:true,resultSetId:parent}},ctx);
  assert.equal(next.reply.home.kind,'result');assert.notEqual(next.reply.home.resultSetId,parent);
  const derived=await f.make().read(ctx,next.reply.home.resultSetId);
  assert.equal(derived.resultSet.parentResultSetId,parent);assert.equal(derived.result.total,10);
});
