// Replace only this lab's host API process, preserving its existing Supabase.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
const file=(process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/lab.json',lab=JSON.parse(readFileSync(file,'utf8'))
const port=Number(new URL(lab.urls.api).port)
if(!Number.isInteger(port)||port<1024||new URL(lab.urls.api).hostname!=='127.0.0.1')throw Error('LAB_API_TARGET_REQUIRED')
const pidText=execFileSync('powershell',['-NoProfile','-Command',`(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue).OwningProcess | Sort-Object -Unique`],{encoding:'utf8',windowsHide:true}).trim()
// A free lab port (the lab API already stopped) starts a new process; a listening one must be this lab's own API.
if(pidText&&!/^\d+$/.test(pidText))throw Error('LAB_API_PROCESS_REQUIRED')
const pid=pidText?Number(pidText):null,command=pid?execFileSync('powershell',['-NoProfile','-Command',`(Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}').CommandLine`],{encoding:'utf8',windowsHide:true}).trim():resolve('apps/api/src/index.js')
// Windows paths are case-insensitive (the drive letter may differ in case).
if(!command.replaceAll('\\','/').toLowerCase().includes(resolve('apps/api/src/index.js').replaceAll('\\','/').toLowerCase()))throw Error('LAB_API_PROCESS_MISMATCH')
const parsed=Object.fromEntries(readFileSync(join(lab.directory,'test.env'),'utf8').split(/\r?\n/).filter(line=>line.includes('=')).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]))
const compose=JSON.parse(readFileSync(join(lab.directory,'compose.json'),'utf8'))
const binding=compose.services['supabase-db'].ports.find(port=>port.target===5432&&port.host_ip==='127.0.0.1'),dbPort=Number(binding?.published)
if(!parsed.SUPABASE_POSTGRES_PASSWORD||!Number.isInteger(dbPort)||dbPort<1024)throw Error('LAB_DATABASE_REQUIRED')
const db=`postgresql://postgres:${parsed.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${dbPort}/postgres`
const env={...process.env,NODE_ENV:'test',SUPABASE_IMAGE_TRANSFORMS:'off',RUNLY_API_PORT:String(port),DATABASE_URL:db,DIRECT_URL:db,SUPABASE_URL:lab.urls.kong,RUNLY_SUPABASE_PUBLIC_URL:lab.urls.kong,SUPABASE_ANON_KEY:parsed.SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:parsed.SUPABASE_SERVICE_ROLE_KEY,SUPABASE_JWT_SECRET:parsed.SUPABASE_JWT_SECRET,JWT_SECRET:parsed.SUPABASE_JWT_SECRET,RUNLY_SKIP_DB_INIT:'1',CORS_ORIGIN:lab.urls.web,RUNLY_MCP_ENABLED:'false',RUNLY_WEBSITE_CANDIDATE_VERSION:process.env.RUNLY_WEBSITE_CANDIDATE_VERSION??'0.12.1',RUNLY_WEBSITE_RUNTIME_DIR:resolve((process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w3-review')+'/runtime'),RUNLY_WEBSITE_NAMESPACE_ROOT:'sites.localhost',RUNLY_WEBSITE_PREVIEW_ROOT:'preview.website-lab.test',RUNLY_APP_URL:'https://admin.erp-lab.test',RUNLY_REGISTRY_URL:'',GROQ_API_KEY:'',TAVILY_API_KEY:'',LIVEKIT_URL:'',SMTP_HOST:'',OPENROUTER_API_KEY:'',AI_GATEWAY_API_KEY:'',AI_CREDENTIAL_KEYS:'',AI_GATEWAY_LOCAL_OVERRIDE_URL:'',AI_LOCAL_ENABLED:'false'}
// An empty RUNLY_WEBSITE_CANDIDATE_VERSION runs the published Atlas pin (no candidate profile).
if(env.RUNLY_WEBSITE_CANDIDATE_VERSION==='')delete env.RUNLY_WEBSITE_CANDIDATE_VERSION
if(pid)process.kill(pid,'SIGTERM')
const child=spawn(process.execPath,[resolve('apps/api/src/index.js')],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
let log='';child.stdout.on('data',bytes=>{log+=bytes});child.stderr.on('data',bytes=>{log+=bytes})
const close=()=>{child.kill();writeFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/api-final.log',log)}
process.once('SIGINT',close);process.once('SIGTERM',close)
try{
  let ready=false
  for(let i=0;i<120;i++){try{if((await fetch(`${lab.urls.api}/health`)).ok){ready=true;break}}catch{/* boot */}await new Promise(yes=>setTimeout(yes,500))}
  if(!ready)throw Error('LAB_API_RESTART_FAILED')
  writeFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/api-final.json',JSON.stringify({pid:child.pid,port}))
  console.log('Owned lab API replaced; existing Supabase preserved.')
  await new Promise(yes=>{const timer=setInterval(()=>{if(existsSync(`${file}.stop`)||existsSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/api-final.stop')){clearInterval(timer);yes()}},1000);child.once('exit',()=>{clearInterval(timer);yes()})})
}finally{close()}
