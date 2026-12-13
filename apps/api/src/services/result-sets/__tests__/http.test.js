import test from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { fixture,ctx,plan } from './fixture.js';
import { createHomeQueryRouter } from '../../../routes/home-query-routes.js';
import {createHomeConversationsService} from '../../home-conversations/service.js';

test('actual Hono routes: authorized page/derive/select/aggregate; body cannot replace identity',async()=>{
  const f=fixture(100),a=await f.sets.create(plan,ctx);let user=ctx.actorProfileId;
  const app=new Hono();app.use('*',async(c,next)=>{c.set('companyId',ctx.companyId);c.set('userId',user);c.set('authUserId',ctx.actorAuthUserId);await next();});
  app.route('/',createHomeQueryRouter({prisma:f.prisma,registry:{},requireActiveCompany:async(_c,next)=>next(),service:f.service}));
  const get=()=>app.request(`/home/result-sets/${a.header.resultSetId}?conversationId=${ctx.conversationId}&page=2&limit=10`);
  const post=(action,body={})=>app.request(`/home/result-sets/${a.header.resultSetId}/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({conversationId:ctx.conversationId,...body})});
  const page=await get();assert.equal(page.status,200);assert.equal((await page.json()).result.rows.length,10);assert.match(page.headers.get('Cache-Control'),/no-store/);
  const derived=await post('derive',{filters:{serialNumber:'SN-0000-9'}});assert.equal(derived.status,200);assert.equal((await derived.json()).header.availableCount,1);
  const selection=await post('select');assert.equal(selection.status,200);assert.equal((await selection.json()).header.selectionType,'stable');
  assert.equal((await(await post('aggregate')).json()).total,100);
  user='01900000-0000-7000-8000-000000000099';
  assert.equal((await get()).status,404);assert.equal((await post('select',{actorProfileId:ctx.actorProfileId,companyId:ctx.companyId})).status,404);
});

test('field projection excludes unrelated sensitive fields and storage never keeps record text',async()=>{
  const f=fixture(1);Object.assign(f.rows[0],{notes:'PRIVATE-NOTE',licenseKey:'PRIVATE-LICENSE',photo:'PRIVATE-PHOTO'});
  const a=await f.sets.create(plan,ctx);const p=await f.sets.read(ctx,a.header.resultSetId);
  assert.ok(!JSON.stringify(p).includes('PRIVATE'));assert.ok(!JSON.stringify(f.state).includes('SN-'));
  f.revoke();await assert.rejects(f.sets.summarize(ctx,a.header.resultSetId));
});

test('reopened conversation hides stored receipt and text after a formerly visible record disappears',async()=>{
  const f=fixture(10),a=await f.sets.create(plan,ctx),access=await f.service.access(ctx);
  const row={id:ctx.actorProfileId,client_key:'synthetic-reply',sender_type:'assistant',body:'Encontré 10 registros.',created_at:new Date(),
    metadata:{home:{v:1,origin:'runly',kind:'result',plan,sourceKey:'runly.inventory/item',resultSetId:a.header.resultSetId,receipt:{kind:'list',total:10,at:new Date().toISOString(),access:await access.key(plan.module)}}}};
  f.prisma.$queryRaw=async strings=>String(strings.join(' ')).includes('FROM chat_messages')?[row]:[{id:ctx.conversationId,company_id:ctx.companyId,created_by_user_id:ctx.actorProfileId}];
  const service=createHomeConversationsService({prisma:f.prisma,getQueryService:async()=>f.service});
  assert.equal((await service.messages(ctx.conversationId,ctx)).items[0].home.receipt.total,10);
  f.rows.shift();const hidden=(await service.messages(ctx.conversationId,ctx)).items[0];
  assert.equal(hidden.home.receipt.total,undefined);assert.ok(!hidden.body.includes('10'));assert.equal(hidden.home.restricted,'result-unavailable');
});
