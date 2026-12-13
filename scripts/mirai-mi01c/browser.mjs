// Real browser/component and HTTP handlers; synthetic authentication/business DB. Not an ERP account certification.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {Hono} from 'hono';
import {fixture,ctx,plan} from '../../apps/api/src/services/result-sets/__tests__/fixture.js';
import {createHomeQueryRouter} from '../../apps/api/src/routes/home-query-routes.js';
const require=createRequire(new URL('../../apps/desktop/package.json',import.meta.url));
const {createServer}=await import(pathToFileURL(require.resolve('vite')));
const {default:react}=await import(pathToFileURL(require.resolve('@vitejs/plugin-react')));
const {default:tailwind}=await import(pathToFileURL(require.resolve('@tailwindcss/vite')));
const {chromium}=require('playwright');
const root=fileURLToPath(new URL('./ui',import.meta.url)),repo=resolve(root,'../../..'),f=fixture(100),saved=await f.sets.create(plan,ctx);
const app=new Hono();app.use('*',async(c,next)=>{if(c.req.header('Authorization')!=='Bearer synthetic')return c.json({error:'Unauthorized fixture'},401);c.set('companyId',ctx.companyId);c.set('userId',ctx.actorProfileId);c.set('authUserId',ctx.actorAuthUserId);await next();});
app.route('/',createHomeQueryRouter({prisma:f.prisma,registry:{},requireActiveCompany:async(_c,next)=>next(),service:f.service}));
let server,browser;const passed=[];const errors=[];let expectedDenied=false;
const fixturePlugin={name:'mi01c-fixture',configureServer(s){s.middlewares.use(async(req,res,next)=>{
  if(req.url==='/fixture-config'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:saved.header.resultSetId,conversationId:ctx.conversationId}));return;}
  if(!req.url.startsWith('/fixture-api/'))return next();
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const response=await app.request(`http://fixture.test${req.url.slice('/fixture-api'.length)}`,{method:req.method,headers:req.headers,...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})});
  res.statusCode=response.status;response.headers.forEach((v,k)=>res.setHeader(k,v));res.end(Buffer.from(await response.arrayBuffer()));
});}};
try{
  server=await createServer({root,configFile:false,cacheDir:resolve(repo,'.git/agent-sessions/mi01c-vite-cache'),plugins:[fixturePlugin,react(),tailwind()],
    resolve:{alias:[{find:'react-dom',replacement:dirname(require.resolve('react-dom/package.json'))},{find:'react',replacement:dirname(require.resolve('react/package.json'))},
      {find:'@tanstack/react-query',replacement:require.resolve('@tanstack/react-query')},{find:'@runly/ui/theme.css',replacement:require.resolve('@runly/ui/theme.css')},
      {find:'tailwindcss',replacement:require.resolve('tailwindcss/index.css')},
      {find:/.*auth\/AuthProvider$/,replacement:resolve(root,'providers.js')},{find:/.*company\/ActiveCompanyProvider$/,replacement:resolve(root,'providers.js')},{find:/.*lib\/runly$/,replacement:resolve(root,'providers.js')}]},
    optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime']},
    server:{host:'127.0.0.1',port:0,fs:{allow:[repo]}},logLevel:'error'});
  await server.listen();const address=server.httpServer.address();
  browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1280,height:900}});page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!(expectedDenied&&m.text().includes('404')))errors.push(m.text());});
  const url=`http://127.0.0.1:${address.port}`;await page.goto(url);await page.getByText('100 de 100 registros').waitFor();passed.push('desktop component loads authorized result');
  await page.getByRole('button',{name:'Siguiente',exact:true}).click();await page.getByText('Página 2',{exact:true}).waitFor();passed.push('server pagination');
  await page.getByRole('button',{name:'Seleccionar esta página',exact:true}).click();await page.getByText('Selección fija para revisión.',{exact:false}).waitFor();await page.getByText('20 de 20 registros').waitFor();passed.push('page selection frozen on backend');
  await page.reload();await page.getByText('100 de 100 registros').waitFor();await page.getByRole('button',{name:'Resultados anteriores',exact:true}).click();
  await page.getByRole('menuitem',{name:/20.*Selección fija/}).click();await page.getByText('20 de 20 registros').waitFor();passed.push('reload and recover persisted selection');
  await page.setViewportSize({width:375,height:812});await page.evaluate(()=>document.documentElement.classList.add('dark'));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+4));passed.push('375px dark theme without page overflow');
  if(process.argv.includes('--write'))await page.screenshot({path:'.git/agent-sessions/mi01c-mobile.png'});
  expectedDenied=true;f.revoke();await page.reload();await page.getByText('Resultado no disponible',{exact:true}).waitFor();assert.equal(await page.getByText('100 de 100 registros').count(),0);passed.push('revoked access hides rows and aggregate');
  assert.deepEqual(errors,[]);
  const evidence={kind:'real Chromium + actual ResultSetCard/Hono, synthetic auth and in-memory business fixture',passed,failed:[],screenshotsRetained:0};
  if(process.argv.includes('--write'))await writeFile('docs/mirai-3/evidence/mi01c-browser.json',JSON.stringify(evidence,null,2)+'\n');console.log(JSON.stringify(evidence));
}catch(error){console.log(JSON.stringify({browserErrors:errors.slice(0,8)}));throw error;}finally{if(browser)await browser.close();if(server)await server.close();}
