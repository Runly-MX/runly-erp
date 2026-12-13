// Focused browser regression: actual editor/SDK/Hono with memory DB/auth fixtures. No Docker or real providers.
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';
import {writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {adminFixture,COMPANY_A} from '../../apps/api/src/services/ai/__tests__/mi01d-fixture.js';
const require=createRequire(new URL('../../apps/desktop/package.json',import.meta.url));
const {createServer}=await import(pathToFileURL(require.resolve('vite'))),{default:react}=await import(pathToFileURL(require.resolve('@vitejs/plugin-react'))),{default:tailwind}=await import(pathToFileURL(require.resolve('@tailwindcss/vite'))),{chromium}=require('playwright');
const root=fileURLToPath(new URL('./ui',import.meta.url)),repo=resolve(root,'../../..'),f=await adminFixture();
f.app.post('/fixture/login',c=>c.json({access_token:'synthetic-ui-only',user:{id:COMPANY_A}}));
f.app.get('/platform/owner',c=>c.json({data:{isOwner:true,multiCompany:true}}));
let server,browser;const errors=[],passed=[];
try {
 const middleware={name:'mi01d-draft-fixture',configureServer(s){s.middlewares.use(async(req,res,next)=>{if(!req.url.startsWith('/fixture-api/'))return next();const chunks=[];for await(const c of req)chunks.push(c);const r=await f.app.request(`http://fixture.test${req.url.slice(12)}`,{method:req.method,headers:{...req.headers,'x-test-role':'instance','x-test-company':COMPANY_A},...(!['GET','HEAD'].includes(req.method)?{body:Buffer.concat(chunks)}:{})});res.statusCode=r.status;r.headers.forEach((v,k)=>res.setHeader(k,v));res.end(Buffer.from(await r.arrayBuffer()));});}};
 server=await createServer({root,configFile:false,cacheDir:resolve(repo,'.git/agent-sessions/mi01d-vite-cache'),plugins:[middleware,react(),tailwind()],resolve:{alias:[{find:'react-dom',replacement:dirname(require.resolve('react-dom/package.json'))},{find:'react',replacement:dirname(require.resolve('react/package.json'))},{find:'react-router-dom',replacement:require.resolve('react-router-dom')},{find:'sonner',replacement:require.resolve('sonner')},{find:'@tanstack/react-query',replacement:require.resolve('@tanstack/react-query')},{find:'@runly/ui/theme.css',replacement:require.resolve('@runly/ui/theme.css')},{find:'@runly/ui/runtime.css',replacement:require.resolve('@runly/ui/runtime.css')},{find:'tailwindcss',replacement:require.resolve('tailwindcss/index.css')},{find:/.*auth\/AuthProvider(?:\.jsx)?$/,replacement:resolve(root,'providers.js')},{find:/.*company\/ActiveCompanyProvider(?:\.jsx)?$/,replacement:resolve(root,'providers.js')},{find:/.*lib\/runly(?:\.js)?$/,replacement:resolve(root,'providers.js')}]},optimizeDeps:{include:['react','react-dom/client','react/jsx-runtime','react-router-dom','@tanstack/react-query','sonner','recharts']},server:{host:'127.0.0.1',port:0,fs:{allow:[repo]}},logLevel:'error'});
 await server.listen();browser=await chromium.launch({headless:true});const page=await browser.newPage({viewport:{width:1366,height:950}});page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);await page.getByRole('button',{name:'Iniciar sesión local'}).click();await page.getByRole('radio',{name:'Proveedores',exact:true}).click();
 const field=page.getByLabel('Presupuesto mensual (USD)',{exact:true});await field.fill('7');
 await f.runtime.saveSettings({...f.runtime.settings(),profile:'advanced'});
 await page.evaluate(()=>window.fixtureQueryClient.refetchQueries({queryKey:['ai-admin']}));
 assert.equal(await field.inputValue(),'7');passed.push('dirty draft survives successful background refetch and external configuration update');
 await page.getByRole('button',{name:'Revisar cambios',exact:true}).click();await page.getByText('La configuración cambió. Recarga antes de previsualizar.',{exact:true}).waitFor();assert.equal(await field.inputValue(),'7');passed.push('stale preview rejects409 and preserves draft');
 await page.getByRole('button',{name:'Descartar cambios',exact:true}).click();assert.equal(await field.inputValue(),'10');passed.push('explicit reset loads current persisted settings');
 assert.equal(f.effects.network,0);assert.deepEqual(errors,[]);
 const result={kind:'real Chromium editor/SDK/Hono; simulated auth and in-memory settings DB, not PostgreSQL',passed,providerCalls:f.effects.network,errors};await writeFile('docs/mirai-3/evidence/mi01d-draft.json',JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{try{if(browser)await browser.close();}finally{if(server)await server.close();}}
