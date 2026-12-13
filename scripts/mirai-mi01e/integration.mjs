import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {createServer as netServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {seed} from './fixtures.mjs';
import {databaseChecks} from './database-checks.mjs';
import {providerSimulator} from './provider.mjs';
import {aiSettingsSchema} from '../../apps/api/src/services/ai/ai-settings.js';
import {productChecks} from './product-checks.mjs';
import {browserChecks} from './browsers.mjs';
import {withStack,command} from './stack.mjs';
const require=createRequire(import.meta.url);
async function freePort(){const server=netServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
await withStack(async s=>{
  console.log('MI01E real PostgreSQL and GoTrue ready');
  const output=await command([require.resolve('prisma/build/index.js'),'migrate','deploy'],s.env);
  console.log(output.includes('All migrations have been successfully applied.')?'All repository migrations applied':'Migration result requires review');
  console.log((await command(['prisma/seed.js'],s.env)).slice(-1200));
  const fixture=await seed(s),port=await freePort(),apiUrl=`http://127.0.0.1:${port}`;
  if(!process.argv.includes('--browsers-only')){
    const database=await databaseChecks(s,fixture);console.log('SQL directed checks passed',database.passed.length);
    await writeFile('docs/mirai-3/evidence/mi01e-database.json',JSON.stringify(database,null,2)+'\n');
  }
  const directory=resolve('.git/agent-sessions/mi01e-work');await mkdir(resolve(directory,'modules'),{recursive:true});
  const simulator=await providerSimulator();
  const initial=aiSettingsSchema.parse({gateway:{enabled:true,variant:'openrouter'},budget:{monthlyUsd:'10'}});
  await s.pool.query("INSERT INTO instance_config(key,value,updated_at) VALUES('ai.settings',$1,now()) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[JSON.stringify(initial)]);
  const env={...s.env,RUNLY_API_PORT:String(port),CORS_ORIGIN:'*',RUNLY_MODULES_DIR:resolve(directory,'modules'),RUNLY_API_URL:apiUrl,RUNLY_APP_URL:apiUrl,GROQ_API_KEY:'synthetic-lab-only',OPENROUTER_API_KEY:'synthetic-lab-only',GROQ_BASE_URL:`${simulator.url}/groq`,AI_GATEWAY_LOCAL_OVERRIDE_URL:simulator.url,CHAT_MIRAI_WEB:'false',AI_CREDENTIAL_KEYS:`mi01e:${randomBytes(32).toString('base64')}`};
  const api=spawn(process.execPath,['--import',pathToFileURL(resolve('scripts/mirai-mi01e/egress.mjs')).href,'apps/api/src/index.js'],{env,windowsHide:true,stdio:['ignore','pipe','pipe','ipc']});
  let metricId=0;
  const apiMetrics=action=>new Promise((resolve,reject)=>{
    const id=++metricId,timer=setTimeout(()=>{api.off('message',receive);reject(Error('API metrics timeout'));},5000);
    const receive=message=>{if(message?.type==='mi01e-metrics'&&message.id===id){clearTimeout(timer);api.off('message',receive);resolve(message);}};
    api.on('message',receive);api.send({type:'mi01e-metrics',action,id});
  });
  let logs='';for(const stream of [api.stdout,api.stderr])stream.on('data',b=>{logs+=b;if(logs.length>2*1024*1024)logs=logs.slice(-1024*1024);});
  let web,browser,page;
  try{
    for(let i=0;;i++){
      try{if((await fetch(`${apiUrl}/health`,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}
      if(api.exitCode!==null||i===90)throw Error(`Complete API startup failed\n${logs.slice(-3000)}`);await delay(300);
    }
    console.log('Complete ERP API listening');
    const r=await fetch(`${apiUrl}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:fixture.users[0].email,password:fixture.users[0].password})});
    assert.equal(r.status,200,`Real API/GoTrue login status ${r.status}`);
    console.log('Real API login accepted');
    const desktop=createRequire(new URL('../../apps/desktop/package.json',import.meta.url));
    await writeFile(resolve('.git/agent-sessions/mi01e-build/runtime-config.js'),`window.__RUNLY_RUNTIME_CONFIG__=${JSON.stringify({RUNLY_API_URL:apiUrl,SUPABASE_URL:s.supabaseUrl,SUPABASE_ANON_KEY:s.env.SUPABASE_ANON_KEY})};`);
    const {preview}=await import(pathToFileURL(desktop.resolve('vite'))),{chromium}=desktop('playwright');
    web=await preview({root:resolve('apps/desktop'),configFile:resolve('apps/desktop/vite.config.js'),envDir:directory,build:{outDir:resolve('.git/agent-sessions/mi01e-build')},preview:{host:'127.0.0.1',port:0,proxy:{'/pwa/':{target:apiUrl,changeOrigin:true}}},logLevel:'error'});
    browser=await chromium.launch({headless:true});const context=await browser.newContext({viewport:{width:1366,height:950}});page=await context.newPage();
    await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
    page.on('pageerror',e=>console.log('BROWSER_ERROR',e.message));
    page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('WebSocket')&&!m.text().includes('net::ERR_FAILED'))console.log('BROWSER_CONSOLE',m.text().replace(/https?:\/\/\S+/g,'[local URL omitted]').slice(0,200));});
    await page.goto(`http://127.0.0.1:${web.httpServer.address().port}/app/`);
    await delay(2000);console.log('PRE_LOGIN_BODY',page.url(),(await page.locator('body').innerText()).slice(0,1800));
    await page.locator('#identifier').fill(fixture.users[0].email);
    await page.locator('#password').fill(fixture.users[0].password);
    await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();
    await page.getByText('¿Qué quieres hacer hoy?',{exact:true}).waitFor({timeout:90000});
    await page.goto(`http://127.0.0.1:${web.httpServer.address().port}/app/m/runly.core/settings/ai`);
    await page.getByText('Estado efectivo · Instancia',{exact:true}).waitFor();
    const review=resolve('.git/agent-sessions/mi01e-review');await mkdir(review,{recursive:true});
    await page.screenshot({path:resolve(review,'01-admin-desktop.png')});
    if(!process.argv.includes('--browsers-only')){
      const product=await productChecks({s,fixture,apiUrl,page,browser,webUrl:`http://127.0.0.1:${web.httpServer.address().port}`,simulator,review,apiMetrics,apiEnv:env});console.log('PRODUCT_CHECKS passed',product.passed.length);
    }
    await browser.close();browser=null;
    await browserChecks({playwright:desktop('playwright'),webUrl:`http://127.0.0.1:${web.httpServer.address().port}`,apiUrl,s,fixture,review});
  }catch(error){
    if(page&&!page.isClosed())console.log('PRODUCT_STATE_ON_FAILURE',page.url(),(await page.locator('body').innerText()).slice(-2200),await page.evaluate(()=>window.__runlyBoot?.()));
    throw error;
  }finally{
    try{if(browser)await browser.close();if(web){web.httpServer.closeAllConnections();await new Promise(r=>web.httpServer.close(r));}}finally{if(api.exitCode===null&&api.signalCode===null){const stopped=new Promise(r=>api.once('exit',r));api.kill();await stopped;}api.stdout.destroy();api.stderr.destroy();await simulator.close();}
  }
});
