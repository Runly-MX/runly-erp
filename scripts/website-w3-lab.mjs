// One disposable real-auth lab reused for all Website W2/W3 UI flows.
import {existsSync,readFileSync} from 'node:fs'
import {writeFile,mkdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {randomBytes} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import https from 'node:https'
import http from 'node:http'
import {bootWebsiteReviewStack} from './fixtures/website-w3/stack.mjs'

const directory=resolve(process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private'),info=join(directory,'lab.json')
await mkdir(directory,{recursive:true})
const candidate=process.env.RUNLY_ATLAS_EDITOR_ROOT
if(!candidate)throw Error('RUNLY_ATLAS_EDITOR_ROOT must point to the installed exact tarball')
process.env.RUNLY_LAB_SESSION??='codex-website-w2w3'
// RUNLY_WEBSITE_CANDIDATE_VERSION=published: the adopted Atlas (no candidate catalogs, bundled runtime unless RUNLY_WEBSITE_RUNTIME_DIR is set).
const published=process.env.RUNLY_WEBSITE_CANDIDATE_VERSION==='published'
if(published)delete process.env.RUNLY_WEBSITE_CANDIDATE_VERSION
process.env.RUNLY_LAB_COMMIT=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
const tlsKey=join(directory,'key.pem'),tlsCert=join(directory,'cert.pem')
const openssl=process.env.RUNLY_LAB_OPENSSL??'openssl'
execFileSync(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-keyout',tlsKey,'-out',tlsCert,'-days','2','-subj','/CN=preview.website-lab.test','-addext','subjectAltName=DNS:preview.website-lab.test,DNS:*.preview.website-lab.test'],{stdio:'ignore',windowsHide:true})
let stack,server,stopping=false,stopTimer
const done=new Promise((resolveDone,rejectDone)=>{
  async function stop(){if(stopping)return;stopping=true;try{if(server)await new Promise((yes,no)=>server.close(error=>error?no(error):yes()));await stack?.close();resolveDone()}catch(error){rejectDone(error)}}
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
  stopTimer=setInterval(()=>{if(existsSync(`${info}.stop`)){clearInterval(stopTimer);stop()}},1000)
})
try{
  // RUNLY_LAB_SKIP_MIGRATIONS: comma-separated migration folders left out, so the lab starts as an instance before them (upgrade tests).
  stack=await bootWebsiteReviewStack({skipMigrations:(process.env.RUNLY_LAB_SKIP_MIGRATIONS??'').split(',').filter(Boolean),keep:false,apiEnv:{NODE_ENV:'test',SUPABASE_IMAGE_TRANSFORMS:'off',...(!published&&{RUNLY_WEBSITE_CANDIDATE_VERSION:process.env.RUNLY_WEBSITE_CANDIDATE_VERSION??'0.12.1',RUNLY_WEBSITE_RUNTIME_DIR:resolve(process.env.RUNLY_WEBSITE_RUNTIME_DIR??'.artifacts/website-w3-review/runtime')}),RUNLY_WEBSITE_NAMESPACE_ROOT:'sites.localhost',RUNLY_WEBSITE_PREVIEW_ROOT:'preview.website-lab.test',RUNLY_APP_URL:'https://admin.erp-lab.test',RUNLY_REGISTRY_URL:''}})
  await stack.q("UPDATE runly_module SET enabled=true,status='INSTALLED' WHERE key IN ('runly.website','runly.catalog','runly.files')")
  const company=await stack.createCompany('Website W3 Laboratorio'),other=await stack.createCompany('Website W3 Aislamiento')
  const role=await stack.createRole(company,'website-lab-admin','%'),readerRole=await stack.createRole(company,'website-lab-reader',['website.pages.read','website.theme.read','website.menus.read'])
  const admin=await stack.createUser('website-w3-admin@example.test',randomBytes(18).toString('base64url'),[[company,role]])
  const reader=await stack.createUser('website-w3-reader@example.test',randomBytes(18).toString('base64url'),[[company,readerRole]])
  server=https.createServer({key:readFileSync(tlsKey),cert:readFileSync(tlsCert)},(req,res)=>{
    const target=new URL(stack.urls.api),path=req.url.startsWith('/__preview')||req.url.startsWith('/public/')?req.url:`/public/site${req.url}`
    const upstream=http.request({hostname:target.hostname,port:target.port,path,method:req.method,headers:{...req.headers,'x-forwarded-proto':'https'}},response=>{res.writeHead(response.statusCode,response.headers);response.pipe(res)})
    upstream.on('error',()=>{res.writeHead(502);res.end()});req.pipe(upstream)
  })
  await new Promise((yes,no)=>{server.once('error',no);server.listen(443,'127.0.0.1',yes)})
  await writeFile(info,JSON.stringify({urls:stack.urls,company,other,admin,reader,directory:stack.stack.directory,previewRoot:'preview.website-lab.test'},null,2))
  console.log('Website review lab ready; private session file created.')
  await done
}finally{
  clearInterval(stopTimer)
  if(server?.listening)await new Promise((yes,no)=>server.close(error=>error?no(error):yes()))
  await stack?.close()
}
