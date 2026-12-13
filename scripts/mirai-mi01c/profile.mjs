import {writeFile} from 'node:fs/promises';
import {fixture,ctx,plan} from '../../apps/api/src/services/result-sets/__tests__/fixture.js';
import {estimateRequest} from '../../apps/api/src/services/ai/ai-usage.js';
import {clampToolResultFor} from '../../apps/api/src/services/ai/context-builder.js';
import {toListRow} from '../../apps/api/src/services/capabilities/inventory-analytics.js';
const rows=[];const repeats=10;
const p=(values,q)=>[...values].sort((a,b)=>a-b)[Math.ceil(values.length*q)-1];
const bytes=v=>Buffer.byteLength(typeof v==='string'?v:JSON.stringify(v));
const tokens=v=>estimateRequest({messages:[{role:'tool',tool_call_id:'synthetic',content:typeof v==='string'?v:JSON.stringify(v)}]}).estimatedInputTokens;
for(const n of [10,100,1000,10000]){
  const builds=[],reads=[];let evidence;
  for(let r=0;r<repeats;r++){
    const f=fixture(n),before=process.memoryUsage().rss;let started=performance.now();
    const saved=await f.sets.create(plan,ctx);builds.push(performance.now()-started);
    const buildQueries=f.queries.length;f.queries.length=0;started=performance.now();const page=await f.sets.read(ctx,saved.header.resultSetId,{limit:20});reads.push(performance.now()-started);
    const sample={...saved.model,sample:page.result.rows.slice(0,3)};
    const aggregate={resultSetId:saved.model.resultSetId,count:n,coverage:saved.model.coverage};
    const fullRows=f.rows.map(toListRow),clipped=clampToolResultFor()(fullRows);
    evidence={n,completeRows:{bytes:bytes(fullRows),estimatedTokens:tokens(fullRows),providerBytes:bytes(fullRows),browserBytes:bytes(fullRows)},
      legacyClip:{bytes:bytes(clipped),estimatedTokens:tokens(clipped),retainsRows:!JSON.parse(clipped).truncated},
      compact:{bytes:bytes(saved.model),estimatedTokens:tokens(saved.model),providerBytes:bytes(saved.model),browserPageBytes:bytes(page)},
      aggregate:{bytes:bytes(aggregate),estimatedTokens:tokens(aggregate)},sample:{bytes:bytes(sample),estimatedTokens:tokens(sample)},
      storagePayloadBytes:f.state.reduce((sum,row)=>sum+bytes(row.payload),0),storageRows:f.state.length,
      backendCalls:{build:buildQueries,retrieve:f.queries.length},rssDeltaBytes:process.memoryUsage().rss-before,
      exactCount:page.result.total===n,identifierIntact:page.result.rows[0].serialNumber==='SN-0000-0',coverage:saved.header.coverage};
  }
  rows.push({...evidence,buildMsP50:p(builds,.5),buildMsP95:p(builds,.95),retrieveMsP50:p(reads,.5),retrieveMsP95:p(reads,.95)});
}
const result={kind:'actual ResultSet/HomeQuery code with synthetic in-memory Prisma fixture; not production/SQL latency',repeats,
  timingScope:'construction, identity capture and persistence/recovery against memory fixture; actual PostgreSQL checked independently',
  memoryScope:'process RSS delta of last repetition, GC/JIT and shared heap included; not isolated per set',
  queryCountScope:'observed findMany/count delegate calls in synthetic fixture; excludes auth SQL, transaction statements, locks and state writes; not total production SQL',
  storageScope:'serialized header/chunk JSON payload bytes, excludes PostgreSQL tuple/index/TOAST overhead',
  representationScope:'logical result/tool-message fragment, not the full prompt/tools/history HTTP request',
  tokenScope:'shared character estimator; provider bytes are measured serialized representations, no real provider called',rows};
if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01c-profile.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
