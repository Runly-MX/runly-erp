import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpRouter } from '../router.js';
import { createMcpState, nonce } from '../state.js';
import { createFilesService } from '../../services/files-service.js';
import { createContentIntelligenceRouter } from '../../routes/content-intelligence.js';
import { makeIntelligenceCorpus } from './intelligence-corpus.js';
import { createLabDocker } from '../../../../../scripts/lib/mcp-lab-docker.mjs';

const statePath = process.env.RUNLY_M05C_LAB_STATE;
test('M05-C: real Storage, queue, worker publication and 165/300 MCP acceptance', { skip: !statePath, timeout: 600000 }, async t => {
  const lab = JSON.parse(await readFile(statePath, 'utf8'));
  const resume = process.env.RUNLY_M05C_RESUME === '1';
  assert.equal(new URL(lab.databaseUrl).pathname, '/runly_mcp_test');
  assert.equal(new URL(lab.databaseUrl).hostname, '127.0.0.1');
  assert.equal(new URL(lab.storageUrl).hostname, '127.0.0.1');
  const require = createRequire(import.meta.url);
  const { StorageClient } = createRequire(require.resolve('@supabase/supabase-js'))('@supabase/storage-js');
  const storage = { storage: new StorageClient(lab.storageUrl, { Authorization:`Bearer ${lab.serviceKey}`,apikey:lab.serviceKey }) };
  const bucket = await storage.storage.createBucket('runly-files', { public:false, fileSizeLimit:12582912 });
  assert.ok(!bucket.error || /already exists/i.test(bucket.error.message));
  const anon = new StorageClient(lab.storageUrl,{Authorization:`Bearer ${lab.anonKey}`,apikey:lab.anonKey});
  const pool = new pg.Pool({connectionString:lab.databaseUrl});
  let sql = 0;
  const db = new PrismaClient({adapter:new PrismaPg({connectionString:lab.databaseUrl}),log:[{level:'query',emit:'event'}]});
  db.$on('query',()=>sql++);
  t.after(async()=>{await db.$disconnect();await pool.end();});
  const migrations=new URL('../../../../../prisma/migrations/',import.meta.url);
  if(!resume){
    await pool.query('DROP SCHEMA IF EXISTS runly_content CASCADE; DROP TABLE IF EXISTS mcp_state,mcp_rate,mcp_activity');
    for(const name of ['20261016120000_runly_mcp','20261030000000_mcp_rate_activity',...(await readdir(migrations)).filter(n=>/content_(intelligence|searchable|derivative|least|neural|media|temp|page|record)/.test(n)).sort()])await pool.query(await readFile(new URL(`${name}/migration.sql`,migrations),'utf8'));
  }
  const company=resume?await db.company.findFirst({where:{name:'M05C synthetic'},orderBy:{createdAt:'desc'}}):await db.company.create({data:{name:'M05C synthetic',slug:`m05c-${nonce()}`}});
  assert.ok(company,'No owned synthetic scenario to resume');
  const other=await db.company.create({data:{name:'M05C isolated other',slug:`m05c-${nonce()}`}});
  const existingMember=resume?await db.membership.findFirst({where:{companyId:company.id}}):null;
  const [{id:generatedAuth}]=await db.$queryRaw`SELECT uuidv7()::text AS id`;
  const profile=existingMember?await db.userProfile.findUnique({where:{id:existingMember.userId}}):await db.userProfile.create({data:{authUserId:generatedAuth,email:`${nonce()}@example.test`,displayName:'Synthetic operator'}});
  const authUserId=profile.authUserId;
  const role=existingMember?await db.role.findUnique({where:{id:existingMember.roleId}}):await db.role.create({data:{companyId:company.id,key:'m05c.test',name:'Synthetic'}});
  const permissions=['files.access','files.assets.read','files.assets.create','files.assets.update'];
  if(!existingMember)for(const key of permissions){const p=await db.permission.upsert({where:{key},update:{},create:{key,name:key}});await db.rolePermission.create({data:{roleId:role.id,permissionId:p.id}});}
  const membership=existingMember?await db.membership.update({where:{id:existingMember.id},data:{enabled:true}}):await db.membership.create({data:{companyId:company.id,userId:profile.id,roleId:role.id}});
  await db.runlyModule.upsert({where:{key:'runly.files'},update:{},create:{key:'runly.files',name:'Files',version:'1',manifest:{acl:{module:'files.access'}}}});
  const args={authUserId,activeContext:{companyId:company.id,profileId:profile.id,isAdmin:false,permissionSet:new Set(permissions)}};
  const files=createFilesService({prisma:db,supabaseAdmin:storage});
  let app;
  const http=serve({fetch:req=>app.fetch(req),hostname:'0.0.0.0',port:0});await once(http,'listening');
  t.after(()=>new Promise(resolve=>http.close(resolve)));
  const base=`http://127.0.0.1:${http.address().port}`,workerToken=nonce()+nonce(),grantId=nonce(),accessToken=nonce();
  const scopes=['runly:read','files:read','files:write'];
  const state=createMcpState(db);
  await state.put('grant',grantId,{grantId,authUserId,resource:base+'/mcp',clientId:'synthetic-readiness',scopes,companyIds:[company.id],revoked:false},3600);
  await state.put('access',accessToken,{grantId,resource:base+'/mcp',scopes},3600);
  const deny=async c=>c.json({error:'unauthorized'},401);
  app=new Hono().route('/',createMcpRouter({prisma:db,supabaseAdmin:storage,authMiddleware:deny,env:{RUNLY_MCP_ENABLED:'true',RUNLY_MCP_PUBLIC_URL:base+'/mcp',RUNLY_MCP_WEB_URL:base},log:()=>{}}))
    .route('/',createContentIntelligenceRouter({prisma:db,filesService:files,supabaseAdmin:storage,authMiddleware:deny,requirePermission:()=>deny,env:{RUNLY_CONTENT_WORKER_TOKEN:workerToken}}));
  const client=new Client({name:'m05c-real-storage',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:`Bearer ${accessToken}`}}}));t.after(()=>client.close());
  let calls=0,replyBytes=0;
  const call=async(mode,operation,input)=>{calls++;const r=await client.callTool({name:`runly_intelligence_${mode}`,arguments:{companyId:company.id,request:{operation,input}}});replyBytes+=Buffer.byteLength(JSON.stringify(r));assert.ok(!r.isError,JSON.stringify(r));return r.structuredContent.data.result;};
  const corpus=await makeIntelligenceCorpus({renderImages:true,multiLabel:true});
  let parentId=null;
  for(const name of ['T2','Recepción de equipo','STRATECH']){const found=resume?await db.fileFolder.findFirst({where:{companyId:company.id,createdById:profile.id,name,parentId}}):null;parentId=(found??await db.fileFolder.create({data:{companyId:company.id,createdById:profile.id,name,parentId}})).id;}
  const upload=async(name,bytes,mime,folderId)=>files.upload({...args,file:new File([bytes],name,{type:mime}),fields:{folderId}});
  const csv=resume?await db.fileAsset.findFirst({where:{entityId:company.id,originalName:'verified.csv'}}):await upload('verified.csv',corpus.csv,'text/csv');
  const pdf=resume?await db.fileAsset.findFirst({where:{entityId:company.id,originalName:'invoice.pdf'}}):await upload('invoice.pdf',corpus.pdf,'application/pdf');
  const originals=await call('run','sources_analyze',{fileIds:[pdf.id,csv.id]});
  const expected=await call('run','source_extract',{sourceId:originals.sources[0].sourceId,mode:'lines',delimiter:'|',skipLines:1,fields:['serial','model','inches'].map((field,column)=>({field,column})),rules:{trim:true}});
  const observed=await call('run','source_extract',{sourceId:originals.sources[1].sourceId,fields:['serial','model','inches'].map(field=>({field,column:field}))});
  assert.equal(expected.totalRows,165);assert.equal(observed.totalRows,165);
  const download=await storage.storage.from(csv.bucket).download(csv.objectKey);assert.ok(!download.error);
  assert.equal(createHash('sha256').update(Buffer.from(await download.data.arrayBuffer())).digest('hex'),csv.checksum);
  assert.ok((await anon.from(csv.bucket).download(csv.objectKey)).error,'private original denied without a user grant');
  const policy={profile:'SMART',automaticProcessing:true,autoOcr:true,maxPending:400,concurrency:1,memoryMiB:768,threads:1,cpuBudgetPercent:100,maxPages:10};
  for(const scope of ['instance',company.id])await pool.query('INSERT INTO runly_content.policy(scope,config) VALUES ($1,$2::jsonb) ON CONFLICT(scope) DO UPDATE SET config=EXCLUDED.config',[scope,JSON.stringify(policy)]);
  const engine=createLabDocker({owner:'codex-mcp2-m05c'});let workerId;
  const deferred=[];
  t.after(async()=>{if(workerId)await engine.remove(workerId);if(deferred.length){const connection=new pg.Client({connectionString:lab.databaseUrl});try{await connection.connect();for(const row of deferred)await connection.query('UPDATE runly_content.job SET available_at=$1 WHERE id=$2::uuid',[row.available_at,row.id]);}finally{await connection.end();}}});
  const pendingNames=corpus.photos.filter(p=>p.state==='pending').map(p=>p.name);
  const existing=resume?await db.fileAsset.findMany({where:{entityId:company.id,folderId:parentId}}):[];
  const replacements=corpus.photos.filter(p=>p.serials&&existing.some(f=>f.originalName===p.name&&f.checksum!==createHash('sha256').update(p.bytes).digest('hex')));
  const needsWorker=!resume||replacements.length>0||(await pool.query("SELECT EXISTS(SELECT 1 FROM runly_content.job j JOIN file_asset f ON f.id=j.file_id WHERE j.company_id=$1::uuid AND f.folder_id=$2::uuid AND f.original_name<>ALL($3::text[]) AND j.state IN ('pending','processing')) AS needed",[company.id,parentId,pendingNames])).rows[0].needed;
  const sourceRoot=process.cwd().replaceAll('\\','/').replace(/^([A-Za-z]):/,(_,drive)=>`/run/desktop/mnt/host/${drive.toLowerCase()}`);
  const workerStartedAt=new Date();
  if(needsWorker){
  if(resume){deferred.push(...(await pool.query("SELECT j.id,j.available_at FROM runly_content.job j JOIN file_asset f ON f.id=j.file_id WHERE j.company_id=$1::uuid AND f.folder_id=$2::uuid AND f.original_name=ANY($3::text[]) AND j.state='pending'",[company.id,parentId,pendingNames])).rows);for(const row of deferred)await pool.query("UPDATE runly_content.job SET available_at=now()+interval '1 day' WHERE id=$1::uuid",[row.id]);}
  const started=await engine.request('POST',`/containers/create?name=${lab.prefix}-worker`,{Image:'runly-u6:content-worker',Labels:lab.labels,Env:[`RUNLY_CONTENT_API_URL=http://host.docker.internal:${http.address().port}`,`RUNLY_CONTENT_WORKER_TOKEN=${workerToken}`,'RUNLY_CONTENT_WORKER_ID=m05c-real'],
    HostConfig:{NetworkMode:lab.prefix,Memory:1073741824,NanoCpus:1000000000,PidsLimit:128,ReadonlyRootfs:true,Tmpfs:{'/tmp':'rw,size=268435456,mode=1777'},Binds:[`${sourceRoot}/apps/content-worker:/app:ro`],LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}}}});
  assert.equal(started.status,201);workerId=started.json().Id;assert.equal((await engine.request('POST',`/containers/${workerId}/start`)).status,204);
  for(let i=0;;i++){if((await pool.query("SELECT 1 FROM runly_content.worker WHERE id='m05c-real' AND heartbeat_at>$1 AND capabilities->>'governor'='ready'",[workerStartedAt])).rowCount)break;if(i>35)throw new Error('Real worker heartbeat unavailable');await setTimeout(1000);}
  }
  const byName=new Map(corpus.photos.map(photo=>[photo.name,photo]));
  const assets=resume?existing.map(file=>({file,photo:byName.get(file.originalName)})):[];const uploadStart=performance.now();
  for(const [index,photo] of corpus.photos.entries()){
    if(photo.state==='pending')continue;
    const at=assets.findIndex(a=>a.file.originalName===photo.name);
    if(at>=0){if(!replacements.some(p=>p.name===photo.name))continue;await files.delete({...args,id:assets[at].file.id});assets.splice(at,1);}
    const bytes=photo.state==='failed'?Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from(photo.name)]):photo.state==='unsupported'?Buffer.from(`Unsupported synthetic original ${photo.name}`):photo.bytes;
    const file=await upload(photo.name,bytes,'image/png',parentId);assets.push({file,photo,index});
  }
  let states;
  for(let i=0;;i++){
    states=(await pool.query('SELECT j.state,count(*)::int AS count FROM runly_content.job j JOIN file_asset f ON f.id=j.file_id WHERE j.company_id=$1::uuid AND f.folder_id=$2::uuid AND f.original_name<>ALL($3::text[]) GROUP BY j.state',[company.id,parentId,pendingNames])).rows;
    if(!states.some(r=>['pending','processing'].includes(r.state))&&states.reduce((n,r)=>n+r.count,0)===295)break;
    if(i>540)throw new Error('Worker processing deadline exceeded, resume retained jobs instead of re-uploading');await setTimeout(1000);
  }
  const queueMs=Math.round(performance.now()-uploadStart);
  if(workerId)await engine.remove(workerId);workerId=null;
  for(const photo of corpus.photos.filter(p=>p.state==='pending'))if(!assets.some(a=>a.file.originalName===photo.name))assets.push({file:await upload(photo.name,photo.bytes,'image/png',parentId),photo});
  const attemptsBefore=(await pool.query('SELECT coalesce(sum(attempts),0)::int AS n FROM runly_content.job WHERE company_id=$1::uuid',[company.id])).rows[0].n;
  assert.equal((await call('query','folder_resolve',{path:'Mis carpetas/T2/Recepción de equipo/STRATECH'})).folder.id,parentId);
  const before={sql,calls,replyBytes,time:performance.now()};
  const search=await call('run','search_start',{scope:{folderId:parentId,evidenceClass:'image'},termsSourceId:observed.sourceId,approximate:true});
  assert.equal(search.coverage.authorizedFilesEnumerated,300);assert.equal(search.coverage.exhaustive,false);
  const report=await call('run','reconcile_start',{expectedSourceId:expected.sourceId,observedSourceId:observed.sourceId,keys:[{expected:'serial',observed:'serial'}],properties:[{expected:'inches',observed:'inches'}],evidenceResultId:search.resultId,requiredEvidence:'image'});
  const rows=[];let offset=0;
  do{const p=await call('query','result_read',{resultId:report.resultId,offset,limit:50});rows.push(...p.items);offset=p.nextOffset;}while(offset!==null);
  assert.equal(rows.length,165);assert.equal(rows.filter(r=>r.values.inches==='55').length,160);assert.equal(rows.filter(r=>r.values.inches==='75').length,5);
  await call('query','result_status',{resultId:report.resultId});
  const exported=await call('query','result_export',{resultId:report.resultId,format:'csv',limit:10});assert.ok(exported.content.length);
  const batch=await call('run','search_start',{scope:{folderId:parentId,evidenceClass:'image'},termsSourceId:observed.sourceId,termsOffset:80,termsLimit:40});assert.equal(batch.batch.nextTermsOffset,120);
  assert.equal((await pool.query('SELECT coalesce(sum(attempts),0)::int AS n FROM runly_content.job WHERE company_id=$1::uuid',[company.id])).rows[0].n,attemptsBefore,'read replay must not run OCR');
  const sourceById=new Map(assets.map(a=>[a.file.id,a.photo]));let tp=0,fp=0;const recalled=new Set(),falsePositiveKeys=new Set();
  const expectedValues=new Set(corpus.items.map(i=>i.serial));
  const literalTruth=new Set(assets.filter(a=>a.photo.state!=='pending').flatMap(a=>a.photo.serials??[a.photo.text]).filter(value=>expectedValues.has(value)));
  for(const row of rows)for(const hit of row.evidence??[])if(hit.matchType==='exact'){const truth=sourceById.get(hit.fileId);if((truth?.serials??[truth?.text]).includes(row.values.serial)){tp++;recalled.add(row.values.serial);}else{fp++;falsePositiveKeys.add(row.values.serial);}}
  const timing=(await pool.query('SELECT (extract(epoch FROM max(finished_at)-min(created_at))*1000)::float AS span_ms,sum(elapsed_ms)::float AS elapsed_ms FROM runly_content.job WHERE company_id=$1::uuid',[company.id])).rows[0];
  const result={date:'2026-12-12',scope:'real PostgreSQL + Storage API v1.74.0 + API queue + worker + MCP HTTP',ocrPublications:'worker-produced; never seeded',resumed:resume,queueWaitThisRunMs:queueMs,queueSpanIncludingRecoveryMs:timing.span_ms,jobElapsedMs:timing.elapsed_ms,attempts:attemptsBefore,
    reportMs:Math.round(performance.now()-before.time),sqlQueries:sql-before.sql,mcpCalls:calls-before.calls,parsedResponseBytes:replyBytes-before.replyBytes,
    coverage:search.coverage,summary:report.summary,duplicateGroups:search.duplicateFiles.length,multiLabelPhotographs:assets.filter(a=>a.photo.serials).length,exactEvidence:{truePositiveHits:tp,falsePositiveHits:fp,precision:tp+fp?tp/(tp+fp):null,truePositiveKeys:recalled.size,falsePositiveKeys:falsePositiveKeys.size,processedLiteralTruthKeys:literalTruth.size,recallProcessedLiteral:recalled.size/literalTruth.size,falseNegativeProcessedLiteral:literalTruth.size-recalled.size},visualValidation:'synthetic raster truth; no real equipment physically inspected',pendingExpected:5};
  await writeFile('docs/integrations/RUNLY_MCP_M05C_ACCEPTANCE.json',JSON.stringify(result,null,2)+'\n');t.diagnostic(JSON.stringify(result));
  await writeFile('.git/agent-sessions/m05c-benchmark-target.json',JSON.stringify({companyId:company.id,authUserId,grantId,folderId:parentId,expectedSourceId:expected.sourceId,observedSourceId:observed.sourceId,resultId:report.resultId}));
  await db.membership.update({where:{id:membership.id},data:{enabled:false}});
  await assert.rejects(client.callTool({name:'runly_intelligence_query',arguments:{companyId:company.id,request:{operation:'result_read',input:{resultId:report.resultId}}}}));
  assert.ok(other.id!==company.id);
});
