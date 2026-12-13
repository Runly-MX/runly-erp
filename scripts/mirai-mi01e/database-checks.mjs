import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {PrismaPg} from '@prisma/adapter-pg';
import {createAiBudget,periodOf} from '../../apps/api/src/services/ai/budget.js';
import {createResultSetStore,digest} from '../../apps/api/src/services/result-sets/store.js';

// Real core SQL services, independent Prisma clients. These lower-level checks
// complement (and do not stand in for) frontend/authenticated product journeys.
export async function databaseChecks(s,fixture) {
  const clients=[0,1].map(()=>new PrismaClient({adapter:new PrismaPg({connectionString:s.databaseUrl,max:4})}));
  const passed=[];
  const check=async(name,run)=>{await run();passed.push(name);};
  let clock=new Date('2040-01-15T12:00:00Z'),limit=5000000n;
  const budgets=clients.map(prisma=>createAiBudget({prisma,getBudget:()=>({limitMicro:limit,timeZone:'America/Mexico_City'}),now:()=>clock}));
  const base={companyId:fixture.companies[0].id,feature:'mi01e-certification',task:'mirai_chat',provider:'gateway',gateway:'openrouter',model:'synthetic-model',amountMicro:250000n};
  const reset=()=>s.pool.query("DELETE FROM ai_spend WHERE feature='mi01e-certification'");
  try{
    await check('5 USD:30 simultaneous reserves across two Prisma clients admit exactly20 x0.25',async()=>{
      const results=await Promise.allSettled(Array.from({length:30},(_,i)=>budgets[i%2].reserve(base)));
      assert.equal(results.filter(r=>r.status==='fulfilled').length,20);
      const state=await budgets[0].state();assert.equal(state.committed,5000000n);assert.equal(state.availableMicro,0n);
      assert.equal(new Set(results.filter(r=>r.status==='fulfilled').map(r=>r.value)).size,20);
    });
    await reset();limit=10000000n;
    await check('10 USD:25 concurrent0.5 USD reserves never exceed budget',async()=>{
      const out=await Promise.allSettled(Array.from({length:25},(_,i)=>budgets[i%2].reserve({...base,amountMicro:500000n})));
      assert.equal(out.filter(r=>r.status==='fulfilled').length,20);assert.equal((await budgets[1].state()).committed,10000000n);
    });
    await reset();limit=5000000n;
    await check('company quota is counted once inside shared budget; own credentials use separate scope',async()=>{
      const out=await Promise.allSettled(budgets.map(b=>b.reserve({...base,amountMicro:600000n,quotaMicro:1000000n})));
      assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
      await budgets[0].reserve({...base,companyId:fixture.companies[1].id,amountMicro:600000n,quotaMicro:1000000n});
      await budgets[1].reserve({...base,scope:'company',limit:{limitMicro:5000000n,timeZone:'America/Mexico_City'},amountMicro:1000000n});
      assert.equal((await budgets[0].state()).committed,1200000n);
      assert.equal((await budgets[0].state({kind:'company',companyId:base.companyId,limit:{limitMicro:5000000n}})).committed,1000000n);
    });
    await reset();
    await check('multi-call settlement preserves micro amounts and uncertainty; settle is idempotent',async()=>{
      const id=await budgets[0].reserve({...base,amountMicro:2000000n});
      await budgets[0].charge(id,{reportedMicro:1n,estimatedMicro:2n});
      await budgets[1].charge(id,{estimatedMicro:2n,uncertainMicro:1000000n,failure:'timeout'});
      await budgets[0].settle(id);await budgets[1].settle(id);
      const row=(await s.pool.query('SELECT calls,status,estimated_micro,uncertain_micro FROM ai_spend WHERE id=$1',[id])).rows[0];
      assert.equal(row.calls,2);assert.equal(row.status,'settled');assert.equal(row.uncertain_micro,'1000000');
      assert.equal((await budgets[0].state()).committed,1000004n);
      const released=await budgets[0].reserve(base);await budgets[0].settle(released);assert.equal((await budgets[0].state()).committed,1000004n);
    });
    await reset();
    await check('abandoned reserve remains uncertain after sweep; period changes follow configured time zone',async()=>{
      const id=await budgets[0].reserve(base);await s.pool.query("UPDATE ai_spend SET updated_at=now()-interval '30 minutes' WHERE id=$1",[id]);
      await budgets[0].sweep();assert.equal((await budgets[0].state()).committed,250000n);
      clock=new Date('2040-02-15T12:00:00Z');assert.equal((await budgets[1].state()).committed,0n);
      assert.equal(periodOf(new Date('2040-01-01T01:00:00Z'),'America/Mexico_City'),'2039-12');
      assert.equal(periodOf(new Date('2040-01-01T01:00:00Z'),'UTC'),'2040-01');
    });
    const stores=clients.map(p=>createResultSetStore(p,{ttlSeconds:60,now:()=>clock}));
    const ctx={companyId:fixture.companies[0].id,actorProfileId:fixture.users[0].id};
    const header={sourceModule:'runly.inventory',entityType:'item',totalCount:0,completeness:'complete',coverage:{complete:true}};
    await check('owner quota31/32/33 serializes concurrent creation across independent clients',async()=>{
      for(let i=0;i<31;i++)await stores[0].put(ctx,header,[]);
      const out=await Promise.allSettled(Array.from({length:10},(_,i)=>stores[i%2].put(ctx,header,[])));
      assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
      assert.ok(out.filter(r=>r.status==='rejected').every(r=>r.reason.code==='result_quota'));
    });
    await check('company quota127/128/129 is enforced across multiple owners and two clients',async()=>{
      for(const user of fixture.users.slice(1,4))for(let i=0;i<31;i++)await stores[0].put({...ctx,actorProfileId:user.id},header,[]);
      for(let i=0;i<2;i++)await stores[0].put({...ctx,actorProfileId:fixture.users[4].id},header,[]);
      const c={...ctx,actorProfileId:fixture.users[4].id};
      const out=await Promise.allSettled(Array.from({length:10},(_,i)=>stores[i%2].put(c,header,[])));
      assert.equal(out.filter(r=>r.status==='fulfilled').length,1);
      const [{n}]=(await s.pool.query("SELECT count(*)::int n FROM mcp_state WHERE kind='mirai-result-set' AND payload->>'companyId'=$1",[ctx.companyId])).rows;assert.equal(n,128);
      await stores[1].put({...ctx,companyId:fixture.companies[1].id,actorProfileId:fixture.users[5].id},header,[]);
    });
    await check('controlled expiry and concurrent cleanup leave foreign kinds intact and free quota',async()=>{
      await clients[0].mcpState.create({data:{key:'mi01e-unrelated-state',kind:'mi01e-unrelated',payload:{synthetic:true},expiresAt:new Date(clock.getTime()+3600000)}});
      clock=new Date(clock.getTime()+61000);await Promise.all(stores.map(store=>store.cleanup()));
      assert.equal(await clients[0].mcpState.count({where:{kind:'mirai-result-set'}}),0);
      assert.equal(await clients[0].mcpState.count({where:{kind:'mi01e-unrelated'}}),1);
      await stores[0].put(ctx,header,[]);
    });
    await check('store accepts20k references in40 chunks and rejects20001 without partial write',async()=>{
      const items=Array.from({length:20000},(_,i)=>({id:`synthetic-${i}`,revision:digest(i)}));
      const h=await stores[0].put(ctx,{...header,totalCount:20000},items);
      assert.equal(h.availableCount,20000);
      const n=await clients[0].mcpState.count({where:{kind:'mirai-result-items'}});assert.equal(n,40);
      await assert.rejects(stores[1].put(ctx,header,[...items,{id:'extra',revision:digest('extra')}]),e=>e.code==='result_limit');
      assert.equal(await clients[0].mcpState.count({where:{kind:'mirai-result-items'}}),40);
    });
    return {kind:'real PostgreSQL core services; independent Prisma clients, synthetic fixtures; not browser authorization',passed};
  }finally{
    await reset();await s.pool.query("DELETE FROM mcp_state WHERE kind IN ('mirai-result-set','mirai-result-items','mi01e-unrelated')");
    for(const p of clients)await p.$disconnect();
  }
}
