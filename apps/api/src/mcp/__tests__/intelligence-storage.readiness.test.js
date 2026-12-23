import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { realFixture } from './readiness-fixture.js';
import { createMcpCapabilities } from '../capabilities.js';
import { mcpConfig } from '../config.js';
import { createFilesService } from '../../services/files-service.js';
import { createOfficeService } from '../../services/office/service.js';
import { officeBytes, officeEnv } from '../../services/__tests__/office-fixture.js';
import { createContentIntelligence } from '../../services/content-intelligence/service.js';

test('real Storage: approved linked originals, concurrent replay, compensation, deletion and TTL',{skip:!process.env.RUNLY_M05C_LAB_STATE,timeout:60000},async t=>{
  const f=await realFixture(t,'storage-lifecycle'),{db,files,args,storage,company}=f;
  const bytes=await sharp({create:{width:64,height:64,channels:3,background:'white'}}).png().toBuffer();
  const original=await files.upload({...args,file:new File([bytes],'synthetic.png',{type:'image/png'}),fields:{}});
  const sha=createHash('sha256').update(bytes).digest('hex');assert.equal(original.checksum,sha);
  const references=[1,2,3].map(n=>({file_id:`synthetic-${n}`,file_name:`synthetic-${n}.png`,mime_type:'image/png',download_url:`https://files.example.test/${n}`}));
  // Only the external download boundary is replaced: every read below fetches the uploaded original from real Storage.
  // HTTPS downloader policy has its separate adversarial suite; this is Storage/transaction certification.
  const downloadFile=async()=>{const r=await storage.storage.from(original.bucket).download(original.objectKey);assert.ok(!r.error);return {buffer:Buffer.from(await r.data.arrayBuffer())};};
  const cap=createMcpCapabilities({prisma:db,config:mcpConfig(f.env),supabaseAdmin:storage,downloadFile});
  const item=await db.invItem.create({data:{companyId:company.id,name:'Synthetic linked asset'}});
  const prepare=await cap.run('runly_files_import_prepare',{companyId:company.id,itemId:item.id,files:references},f.auth);
  const commit=()=>cap.run('runly_files_import_commit',{companyId:company.id,proposalId:prepare.proposalId,files:references},f.auth);
  await assert.rejects(commit(),{code:'approval_required'});await f.approve(prepare.proposalId);
  const [one,two]=await Promise.all([commit(),commit()]);assert.deepEqual(one,two);
  const links=await db.invItemFile.findMany({where:{itemId:item.id},include:{fileAsset:true}});assert.equal(links.length,3);
  for(const {fileAsset:file}of links){const read=await storage.storage.from(file.bucket).download(file.objectKey);assert.ok(!read.error);assert.equal(createHash('sha256').update(Buffer.from(await read.data.arrayBuffer())).digest('hex'),sha);assert.equal(file.checksum,sha);}
  let uploads=0,fail=true;const created=[],removed=[];
  const failing={storage:{from(bucket){const client=storage.storage.from(bucket);return {upload:async(key,data,options)=>{if(fail&&++uploads===2)return {error:new Error('synthetic transient upload error')};const r=await client.upload(key,data,options);if(!r.error)created.push({bucket,key});return r;},remove:async keys=>{removed.push(...keys);return client.remove(keys);}};}}};
  const retryCap=createMcpCapabilities({prisma:db,config:mcpConfig(f.env),supabaseAdmin:failing,downloadFile});
  const p=await retryCap.run('runly_files_import_prepare',{companyId:company.id,files:references},f.auth);await f.approve(p.proposalId);
  const count=await db.fileAsset.count({where:{entityId:company.id}}),retry=()=>retryCap.run('runly_files_import_commit',{companyId:company.id,proposalId:p.proposalId,files:references},f.auth);
  await assert.rejects(retry());assert.equal(await db.fileAsset.count({where:{entityId:company.id}}),count);assert.equal(created.length,1);assert.ok(removed.includes(created[0].key));assert.ok((await storage.storage.from(created[0].bucket).download(created[0].key)).error);
  fail=false;assert.equal((await retry()).result.files.length,3);
  const failingDelete=createFilesService({prisma:db,supabaseAdmin:{storage:{from:()=>({remove:async()=>({error:new Error('transient delete')})})}}});
  await assert.rejects(failingDelete.delete({...args,id:original.id}),{status:503});assert.ok(await db.fileAsset.findUnique({where:{id:original.id}}));assert.ok(!(await storage.storage.from(original.bucket).download(original.objectKey)).error);
  await files.delete({...args,id:original.id});await files.delete({...args,id:original.id});assert.equal(await db.fileAsset.findUnique({where:{id:original.id}}),null);assert.ok((await storage.storage.from(original.bucket).download(original.objectKey)).error);
  const content=createContentIntelligence({prisma:db,filesService:files,supabaseAdmin:storage});
  await db.$executeRaw`INSERT INTO runly_content.policy(scope,config) VALUES (${company.id},'{"profile":"SMART"}'::jsonb)`;
  const temp=await content.temp.create({companyId:company.id,profileId:f.profile.id},'expiry-session',{buffer:bytes,name:'expires.png'});
  const [row]=await db.$queryRaw`SELECT bucket,object_key FROM runly_content.temp_job WHERE id=${temp.id}::uuid`;
  await assert.rejects(content.temp.status({companyId:company.id,profileId:f.profile.id},'other-session',temp.id));
  await db.$executeRaw`UPDATE runly_content.temp_job SET expires_at=now()-interval '1 second' WHERE id=${temp.id}::uuid`;
  await content.temp.sweep();assert.equal((await db.$queryRaw`SELECT id FROM runly_content.temp_job WHERE id=${temp.id}::uuid`).length,0);assert.ok((await storage.storage.from(row.bucket).download(row.object_key)).error);
  const firstBytes=await officeBytes('docx','Original synthetic'),secondBytes=await officeBytes('docx','Updated synthetic');
  const doc=await files.upload({...args,file:new File([firstBytes],'versioned.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),fields:{}});
  const analyzed=await f.call('run','sources_analyze',{fileIds:[doc.id]});
  const office=createOfficeService({prisma:db,supabaseAdmin:storage,env:officeEnv,fetchImpl:async()=>new Response('<wopi-discovery><net-zone><app><action ext="docx" name="edit" urlsrc="http://collabora:9980/browser/hash/cool.html?"/></app></net-zone></wopi-discovery>')});
  const session=await office.createSession({authUserId:f.auth.authUserId,fileId:doc.id,mode:'edit'}),request={fileId:doc.id,token:session.accessToken,lock:'synthetic-version-lock'};
  await office.lock({...request,operation:'LOCK'});assert.equal((await office.putFile({...request,bytes:secondBytes})).version,'2');
  const old=await db.fileAssetVersion.findFirst({where:{fileId:doc.id,revision:1}}),current=await db.fileAsset.findUnique({where:{id:doc.id}});
  assert.ok(old);assert.equal(current.contentRevision,2);
  for(const [file,expected]of [[old,firstBytes],[current,secondBytes]]){const got=await storage.storage.from(file.bucket).download(file.objectKey);assert.ok(!got.error);assert.deepEqual(Buffer.from(await got.data.arrayBuffer()),expected);assert.equal(file.checksum,createHash('sha256').update(expected).digest('hex'));}
  const stale=await f.client.callTool({name:'runly_intelligence_query',arguments:{companyId:company.id,request:{operation:'source_status',input:{sourceId:analyzed.sources[0].sourceId}}}});assert.equal(JSON.parse(stale.content[0].text).code,'source_changed');
  await office.lock({...request,operation:'UNLOCK'});await files.delete({...args,id:doc.id});assert.equal((await db.fileAsset.findUnique({where:{id:doc.id}})).enabled,false);assert.ok(!(await storage.storage.from(old.bucket).download(old.objectKey)).error,'versioned originals retained for Office recovery');
  const beforeLarge=await db.fileAsset.count({where:{entityId:company.id}});
  await assert.rejects(files.upload({...args,file:new File([Buffer.alloc(10485761,65)],'bounded-large.txt',{type:'text/plain'}),fields:{}}),/l?mite de 10 MB/);
  assert.equal(await db.fileAsset.count({where:{entityId:company.id}}),beforeLarge);
  await writeFile('docs/integrations/RUNLY_MCP_M05C_STORAGE.json',JSON.stringify({date:'2026-12-12',storage:'real Supabase Storage API 1.74.0',originalSha256:true,linkedOriginals:3,concurrentIdempotentReplay:true,webApprovalRequired:true,compensation:'first real object removed after second upload fails; DB rollback verified; retry succeeds',deleteRecovery:'failed remote remove keeps metadata/ACL; retry removes original and metadata',temporaryExpiry:'wrong session denied; actual expired object and row removed',downloadBoundary:'injected reference downloader reads real Storage; no claim of external HTTPS file transfer certification',versions:'real WOPI save preserves revision 1 bytes/hash, revision 2 bytes/hash and invalidates retained source; soft deletion retains recovery versions',largeFile:'10 MiB+1 rejected by Files before Storage/parser; no asset row created',pending:'full sustained resource/concurrency budgets need separate evidence'},null,2)+'\n');
});
