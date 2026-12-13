import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture,ctx,plan,idOf } from './fixture.js';
import { partialResultText } from '../index.js';
import {createShowQueryResultTool} from '../../../routes/chat/mirai-query-result.js';

for(const n of [0,1,10,100,1000,10000,20001])test(`capture and authorized pagination ${n} records`,async()=>{
  const f=fixture(n),saved=await f.sets.create(plan,ctx),id=saved.header.resultSetId;
  assert.match(id,/^[A-Za-z0-9_-]{43}$/);assert.equal(saved.header.availableCount,Math.min(n,20000));
  assert.equal(saved.header.totalCount,n);assert.equal(saved.header.completeness,n>20000?'partial':'complete');
  const page=await f.sets.read(ctx,id,{page:1,limit:10});assert.equal(page.result.rows.length,Math.min(n,10));
  assert.equal(page.result.rows[0]?.serialNumber,n?'SN-0000-0':undefined);
  assert.ok(!JSON.stringify(saved.model).includes('SN-'));assert.ok(JSON.stringify(saved.model).length<500);
  if(n>20000)await assert.rejects(f.sets.select(ctx,id),e=>e.code==='partial_selection');
});
test('reopen service after reload: references, parent, derived source and stable selections survive',async()=>{
  const f=fixture(100),a=await f.sets.create(plan,ctx);
  const reopened=f.make();assert.equal((await reopened.read(ctx,a.header.resultSetId)).result.total,100);
  const b=await reopened.derive(ctx,a.header.resultSetId,{filters:{serialNumber:'SN-0000-1'}});
  assert.equal(b.header.parentResultSetId,a.header.resultSetId);assert.equal(b.header.availableCount,1);
  assert.equal((await reopened.read(ctx,b.header.resultSetId)).result.rows[0].serialNumber,'SN-0000-1');
  assert.equal((await reopened.describe(ctx,b.header.parentResultSetId)).availableCount,100);
});
for(const key of ['companyId','actorProfileId','conversationId'])test(`opaque identifier never authorizes a different ${key}`,async()=>{
  const f=fixture(),a=await f.sets.create(plan,ctx);
  await assert.rejects(f.sets.read({...ctx,[key]:'different'},a.header.resultSetId),e=>e.status===404);
});
for(const mode of ['revoke','restrictArea','deleteConversation'])test(`read, summary and aggregate fail closed after ${mode}`,async()=>{
  const f=fixture(),a=await f.sets.create({...plan,op:'count'},ctx);f[mode]();
  for(const action of ['read','summarize','aggregate'])await assert.rejects(f.sets[action](ctx,a.header.resultSetId),e=>e.status===404);
});
for(const change of ['modified','deleted','area'])test(`selection becomes stale after record ${change}`,async()=>{
  const f=fixture(),a=await f.sets.create(plan,ctx),s=await f.sets.select(ctx,a.header.resultSetId);
  if(change==='modified')f.rows[0].updatedAt=new Date('2026-12-14T00:00:00Z');
  if(change==='deleted')f.rows.shift();
  if(change==='area'){f.rows[0].areaId='hidden';f.restrictArea();}
  await assert.rejects(f.sets.read(ctx,s.header.resultSetId),e=>[404,409].includes(e.status));
});
test('frozen all, page selection and exclusions never incorporate new records',async()=>{
  const f=fixture(100),a=await f.sets.create(plan,ctx),page=await f.sets.read(ctx,a.header.resultSetId,{limit:10});
  const s=await f.sets.select(ctx,a.header.resultSetId,{exclude:[idOf(0)]});
  const p=await f.sets.select(ctx,a.header.resultSetId,{ids:page.result.rows.map(r=>r.id),scope:'page'});
  f.rows.push({...f.rows[0],id:idOf(500),serialNumber:'NEW'});
  assert.equal((await f.sets.read(ctx,s.header.resultSetId)).result.total,99);assert.equal((await f.sets.read(ctx,p.header.resultSetId)).result.total,10);
  assert.equal((await f.sets.describe(ctx,s.header.resultSetId)).selectionType,'stable');
  await assert.rejects(f.sets.select(ctx,a.header.resultSetId,{ids:[idOf(500)]}),e=>e.status===404);
  const fresh=await f.sets.refresh(ctx,a.header.resultSetId);assert.equal(fresh.header.totalCount,101);
});
test('expire, cleanup, invalidation, deletion and removed conversation lifecycle',async()=>{
  const f=fixture(),a=await f.sets.create(plan,ctx);await f.sets.invalidate(ctx,a.header.resultSetId);
  await assert.rejects(f.sets.read(ctx,a.header.resultSetId));await f.sets.remove(ctx,a.header.resultSetId);assert.equal(f.state.length,0);
  const b=await f.sets.create(plan,ctx);f.advance(61000);await assert.rejects(f.sets.read(ctx,b.header.resultSetId));
  await f.sets.cleanup();assert.equal(f.state.length,0);
});
test('Purchases is a second real Home source with field-limited pagination and aggregation',async()=>{
  const f=fixture(10);for(const r of f.rows)r.status='DRAFT';
  const p={...plan,module:'runly.purchases',entity:'order'},a=await f.sets.create(p,ctx);
  const out=await f.sets.read(ctx,a.header.resultSetId);assert.equal(out.source.module,'runly.purchases');assert.equal(out.result.total,10);
  assert.ok(!JSON.stringify(out).includes('serialNumber'));assert.equal((await f.sets.aggregate(ctx,a.header.resultSetId)).total,10);
  const derived=await f.sets.derive(ctx,a.header.resultSetId,{filters:{status:'DRAFT'}});
  assert.equal(derived.header.parentResultSetId,a.header.resultSetId);assert.equal(derived.header.totalCount,10);
  const fixed=await f.sets.select(ctx,derived.header.resultSetId);assert.equal((await f.sets.validateSelection(ctx,fixed.header.resultSetId)).records.length,10);
  const turn={...ctx,operation:{dataClasses:new Set()}};
  await createShowQueryResultTool({getService:async()=>f.service}).run({resultSetId:a.header.resultSetId,resultAction:'summary'},turn);
  assert.ok(turn.operation.dataClasses.has('financial'));assert.ok(turn.erpModules.has('runly.purchases'));
});
test('partial and unknown coverage never become completed investigations',async()=>{
  const f=fixture(10),a=await f.sets.create(plan,ctx,{selectionType:'partial',coverage:'unknown'});
  assert.match(partialResultText([a.header]),/parcial o desconocida/);await assert.rejects(f.sets.select(ctx,a.header.resultSetId));
  assert.match(partialResultText([{...a.header,completeness:'complete'}]),/consulta terminó correctamente/);
});
test('quota and malformed handles are bounded; no arbitrary payload is retained',async()=>{
  const f=fixture(0);for(let i=0;i<32;i++)await f.sets.create(plan,ctx);
  await assert.rejects(f.sets.create(plan,ctx),e=>e.code==='result_quota');await assert.rejects(f.sets.read(ctx,'invalid'),e=>e.status===404);
  assert.equal(f.state.length,32);
});

test('partial coverage cannot be frozen by pretending an omitted page selection; pagination is bounded',async()=>{
  const f=fixture(10),a=await f.sets.create(plan,ctx,{selectionType:'partial'});
  await assert.rejects(f.sets.select(ctx,a.header.resultSetId,{scope:'page'}),e=>e.code==='result_selection');
  await assert.rejects(f.sets.read(ctx,a.header.resultSetId,{page:Infinity}),e=>e.code==='result_page');
});

test('overlapping result cards are not added as a fabricated unique-record total; pages preserve member order',async()=>{
  assert.ok(!partialResultText([{totalCount:10,completeness:'complete'},{totalCount:10,completeness:'complete'}]).includes('20 registros'));
  const f=fixture(10),adapter=await f.service.resultSetSource(plan,ctx);
  const page=await adapter.page([idOf(3),idOf(1)]);assert.deepEqual(page.result.rows.map(r=>r.id),[idOf(3),idOf(1)]);
});
