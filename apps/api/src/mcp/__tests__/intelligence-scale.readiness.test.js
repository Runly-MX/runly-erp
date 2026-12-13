import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { realFixture } from './readiness-fixture.js';

test('real MCP HTTP 1000/10000 identifier sources and compact concurrent report reads',{skip:!process.env.RUNLY_M05C_LAB_STATE,timeout:90000},async t=>{
  const f=await realFixture(t,'scale'),{db,args,files,company}=f,measurements=[];
  let sql=0,sqlMs=0,calls=0,bytes=0;db.$on('query',q=>{sql++;sqlMs+=q.duration;});
  const call=async(mode,operation,input)=>{calls++;const r=await f.client.callTool({name:`runly_intelligence_${mode}`,arguments:{companyId:company.id,request:{operation,input}}});bytes+=Buffer.byteLength(JSON.stringify(r));assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent.data.result;};
  for(const count of [1000,10000]){
    const csv=Buffer.from('serial\n'+Array.from({length:count},(_,i)=>'SERIAL'+String(i).padStart(6,'0')).join('\n'));
    const originals=[];
    for(const prefix of ['expected','observed'])originals.push(await files.upload({...args,file:new File([csv],`${prefix}-${count}.csv`,{type:'text/csv'}),fields:{}}));
    const base={sql,sqlMs,calls,bytes,time:performance.now()};
    const analyzed=await call('run','sources_analyze',{fileIds:originals.map(f=>f.id)});
    const sources=[];
    for(const source of analyzed.sources){assert.equal(source.state,'done');sources.push(await call('run','source_extract',{sourceId:source.sourceId,fields:[{field:'serial',column:'serial'}]}));}
    assert.ok(sources.every(s=>s.totalRows===count));
    let exact=0,maxSummaryBytes=0,concurrentReadMs=0,batches=0;
    const common={expectedSourceId:sources[0].sourceId,observedSourceId:sources[1].sourceId,keys:[{expected:'serial',observed:'serial'}]};
    if(count===10000){calls++;const bounded=await f.client.callTool({name:'runly_intelligence_run',arguments:{companyId:company.id,request:{operation:'reconcile_start',input:common}}});bytes+=Buffer.byteLength(JSON.stringify(bounded));assert.equal(JSON.parse(bounded.content[0].text).code,'result_limit');}
    for(let offset=0;offset<count;offset+=1000){
      const report=await call('run','reconcile_start',{...common,expectedOffset:offset,expectedLimit:1000});
      assert.equal(report.summary.exact,1000);exact+=report.summary.exact;batches++;
      assert.equal(report.batch.nextExpectedOffset,offset+1000<count?offset+1000:null);
      assert.equal(report.coverage.exhaustive,count===1000);
      const summary=await call('query','result_read',{resultId:report.resultId,view:'summary'});assert.equal(summary.items,undefined);
      const summaryBytes=Buffer.byteLength(JSON.stringify(summary));assert.ok(summaryBytes<4096);maxSummaryBytes=Math.max(maxSummaryBytes,summaryBytes);
      const concurrent=performance.now();const replies=await Promise.all([call('query','result_read',{resultId:report.resultId,view:'summary'}),call('query','result_read',{resultId:report.resultId,view:'differences'})]);
      concurrentReadMs+=Math.round(performance.now()-concurrent);assert.equal(replies[0].summary.exact,1000);assert.equal(replies[1].items.length,0);
      await call('run','result_release',{resultId:report.resultId});
    }
    assert.equal(exact,count);
    measurements.push({identifiers:count,expectedBatches:batches,batchSize:1000,exactExpectedRows:exact,elapsedMs:Math.round(performance.now()-base.time),mcpCalls:calls-base.calls,sqlQueries:sql-base.sql,sqlDurationMs:sqlMs-base.sqlMs,parsedResponseBytes:bytes-base.bytes,maxSummaryBytes,concurrentReaders:2,concurrentReadMs,uploadedOriginalBytes:csv.length*2,workerJobs:0,coverage:count===1000?'single complete report':'bounded expected traversal; each report declares EXPECTED_BATCH; global unexpected rows not asserted'});
    for(const sourceId of [...sources.map(s=>s.sourceId),...analyzed.sources.map(s=>s.sourceId)])await call('run','source_release',{sourceId});for(const original of originals)await files.delete({...args,id:original.id});
  }
  await writeFile('docs/integrations/RUNLY_MCP_M05C_SCALE.json',JSON.stringify({date:'2026-12-12',scope:'real PostgreSQL, real Storage originals, isolated CSV parsers, MCP HTTP SDK; no image OCR throughput claim',measurements},null,2)+'\n');
});
