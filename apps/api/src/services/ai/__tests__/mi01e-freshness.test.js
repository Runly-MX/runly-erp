import test from 'node:test';
import assert from 'node:assert/strict';
import {createAiRuntime} from '../ai-runtime.js';

test('independent runtime refreshes credential cache on rotation, disabling and removal without policy changes',async()=>{
  let credentialStamp=':0',warmReads=0;
  const prisma={$queryRawUnsafe:async sql=>{
    if(sql.includes('AS s')){assert.match(sql,/FROM ai_credential/);return [{s:'unchanged',c:'unchanged',k:credentialStamp}];}
    if(sql.includes('FROM ai_credential')){warmReads++;return [];}
    return [];
  }};
  const runtime=createAiRuntime({prisma,env:{AI_CREDENTIAL_KEYS:`fixture:${Buffer.alloc(32,7).toString('base64')}`}});
  await runtime.reload();assert.equal(warmReads,1);
  assert.equal(await runtime.ensureFresh(),true);assert.equal(warmReads,1);
  for(const change of ['first:1','rotated:1','disabled:1',':0']){
    const before=warmReads;credentialStamp=change;
    assert.equal(await runtime.ensureFresh(),true);assert.equal(warmReads,before+1);
  }
});
