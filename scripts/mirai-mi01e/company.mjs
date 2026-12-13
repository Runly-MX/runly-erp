import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

export async function companyChecks({request,fixture,simulator,pass}){
  const admin=fixture.users.find(u=>u.label==='admin-a');
  const view=()=>request('/ai/company/settings',admin);
  const save=async(mode,settings)=>{const current=(await view()).data.data;return request('/ai/company/settings',admin,{method:'PUT',body:{mode,settings,revision:current.diagnostics.revision}});};
  const instance=(await request('/ai/admin/settings')).data.data.settings;
  const own={...instance,profile:'advanced',groq:{...instance.groq,enabled:false},budget:{...instance.budget,monthlyUsd:'5'}};
  const missing=await save('custom',own);assert.equal(missing.status,400,JSON.stringify(missing.data));
  const key=randomBytes(24).toString('hex');
  assert.equal((await request('/ai/company/credentials/openrouter',admin,{method:'PUT',body:{key}})).status,200);
  assert.equal((await save('custom',own)).status,200);simulator.setMode('answer');simulator.expectKey(key);
  const generate=()=>request('/home/conversations/new/turns',admin,{body:{clientKey:randomBytes(12).toString('hex'),text:'Explicación sintética',user:{kind:'mirai'}}});
  assert.equal((await generate()).status,201);assert.ok(simulator.calls.length>0&&simulator.calls.every(c=>c.expectedCredential===true&&c.provider==='gateway'));
  assert.equal((await request('/ai/company/credentials/openrouter',admin,{method:'PATCH',body:{enabled:false}})).status,200);simulator.setMode('answer');await generate();assert.equal(simulator.calls.length,0);
  assert.equal((await save('disabled')).status,200);simulator.setMode('answer');await generate();assert.equal(simulator.calls.length,0);
  assert.equal((await save('inherit')).status,200);assert.equal((await request('/ai/company/credentials/openrouter',admin,{method:'DELETE'})).status,200);simulator.expectKey(null);
  pass('native company custom requires own key, routes with that key, disabling never borrows instance credentials; inherit restored');
}
