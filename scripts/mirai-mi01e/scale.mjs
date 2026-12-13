import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';

export async function scaleChecks({s,fixture,request,apiMetrics}) {
  const user=fixture.users.find(u=>u.label==='admin-a'),results=[],sets=new Map();
  const source={v:1,module:'runly.inventory',entity:'item',op:'list'};
  const storageBefore=Number((await s.pool.query("SELECT pg_total_relation_size('mcp_state') n")).rows[0].n);
  for(const n of [0,1,50,500,1000,10000,20000,20001]){
    const category=(await s.pool.query('INSERT INTO inv_category(id,company_id,name,updated_at) VALUES(uuidv7(),$1,$2,now()) RETURNING id',[user.companyId,`Cohorte MI01E ${n}`])).rows[0];
    await s.pool.query("INSERT INTO inv_item(id,company_id,name,category_id,status,updated_at) SELECT uuidv7(),$1,'Equipo sintético '||i,$2,'available',now() FROM generate_series(1,$3) i",[user.companyId,category.id,n]);
    const plan={...source,filters:{categoryId:category.id}},started=performance.now();
    const response=await request('/home/conversations/new/turns',user,{body:{clientKey:randomBytes(12).toString('hex'),text:`Cohorte sintética ${n}`,user:{kind:'query',plan}}});
    assert.equal(response.status,201,JSON.stringify(response.data));
    const data=response.data.data;assert.equal(data.reply.home.kind,'result',JSON.stringify(response.data));assert.equal(data.reply.home.receipt.total,n);
    const id=data.reply.home.resultSetId,conversationId=data.conversation.id;
    const page=await request(`/home/result-sets/${id}?conversationId=${conversationId}&limit=50`,user);
    assert.equal(page.status,200,JSON.stringify(page.data));assert.equal(page.data.result.rows.length,Math.min(n,50));assert.equal(page.data.resultSet.availableCount,Math.min(n,20000));
    assert.equal(page.data.resultSet.completeness,n>20000?'partial':'complete');
    results.push({members:n,available:page.data.resultSet.availableCount,completeness:page.data.resultSet.completeness,createAndFirstPageMs:performance.now()-started,clientPageBytes:Buffer.byteLength(JSON.stringify(page.data))});
    sets.set(n,{id,conversationId,plan,category:category.id});
  }
  const ten=sets.get(10000),timings=[],sql=[];
  for(let i=0;i<20;i++){
    await apiMetrics('begin');const started=performance.now();
    const response=await request(`/home/result-sets/${ten.id}?conversationId=${ten.conversationId}&page=2&limit=50`,user);
    timings.push(performance.now()-started);sql.push(await apiMetrics('end'));
    assert.equal(response.status,200);assert.equal(response.data.result.rows.length,50);assert.equal(response.data.result.total,10000);
  }
  timings.sort((a,b)=>a-b);
  const partial=sets.get(20001);
  const selection=await request(`/home/result-sets/${partial.id}/select`,user,{body:{conversationId:partial.conversationId}});assert.equal(selection.status,409);
  const original=(await s.pool.query('SELECT id FROM inv_item WHERE category_id=$1 ORDER BY id LIMIT 1',[ten.category])).rows[0];
  await s.pool.query('UPDATE inv_item SET updated_at=now()+interval \'1 second\' WHERE id=$1',[original.id]);
  assert.equal((await request(`/home/result-sets/${ten.id}?conversationId=${ten.conversationId}`,user)).status,409);
  const five=sets.get(500);await s.pool.query('DELETE FROM inv_item WHERE id=(SELECT id FROM inv_item WHERE category_id=$1 LIMIT 1)',[five.category]);
  assert.equal((await request(`/home/result-sets/${five.id}?conversationId=${five.conversationId}`,user)).status,409);
  const result={kind:'native authenticated ERP HTTP + complete PostgreSQL schema, synthetic fixtures; API-process SQL instrumentation window includes authorization and any overlapping background work',boundaries:results,revalidation10000:{pageSize:50,samples:20,p50Ms:timings[9],p95Ms:timings[18],queries:sql.map(x=>x.queries),rowsReturnedBySql:sql.map(x=>x.rows),decodedSqlBytes:sql.map(x=>x.bytes),maxRowsPerStatement:Math.max(...sql.map(x=>x.maxRows)),apiRssBytes:sql.map(x=>x.rss),limitation:'rows returned to client are measured; physical heap/index rows scanned require EXPLAIN and are not inferred from rowCount'},stateRelationBytesBefore:storageBefore,stateRelationBytesAfter:Number((await s.pool.query("SELECT pg_total_relation_size('mcp_state') n")).rows[0].n),mutationChecks:['partial20001 cannot freeze all as complete','one changed revision invalidates10000-member view','one deleted member invalidates500-member view'],limitsUnchanged:true};
  await writeFile('docs/mirai-3/evidence/mi01e-performance.json',JSON.stringify(result,null,2)+'\n');
  return {result,partialPlan:partial.plan};
}
