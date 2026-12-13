import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpRouter } from '../router.js';
import { createMcpState, nonce } from '../state.js';
import { createFilesService } from '../../services/files-service.js';
import { createContentIntelligenceRouter } from '../../routes/content-intelligence.js';
import { createAuthMiddleware } from '../../services/auth-middleware.js';
import { createLabDocker } from '../../../../../scripts/lib/mcp-lab-docker.mjs';

export async function realFixture(t, name, { resume = false, phase = 'M05C', owner = 'codex-mcp2-m05c', statePath = process.env.RUNLY_M05C_LAB_STATE, extraPermissions = [], extraScopes = [], invokeModule = null } = {}) {
  const lab=JSON.parse(await readFile(statePath,'utf8'));
  assert.equal(new URL(lab.databaseUrl).hostname,'127.0.0.1');assert.equal(new URL(lab.databaseUrl).pathname,'/runly_mcp_test');
  const require=createRequire(import.meta.url),{StorageClient}=createRequire(require.resolve('@supabase/supabase-js'))('@supabase/storage-js');
  const storage={storage:new StorageClient(lab.storageUrl,{Authorization:`Bearer ${lab.serviceKey}`,apikey:lab.serviceKey})};
  const db=new PrismaClient({adapter:new PrismaPg({connectionString:lab.databaseUrl}),log:[{level:'query',emit:'event'}]});
  let workerId,http,client,company;const engine=createLabDocker({owner}),paused=[];
  t.after(async()=>{try{
    if(workerId)await engine.remove(workerId);
    if(client)await client.close();if(http)await new Promise(resolve=>http.close(resolve));
    for(const row of paused)await db.$executeRaw`UPDATE runly_content.policy SET config=${row.config}::jsonb WHERE scope=${row.scope}`;
    if(company)await db.$executeRaw`UPDATE runly_content.policy SET config=config||'{"paused":true}'::jsonb WHERE scope=${company.id}`;
  }finally{await db.$disconnect();}});
  company=resume ? await db.company.findFirst({where:{name:`${phase} ${name}`},orderBy:{createdAt:'desc'}}) : await db.company.create({data:{name:`${phase} ${name}`,slug:nonce()}});
  assert.ok(company,'Owned synthetic fixture not found');
  const previous=resume ? await db.membership.findFirst({where:{companyId:company.id}}) : null;
  const [{id:generatedAuth}]=await db.$queryRaw`SELECT uuidv7()::text AS id`;
  const profile=previous ? await db.userProfile.findUnique({where:{id:previous.userId}}) : await db.userProfile.create({data:{authUserId:generatedAuth,email:generatedAuth+'@example.test',displayName:'Synthetic readiness'}});
  const authUserId=profile.authUserId;
  const role=previous ? await db.role.findUnique({where:{id:previous.roleId}}) : await db.role.create({data:{companyId:company.id,key:'readiness',name:'Synthetic'}});
  const permissions=[...new Set(['files.access','files.assets.read','files.assets.create','files.assets.update','files.assets.delete','inventory.access','inventory.item.read','inventory.item.update',...extraPermissions])];
  for(const key of permissions){const p=await db.permission.upsert({where:{key},update:{},create:{key,name:key}});await db.rolePermission.upsert({where:{roleId_permissionId:{roleId:role.id,permissionId:p.id}},update:{},create:{roleId:role.id,permissionId:p.id}});}
  const member=previous ?? await db.membership.create({data:{companyId:company.id,userId:profile.id,roleId:role.id}});
  for(const key of ['runly.files','runly.inventory'])await db.runlyModule.upsert({where:{key},update:{},create:{key,name:key,version:'1',manifest:{acl:{module:key==='runly.files'?'files.access':'inventory.access'}}}});
  const args={authUserId,activeContext:{companyId:company.id,profileId:profile.id,isAdmin:false,permissionSet:new Set(permissions)}};
  const files=createFilesService({prisma:db,supabaseAdmin:storage}),secret=nonce(),workerToken=nonce(),grantId=nonce(),token=nonce();
  const authMiddleware=createAuthMiddleware({supabaseAdmin:{auth:{getUser:async()=>({error:{status:401}})}},cacheGet:()=>null,cacheSet:()=>{},getJwtSecret:()=>secret,warn:()=>{}});
  const webToken=()=>{const header=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),payload=Buffer.from(JSON.stringify({sub:authUserId,aud:'authenticated',role:'authenticated',exp:Math.floor(Date.now()/1000)+600})).toString('base64url');return `${header}.${payload}.${createHmac('sha256',secret).update(`${header}.${payload}`).digest('base64url')}`;};
  let app;http=serve({fetch:req=>app.fetch(req),hostname:'0.0.0.0',port:0});await once(http,'listening');
  const base=`http://127.0.0.1:${http.address().port}`,scopes=[...new Set(['runly:read','files:read','files:write','inventory:read','inventory:write',...extraScopes])];
  const env={RUNLY_MCP_ENABLED:'true',RUNLY_MCP_PUBLIC_URL:base+'/mcp',RUNLY_MCP_WEB_URL:base,RUNLY_MCP_APPROVAL_WAIT_SECONDS:'0'};
  const state=createMcpState(db);await state.put('grant',grantId,{grantId,authUserId,resource:base+'/mcp',clientId:'synthetic-readiness',scopes,companyIds:[company.id],revoked:false},3600);await state.put('access',token,{grantId,resource:base+'/mcp',scopes},3600);
  app=new Hono().route('/',createMcpRouter({prisma:db,supabaseAdmin:storage,authMiddleware,env,invokeModule,log:()=>{}})).route('/',createContentIntelligenceRouter({prisma:db,filesService:files,supabaseAdmin:storage,authMiddleware,requirePermission:()=>async c=>c.json({},403),env:{RUNLY_CONTENT_WORKER_TOKEN:workerToken}}));
  client=new Client({name:'real-readiness',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${token}`}}}));
  const call=async(mode,operation,input)=>{const r=await client.callTool({name:`runly_intelligence_${mode}`,arguments:{companyId:company.id,request:{operation,input}}});assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent.data.result;};
  const approve=async proposalId=>{const r=await fetch(base+'/mcp/proposals/'+proposalId,{method:'POST',headers:{Authorization:`Bearer ${webToken()}`,'Content-Type':'application/json'},body:JSON.stringify({approve:true,acknowledgeSensitive:true})});assert.equal(r.status,200,await r.text());};
  async function startWorker(){
    // Isolate the deliberately pending original acceptance files using the normal company pause policy.
    const rows=await db.$queryRaw`SELECT p.scope,p.config FROM runly_content.policy p JOIN company c ON c.id::text=p.scope WHERE c.name='M05C synthetic'`;
    for(const row of rows){paused.push({scope:row.scope,config:JSON.stringify(row.config)});await db.$executeRaw`UPDATE runly_content.policy SET config=config||'{"paused":true}'::jsonb WHERE scope=${row.scope}`;}
    const sourceRoot=process.cwd().replaceAll('\\','/').replace(/^([A-Za-z]):/,(_,d)=>`/run/desktop/mnt/host/${d.toLowerCase()}`);
    const made=await engine.request('POST',`/containers/create?name=${lab.prefix}-formats`,{Image:'runly-u6:content-worker',Labels:lab.labels,Env:[`RUNLY_CONTENT_API_URL=http://host.docker.internal:${http.address().port}`,`RUNLY_CONTENT_WORKER_TOKEN=${workerToken}`,'RUNLY_CONTENT_WORKER_ID=m05c-formats'],HostConfig:{NetworkMode:lab.prefix,Memory:1073741824,NanoCpus:1000000000,PidsLimit:128,ReadonlyRootfs:true,Tmpfs:{'/tmp':'rw,size=268435456,mode=1777'},Binds:[`${sourceRoot}/apps/content-worker:/app:ro`],LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}}}});
    assert.equal(made.status,201);workerId=made.json().Id;assert.equal((await engine.request('POST',`/containers/${workerId}/start`)).status,204);
  }
  return {lab,db,company,profile,role,member,args,files,storage,client,call,approve,startWorker,auth:{grantId,authUserId,scopes,resource:base+'/mcp'},env};
}
