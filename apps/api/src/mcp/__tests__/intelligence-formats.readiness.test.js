import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { realFixture } from './readiness-fixture.js';
import { createContentIntelligence } from '../../services/content-intelligence/service.js';

const enabled=Boolean(process.env.RUNLY_M05C_LAB_STATE);
test('real Storage/queue/worker format and authorized historical reprocessing matrix',{skip:!enabled,timeout:300000},async t=>{
  const resume=process.env.RUNLY_M05C_FORMATS_RESUME==='1';
  const f=await realFixture(t,'formats',{resume}),{db,company,files,args,call}=f;
  const policy={profile:'SMART',automaticProcessing:true,autoOcr:true,maxPending:100,concurrency:1,memoryMiB:768,threads:1,cpuBudgetPercent:100,maxPages:10};
  await db.$executeRaw`INSERT INTO runly_content.policy(scope,config) VALUES (${company.id},${JSON.stringify(policy)}::jsonb) ON CONFLICT(scope) DO UPDATE SET config=EXCLUDED.config`;
  const label=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="400"><rect width="100%" height="100%" fill="white"/><g font-family="sans-serif" fill="black" font-size="60"><text x="40" y="130">SERIAL ABC123XYZ</text><text x="40" y="270">SERIAL XYZ987ABC</text></g></svg>');
  const png=await sharp(label).png().toBuffer(),cases=[];
  for(const [format,mime]of [['jpeg','image/jpeg'],['png','image/png'],['webp','image/webp'],['tiff','image/tiff'],['avif','image/avif']])cases.push({name:`labels.${format}`,mime,bytes:await sharp(png).toFormat(format).toBuffer(),truth:['ABC123XYZ','XYZ987ABC']});
  for(const name of ['label.heic','label-rotated.heic','multi.heic'])cases.push({name,mime:'image/heic',bytes:await readFile(new URL('../../../../content-worker/fixtures/'+name,import.meta.url)),truth:['ABC123XYZ']});
  cases.push({name:'rotated.png',mime:'image/png',bytes:await sharp(png).rotate(90).png().toBuffer(),truth:['ABC123XYZ','XYZ987ABC']});
  cases.push({name:'small-label.png',mime:'image/png',bytes:await sharp(png).resize(600).extend({top:600,bottom:600,left:600,right:600,background:'white'}).png().toBuffer(),truth:['ABC123XYZ','XYZ987ABC']});
  cases.push({name:'low-quality.jpg',mime:'image/jpeg',bytes:await sharp(png).resize(480).blur(.8).jpeg({quality:30}).toBuffer(),truth:['ABC123XYZ','XYZ987ABC'],challenging:true});
  cases.push({name:'empty.png',mime:'image/png',bytes:await sharp({create:{width:600,height:300,channels:3,background:'white'}}).png().toBuffer(),truth:[]});
  for(const kind of ['digital','scanned','mixed']){const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),image=await doc.embedPng(png);if(kind!=='scanned')doc.addPage([600,400]).drawText('DIGITAL987',{font,size:32,x:30,y:220});if(kind!=='digital')doc.addPage([600,400]).drawImage(image,{x:0,y:100,width:600,height:200});cases.push({name:kind+'.pdf',mime:'application/pdf',bytes:Buffer.from(await doc.save()),truth:kind==='digital'?['DIGITAL987']:kind==='mixed'?['DIGITAL987','ABC123XYZ','XYZ987ABC']:['ABC123XYZ','XYZ987ABC']});}
  const content=createContentIntelligence({prisma:db,filesService:files,supabaseAdmin:f.storage});
  // Historical original exists before worker readiness and is queued only after explicit web approval below.
  const historical=(resume ? await db.fileAsset.findFirst({where:{entityId:company.id,originalName:'historical.png'}}) : null) ?? await files.upload({...args,file:new File([png],'historical.png',{type:'image/png'}),fields:{}});
  await f.startWorker();
  for(let n=0;;n++){const rows=await db.$queryRaw`SELECT id FROM runly_content.worker WHERE id='m05c-formats' AND heartbeat_at>now()-interval '90 seconds' AND capabilities->>'governor'='ready'`;if(rows.length)break;if(n>45)throw Error('Worker readiness timeout');await setTimeout(1000);}
  const assets=[];
  for(const c of cases)assets.push({c,file:(resume ? await db.fileAsset.findFirst({where:{entityId:company.id,originalName:c.name}}) : null) ?? await files.upload({...args,file:new File([c.bytes],c.name,{type:c.mime}),fields:{}})});
  const wait=async(fileId)=>{for(let n=0;;n++){const result=await content.result({...args,id:fileId},{unit:1});if(!['pending','processing','unprocessed'].includes(result.state))return result;if(n>180)throw Error('Format queue deadline');await setTimeout(500);}};
  const results=[];
  for(const {c,file}of assets){const actual=await wait(file.id);const all=await content.result({...args,id:file.id});const text=all.pages.map(p=>p.text).join('\n');assert.ok(['done','empty','partial'].includes(actual.state),`${c.name}: ${JSON.stringify(actual)}`);const recognized=c.truth.filter(value=>text.includes(value));if(!c.challenging)assert.equal(recognized.length,c.truth.length,`${c.name} text: ${text}`);if(c.truth.length===0)assert.equal(text.trim(),'');const detail=await call('query','content_read',{fileId:file.id,unit:1});assert.ok(!JSON.stringify(detail).includes(file.objectKey),'MCP cannot disclose internal object keys');if(actual.state==='done'&&c.mime.startsWith('image/'))assert.ok(detail.page.words.length>0);results.push({name:c.name,format:c.mime,truth:c.truth,recognized,state:actual.state,pages:all.pages.map(p=>({unit:p.unit,source:p.source,words:p.words?.length??0,coordinateSpace:p.engine?.canvas?.coordinateSpace??null}))});}
  const prepare=await f.client.callTool({name:'runly_files_prepare',arguments:{companyId:company.id,request:{operation:'files.content.process',input:{fileId:historical.id,reprocess:true}}}});
  assert.ok(!prepare.isError,JSON.stringify(prepare));const proposal=prepare.structuredContent.data;
  const commitArgs={companyId:company.id,proposalId:proposal.proposalId};
  const early=await f.client.callTool({name:'runly_files_commit',arguments:commitArgs});assert.equal(JSON.parse(early.content[0].text).code,'approval_required');
  await f.approve(proposal.proposalId);const committed=await f.client.callTool({name:'runly_files_commit',arguments:commitArgs});assert.ok(!committed.isError,JSON.stringify(committed));assert.deepEqual((await f.client.callTool({name:'runly_files_commit',arguments:commitArgs})).structuredContent,committed.structuredContent);
  assert.equal((await wait(historical.id)).state,'done');
  const duplicate=(resume ? await db.fileAsset.findFirst({where:{entityId:company.id,originalName:'duplicate.png'}}) : null) ?? await files.upload({...args,file:new File([png],'duplicate.png',{type:'image/png'}),fields:{}});assert.equal(duplicate.checksum,assets.find(a=>a.c.name==='labels.png').file.checksum);await wait(duplicate.id);
  // Same real queue supports temporary originals, with actual Storage cleanup after terminal publication.
  await db.$executeRaw`UPDATE runly_content.policy SET config=config||'{"automaticProcessing":false}'::jsonb WHERE scope=${company.id}`;
  const unindexed=await files.upload({...args,file:new File([png],'mcp-temporary.png',{type:'image/png'}),fields:{}});
  const intake=await call('run','sources_analyze',{fileIds:[unindexed.id]}),source=intake.sources[0];assert.ok(source.sourceId);assert.equal(source.sha256,unindexed.checksum);
  const [row]=await db.$queryRaw`SELECT id,bucket,object_key FROM runly_content.temp_job WHERE company_id=${company.id}::uuid AND owner_id=${f.profile.id}::uuid ORDER BY created_at DESC LIMIT 1`;assert.ok(row);
  let status;for(let n=0;;n++){status=await call('query','source_status',{sourceId:source.sourceId});if(['done','empty','partial','failed'].includes(status.state))break;if(n>180)throw Error('Temp deadline');await setTimeout(500);}assert.equal(status.state,'done');
  const temporaryPage=await call('query','source_read',{sourceId:source.sourceId,unit:1});assert.ok(temporaryPage.page.text.includes('ABC123XYZ'));assert.ok(temporaryPage.page.words.length>0);
  await content.temp.sweep();assert.ok((await f.storage.storage.from(row.bucket).download(row.object_key)).error);
  await call('run','source_release',{sourceId:source.sourceId});assert.equal((await db.$queryRaw`SELECT id FROM runly_content.temp_job WHERE id=${row.id}::uuid`).length,0);
  await writeFile('docs/integrations/RUNLY_MCP_M05C_FORMATS.json',JSON.stringify({date:'2026-12-12',scope:'actual Storage + API queue + worker + MCP content_read; synthetic known raster/PDF truth',cases:results,duplicates:'same SHA-256 verified',historicalReprocessing:'web approval required; commit idempotent; actual worker output',temporary:'MCP sources_analyze on real unindexed original -> Storage temp -> worker -> source_read geometry -> source_release; original temp object and row removed',physicalValidation:false},null,2)+'\n');
});
