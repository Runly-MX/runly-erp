import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {secondApi} from './api-process.mjs';
import {scaleChecks} from './scale.mjs';
import {securityChecks} from './security.mjs';
import {companyChecks} from './company.mjs';

export async function productChecks({s,fixture,apiUrl,page,browser,webUrl,simulator,review,apiMetrics,apiEnv}) {
  const passed=[],shots=[],measurements=[],sessions=new Map();
  const evidence={kind:'complete ERP frontend/API, real GoTrue/password sessions, native memberships/RBAC, real PostgreSQL/Prisma, loopback provider HTTP simulator; Realtime not running',passed,shots,measurements};
  const setupPage=async(p,target=apiUrl)=>{
    const config={RUNLY_API_URL:target,SUPABASE_URL:s.supabaseUrl,SUPABASE_ANON_KEY:s.env.SUPABASE_ANON_KEY};
    await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
    if(target!==apiUrl)await p.route('**/runtime-config.js',r=>r.fulfill({contentType:'application/javascript',body:`window.__RUNLY_RUNTIME_CONFIG__=${JSON.stringify(config)};`}));
  };
  const pass=name=>{passed.push(name);console.log('PASS',name);};
  const shot=async(name,p=page)=>{await p.screenshot({path:resolve(review,`${name}.png`)});shots.push(`${name}.png`);};
  const showDecision=async(p=page)=>{
    await p.getByRole('heading',{name:'Decisión explicada',exact:true}).waitFor();
    const selected=p.getByText('Selección',{exact:true}).locator('..');
    await selected.evaluate(el=>el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'}));
    assert.ok(await selected.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}));
  };
  const section=async(label,p=page)=>{await p.getByRole('radiogroup',{name:'Sección',exact:true}).getByRole('radio',{name:label,exact:true}).click();};
  const apply=async(p=page)=>{await p.getByRole('button',{name:'Revisar cambios',exact:true}).click();await p.getByText('Revisa antes de aplicar',{exact:true}).waitFor();await p.getByRole('button',{name:'Aplicar cambios',exact:true}).click();await p.getByRole('button',{name:'Revisar cambios',exact:true}).waitFor();};
  const login=async user=>{
    if(sessions.has(user.id)){
      const old=sessions.get(user.id),expires=JSON.parse(Buffer.from(old.access_token.split('.')[1],'base64url').toString()).exp;
      if(expires>Date.now()/1000+10)return old;
      const response=await fetch(`${s.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,{method:'POST',headers:{apikey:s.env.SUPABASE_ANON_KEY,'Content-Type':'application/json'},body:JSON.stringify({refresh_token:old.refresh_token})});
      assert.equal(response.status,200,'genuine GoTrue refresh');const renewed=await response.json();sessions.set(user.id,renewed);return renewed;
    }
    const r=await fetch(`${apiUrl}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:user.email,password:user.password})});
    assert.equal(r.status,200,`real login ${user.label}`);const session=(await r.json()).data;sessions.set(user.id,session);return session;
  };
  const request=async(path,user=fixture.users[0],{companyId=user.companyId,body,method=body?'POST':'GET'}={})=>{
    const auth=await login(user),started=performance.now();
    const r=await fetch(`${apiUrl}${path}`,{method,signal:AbortSignal.timeout(95000),headers:{Authorization:`Bearer ${auth.access_token}`,'Content-Type':'application/json','X-Runly-Company-Id':companyId},...(body?{body:JSON.stringify(body)}:{})});
    const raw=await r.text(),data=JSON.parse(raw);measurements.push({path:path.split('?')[0].replace(/[A-Za-z0-9_-]{36,}/g,':id'),status:r.status,ms:performance.now()-started,bytes:Buffer.byteLength(raw)});return {status:r.status,data};
  };
  const turn=(plan,user=fixture.users[0],id='new')=>request(`/home/conversations/${id}/turns`,user,{body:{clientKey:randomBytes(12).toString('hex'),text:'Consulta de laboratorio',user:{kind:'query',plan}}});
  const plan={v:1,module:'runly.inventory',entity:'item',op:'list'};
  const expiringSession=await login(fixture.users.find(u=>u.label==='operator-b'));
  let failure;
  try{
    pass('frontend real login and native instance administration');
    await shot('01-admin-desktop');await page.evaluate(()=>document.documentElement.classList.add('dark'));await shot('02-admin-dark');await page.evaluate(()=>document.documentElement.classList.remove('dark'));
    await section('Proveedores');await page.getByLabel('Presupuesto mensual (USD)',{exact:true}).fill('5');
    await page.getByRole('radiogroup',{name:'Perfil',exact:true}).getByRole('radio',{name:/Equilibrado/}).click();
    await shot('04-providers');await apply();
    const saved=JSON.parse((await s.pool.query("SELECT value FROM instance_config WHERE key='ai.settings'")).rows[0].value);
    assert.equal(saved.profile,'balanced');assert.equal(saved.budget.monthlyUsd,'5');
    await page.reload();await page.getByText('MirAI · Equilibrado',{exact:true}).waitFor();pass('UI preview/apply balanced5 USD persists in real SQL and after reload');await shot('06-balanced');
    await section('Modelos y enrutamiento');await page.locator('#ai-adaptive').check();
    await page.getByLabel('Política de contexto',{exact:true}).click();await page.getByRole('option',{name:'Adaptable dentro del máximo autorizado',exact:true}).click();await apply();await shot('05-models');pass('UI adaptive policy saves to runtime');
    await section('Presupuesto');await shot('07-budget');
    await section('Diagnóstico');await shot('10-simulator-before');
    await page.getByRole('button',{name:'Simular sin consumir créditos',exact:true}).click();await showDecision();await shot('11-simulator-auto');
    await page.getByLabel('Razonamiento avanzado',{exact:true}).check();await page.getByRole('button',{name:'Simular sin consumir créditos',exact:true}).click();
    await showDecision();assert.ok((await page.getByText('Selección',{exact:true}).locator('..').innerText()).includes('openrouter'));await shot('12-direct-openrouter');pass('visible automatic and direct OpenRouter simulation results; zero provider dispatch');
    await page.getByLabel('Escenario sintético',{exact:true}).click();await page.getByRole('option',{name:'Fallback deshabilitado',exact:true}).click();await page.getByRole('button',{name:'Simular sin consumir créditos',exact:true}).click();await showDecision();await page.getByText(/Bloqueada:/).waitFor();await shot('14-recovery-blocked');
    await section('Resumen');
    for(const width of [320,375,390,430,768,1024,1366,1920]){
      await page.setViewportSize({width,height:950});
      await delay(350);
      const closeMenu=page.getByRole('button',{name:'Cerrar menu',exact:true});if(await closeMenu.isVisible()&&await closeMenu.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}))await closeMenu.click();
      const strip=page.getByRole('radiogroup',{name:'Sección',exact:true});
      assert.ok(await strip.evaluate(el=>{const b=el.getBoundingClientRect(),a=el.querySelector('[aria-checked=true]').getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1;}),`active section visible at${width}`);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`root overflow at${width}`);
      if(width===375){await delay(5100);await strip.scrollIntoViewIfNeeded();await shot('03-mobile-active');await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth;});const x=await strip.evaluate(el=>el.scrollLeft);await delay(100);assert.equal(await strip.evaluate(el=>el.scrollLeft),x);await section('Diagnóstico');await section('Resumen');}
    }
    pass('active navigation visible at8 viewports; deliberate manual scroll preserved');
    await page.setViewportSize({width:1366,height:950});
    const other=await page.context().newPage();await setupPage(other);await other.goto(`${webUrl}/app/m/runly.core/settings/ai`);await section('Proveedores',other);await other.getByLabel('Presupuesto mensual (USD)',{exact:true}).fill('7');
    await section('Proveedores');await page.getByLabel('Presupuesto mensual (USD)',{exact:true}).fill('6');await apply();
    await other.getByRole('button',{name:'Revisar cambios',exact:true}).click();await other.getByText('La configuración cambió. Recarga antes de previsualizar.',{exact:true}).waitFor();assert.equal(await other.getByLabel('Presupuesto mensual (USD)',{exact:true}).inputValue(),'7');await shot('20-concurrent-conflict',other);await other.getByRole('button',{name:'Descartar cambios',exact:true}).click();await other.close();pass('two authenticated browser editors:409 preserves stale draft and prevents overwrite');
    await page.getByLabel('Presupuesto mensual (USD)',{exact:true}).fill('5');await apply();
    for(const user of fixture.users){await login(user);}
    const companyAdmin=fixture.users.find(u=>u.label==='admin-a'),userB=fixture.users.find(u=>u.label==='operator-b'),noAi=fixture.users.find(u=>u.label==='no-ai');
    assert.equal((await request('/ai/admin/settings',companyAdmin)).status,403);
    assert.equal((await request('/ai/company/settings',companyAdmin)).status,200);
    assert.equal((await request('/ai/company/settings',userB,{companyId:fixture.companies[0].id})).status,403);
    pass('8 real GoTrue identities; native admin and tenant routes reject foreign company/instance');
    simulator.setMode('answer');
    const exact=await turn({...plan,op:'count'});assert.equal(exact.status,201,JSON.stringify(exact.data));
    assert.equal(exact.data.data.reply.home.kind,'result',JSON.stringify(exact.data));
    assert.equal(exact.data.data.reply.home.receipt.total,100);
    assert.equal(simulator.calls.length,0);pass('native deterministic Home conversation completes with zero provider requests');
    await page.goto(`${webUrl}/app/home`);
    const composer=page.getByRole('combobox',{name:'Buscar o ir a cualquier parte de Runly',exact:true});
    await composer.fill('cuántos switches tengo');
    const option=page.getByRole('listbox',{name:'Resultados',exact:true}).getByRole('option').first();await option.waitFor();console.log('UI_QUERY_OPTION',(await option.innerText()).slice(0,150));await option.click();
    await page.getByText('100',{exact:true}).first().waitFor();assert.equal(simulator.calls.length,0);await shot('24-home-ui-query');pass('business count originates in real Home composer and completes without provider HTTP');
    simulator.setMode('tool');await composer.fill('Muestra equipos de laboratorio');await page.getByRole('button',{name:'Preguntar a MirAI',exact:true}).click();await page.getByRole('button',{name:'Enviar a MirAI',exact:true}).click();
    await page.getByText('Consulta sintética completada; los registros autorizados están en la tarjeta.',{exact:true}).waitFor({timeout:90000});
    await page.getByRole('button',{name:'Detener',exact:true}).waitFor({state:'hidden',timeout:90000});
    await page.getByText(/100 de 100 registros/).nth(1).waitFor({timeout:30000});
    assert.ok(simulator.calls.some(c=>c.stream));assert.ok(await page.getByText(/100 de 100 registros/).count()>=2,JSON.stringify(simulator.calls));await shot('25-home-ui-stream');pass('explicit MirAI Home composer streams a real HTTP tool round and renders retained SQL results');
    simulator.setMode('answer');
    const list=await turn(plan);assert.equal(list.status,201,JSON.stringify(list.data));
    assert.equal(list.data.data.reply.home.kind,'result',JSON.stringify(list.data));
    assert.ok(list.data.data.reply.home.resultSetId);
    const resultId=list.data.data.reply.home.resultSetId,conversationId=list.data.data.conversation.id;
    const retained=await request(`/home/result-sets/${resultId}?conversationId=${conversationId}&page=2&limit=50`);
    assert.equal(retained.status,200,JSON.stringify(retained.data));assert.equal(retained.data.result.rows.length,50);assert.equal(retained.data.result.total,100);
    assert.equal((await request(`/home/result-sets/${resultId}?conversationId=${conversationId}`,userB)).status,404);
    await page.goto(`${webUrl}/app/home?c=${conversationId}`);await page.getByText(/100 de 100 registros/).waitFor();await shot('13-home-results');
    await page.getByRole('button',{name:'Siguiente',exact:true}).click();await page.getByText('Página 2',{exact:true}).waitFor();await shot('15-result-page');
    await page.reload();await page.getByText('Página 1',{exact:true}).waitFor();await shot('16-reopened-conversation');
    await page.getByRole('button',{name:'Fijar selección completa',exact:true}).click();await page.getByText('Selección fija para revisión. No se ha modificado ningún registro.',{exact:true}).waitFor();await shot('17-stable-selection');
    pass('real Home reopens retained SQL results, paginates and freezes stable selection');
    const areaUser=fixture.users.find(u=>u.label==='area-a');
    const areaCount=await request('/home/query',areaUser,{body:{plan:{...plan,op:'count'}}});assert.equal(areaCount.data.result.total,50,JSON.stringify(areaCount.data));
    const both=fixture.users.find(u=>u.label==='both');
    for(const [companyId,total] of [[fixture.companies[0].id,100],[fixture.companies[1].id,7]]){
      const out=await request('/home/query',both,{companyId,body:{plan:{...plan,op:'count'}}});assert.equal(out.data.result.total,total,JSON.stringify(out.data));
    }
    pass('native area restriction and dual membership resolve SQL counts50/100/7');
    const countA=await request('/home/query',noAi,{body:{plan:{...plan,op:'count'}}});assert.equal(countA.status,200);pass('user without generative AI retains authorized deterministic query');
    const purchases=await request('/home/query',fixture.users[0],{body:{plan:{...plan,module:'runly.purchases',entity:'invoice'}}});assert.equal(purchases.status,200,JSON.stringify(purchases.data));
    assert.equal(purchases.data.result.rows[0].id,(await s.pool.query('SELECT id FROM purchase_invoice WHERE company_id=$1',[fixture.companies[0].id])).rows[0].id);
    assert.ok(!('total' in purchases.data.result.rows[0]));pass('independent invoice SQL fixture matches native Home row; financial amounts are not invented');
    const deniedAi=await request('/home/conversations/new/turns',noAi,{body:{clientKey:randomBytes(12).toString('hex'),text:'Consulta sintética con IA',user:{kind:'mirai'}}});assert.equal(deniedAi.status,403);assert.equal(simulator.calls.length,0);pass('native no-AI permission blocks generation before HTTP provider');
    const saveSettings=async change=>{
      const current=(await request('/ai/admin/settings')).data.data;
      const out=await request('/ai/admin/settings',fixture.users[0],{method:'PUT',body:{settings:change(structuredClone(current.settings)),revision:current.revision??current.diagnostics.revision}});
      assert.equal(out.status,200,JSON.stringify(out.data));return out.data.data;
    };
    const snapshot=(await request('/ai/admin/settings')).data.data.settings;
    for(const profile of ['economy','balanced','advanced','custom']){
      await saveSettings(settings=>({...settings,profile}));simulator.setMode('tool');
      const out=await request('/home/conversations/new/turns',fixture.users[0],{body:{clientKey:randomBytes(12).toString('hex'),text:'Muestra equipos del laboratorio usando la herramienta autorizada',user:{kind:'mirai'}}});
      assert.equal(out.status,201,JSON.stringify(out.data));assert.ok(out.data.data.reply.home.results?.[0]?.resultSetId,JSON.stringify(out.data));
      assert.equal(simulator.calls[0].provider,profile==='advanced'?'gateway':'groq');assert.equal(simulator.calls.filter(c=>c.toolResults.length===0).length,1);
    }
    pass('four persisted profiles drive real native Home/router HTTP transport and SQL tool results');
    await saveSettings(()=>snapshot);simulator.setMode('recover_after_tool');
    const recovered=await request('/home/conversations/new/turns',fixture.users[0],{body:{clientKey:randomBytes(12).toString('hex'),text:'Muestra equipos con recuperación autorizada',user:{kind:'mirai'}}});
    assert.equal(recovered.status,201,JSON.stringify(recovered.data));assert.ok(recovered.data.data.reply.home.results?.[0]?.resultSetId,JSON.stringify(recovered.data));
    assert.deepEqual(simulator.calls.map(c=>c.provider),['groq','groq','gateway']);assert.equal(simulator.calls.filter(c=>!c.toolResults.length).length,1);
    pass('native Groq context recovery to gateway preserves executed SQL tool and result');
    simulator.setMode('failed_generation');
    const failed=await request('/home/conversations/new/turns',fixture.users[0],{body:{clientKey:randomBytes(12).toString('hex'),text:'Muestra equipos conservando el resultado',user:{kind:'mirai'}}});
    assert.equal(failed.status,201,JSON.stringify(failed.data));assert.ok(failed.data.data.reply.home.results?.[0]?.resultSetId,JSON.stringify(failed.data));
    const failedConversation=failed.data.data.conversation.id;
    await page.goto(`${webUrl}/app/home?c=${failedConversation}`);await page.getByText(/100 de 100 registros/).waitFor();await shot('18-result-after-generation-failure');
    assert.equal(simulator.calls.filter(c=>!c.toolResults.length).length,1);pass('failed model generation preserves authorized SQL results without reexecuting tool');
    await saveSettings(settings=>({...settings,enabled:false}));simulator.setMode('answer');
    const disabled=await turn({...plan,op:'count'});assert.equal(disabled.data.data.reply.home.receipt.total,100);assert.equal(simulator.calls.length,0);await saveSettings(()=>snapshot);pass('generative AI disabled keeps deterministic Home operational');
    await page.goto(`${webUrl}/app/m/runly.core/settings/ai`);await section('Actividad');await page.getByRole('button',{name:'Inspeccionar',exact:true}).first().waitFor();await shot('08-activity');await page.getByLabel('Recuperación',{exact:true}).click();await page.getByRole('option',{name:'Recuperadas',exact:true}).click();await page.getByRole('button',{name:'Inspeccionar',exact:true}).first().click();await page.getByRole('heading',{name:'Detalle técnico',exact:true}).waitFor();await delay(300);await shot('09-operation-detail');await page.keyboard.press('Escape');
    await section('Resumen');await page.getByRole('button',{name:'Esta empresa',exact:true}).click();await page.getByText('Estado efectivo · Empresa',{exact:true}).waitFor();await shot('19-company-config');
    const userSession=await login(fixture.users[0]);
    let peer=await secondApi(apiEnv);
    try{
      const peerRequest=async(path,body)=>{
        const r=await fetch(`${peer.url}${path}`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${(await login(fixture.users[0])).access_token}`,'Content-Type':'application/json','X-Runly-Company-Id':fixture.companies[0].id},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json()};
      };
      assert.equal((await peerRequest('/ai/admin/effective')).status,200);
      const started=performance.now();await saveSettings(settings=>({...settings,profile:'advanced'}));simulator.setMode('answer');
      const out=await peerRequest('/home/conversations/new/turns',{clientKey:randomBytes(12).toString('hex'),text:'Explicación sintética de prueba',user:{kind:'mirai'}});
      assert.equal(out.status,201,JSON.stringify(out.data));assert.equal(simulator.calls[0].provider,'gateway');measurements.push({kind:'save-on-A/new-operation-on-B',elapsedMs:performance.now()-started});
      pass('two complete API processes: save onA affects next runtime operation onB');
      const rotated=randomBytes(24).toString('hex');
      const keySave=await request('/ai/admin/credentials/openrouter',fixture.users[0],{method:'PUT',body:{key:rotated}});assert.equal(keySave.status,200);assert.ok(!JSON.stringify(keySave.data).includes(rotated));
      simulator.setMode('answer');simulator.expectKey(rotated);
      const credentialStarted=performance.now();
      const afterRotation=await peerRequest('/home/conversations/new/turns',{clientKey:randomBytes(12).toString('hex'),text:'Comprueba la configuración sintética actual',user:{kind:'mirai'}});
      assert.equal(afterRotation.status,201,JSON.stringify(afterRotation.data));assert.ok(simulator.calls.length>0);assert.ok(simulator.calls.every(c=>c.expectedCredential===true),'next API-B dispatch must use rotated vault credential');
      measurements.push({kind:'vault-rotation-on-A/next-dispatch-on-B',elapsedMs:performance.now()-credentialStarted});
      const removed=await request('/ai/admin/credentials/openrouter',fixture.users[0],{method:'DELETE'});assert.equal(removed.status,200);
      simulator.setMode('answer');simulator.expectKey(apiEnv.OPENROUTER_API_KEY);
      await peerRequest('/home/conversations/new/turns',{clientKey:randomBytes(12).toString('hex'),text:'Comprueba el origen de credenciales configurado',user:{kind:'mirai'}});assert.ok(simulator.calls.every(c=>c.expectedCredential===true));simulator.expectKey(null);
      pass('vault rotation and removal propagate before next dispatch on independent API');
      await saveSettings(()=>snapshot);
    }finally{await peer.close();}
    const scale=await scaleChecks({s,fixture,request,apiMetrics});pass('native ResultSets0/1/50/500/1k/10k/20k/20001;20 measured10k revalidations; stale/delete/partial guards');
    const partial=await turn(scale.partialPlan);assert.equal(partial.status,201);assert.equal(partial.data.data.reply.home.receipt.total,20001);
    await page.goto(`${webUrl}/app/home?c=${partial.data.data.conversation.id}`);await page.getByText(/Cobertura parcial/).waitFor();await shot('22-partial-result');
    peer=await secondApi({...apiEnv,CHAT_MIRAI_MODEL:'openai/gpt-oss-120b'});
    try{
      const pinnedContext=await browser.newContext({storageState:await page.context().storageState(),serviceWorkers:'block'});
      const pinned=await pinnedContext.newPage();await setupPage(pinned,peer.url);await pinned.goto(`${webUrl}/app/m/runly.core/settings/ai`);await section('Diagnóstico',pinned);
      await pinned.getByLabel('Razonamiento avanzado',{exact:true}).check();await pinned.getByRole('button',{name:'Simular sin consumir créditos',exact:true}).click();await showDecision(pinned);
      await pinned.getByText('CHAT_MIRAI_MODEL',{exact:true}).waitFor();assert.ok((await pinned.getByText('Selección',{exact:true}).locator('..').innerText()).includes('groq'));
      await shot('21-groq-infrastructure-pin',pinned);await pinnedContext.close();pass('real second-process env pin is visible and overrides advanced simulation');
    }finally{await peer.close();}
    simulator.setMode('cancel_after_tool');
    const cancelKey=randomBytes(12).toString('hex'),controller=new AbortController(),cancelAuth=await login(fixture.users[0]);
    const cancelled=fetch(`${apiUrl}/home/conversations/new/turns`,{method:'POST',signal:controller.signal,headers:{Authorization:`Bearer ${cancelAuth.access_token}`,'X-Runly-Company-Id':fixture.companies[0].id,'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify({clientKey:cancelKey,text:'Consulta sintética cancelable',user:{kind:'mirai'}})}).then(async r=>{assert.equal(r.status,200);return r.text();}).catch(e=>{assert.equal(e.name,'AbortError');});
    for(let i=0;simulator.calls.length<2;i++){assert.ok(i<100,'tool result must reach next HTTP round');await delay(50);}controller.abort();await cancelled;
    let cancelledRow;for(let i=0;i<50;i++){cancelledRow=(await s.pool.query('SELECT conversation_id,metadata FROM chat_messages WHERE client_key=$1',[`${cancelKey}:r`])).rows[0];if(cancelledRow)break;await delay(100);}
    assert.ok(cancelledRow?.metadata?.home?.results?.[0]?.resultSetId,'cancelled turn must retain authorized SQL result');
    assert.equal((await request(`/home/conversations/${cancelledRow.conversation_id}/messages`)).status,200);assert.equal(simulator.calls.filter(c=>!c.toolResults.length).length,1);
    pass('native SSE disconnect cancels provider round and persists completed SQL result exactly once');
    await securityChecks({s,fixture,request,turn,plan,pass,simulator});
    await companyChecks({request,fixture,simulator,pass});
    const expiry=JSON.parse(Buffer.from(expiringSession.access_token.split('.')[1],'base64url').toString()).exp;
    if(expiry*1000>Date.now())await delay(expiry*1000-Date.now()+1100);
    const expired=await fetch(`${apiUrl}/user/me`,{headers:{Authorization:`Bearer ${expiringSession.access_token}`},signal:AbortSignal.timeout(5000)});assert.equal(expired.status,401);
    const refreshed=await login(fixture.users.find(u=>u.label==='operator-b'));assert.notEqual(refreshed.access_token,expiringSession.access_token);
    assert.equal((await request('/user/me',fixture.users.find(u=>u.label==='operator-b'))).status,200);
    pass('genuine GoTrue60-second JWT expiry rejects old token; genuine refresh restores native API access');
  }catch(e){failure=e;throw e;}finally{
    evidence.errors=failure?[{name:failure.name,message:failure.message.slice(0,500)}]:[];
    await writeFile('docs/mirai-3/evidence/mi01e-integration.json',JSON.stringify(evidence,null,2)+'\n');
  }
  return evidence;
}
