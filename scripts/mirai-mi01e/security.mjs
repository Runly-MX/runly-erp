import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

export async function securityChecks({s,fixture,request,turn,plan,pass,simulator}) {
  const user=fixture.users.find(u=>u.label==='operator-a');
  const created=await turn(plan,user);assert.equal(created.status,201);const data=created.data.data,id=data.reply.home.resultSetId,cid=data.conversation.id;
  const url=`/home/result-sets/${id}?conversationId=${cid}`;
  assert.equal((await request(url,user)).status,200);
  const derived=await request(`/home/result-sets/${id}/derive`,user,{body:{conversationId:cid,terms:['Switch']}});
  assert.equal(derived.status,200,JSON.stringify(derived.data));
  const old=(await s.pool.query('SELECT role_id FROM membership WHERE user_id=$1 AND company_id=$2',[user.id,user.companyId])).rows[0].role_id;
  const empty=(await s.pool.query("INSERT INTO role(id,key,name,updated_at) VALUES(uuidv7(),'mi01e.revoked','Revocado',now()) RETURNING id")).rows[0].id;
  await s.pool.query('UPDATE membership SET role_id=$3 WHERE user_id=$1 AND company_id=$2',[user.id,user.companyId,empty]);
  const revoked=await request(url,user);assert.ok([403,404,409].includes(revoked.status),JSON.stringify(revoked));
  const history=await request(`/home/conversations/${cid}/messages`,user);assert.equal(history.status,200);
  assert.ok(!JSON.stringify(history.data).includes('Switch sintético'), 'revoked history must not leak row values');
  await s.pool.query('UPDATE membership SET role_id=$3 WHERE user_id=$1 AND company_id=$2',[user.id,user.companyId,old]);
  pass('native derive and immediate role revocation reauthorize retained rows and history');
  const removed=await request(`/home/conversations/${cid}`,user,{method:'DELETE'});assert.equal(removed.status,200);
  assert.ok([404,409].includes((await request(url,user)).status));pass('deleted conversation cannot reopen its retained ResultSet');
  const membership=(await s.pool.query('SELECT * FROM membership WHERE user_id=$1 AND company_id=$2',[user.id,user.companyId])).rows[0];
  await s.pool.query('DELETE FROM membership WHERE id=$1',[membership.id]);
  assert.equal((await request('/home/query',user,{body:{plan}})).status,403);
  await s.pool.query('INSERT INTO membership(id,company_id,user_id,role_id,updated_at) VALUES($1,$2,$3,$4,now())',[membership.id,user.companyId,user.id,membership.role_id]);
  pass('native membership removal blocks a still-valid GoTrue JWT');
  simulator.setMode('answer');
  const thread=await request('/chat/mirai/threads',fixture.users[0],{body:{}});assert.equal(thread.status,201,JSON.stringify(thread.data));
  const host=thread.data.data.id??thread.data.data.conversationId;assert.ok(host,JSON.stringify(thread.data));
  const answer=await request(`/chat/mirai/panel/${host}/messages`,fixture.users[0],{body:{content:'Explicación sintética de laboratorio'}});assert.equal(answer.status,200,JSON.stringify(answer.data));
  const reopened=await request(`/chat/mirai/panel/${host}`);assert.equal(reopened.status,200);assert.ok(reopened.data.data.messages.length>=2);
  assert.equal((await request(`/chat/mirai/panel/${host}`,fixture.users.find(u=>u.label==='operator-b'))).status,404);
  pass('native Chat private panel persists and reloads a simulated answer; foreign user denied');
}
